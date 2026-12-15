/**
 * localStorage utilities for scenario persistence
 */

import { siteHooks } from '@/lib/telemetry/siteHooks';
import { v4 as uuidv4 } from 'uuid';
import {
  FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH,
  type Scenario,
  type CurrentScenario,
  type CynarioFile,
  type NodeData,
  type Output,
} from '@/types/scenario';
import { SCHEMA_VERSION } from '@/types/schemaVersion';
import {
  validateScenario,
  parseSchemaMajor,
  CURRENT_SCHEMA_MAJOR,
  MAX_SCENARIO_BYTES,
} from './validateScenario';
import { MAX_DEPTH, MAX_NODES as MAX_LOGIC_NODES } from './logic/types';
import { safeSetItem } from './safeStorage';
import {
  clearAiEditKitCopy,
  writeAiEditKitCopy,
  type AiEditKitCopyRecord,
  type AiEditKitCopySnapshot,
} from './aiEditKitCopyHistory';
import { clearLog } from './runtime/playLog';
import { clearPresentationRuns } from './presentation/presentationEventLog';
import { clearPresenterSessionSidecars } from './presentation/presenterSession';
import { clearPresenterLaunchTickets } from './presentation/presenterLaunch';
import { clearFacilitationAiLineageForScenario } from './presentation/presentationRunLifecycle';
import { coerceScenarioTheme } from './theme/scenarioTheme';
import { normalizePresentationByMode } from './presentation/presentationSettings';
import { acquireTransfer, prepareConsentedBundle } from './exportConsent';
import {
  copyScenarioProvenance,
  getScenarioProvenance,
  removeScenarioProvenance,
} from './scenarioProvenance';
import {
  copyScenarioOriginAsFork,
  getScenarioOrigin,
  removeScenarioOrigin,
} from './scenarioOrigin';
import { copyScenarioImportRevision, removeScenarioImportRevision } from './scenarioImportRevision';
import { forgetLastBuilderScenario, workspaceStorageKey } from './builderWorkspace';
import { coerceVideoSrc } from './video/videoScene';
import { coerceBackPolicy, isWatchRequirement } from './video/watchCoverage';
import { imageConfigFor } from './image/imageScene';
import {
  migrateLegacyImagePresentation,
  migrateLegacyVideoRegion,
} from './spatial/legacySpatialMigration';

// Per-scenario key layout (aligned with the convention playLog already uses:
// `cynario_playlog_<id>`). The library was once ONE monolithic array under
// `cynario_scenarios`, so every save re-serialized and rewrote every scenario;
// now each scenario is its own key and an ordered index key names the library.
// `getScenario` reads one key; `saveScenario` rewrites only that scenario + the
// index. `LEGACY_STORAGE_KEY` is read once by migrateLegacyStore, then removed.
const LEGACY_STORAGE_KEY = 'cynario_scenarios';
const INDEX_KEY = 'cynario_scenario_index';
const SCENARIO_KEY_PREFIX = 'cynario_scenario_';
export { SCHEMA_VERSION } from '@/types/schemaVersion';

function scenarioKey(id: string): string {
  return `${SCENARIO_KEY_PREFIX}${id}`;
}

/** Exact saved-body key without reading, migrating, or changing storage. */
export function savedScenarioStorageKey(id: string): string | null {
  return !id || claimsReservedKey(id) ? null : scenarioKey(id);
}

/**
 * Scenario bodies and the library index share one key namespace, so an id of
 * exactly `index` resolves to `INDEX_KEY` and a save would write the Scenario
 * straight over the library — every other Scenario then unreachable, and the
 * index itself parsed as a Scenario and rejected, leaving an empty library.
 *
 * Ids are not constrained to uuids anywhere: validation asks only for a
 * non-empty string, so an imported `.cynario` file brings its own id and the
 * legacy migration replays whatever ids it finds. Rather than constrain ids
 * (existing libraries carry hand-written ones), refuse the two that would claim
 * a key we already own. Reported honestly as `persisted: false` so a caller
 * cannot show a success it did not get.
 */
const RESERVED_STORAGE_KEYS: ReadonlySet<string> = new Set([INDEX_KEY, LEGACY_STORAGE_KEY]);

/**
 * Three sibling record families live under the SAME `cynario_scenario_` prefix
 * as Scenario bodies — marketplace lineage (`scenarioOrigin.ts`), protected
 * source handling (`scenarioProvenance.ts`), and update tracking
 * (`scenarioImportRevision.ts`). An id of `provenance_<victim>` therefore
 * writes a Scenario body straight over the victim's provenance record.
 *
 * Provenance is the sharp one: `getScenarioProvenance` DELETES a record it
 * cannot parse, and `allowProtectedDisclosure()` returns true immediately when
 * a Scenario has no provenance — so the overwrite silently removes the
 * "you may not be allowed to disclose this" confirmation from a
 * protected-source Scenario. Fail-open, not merely lost data.
 *
 * Kept as literals rather than imported, because importing three modules into
 * the storage core to read one constant each would invert the dependency; the
 * namespace tests derive their crafted ids from the keys those modules really
 * write, so a renamed prefix fails there instead of drifting silently.
 */
const RESERVED_ID_PREFIXES = ['origin_', 'provenance_', 'import_revision_'] as const;

function claimsReservedKey(id: string): boolean {
  if (RESERVED_STORAGE_KEYS.has(scenarioKey(id))) return true;
  return RESERVED_ID_PREFIXES.some((prefix) => id.startsWith(prefix));
}

// Keep the existing callers' recovery and rollback policies. Diagnostics never get the key.
function readItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch (error) {
    siteHooks?.storageFailed('read', error);
    throw error;
  }
}

function removeItem(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch (error) {
    siteHooks?.storageFailed('remove', error);
    throw error;
  }
}

/**
 * Read the ordered list of scenario ids. The index is the sole source of
 * library ordering (preserving the old array's insertion order). Fail-safe: a
 * missing/corrupt/non-array index reads as an empty library, never a throw.
 */
function readIndex(throwOnUnavailable = false): string[] {
  if (typeof localStorage === 'undefined') return [];
  let raw: string | null;
  try {
    raw = readItem(INDEX_KEY);
  } catch (error) {
    if (throwOnUnavailable) throw error;
    console.warn('cynario: scenario index is unavailable: loading an empty library');
    return [];
  }
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string');
  } catch {
    console.warn('cynario: scenario index is not valid JSON: loading an empty library');
    return [];
  }
}

