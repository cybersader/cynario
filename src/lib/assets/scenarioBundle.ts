/**
 * `.cynario.zip` bundle — export/import of a scenario TOGETHER WITH the
 * uploaded media it references (video-upload v3, see the roadmap row "VIDEO
 * UPLOADS … v3 zip bundle").
 *
 * WHY: a scenario that uses an uploaded video/image references it as
 * `asset:sha256-…` (see ./assetRef) — bytes that live only in THIS browser's
 * IndexedDB (./assetStore). Exporting the scenario JSON alone strands the ref:
 * the file travels, the video doesn't. This module packs both into one zip so
 * the whole thing moves as a unit; a scenario with NO stored-asset refs never
 * touches this file at all (storage.ts keeps producing plain `.cynario` JSON,
 * byte-identical to before this slice existed).
 *
 * FORMAT (deliberately small — fflate is the only new dependency):
 *   - `scenario.json`   — the EXACT text `exportScenario()` would have written.
 *     A legacy `.cynario` reader that ever learns to open a zip could just pull
 *     this one member and get the file it always expected.
 *   - `assets/<hash>`   — raw asset bytes, one member per referenced hash, at
 *     EXACTLY the path the design calls for (no extension — the hash IS the
 *     name, matching the content-addressed model).
 *   - `manifest.json`   — `{ assets: { <hash>: { type, size } } }`. The only
 *     thing a bare `assets/<hash>` member can't carry is its MIME type, and
 *     `putAsset` (the trust-boundary sink) refuses an asset with an empty/
 *     unlisted type — so the manifest is the minimal metadata needed to
 *     reconstruct a re-importable Blob. Never authoritative for size/hash;
 *     those are re-derived on import (see commitBundleAssets).
 *
 * TRUST BOUNDARY: everything under `unpackScenarioBundle` operates on an
 * UNTRUSTED file (opened / dragged in). It never writes to IndexedDB itself —
 * it only returns raw bytes + claimed metadata. `commitBundleAssets` is the
 * sink that actually persists bytes, and it does so ONLY through `putAsset`,
 * which re-hashes, re-checks MIME + size, and is the SAME sink every other
 * asset write goes through (no bundle-only shortcut). A byte-corrupt or
 * mismatched-hash member is dropped, not stored under a wrong key — the
 * scenario still imports (through the unchanged inspectImport gate on
 * `scenario.json`), the affected media just degrades to the existing
 * poster/button fail-safe at playback (regionRendersAsHotspot).
 *
 * The scenario.json member is the ONLY thing that reaches inspectImport — the
 * validation gate itself is completely untouched by this file.
 */

import { zipSync, unzipSync, type UnzipFileInfo, type Zippable } from 'fflate';
import type { Scenario } from '@/types/scenario';
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_VIDEO_MAX_BYTES,
  parseAssetRef,
  checkMimeAllowed,
} from './assetRef';
import { getAsset, putAsset, listAssets } from './assetStore';
import {
  MAX_PASSIVE_RASTER_BYTES,
  PASSIVE_RASTER_MIME_TYPES,
  validatePassiveRasterBlob,
  type DecodedRasterDimensions,
} from './passiveRaster';

const SCENARIO_ENTRY = 'scenario.json';
const MANIFEST_ENTRY = 'manifest.json';
const ASSET_DIR = 'assets/';

/**
 * Hard resource limits for UNTRUSTED bundle imports. Kept public so a file
 * picker can refuse an oversized File before calling arrayBuffer(); this
 * function still checks the materialized Uint8Array itself and never trusts a
 * caller-side check.
 */
export const ASSET_BUNDLE_IMPORT_LIMITS = Object.freeze({
  // Finite archive headroom for one maximum-size video plus metadata.
  compressedBytes: 384 * 1024 * 1024,
  members: 512,
  pathChars: 160,
  segmentChars: 96,
  scenarioBytes: 16 * 1024 * 1024,
  manifestBytes: 2 * 1024 * 1024,
  // MIME is not known during ZIP preflight, so this bounds all asset members.
  // Final media-specific acceptance is enforced again by commitBundleAssets.
  assetBytes: DEFAULT_VIDEO_MAX_BYTES,
  entryBytes: DEFAULT_MAX_BYTES,
  expandedBytes: 352 * 1024 * 1024,
  compressionRatio: 200,
});

/** Bare 64-char lowercase-hex SHA-256, matching the asset-ref hash shape. */
const HASH_RE = /^[0-9a-f]{64}$/;

/**
 * Above this estimated size, the export affordance warns before downloading
 * (mirrors ExportBundleSheet's "Heads up — this is large" tone/threshold
 * tier — see BUNDLE_WARN_CHARS in ./sourceBundle). Non-blocking: there is no
 * hard cap here the way a marketplace-source-file import has one, because a
 * `.cynario.zip` bundle isn't parsed against a receiving text-size gate — it's
 * just a browser download the user may want a heads-up before starting.
 */
export const ASSET_BUNDLE_WARN_BYTES = 25 * 1024 * 1024;

// ============================================
// Scanning — which asset hashes a scenario references
// ============================================

export interface ScenarioAssetDependency {
  hash: string;
  /** Scenario id for scenario-scoped fields; Scene id for node-scoped fields. */
  nodeId: string;
  field: 'meta.cover.image' | 'video.src' | 'video.poster' | 'image.src';
}

/** Every concrete Scenario/Scene field that depends on a stored content-addressed asset. */
export function scenarioAssetDependencies(scenario: Scenario): ScenarioAssetDependency[] {
  const dependencies: ScenarioAssetDependency[] = [];
  const cover = parseAssetRef(scenario.meta?.cover?.image);
  if (cover) {
    dependencies.push({ hash: cover.hash, nodeId: scenario.id, field: 'meta.cover.image' });
  }
  for (const node of scenario.nodes ?? []) {
    const image = node.data?.image as { src?: unknown } | undefined;
    const imageSrc = parseAssetRef(image?.src);
    if (imageSrc) dependencies.push({ hash: imageSrc.hash, nodeId: node.id, field: 'image.src' });

    const video = node.data?.video as { src?: unknown; poster?: unknown } | undefined;
    if (!video) continue;
    const src = parseAssetRef(video.src);
    if (src) dependencies.push({ hash: src.hash, nodeId: node.id, field: 'video.src' });
    const poster = parseAssetRef(video.poster);
    if (poster) dependencies.push({ hash: poster.hash, nodeId: node.id, field: 'video.poster' });
  }
  return dependencies;
}

/**
 * Every unique stored-asset hash a scenario's Scenes reference. Pure +
 * read-only: no IndexedDB, no ZIP.
 */
export function scenarioAssetHashes(scenario: Scenario): string[] {
  return [...new Set(scenarioAssetDependencies(scenario).map((dependency) => dependency.hash))];
}

/** True iff the scenario references at least one stored asset (needs a bundle). */
export function scenarioNeedsBundle(scenario: Scenario): boolean {
  return scenarioAssetHashes(scenario).length > 0;
}

// ============================================
// Sniffing — legacy JSON vs zip bundle, by magic bytes
// ============================================

export type BundleSniff = 'json' | 'zip' | 'unknown';

/**
 * Sniff the raw bytes of an opened/dropped file: `{` (optionally after
 * whitespace) is the legacy `.cynario`/bare-JSON shape — UNCHANGED path, read
 * as text and handed to inspectImport exactly as before this slice. `PK`
 * (the zip local-file-header magic) is a `.cynario.zip` bundle. Anything else
 * is `unknown` (the caller should refuse it before doing any parse work).
 */
export function sniffBundleKind(bytes: Uint8Array): BundleSniff {
  let i = 0;
  while (
    i < bytes.length &&
    (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)
  ) {
    i++;
  }
  if (i >= bytes.length) return 'unknown';
  if (bytes[i] === 0x7b) return 'json'; // '{'
  if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b) return 'zip'; // 'PK'
  return 'unknown';
}

// ============================================
// Build (export)
// ============================================

/** Cheap size estimate (bytes) for the export-size warning, before zipping. */
export async function estimateBundleBytes(
  scenario: Scenario,
  scenarioJsonText: string
): Promise<number> {
  const hashes = new Set(scenarioAssetHashes(scenario));
  if (hashes.size === 0) return new TextEncoder().encode(scenarioJsonText).length;
  const all = await listAssets();
  let total = new TextEncoder().encode(scenarioJsonText).length;
  for (const a of all) {
    if (hashes.has(a.hash)) total += a.size;
  }
  return total;
}

export interface MediaOmission {
  readonly hash: string;
  readonly references: readonly string[];
}