/** A detailed one-Scenario read that never exposes storage or migration exceptions. */
export type ScenarioReadResult =
  | { status: 'ready'; scenario: Scenario }
  | { status: 'missing' }
  | { status: 'corrupt' }
  | { status: 'storage-unavailable' };

/**
 * Read + migrate ONE per-scenario key. Corrupt bytes are deliberately left in
 * place: Scenario Home can explain the problem and offer an explicit recovery
 * action without a read silently destroying the only copy.
 */
function readOneDetailed(id: string): ScenarioReadResult {
  if (typeof localStorage === 'undefined') return { status: 'storage-unavailable' };

  let raw: string | null;
  try {
    raw = readItem(scenarioKey(id));
  } catch {
    return { status: 'storage-unavailable' };
  }
  if (raw === null) return { status: 'missing' };

  return parseOneDetailed(id, raw);
}

/** Shared per-key parsing; strict snapshots validate the receipt before migration. */
function parseOneDetailed(id: string, raw: string, strict = false): ScenarioReadResult {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    console.warn('cynario: skipping a scenario entry that is not valid JSON', id);
    return { status: 'corrupt' };
  }

  const scenario = value as Scenario | null;
  if (
    !scenario ||
    typeof scenario !== 'object' ||
    scenario.id !== id ||
    !Array.isArray(scenario.nodes) ||
    !Array.isArray(scenario.edges)
  ) {
    console.warn(
      'cynario: skipping a corrupt scenario entry in the store',
      scenario && scenario.id
    );
    return { status: 'corrupt' };
  }

  // A transfer snapshot needs a real saved identity/revision even though ordinary
  // library recovery tolerates older partial receipts. Keep that read behavior intact.
  if (
    strict &&
    (typeof scenario.meta?.title !== 'string' ||
      !scenario.meta.title.trim() ||
      typeof scenario.meta.created !== 'string' ||
      !Number.isFinite(Date.parse(scenario.meta.created)) ||
      typeof scenario.meta.modified !== 'string' ||
      !Number.isFinite(Date.parse(scenario.meta.modified)))
  ) {
    return { status: 'corrupt' };
  }

  // The migration ladder walks node.data — a null node or missing data (or any
  // future rung throwing) must cost one entry, not the whole library.
  try {
    return {
      status: 'ready',
      scenario: strict ? prepareScenarioForEmission(scenario) : migrateScenario(scenario),
    };
  } catch {
    console.warn('cynario: skipping a scenario entry that failed migration', scenario.id);
    return { status: 'corrupt' };
  }
}

declare const savedScenarioTokenBrand: unique symbol;
/** Opaque in-memory identity for exact saved bytes; never serialize this token. */
export type SavedScenarioSnapshotToken = { readonly [savedScenarioTokenBrand]: true };
const savedScenarioTokens = new WeakMap<SavedScenarioSnapshotToken, { id: string; raw: string }>();

export type SavedScenarioSnapshotResult =
  | { status: 'ready'; scenario: Scenario; token: SavedScenarioSnapshotToken }
  | { status: 'missing' | 'corrupt' | 'storage-unavailable' | 'oversized' };

/**
 * Read exactly one saved body, without the index, legacy-store migration, or writes.
 * Receipt validation and schema migration happen only in the returned snapshot.
 */
export function readSavedScenarioSnapshot(id: string): SavedScenarioSnapshotResult {
  if (!id || claimsReservedKey(id)) return { status: 'corrupt' };
  let raw: string | null;
  try {
    if (typeof localStorage === 'undefined') return { status: 'storage-unavailable' };
    raw = readItem(scenarioKey(id));
  } catch {
    return { status: 'storage-unavailable' };
  }
  if (raw === null) return { status: 'missing' };
  if (new TextEncoder().encode(raw).byteLength > 8 * 1024 * 1024) {
    return { status: 'oversized' };
  }
  const result = parseOneDetailed(id, raw, true);
  if (result.status !== 'ready') return result;
  const token = Object.freeze({}) as SavedScenarioSnapshotToken;
  savedScenarioTokens.set(token, { id, raw });
  return { status: 'ready', scenario: result.scenario, token };
}

/** Read saved work for pickers without running getScenarios()'s legacy migration. */
export function readSavedScenarioLibrary(): Scenario[] | null {
  let ids: string[];
  try {
    ids = readIndex(true);
  } catch {
    return null;
  }
  const scenarios: Scenario[] = [];
  for (const id of new Set(ids)) {
    const result = readSavedScenarioSnapshot(id);
    if (result.status === 'storage-unavailable') return null;
    if (result.status === 'ready') scenarios.push(result.scenario);
  }
  return scenarios;
}

/** Final synchronous byte equality gate; never migrates, reparses, or writes. */
export function checkSavedScenarioSnapshotToken(token: SavedScenarioSnapshotToken): boolean {
  const source = savedScenarioTokens.get(token);
  if (!source) return false;
  try {
    return typeof localStorage !== 'undefined' && readItem(scenarioKey(source.id)) === source.raw;
  } catch {
    return false;
  }
}

function readOne(id: string): Scenario | undefined {
  const result = readOneDetailed(id);
  return result.status === 'ready' ? result.scenario : undefined;
}

/**
 * One-time split of the legacy monolithic `cynario_scenarios` array into
 * per-scenario keys + an ordered index, then remove the legacy key. Idempotent
 * and loss-proof:
 *  - runs only while the legacy key still exists (a second run is a no-op);
 *  - MERGES into any pre-existing index/keys (a partially-migrated prior run,
 *    or a newer per-scenario save, is preserved — an already-present key is not
 *    overwritten, and its id is added to the index if missing);
 *  - a corrupt legacy blob (non-JSON / non-array) is preserved for recovery;
 *  - a corrupt single entry is skipped, never fatal to the rest;
 *  - the legacy key is removed ONLY once every write landed, so a quota-failed
 *    migration leaves the legacy blob intact to retry rather than losing data.
 */
function migrateLegacyStore(): boolean {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return true;
  const legacy = readItem(LEGACY_STORAGE_KEY);
  if (legacy === null) return true; // already migrated / never existed

  let stored: unknown;
  try {
    stored = JSON.parse(legacy);
  } catch {
    console.warn('cynario: legacy scenario store is not valid JSON: leaving it for recovery');
    return true;
  }
  if (!Array.isArray(stored)) {
    console.warn('cynario: legacy scenario store is corrupt: leaving it for recovery');
    return true;
  }

  const index = readIndex(true);
  const seen = new Set(index);
  let allPersisted = true;
  let storageAvailable = true;
  for (const entry of stored) {
    const s = entry as Scenario | null;
    if (
      !s ||
      typeof s !== 'object' ||
      typeof s.id !== 'string' ||
      !Array.isArray(s.nodes) ||
      !Array.isArray(s.edges)
    ) {
      console.warn('cynario: skipping a corrupt legacy entry during migration', s && s.id);
      continue;
    }
    if (claimsReservedKey(s.id)) {
      // Migrating this would overwrite the index mid-loop. Leave it in the
      // legacy blob (allPersisted stays false, so the blob is retained) rather
      // than destroying the library or the only copy of this record.
      console.warn('cynario: legacy entry claims a reserved storage key: left unmigrated');
      allPersisted = false;
      continue;
    }
    // Don't clobber an already-migrated entry (a newer save from a prior run
    // wins); still ensure its id is represented in the index.
    if (readItem(scenarioKey(s.id)) === null) {
      if (!safeSetItem(scenarioKey(s.id), JSON.stringify(s))) {
        allPersisted = false;
        storageAvailable = false;
      }
    }
    if (!seen.has(s.id)) {
      seen.add(s.id);
      index.push(s.id);
    }
  }
  if (!safeSetItem(INDEX_KEY, JSON.stringify(index))) {
    allPersisted = false;
    storageAvailable = false;
  }
  // Loss-proof: only retire the legacy blob once its data is safely re-homed.
  if (allPersisted) removeItem(LEGACY_STORAGE_KEY);
  return storageAvailable;
}

/**
 * Get all saved scenarios from localStorage, in library order.
 */
export function getScenarios(): Scenario[] {
  if (typeof window === 'undefined') return [];
  try {
    migrateLegacyStore();
  } catch {
    console.warn('cynario: scenario storage is unavailable: loading an empty library');
    return [];
  }

  // Walk the ordered index, reading + migrating one key at a time. A corrupt
  // single entry is skipped (readOne quarantines it) so the rest still load.
  const scenarios: Scenario[] = [];
  for (const id of readIndex()) {
    const s = readOne(id);
    if (s) scenarios.push(s);
  }
  return scenarios;
}

/**
 * Read a single Scenario with enough detail for Scenario Home to distinguish a
 * missing route target from corrupt bytes and unavailable browser storage.
 * Steady-state loading still reads exactly one Scenario body key.
 */
export function readScenarioEntry(id: string): ScenarioReadResult {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return { status: 'storage-unavailable' };
  }
  let storageAvailable: boolean;
  try {
    storageAvailable = migrateLegacyStore();
  } catch {
    return { status: 'storage-unavailable' };
  }
  const result = readOneDetailed(id);
  return !storageAvailable && result.status === 'missing'
    ? { status: 'storage-unavailable' }
    : result;
}

/**
 * Compatibility wrapper for existing callers — reads ONE key and maps every
 * non-ready detailed result to the historical `undefined` result.
 */
export function getScenario(id: string): Scenario | undefined {
  const result = readScenarioEntry(id);
  return result.status === 'ready' ? result.scenario : undefined;
}

/** Outcome of a persistence attempt — `persisted:false` means the write did NOT land. */
export interface SaveScenarioResult {
  /** The scenario with its fresh modified timestamp / version stamp. */
  scenario: Scenario;
  /** False when the localStorage write failed (quota exceeded etc.). */
  persisted: boolean;
}

/**
 * Save a scenario (create or update). The write can FAIL (localStorage quota),
 * so the result reports `persisted` honestly instead of throwing or lying.
 */
export function saveScenario(scenario: Scenario): SaveScenarioResult {
  // Before anything is written: an id that would claim the index key must never
  // reach storage. Nothing else in this function could undo that write.
  if (claimsReservedKey(scenario.id)) {
    console.warn('cynario: refusing to save a Scenario whose id claims a reserved storage key');
    return { scenario, persisted: false };
  }

  // Fold any legacy blob in first so the index is authoritative before we touch it.
  migrateLegacyStore();

  // Canonicalize before stamping/writing so a caller can never create a mixed
  // `version: 3.0` record that still carries legacy spatial geometry.
  const canonical = prepareScenarioForEmission(scenario);
  const updated: CurrentScenario = {
    ...canonical,
    meta: {
      ...canonical.meta,
      modified: new Date().toISOString(),
    },
  };

  // Two writes have to land: the body, then an index append for a first save.
  // Under quota either can fail alone, and a refused save must not leave
  // residue behind — after a failure storage should look as it did before.
  const index = readIndex();
  const isNew = !index.includes(updated.id);

  // Rewrite ONLY this scenario's key — an unrelated scenario is never touched.
  // A failed body write leaves any previously saved version intact: a failed
  // update is not a delete.
  if (!safeSetItem(scenarioKey(updated.id), JSON.stringify(updated))) {
    // Nothing to index. An index entry pointing at a body that isn't there
    // would stay forever, since nothing later removes an id it cannot read.
    return { scenario: updated, persisted: false };
  }

  // Append to the index on first save (preserving insertion order, exactly as
  // the old array push did); an existing id keeps its position, so an update
  // rewrites its key alone.
  if (isNew) {
    index.push(updated.id);
    if (!safeSetItem(INDEX_KEY, JSON.stringify(index))) {
      // Roll the body back. Without an index entry it is unreachable anyway,
      // and it occupies exactly the room the author has to free before the
      // retry this failure is asking them to make.
      try {
        removeItem(scenarioKey(updated.id));
      } catch {
        /* storage went away entirely — nothing left to roll back */
      }
      return { scenario: updated, persisted: false };
    }
  }

  return { scenario: updated, persisted: true };
}

/** Remember a successful edit-kit copy only while its Scenario is in the local library. */
export function recordAiEditKitCopy(
  snapshot: AiEditKitCopySnapshot
): AiEditKitCopyRecord | undefined {
  if (!readIndex().includes(snapshot.scenarioId)) return undefined;
  return writeAiEditKitCopy(snapshot);
}

/**
 * Delete a scenario by ID (and its persisted playthrough log, which would
 * otherwise be orphaned in localStorage forever). Returns whether the
 * library write landed.
 */