/** Opaque handle: media bytes and JSON stay private and cannot change after consent. */
export interface PreparedScenarioBundle {
  readonly omissions: readonly MediaOmission[];
  readonly estimatedBytes: number;
}
interface BundleSnapshot {
  files: Zippable;
  hasReferences: boolean;
}
const snapshots = new WeakMap<PreparedScenarioBundle, BundleSnapshot>();
const rescueSnapshots = new WeakMap<object, PreparedScenarioBundle>();
declare const rescueBrand: unique symbol;
export interface IncompleteMediaAuthorization {
  readonly [rescueBrand]: true;
}

export class IncompleteScenarioMediaError extends Error {
  constructor(public readonly omissions: readonly MediaOmission[]) {
    super('Referenced media is unavailable on this device. Explicit export consent is required.');
    this.name = 'IncompleteScenarioMediaError';
  }
}

/** Read verified media once, before any consent or ZIP generation. */
export async function prepareScenarioBundle(
  scenario: Scenario,
  scenarioJsonText: string
): Promise<PreparedScenarioBundle> {
  // JSON cloning also accepts Svelte proxies, unlike structuredClone.
  const snapshot = JSON.parse(JSON.stringify(scenario)) as Scenario;
  const dependencies = scenarioAssetDependencies(snapshot);
  const hashes = [...new Set(dependencies.map((dependency) => dependency.hash))];
  const textBytes = new TextEncoder().encode(scenarioJsonText);
  const files: Zippable = { [SCENARIO_ENTRY]: [textBytes, { level: 6 }] };
  const manifest: Record<string, { type: string; size: number }> = {};
  const omissions: MediaOmission[] = [];
  let estimatedBytes = textBytes.length;
  for (const hash of hashes) {
    let bytes: Uint8Array<ArrayBuffer> | null = null;
    let type = '';
    try {
      const blob = await getAsset(hash);
      if (blob) {
        bytes = new Uint8Array(await blob.arrayBuffer());
        type = blob.type;
      }
    } catch {
      // Missing, corrupt, or unreadable are deliberately the same user-facing evidence.
    }
    if (!bytes) {
      const references = dependencies
        .filter((item) => item.hash === hash)
        .map((item) => {
          const scene = snapshot.nodes.find((node) => node.id === item.nodeId);
          const label =
            item.field === 'meta.cover.image'
              ? 'Scenario cover'
              : `Scene “${scene?.data.title || item.nodeId}”`;
          return `${label}: ${item.field}`;
        });
      omissions.push(Object.freeze({ hash, references: Object.freeze(references) }));
      continue;
    }
    files[`${ASSET_DIR}${hash}`] = [bytes, { level: 0 }];
    manifest[hash] = { type, size: bytes.length };
    estimatedBytes += bytes.length;
  }
  files[MANIFEST_ENTRY] = [
    new TextEncoder().encode(JSON.stringify({ assets: manifest })),
    { level: 6 },
  ];
  const prepared = Object.freeze({ omissions: Object.freeze(omissions), estimatedBytes });
  snapshots.set(prepared, { files, hasReferences: hashes.length > 0 });
  return prepared;
}

/** Explicit, non-transferable rescue permission for this prepared snapshot only. */
export function authorizeIncompleteMedia(
  prepared: PreparedScenarioBundle
): IncompleteMediaAuthorization {
  if (!snapshots.has(prepared)) throw new Error('Unknown export snapshot.');
  const authorization = Object.freeze({}) as IncompleteMediaAuthorization;
  rescueSnapshots.set(authorization, prepared);
  return authorization;
}

export function finalizeScenarioBundle(
  prepared: PreparedScenarioBundle,
  authorization?: IncompleteMediaAuthorization
): Blob | null {
  const snapshot = snapshots.get(prepared);
  if (!snapshot) throw new Error('Unknown export snapshot.');
  if (
    prepared.omissions.length &&
    (!authorization || rescueSnapshots.get(authorization) !== prepared)
  ) {
    throw new IncompleteScenarioMediaError(prepared.omissions);
  }
  if (!snapshot.hasReferences) return null;
  const zipped = zipSync(snapshot.files);
  return new Blob([zipped], { type: 'application/zip' });
}

/** Strict low-level API. Incomplete exports must use a prepared snapshot and explicit rescue. */
export async function buildScenarioBundle(
  scenario: Scenario,
  scenarioJsonText: string
): Promise<Blob | null> {
  return finalizeScenarioBundle(await prepareScenarioBundle(scenario, scenarioJsonText));
}