export function deleteScenario(id: string): boolean {
  // Same collision, sharper edge: deleting id `index` would remove the library
  // index itself. Nothing with this id can be in the library anyway.
  if (claimsReservedKey(id)) return false;

  // Fold any legacy blob in first so the id is present in the index to remove.
  migrateLegacyStore();

  // Drop it from the library FIRST. This write is the one whose landing the
  // result reports, so nothing may be destroyed until it has actually landed.
  // The old order removed the body first, which meant a reported FAILURE had
  // already taken the Scenario, its play log and its provenance with no copy
  // anywhere — inviting a retry with nothing left to retry on.
  const index = readIndex().filter((x) => x !== id);
  if (!safeSetItem(INDEX_KEY, JSON.stringify(index))) return false;

  // Out of the library now, so remove everything that belonged to it. A failure
  // from here points the harmless way: an unreferenced key left behind by a
  // Scenario the author did ask to be rid of.
  if (typeof localStorage !== 'undefined') {
    removeItem(scenarioKey(id));
  }
  clearAiEditKitCopy(id);
  clearLog(id);
  clearPresentationRuns(id);
  clearPresenterSessionSidecars(id);
  clearPresenterLaunchTickets(id);
  clearFacilitationAiLineageForScenario(id);
  removeScenarioImportRevision(id);
  removeScenarioOrigin(id);
  removeScenarioProvenance(id);
  // Builder workspace state is keyed per scenario (review repair, 2026-08-10):
  // deleting the scenario must delete its workspace record too, or the orphan
  // key survives forever in localStorage.
  if (typeof localStorage !== 'undefined') {
    removeItem(workspaceStorageKey(id));
  }
  // Same reasoning for the resume pointer: a bare /builder must not try to
  // reopen the Scenario the author just deleted.
  forgetLastBuilderScenario(id);
  return true;
}

/**
 * Create a new empty scenario
 */
export function createScenario(title: string = 'New Scenario'): Scenario {
  const now = new Date().toISOString();
  const startNodeId = uuidv4();

  return {
    id: uuidv4(),
    version: SCHEMA_VERSION,
    startNodeId,
    meta: {
      title,
      created: now,
      modified: now,
    },
    nodes: [
      {
        id: startNodeId,
        // Generic type — entry styling/behavior comes from startNodeId
        type: 'node',
        position: { x: 250, y: 100 },
        data: {
          title: 'Start',
          // Empty so the editor shows its placeholder hint instead of real text.
          content: '',
          outputs: [], // Use outputs instead of choices
        },
      },
    ],
    edges: [],
    settings: {
      allowReplay: true,
      showProgress: false,
      mode: 'basic',
    },
  };
}

/**
 * Coerce retired node-level enums on load, regardless of schema version:
 *  - `sceneMode:'basic'` → 'decision'. Basic was removed from the Mode set
 *    (Decision, Slides, Quiz, Custom); the linear "continue" case is just a
 *    Decision with one unlabeled path.
 *  - `contentType:'mdx'` → 'markdown'. MDX was never rendered or written; it's a
 *    dead ContentType, so no loaded scenario should carry it.
 *  - slides is single-sourced on `sceneMode`. A persisted Mode wins: 'slides'
 *    pulls `contentType` to 'slides' (the editor no longer dual-writes it) and
 *    any other Mode pushes a stray `contentType:'slides'` back to 'markdown' —
 *    the contradictory quiz+slides state stops being loadable. With no Mode
 *    persisted, legacy `contentType:'slides'` still speaks: it seeds
 *    `sceneMode:'slides'`.
 * Runs regardless of schema version so stored v2 scenarios don't break.
 */
function coerceSceneModes(scenario: Scenario): Scenario {
  let changed = false;
  const nodes = scenario.nodes.map((node) => {
    let data = node.data;
    if ((data.sceneMode as string | undefined) === 'basic') {
      data = { ...data, sceneMode: 'decision' as const };
    }
    if ((data.contentType as string | undefined) === 'mdx') {
      data = { ...data, contentType: 'markdown' as const };
    }
    if (data.sceneMode === 'slides') {
      if (data.contentType !== 'slides') data = { ...data, contentType: 'slides' as const };
    } else if (data.sceneMode) {
      if (data.contentType === 'slides') data = { ...data, contentType: 'markdown' as const };
    } else if (coerceVideoSrc(data.video?.src)) {
      data = { ...data, sceneMode: 'video' as const };
      if (data.contentType === 'slides') data = { ...data, contentType: 'markdown' as const };
    } else if (imageConfigFor({ ...node, data })) {
      data = { ...data, sceneMode: 'image' as const };
      if (data.contentType === 'slides') data = { ...data, contentType: 'markdown' as const };
    } else if (data.contentType === 'slides') {
      data = { ...data, sceneMode: 'slides' as const };
    }
    if (data === node.data) return node;
    changed = true;
    return { ...node, data };
  });
  return changed ? { ...scenario, nodes } : scenario;
}

/**
 * Validate + normalize `settings.theme` on load, regardless of schema version.
 * The theme spec is UNTRUSTED (imported / P2P scenarios) and a versioned
 * contract: `coerceScenarioTheme` drops anything outside the closed vocabulary
 * (fail-closed) and migrates the legacy `theme: string` (a bare preset id) to
 * the structured form. Stored v2 scenarios without a theme are untouched.
 */
function coerceThemeSetting(scenario: Scenario): Scenario {
  const raw = scenario.settings?.theme as unknown;
  if (raw === undefined) return scenario;
  const theme = coerceScenarioTheme(raw);
  if (JSON.stringify(theme ?? null) === JSON.stringify(raw ?? null)) return scenario;
  const settings = { ...scenario.settings };
  if (theme) settings.theme = theme;
  else delete settings.theme;
  return { ...scenario, settings };
}

/** Normalize strict per-Mode presentation data and prune empty containers on load. */
function coercePresentationData(scenario: Scenario): Scenario {
  let changed = false;
  let settings = scenario.settings;
  const rawScenarioPresentation = settings?.presentation as unknown;
  if (rawScenarioPresentation !== undefined) {
    const normalized = normalizePresentationByMode(rawScenarioPresentation);
    if (JSON.stringify(normalized ?? null) !== JSON.stringify(rawScenarioPresentation ?? null)) {
      settings = { ...settings };
      if (normalized) settings.presentation = normalized;
      else delete settings.presentation;
      changed = true;
    }
  }

  const nodes = scenario.nodes.map((node) => {
    const raw = node.data.presentation as unknown;
    if (raw === undefined) return node;
    const normalized = normalizePresentationByMode(raw);
    if (JSON.stringify(normalized ?? null) === JSON.stringify(raw ?? null)) return node;
    const data = { ...node.data };
    if (normalized) data.presentation = normalized;
    else delete data.presentation;
    changed = true;
    return { ...node, data };
  });

  return changed ? { ...scenario, settings, nodes } : scenario;
}