// ============================================
// Unpack (import) — pure, no IndexedDB writes
// ============================================

interface InspectedZipEntry extends UnzipFileInfo {
  materialize: boolean;
}

interface InspectedZip {
  entries: Map<string, InspectedZipEntry>;
  malformedAssetMembers: number;
}

class BundleRefusal extends Error {}

function entryExpandedLimit(name: string): number {
  if (name === SCENARIO_ENTRY) return ASSET_BUNDLE_IMPORT_LIMITS.scenarioBytes;
  if (name === MANIFEST_ENTRY) return ASSET_BUNDLE_IMPORT_LIMITS.manifestBytes;
  if (name.startsWith(ASSET_DIR)) return ASSET_BUNDLE_IMPORT_LIMITS.assetBytes;
  return ASSET_BUNDLE_IMPORT_LIMITS.entryBytes;
}

function assertSafeMemberPath(name: string): void {
  const limits = ASSET_BUNDLE_IMPORT_LIMITS;
  if (!name || name.length > limits.pathChars) {
    throw new BundleRefusal(
      `Bundle member path is empty or longer than ${limits.pathChars} characters.`
    );
  }
  if (/^[A-Za-z]:/.test(name) || name.startsWith('/') || name.includes('\\')) {
    throw new BundleRefusal('Bundle member path is absolute or uses an unsafe separator.');
  }
  for (const character of name) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 0x20 || codePoint === 0x7f) {
      throw new BundleRefusal('Bundle member path contains control characters.');
    }
  }

  const path = name.endsWith('/') ? name.slice(0, -1) : name;
  const segments = path.split('/');
  if (
    !path ||
    segments.some(
      (segment) =>
        !segment || segment === '.' || segment === '..' || segment.length > limits.segmentChars
    )
  ) {
    throw new BundleRefusal('Bundle member path contains traversal or an invalid path segment.');
  }
}

function inspectZipBeforeExtraction(bytes: Uint8Array): InspectedZip {
  const limits = ASSET_BUNDLE_IMPORT_LIMITS;
  const entries = new Map<string, InspectedZipEntry>();
  let expandedBytes = 0;
  let malformedAssetMembers = 0;

  // fflate's filter is invoked from the central directory before it allocates
  // an entry's expanded output. The first pass returns false for EVERY member,
  // so member count, paths, duplicates, declared sizes, aggregate expansion,
  // and ratios are all accepted before a second pass materializes anything.
  // Residual caveat: fflate necessarily decodes central-directory names and
  // parses each referenced local header during this pass. The compressed-input,
  // member-count, and path-length caps bound that metadata work; the caller's
  // Uint8Array itself has already been allocated before this API is entered.
  unzipSync(bytes, {
    filter(info) {
      if (entries.size >= limits.members) {
        throw new BundleRefusal(`Bundle has more than ${limits.members} members.`);
      }
      assertSafeMemberPath(info.name);
      if (entries.has(info.name)) {
        throw new BundleRefusal(`Bundle contains a duplicate member path: ${info.name}`);
      }
      if (info.compression !== 0 && info.compression !== 8) {
        throw new BundleRefusal(`Bundle member uses unsupported compression: ${info.name}`);
      }
      if (!Number.isSafeInteger(info.size) || !Number.isSafeInteger(info.originalSize)) {
        throw new BundleRefusal(`Bundle member has invalid size metadata: ${info.name}`);
      }
      if (info.compression === 0 && info.size !== info.originalSize) {
        throw new BundleRefusal(
          `Stored bundle member has inconsistent size metadata: ${info.name}`
        );
      }

      const entryLimit = entryExpandedLimit(info.name);
      if (info.originalSize > entryLimit) {
        throw new BundleRefusal(
          `Bundle member expands beyond its ${entryLimit}-byte limit: ${info.name}`
        );
      }
      expandedBytes += info.originalSize;
      if (expandedBytes > limits.expandedBytes) {
        throw new BundleRefusal(
          `Bundle expands beyond the ${limits.expandedBytes}-byte aggregate limit.`
        );
      }
      if (
        info.originalSize > 0 &&
        (info.size === 0 || info.originalSize / info.size > limits.compressionRatio)
      ) {
        throw new BundleRefusal(
          `Bundle member exceeds the ${limits.compressionRatio}:1 compression-ratio limit: ${info.name}`
        );
      }

      const canonicalAsset =
        info.name.startsWith(ASSET_DIR) && HASH_RE.test(info.name.slice(ASSET_DIR.length));
      if (info.name.startsWith(ASSET_DIR) && !canonicalAsset) malformedAssetMembers++;
      entries.set(info.name, {
        ...info,
        materialize: info.name === SCENARIO_ENTRY || info.name === MANIFEST_ENTRY || canonicalAsset,
      });
      return false;
    },
  });

  return { entries, malformedAssetMembers };
}