/**
 * FAIL-CLOSED load normalization for the Video Scene's playback policy.
 *
 * The presentation normalizer above DELETES a value it cannot parse. That is
 * right for styling and wrong for a completion gate: deleting a malformed
 * `requireWatch` would silently unlock the Scene, which is precisely the
 * failure the gate exists to prevent. So a malformed-but-present requirement is
 * COERCED TO THE CANONICAL REQUIRED FORM `{ v: 1 }` — the requirement is
 * preserved, the unreadable detail is dropped — and only an absent field stays
 * absent.
 *
 * `backPolicy` is not a gate: an unrecognized literal coerces to absent, which
 * inherits, because the legacy product default is "Back works".
 */
function coerceVideoScenePolicy(scenario: Scenario): Scenario {
  let changed = false;
  const nodes = scenario.nodes.map((node) => {
    const rawVideo = node.data.video as Record<string, unknown> | undefined;
    const rawBack = (node.data as unknown as Record<string, unknown>).backPolicy;
    const hasRequirement = rawVideo !== undefined && rawVideo.requireWatch !== undefined;
    const requirementOk = hasRequirement && isWatchRequirement(rawVideo?.requireWatch);
    const backOk = rawBack === undefined || coerceBackPolicy(rawBack) !== undefined;
    if ((!hasRequirement || requirementOk) && backOk) return node;

    const data = { ...node.data };
    if (hasRequirement && !requirementOk) {
      data.video = { ...(node.data.video as NodeData['video'])!, requireWatch: { v: 1 } };
    }
    if (!backOk) delete data.backPolicy;
    changed = true;
    return { ...node, data };
  });
  return changed ? { ...scenario, nodes } : scenario;
}

/**
 * Migration step v1 → v2: adds startNodeId and converts choices → outputs.
 * (Pure structural upgrade — version stamping happens in migrateScenario.)
 */
function migrateV1toV2(scenarioIn: Scenario): Scenario {
  const migrated: Scenario = { ...scenarioIn };

  // Set startNodeId if not present
  if (!migrated.startNodeId) {
    const startNode = migrated.nodes.find((n) => n.type === 'start');
    if (startNode) {
      migrated.startNodeId = startNode.id;
    } else if (migrated.nodes.length > 0) {
      migrated.startNodeId = migrated.nodes[0].id;
    }
  }

  // Migrate nodes: convert choices → outputs, then DROP the legacy `choices`
  // field. Post-v2, `outputs` is the SOLE source of truth (getNodeOutputs reads
  // `choices` only when `outputs` is absent). A retained `choices` array is dead
  // weight that resurrects as zombie clickable buttons the moment `outputs` is
  // emptied (P11), and duplicating it alongside `outputs` needlessly inflates the
  // stored bytes — so v1→v2 sheds it here.
  migrated.nodes = migrated.nodes.map((node) => {
    const { choices, ...restData } = node.data;

    // Already has real outputs → keep them; just shed the legacy field.
    if (node.data.outputs && node.data.outputs.length > 0) {
      return choices ? { ...node, data: restData } : node;
    }

    // Convert choices → outputs (v1's source of truth), then shed choices.
    if (choices && choices.length > 0) {
      const outputs: Output[] = choices.map((choice, index) => ({
        id: choice.id,
        type: 'button' as const,
        label: choice.label,
        order: index,
      }));
      return { ...node, data: { ...restData, outputs } };
    }

    // No outputs and no choices (or an empty `outputs: []`) → leave as-is,
    // dropping only a stray empty `choices` if one is present.
    return choices ? { ...node, data: restData } : node;
  });

  return migrated;
}

/** Scenario 2.x → 3.0: move both media modes onto one normalized presentation contract. */
function migrateV2toV3(scenarioIn: Scenario): Scenario {
  let changed = false;
  const nodes = scenarioIn.nodes.map((node) => {
    if (!Array.isArray(node.data.outputs)) return node;
    let nodeChanged = false;
    const outputs = node.data.outputs.map((output) => {
      const rawPresentations = output.presentations as Record<string, unknown> | undefined;
      const rawMetadata = output.metadata as Record<string, unknown> | undefined;
      const hasLegacyImage = rawPresentations?.image !== undefined;
      const hasLegacyVideo =
        !!rawMetadata && Object.prototype.hasOwnProperty.call(rawMetadata, 'region');
      if (!hasLegacyImage && !hasLegacyVideo) return output;

      const presentations: Record<string, unknown> = { ...(rawPresentations ?? {}) };
      if (hasLegacyImage) {
        const image = migrateLegacyImagePresentation(rawPresentations?.image);
        if (image) presentations.image = image;
        else delete presentations.image;
      }
      if (hasLegacyVideo) {
        const video =
          (output.type ?? 'button') === 'area'
            ? migrateLegacyVideoRegion(rawMetadata?.region)
            : null;
        if (video) presentations.video = video;
      }

      let metadata: Record<string, unknown> | undefined = rawMetadata
        ? { ...rawMetadata }
        : undefined;
      if (metadata) {
        delete metadata.region;
        if (Object.keys(metadata).length === 0) metadata = undefined;
      }

      nodeChanged = true;
      return {
        ...output,
        presentations: Object.keys(presentations).length
          ? (presentations as Output['presentations'])
          : undefined,
        metadata,
      };
    });
    if (!nodeChanged) return node;
    changed = true;
    return { ...node, data: { ...node.data, outputs } };
  });
  return changed ? { ...scenarioIn, nodes } : scenarioIn;
}

/**
 * Versioned migration ladder: MIGRATIONS[n] upgrades a major-n scenario to
 * major n+1. When the schema takes its next breaking change, bump
 * CURRENT_SCHEMA_MAJOR (validateScenario.ts) + SCHEMA_VERSION and add a rung
 * here — migrateScenario walks every rung from the file's major up to current.
 */