export interface UnpackedAsset {
  hash: string;
  type: string;
  bytes: Uint8Array;
}

export interface UnpackedBundle {
  /** The scenario.json member's text — feed this to inspectImport UNCHANGED. */
  scenarioText: string;
  /** Asset members with a recognized manifest entry and an allow-listed mime. */
  assets: UnpackedAsset[];
  /**
   * Asset members present in the zip that were excluded here (malformed name,
   * missing/invalid manifest mime, or a mime outside the store's allowlist) —
   * NOT the same as a commit-time hash-mismatch drop. Fold this into the
   * user-facing notice alongside `commitBundleAssets`' own dropped count (see
   * `describeDroppedAssets`) so nothing silently vanishes without a mention.
   */
  skipped: number;
}

export interface UnpackError {
  error: string;
}

/**
 * Unzip an untrusted `.cynario.zip` bundle into its scenario text + asset
 * bytes. Never throws — a corrupt/foreign zip, or one missing `scenario.json`,
 * comes back as `{ error }`. Does NOT touch IndexedDB and does NOT run
 * inspectImport — the caller runs the UNCHANGED gate on `scenarioText` itself.
 */
export function unpackScenarioBundle(bytes: Uint8Array): UnpackedBundle | UnpackError {
  const limits = ASSET_BUNDLE_IMPORT_LIMITS;
  if (bytes.length > limits.compressedBytes) {
    return {
      error: `This bundle is too large to inspect safely (max ${limits.compressedBytes} compressed bytes).`,
    };
  }

  let inspection: InspectedZip;
  let files: Record<string, Uint8Array>;
  try {
    inspection = inspectZipBeforeExtraction(bytes);
    // fflate allocates DEFLATE output from the central directory's declared
    // originalSize, now bounded above. A forged declaration that is too small
    // can at worst truncate/corrupt that member; scenarioText still goes through
    // inspectImport and asset bytes still go through putAsset/hash verification.
    files = unzipSync(bytes, {
      filter(info) {
        const inspected = inspection.entries.get(info.name);
        if (
          !inspected ||
          inspected.size !== info.size ||
          inspected.originalSize !== info.originalSize ||
          inspected.compression !== info.compression
        ) {
          throw new BundleRefusal('Bundle metadata changed while it was being read.');
        }
        return inspected.materialize;
      },
    });
  } catch (error) {
    if (error instanceof BundleRefusal) return { error: error.message };
    return { error: 'Could not read this as a bundle: the zip data looks corrupted.' };
  }

  for (const [name, data] of Object.entries(files)) {
    const inspected = inspection.entries.get(name);
    if (!inspected || data.length !== inspected.originalSize) {
      return { error: `Bundle member did not expand to its declared size: ${name}` };
    }
  }

  const scenarioBytes = files[SCENARIO_ENTRY];
  if (!scenarioBytes) {
    return { error: 'This bundle is missing its scenario.json: nothing to import.' };
  }

  let scenarioText: string;
  try {
    scenarioText = new TextDecoder('utf-8', { fatal: true }).decode(scenarioBytes);
  } catch {
    return { error: 'This bundle’s scenario.json is not readable text.' };
  }

  let manifest: Record<string, { type?: unknown }> = {};
  const manifestBytes = files[MANIFEST_ENTRY];
  if (manifestBytes) {
    try {
      const parsed = JSON.parse(new TextDecoder().decode(manifestBytes));
      if (
        parsed &&
        typeof parsed === 'object' &&
        parsed.assets &&
        typeof parsed.assets === 'object'
      ) {
        manifest = parsed.assets as Record<string, { type?: unknown }>;
      }
    } catch {
      manifest = {}; // a corrupt manifest just means no assets can be typed — degrade, don't fail
    }
  }

  const assets: UnpackedAsset[] = [];
  let skipped = inspection.malformedAssetMembers;
  for (const [name, data] of Object.entries(files)) {
    if (!name.startsWith(ASSET_DIR)) continue;
    const hash = name.slice(ASSET_DIR.length);
    const type = manifest[hash]?.type;
    if (typeof type !== 'string' || !type) {
      skipped++; // no mime info → can't safely restore
      continue;
    }
    // The manifest is UNTRUSTED (it travels inside the untrusted zip) — clamp its
    // claimed mime to the same allowlist putAsset enforces (image/ + video/)
    // HERE, at the unpack boundary, rather than relying solely on the later
    // commit step. A bogus type ("text/html", "application/x-msdownload", …)
    // never even becomes a candidate asset; it's dropped exactly like a
    // corrupt-hash asset (fail-closed, same "still imports, media degrades"
    // outcome as any other dropped asset).
    if (checkMimeAllowed(type)) {
      skipped++;
      continue;
    }
    assets.push({ hash, type, bytes: data });
  }

  return { scenarioText, assets, skipped };
}