const MIGRATIONS: Record<number, (s: Scenario) => Scenario> = {
  1: migrateV1toV2,
  2: migrateV2toV3,
};

export function upgradeScenarioToCurrent(scenarioIn: Scenario): CurrentScenario {
  let scenario = coerceVideoScenePolicy(
    coercePresentationData(coerceThemeSetting(coerceSceneModes(scenarioIn)))
  );

  // Absent/unparseable version = legacy (pre-versioning) → start at major 1.
  let major = parseSchemaMajor(scenario.version) ?? 1;
  if (major > CURRENT_SCHEMA_MAJOR) {
    throw new Error(
      `Scenario major ${major} is newer than supported major ${CURRENT_SCHEMA_MAJOR}.`
    );
  }

  // Climb the ladder one major at a time. A missing rung is a hard refusal: stamping
  // a lower-major shape as current would create a mixed-version artifact.
  while (major < CURRENT_SCHEMA_MAJOR) {
    const step = MIGRATIONS[major];
    if (!step) throw new Error(`No Scenario migration is available from major ${major}.`);
    scenario = step(scenario);
    major += 1;
  }

  if (scenario.version !== SCHEMA_VERSION) scenario = { ...scenario, version: SCHEMA_VERSION };
  return scenario as CurrentScenario;
}

/**
 * Canonical writer boundary: accept a valid legacy receipt, migrate it, then
 * require the resulting Scenario 3 shape before any bytes leave the app.
 */
export function prepareScenarioForEmission(scenario: Scenario): CurrentScenario {
  const receipt = validateScenario(scenario);
  if (!receipt.ok) {
    throw new Error(`Scenario receipt is invalid: ${receipt.errors.join('; ')}`);
  }
  const canonical = upgradeScenarioToCurrent(scenario);
  const current = validateScenario(canonical);
  if (!current.ok) {
    throw new Error(`Migrated Scenario is invalid: ${current.errors.join('; ')}`);
  }
  return canonical;
}

const migrateScenario = upgradeScenarioToCurrent;

/**
 * Export a scenario as a .cynario file
 */
export function exportScenario(scenario: Scenario): string {
  const file: CynarioFile = {
    cynario: SCHEMA_VERSION,
    exported: new Date().toISOString(),
    scenario: prepareScenarioForEmission(scenario),
  };
  return JSON.stringify(file, null, 2);
}

// ============================================
// Import safety gate (untrusted scenarios)
// ============================================

/** One row in the gate's plain-language check ledger. */
export interface ImportCheck {
  /** Stable key so the UI can attach an icon/copy. */
  key: 'shape' | 'size' | 'allowlist' | 'reserved' | 'depth';
  status: 'pass' | 'fail' | 'skip';
  /** Short machine-flavored capsule shown on the right of the row. */
  cap?: string;
}

/** A summary of what a (passed) scenario contains, for the "What's inside" panel. */
export interface ImportSummary {
  title: string;
  description?: string;
  nodes: number;
  edges: number;
  outcomes: number;
  variables: number;
  gatedChoices: number;
  contentTypes: string[];
  estimatedMinutes: number;
}

/** A narrow internal override for app-owned bundled content. Ordinary imports
 * always receive a fresh id; callers must never pass an id sourced from the
 * untrusted payload itself. */
export interface InspectImportOptions {
  /** Include file reads and bundle unpacking, but never time a user's confirmation. */
  file?: { started: number; bytes: number };
  appOwnedScenarioId?: string;
}

/** Result of inspecting an untrusted import — never throws, never loads. */
export type ImportInspection =
  | {
      ok: true;
      /** Sanitized, ready-to-save scenario (safe id, fresh modified date). */
      scenario: Scenario;
      summary: ImportSummary;
      checks: ImportCheck[];
      /** Where it came from, for provenance copy. */
      source: string;
    }
  | {
      ok: false;
      /** Plain-language verdict title (no AST jargon). */
      verdictTitle: string;
      /** Plain-language explanation of why we refused. */
      verdictBody: string;
      /** The raw first error, shown in a monospace detail strip. */
      detail: string;
      checks: ImportCheck[];
      source: string;
    };

/**
 * Map a raw validateScenario() error string to its check-ledger key + a calm,
 * trainer-readable verdict. The validator emits strings like
 * "node[0].logic.onEnter[1]: operator not allowed: eval" or "... AST too deep (> 64)".
 */
function classifyError(err: string): {
  key: ImportCheck['key'];
  title: string;
  body: string;
} {
  if (err.startsWith('facilitation support document content too large')) {
    return {
      key: 'size',
      title: 'Support documents exceed their shared limit',
      body: `All support document bodies together can use up to ${FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH.toLocaleString()} characters. The file was refused without loading or shortening any document.`,
    };
  }
  if (/too many nodes|too many edges|too large/i.test(err)) {
    return {
      key: 'size',
      title: 'This scenario is larger than we allow',
      body: 'A scenario has to stay within size limits so it always loads and runs quickly. This file goes past those limits, so it was refused rather than partly trusted.',
    };
  }
  if (/too deep/i.test(err)) {
    return {
      key: 'depth',
      title: 'Its rules go deeper than we allow',
      body: `Scenario rules are a small, fixed set of checks: never a program. To keep them quick and safe, a rule can only nest so far. One rule in this file nests past the ${MAX_DEPTH}-level limit, so the whole file is refused rather than partly trusted.`,
    };
  }
  if (/operator not allowed/i.test(err)) {
    return {
      key: 'allowlist',
      title: 'It uses a rule we don’t allow',
      body: 'Scenario rules can only use a short, fixed menu: compare, count, and branch. This file asks for something outside that menu, which could mean code, so the whole file is refused.',
    };
  }
  if (/single-key operation|must be/i.test(err)) {
    return {
      key: 'allowlist',
      title: 'A rule isn’t shaped the way a rule should be',
      body: 'Every rule has to be a single, known operation. One rule in this file is malformed, so the file is refused rather than partly trusted.',
    };
  }
  // Computed-id namespace errors (invalid identifier / reserved "_" prefix /
  // forbidden proto key / duplicate) — the validator emits them all as
  // `computed[i].id ...`.
  if (/computed\[\d+\]\.id/i.test(err)) {
    return {
      key: 'reserved',
      title: 'It uses a name we reserve',
      body: 'Variables in a scenario have to use plain, unique names: reserved and internal names are off limits. One name in this file breaks that, so the whole file is refused rather than partly trusted.',
    };
  }
  // Anything else (bad structure) is a shape problem.
  return {
    key: 'shape',
    title: 'This file isn’t shaped like a scenario',
    body: 'The file is missing parts a scenario needs, or has parts that don’t belong. Nothing from it was loaded.',
  };
}

/**
 * Pre-parse cap on the RAW import text, enforced BEFORE JSON.parse. The real
 * byte cap (MAX_SCENARIO_BYTES) is measured inside validateScenario on the
 * compact re-serialized scenario — which only runs after a full parse, so
 * without this a hostile 200MB string would be parsed (and re-stringified)
 * before any limit fired. Derived from MAX_SCENARIO_BYTES with headroom for
 * what a legitimately-under-cap file adds on disk: the `.cynario` envelope
 * plus exportScenario's 2-space pretty-printing (whitespace inflates the
 * compact form). 4× compact comfortably covers both while still refusing
 * megapayloads for the cost of a length check.
 */
export const MAX_IMPORT_TEXT_LENGTH = MAX_SCENARIO_BYTES * 4;

const PASS_LEDGER: { key: ImportCheck['key']; cap: string }[] = [
  { key: 'shape', cap: 'valid layout' },
  { key: 'size', cap: 'within limits' },
  { key: 'allowlist', cap: 'all on list' },
  { key: 'reserved', cap: 'clean' },
  { key: 'depth', cap: `≤ ${MAX_DEPTH} deep` },
];

/** Build the "What's inside" summary for a passed scenario. */
function summarize(scenario: Scenario): ImportSummary {
  const nodes = scenario.nodes ?? [];
  const edges = scenario.edges ?? [];

  // Terminal nodes (no outputs) read as "outcomes/endings".
  const outcomes = nodes.filter((n) => {
    const outs = n.data?.outputs ?? [];
    const legacy = n.data?.choices ?? [];
    return outs.length === 0 && legacy.length === 0;
  }).length;

  const variables = (scenario.variables?.length ?? 0) + (scenario.computed?.length ?? 0);

  // Edges that carry visibility logic are "gated choices".
  const gatedChoices = edges.filter((e) => e.data?.logic?.visibility).length;

  const contentTypes = new Set<string>();
  for (const n of nodes) {
    const ct = n.data?.contentType ?? 'markdown';
    contentTypes.add(
      ct === 'markdown'
        ? 'Markdown'
        : ct === 'mdx'
          ? 'MDX'
          : ct === 'html'
            ? 'HTML'
            : ct === 'slides'
              ? 'Slides'
              : ct
    );
  }

  // Rough read-time estimate: ~25s per node of content + 5s per branch decision.
  const estimatedMinutes = Math.max(1, Math.round((nodes.length * 25 + edges.length * 5) / 60));

  return {
    title: scenario.meta?.title || 'Untitled scenario',
    description: scenario.meta?.description,
    nodes: nodes.length,
    edges: edges.length,
    outcomes,
    variables,
    gatedChoices,
    contentTypes: [...contentTypes],
    estimatedMinutes,
  };
}

/**
 * Inspect untrusted import content WITHOUT loading it. Accepts either a wrapped
 * `.cynario` file or a bare scenario object (pasted JSON). Returns a structured
 * pass/fail inspection the import gate renders — it never throws and never saves.
 * The caller decides whether to commit the (sanitized) scenario.
 */
export function inspectImport(
  content: string,
  source = 'opened from file',
  options: InspectImportOptions = {}
): ImportInspection {
  const started = options.file?.started ?? performance.now();
  const result = inspectContent(content, source, options);
  const elapsed = performance.now() - started;
  const slow = elapsed >= 1000;
  if (siteHooks && (!result.ok || slow)) {
    // Never encode an oversized rejected paste just to measure it.
    const bytes =
      options.file?.bytes ??
      (content.length <= MAX_IMPORT_TEXT_LENGTH ? new Blob([content]).size : NaN);
    if (!result.ok) siteHooks.importFailed(bytes, 'invalid');
    if (slow) siteHooks.slowImport(elapsed, bytes, result.ok ? result.scenario.nodes.length : NaN);
  }
  return result;
}