export function isUnpackError(v: UnpackedBundle | UnpackError): v is UnpackError {
  return 'error' in v;
}

// ============================================
// Commit (import) — the ONLY place bundle bytes touch IndexedDB
// ============================================

export interface CommitBundleAssetsResult {
  written: number;
  /** Dropped at COMMIT time (recomputed hash didn't match the claimed name, or
   *  the store rejected the write) — distinct from `UnpackedBundle.skipped`,
   *  which is dropped earlier at unpack time. Combine both with
   *  `describeDroppedAssets` for the single notice shown to the user. */
  dropped: number;
}

/**
 * Write unpacked asset bytes through `putAsset` — the SAME trust-boundary sink
 * every other asset write uses (re-hashes, re-checks MIME + size). An asset
 * whose bytes don't hash to the name it was shipped under (corruption/tamper
 * in transit) is DROPPED, not stored under the wrong key — the ref the
 * scenario carries (`asset:sha256-<hash>`) would never have resolved to it
 * anyway. Never throws; always returns a summary the caller can show.
 */
export async function commitBundleAssets(
  assets: UnpackedAsset[],
  imageAssetHashes: ReadonlySet<string> = new Set(),
  options: {
    /** Test seam; production decodes through the browser's native Image element. */
    decodeImageDimensions?: (url: string, blob: Blob) => Promise<DecodedRasterDimensions | null>;
  } = {}
): Promise<CommitBundleAssetsResult> {
  let written = 0;
  let dropped = 0;
  for (const a of assets) {
    // .slice() copies into a fresh, plain ArrayBuffer-backed view — Blob's type
    // wants a concretely `ArrayBuffer`-backed view, and fflate's unzipSync
    // hands back a Uint8Array typed over the looser `ArrayBufferLike`.
    const blob = new Blob([a.bytes.slice()], { type: a.type });
    const isImageSceneAsset = imageAssetHashes.has(a.hash);
    if (
      isImageSceneAsset &&
      !(await validatePassiveRasterBlob(blob, {
        ...(options.decodeImageDimensions
          ? { decodeDimensions: options.decodeImageDimensions }
          : {}),
      }))
    ) {
      dropped++;
      continue;
    }
    const result = await putAsset(
      blob,
      isImageSceneAsset
        ? {
            allow: PASSIVE_RASTER_MIME_TYPES,
            maxBytes: MAX_PASSIVE_RASTER_BYTES,
          }
        : a.type.toLowerCase().startsWith('video/')
          ? { allow: ['video/'], maxBytes: DEFAULT_VIDEO_MAX_BYTES }
          : undefined
    );
    if ('error' in result || result.hash !== a.hash) {
      dropped++;
      continue;
    }
    written++;
  }
  return { written, dropped };
}

/**
 * Compose the single plain-language notice for however many media files ended
 * up dropped across BOTH stages (unpack-time `skipped` + commit-time
 * `dropped`) — one readable line, never a throw, empty array when nothing was
 * dropped.
 */
export function describeDroppedAssets(totalDropped: number): string[] {
  if (totalDropped <= 0) return [];
  return [
    `${totalDropped} media file${totalDropped === 1 ? '' : 's'} in this bundle couldn't be verified ` +
      `and ${totalDropped === 1 ? 'was' : 'were'} skipped. The scenario still imports: affected ` +
      `video/images will show a placeholder until re-uploaded.`,
  ];
}