function inspectContent(
  content: string,
  source: string,
  options: InspectImportOptions
): ImportInspection {
  const failedShape = (detail: string): ImportInspection => ({
    ok: false,
    verdictTitle: 'This file isn’t shaped like a scenario',
    verdictBody:
      'The file couldn’t be read as a scenario at all. Nothing from it was loaded, run, or added to your library.',
    detail,
    checks: [{ key: 'shape', status: 'fail' }],
    source,
  });

  const appOwnedScenarioId = options.appOwnedScenarioId;
  if (
    appOwnedScenarioId !== undefined &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      appOwnedScenarioId
    )
  ) {
    return failedShape('The app-owned target scenario id is not a valid UUID v4.');
  }

  // Ledger + verdict for a validateScenario refusal, derived from the ACTUAL
  // accumulated errors rather than an assumed check order: every key that
  // produced an error fails, and the rest genuinely ran clean (the validator
  // accumulates through all layers) so they pass — unless the validator
  // early-returned (non-object / future-major version gate), where the later
  // layers really did not run.
  const failedValidation = (errors: string[], detailPrefix = ''): ImportInspection => {
    const firstErr = errors[0] ?? 'unknown validation error';
    const { title, body } = classifyError(firstErr);
    const failKeys = new Set(errors.map((e) => classifyError(e).key));
    const earlyReturn =
      errors.length === 1 && /is not an object|newer than this app supports/.test(firstErr);
    const checks: ImportCheck[] = PASS_LEDGER.map((p) => {
      if (failKeys.has(p.key)) return { key: p.key, status: 'fail' as const, cap: 'refused' };
      if (earlyReturn) return { key: p.key, status: 'skip' as const, cap: 'not run' };
      return { key: p.key, status: 'pass' as const, cap: p.cap };
    });
    return {
      ok: false,
      verdictTitle: title,
      verdictBody: body,
      detail: detailPrefix + firstErr,
      checks,
      source,
    };
  };

  // 0, pre-parse size cap — refuse an over-long raw payload before paying
  // for JSON.parse (the compact byte cap inside validateScenario runs later).
  if (content.length > MAX_IMPORT_TEXT_LENGTH) {
    return {
      ok: false,
      verdictTitle: 'This scenario is larger than we allow',
      verdictBody:
        'The file is far past the size a scenario can be, so it was refused before being read any further.',
      detail: `file too large (${content.length} > ${MAX_IMPORT_TEXT_LENGTH} chars)`,
      checks: PASS_LEDGER.map((p) =>
        p.key === 'size'
          ? { key: p.key, status: 'fail' as const, cap: 'refused' }
          : { key: p.key, status: 'skip' as const, cap: 'not run' }
      ),
      source,
    };
  }

  // 1, parse
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return failedShape('Could not read the file. It is not valid JSON.');
  }

  // 2, unwrap (.cynario wrapper or bare scenario)
  const obj = parsed as Record<string, unknown>;
  const raw = (obj?.scenario as Scenario) ?? (obj as unknown as Scenario);

  // 3, structural shape
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) {
    return failedShape('Missing the basic scenario structure (nodes and connections).');
  }

  // 4, the real security gate — allow-list + caps
  const valid = validateScenario(raw);
  if (!valid.ok) return failedValidation(valid.errors);

  // 5, passed — sanitize into a ready-to-save scenario (new id, fresh dates).
  // The ladder walks node.data, which the validator only optional-chains — a
  // node like {id:'n'} passes step 4 but throws here, so migration failures
  // refuse the file instead of breaking the "never throws" contract.
  const now = new Date().toISOString();
  let scenario: Scenario;
  try {
    scenario = migrateScenario({
      ...raw,
      id: appOwnedScenarioId ?? uuidv4(),
      meta: {
        ...raw.meta,
        modified: now,
      },
    });
  } catch {
    return failedShape('The scenario could not be upgraded to the current format.');
  }

  // 6, revalidate AFTER migration (fail closed). The ladder can change what
  // was checked — v1→v2 rewrites each `choice` into a slightly larger `output`
  // (adding `type`/`order`), so a choice-dense file validated just under the
  // byte cap can still GROW past it — and any future rung could do worse. What
  // we hand back to be saved must pass the same gate as what arrived; if the
  // migrated output no longer validates, refuse it whole.
  const revalid = validateScenario(scenario);
  if (!revalid.ok) return failedValidation(revalid.errors, 'after migration: ');

  const checks: ImportCheck[] = PASS_LEDGER.map((p) => ({
    key: p.key,
    status: 'pass' as const,
    cap: p.cap,
  }));

  return {
    ok: true,
    scenario,
    summary: summarize(scenario),
    checks,
    source,
  };
}

// Re-export caps so the gate UI can show the exact numbers it enforces.
export { MAX_DEPTH, MAX_LOGIC_NODES };

/**
 * Duplicate a saved scenario: deep clone with a new id, "(copy)" title, and a
 * fresh created/modified timestamp. Persists it and returns the new scenario.
 */
export function duplicateScenario(scenario: Scenario): Scenario {
  const now = new Date().toISOString();
  const clone: Scenario = {
    ...structuredClone(scenario),
    id: uuidv4(),
    meta: {
      ...scenario.meta,
      title: `${scenario.meta.title} (copy)`,
      created: now,
      modified: now,
    },
  };
  const saved = saveScenario(clone);
  if (!saved.persisted) {
    deleteScenario(saved.scenario.id);
    throw new Error('Could not save the duplicate.');
  }

  // Marketplace lineage describes product origin/fork behavior only. Protected
  // provenance remains a separate handling classification with its own sidecar.
  try {
    if (getScenarioOrigin(scenario.id)) {
      if (!copyScenarioOriginAsFork(scenario.id, saved.scenario.id)) {
        throw new Error('Could not preserve Marketplace fork lineage on the duplicate.');
      }
    }
    if (!copyScenarioImportRevision(scenario.id, saved.scenario.id)) {
      throw new Error('Could not preserve Marketplace revision lineage on the duplicate.');
    }
    if (getScenarioProvenance(scenario.id)) {
      if (!copyScenarioProvenance(scenario.id, saved.scenario.id)) {
        throw new Error('Could not preserve protected-source provenance on the duplicate.');
      }
    }
  } catch (error) {
    deleteScenario(saved.scenario.id);
    throw error;
  }
  return saved.scenario;
}

/**
 * Download scenario as a `.cynario` file — or, when it references uploaded
 * media (video-upload v3), a `.cynario.zip` BUNDLE that packs the scenario
 * alongside the assets it needs so the file travels as one unit. A scenario
 * with no stored-asset refs takes the exact same path as before this slice
 * (plain JSON, same filename, same bytes) — bundling is opt-in by content, not
 * a blanket format change. Async only because building a bundle reads asset
 * bytes from IndexedDB; a plain export still resolves on the same tick modulo
 * the promise wrapper.
 */
export interface DownloadScenarioOptions {
  /** Fresh user disclosure was shown for a protected-source plaintext export. */
  allowProtectedDisclosure?: boolean;
  /** This sequential selection already accepted its aggregate size warning, not omissions. */
  largeSizeAcknowledged?: boolean;
}

export class ProtectedScenarioDisclosureError extends Error {
  constructor() {
    super('Protected-source scenarios require fresh disclosure before plaintext export.');
    this.name = 'ProtectedScenarioDisclosureError';
  }
}

export async function downloadScenario(
  scenario: Scenario,
  options: DownloadScenarioOptions = {}
): Promise<'downloaded' | 'cancelled'> {
  if (getScenarioProvenance(scenario.id) && !options.allowProtectedDisclosure) {
    throw new ProtectedScenarioDisclosureError();
  }
  const release = acquireTransfer();
  if (!release) return 'cancelled';
  try {
    const normalized = coerceSceneModes(JSON.parse(JSON.stringify(scenario)) as Scenario);
    const content = exportScenario(normalized);
    const result = await prepareConsentedBundle(normalized, content, options.largeSizeAcknowledged);
    if (result.outcome === 'cancelled') return 'cancelled';
    const bundle = result.bundle;
    const blob = bundle ?? new Blob([content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    try {
      const base = normalized.meta.title.replace(/[^a-z0-9]/gi, '-').toLowerCase();
      a.href = url;
      a.download = bundle ? `${base}.cynario.zip` : `${base}.cynario`;
      document.body.appendChild(a);
      a.click();
      siteHooks?.exportCompleted(bundle ? 'zip' : 'json', blob.size);
      return 'downloaded';
    } finally {
      a.remove();
      URL.revokeObjectURL(url);
    }
  } finally {
    release();
  }
}
