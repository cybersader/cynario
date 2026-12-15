/**
 * Scenario import gate. Scenarios arrive untrusted (P2P / file / pasted JSON),
 * so before we accept one we (a) cap structural size and (b) walk every
 * embedded logic AST through the allow-list/limits validator. Hard-fail on
 * anything the evaluator couldn't safely run.
 *
 * This is the single extensible validation seam (dev-plan Phase 0.3 / 4.4).
 */
import { validateAst } from './logic/evaluate';
import type { Action, LogicNode } from './logic/types';
import { FORBIDDEN_KEYS, RESERVED_PREFIX } from './logic/types';
import { parseAssetRef } from './assets/assetRef';
import { validateStateId } from './logic/identifiers';
import { endingStatusProblem, isEndingStatusId, MAX_ENDING_STATUSES } from './endingStatuses';
import { spatialGeometryProblem } from './spatial/spatialGeometry';
import { presentationByModeProblem } from './presentation/presentationSettings';
import { coerceBackPolicy, watchRequirementProblem } from './video/watchCoverage';
import { coerceVideoSrc } from './video/videoScene';
import { contentVersionProblem } from './scenarioContentVersion';
import {
  AI_GUIDANCE_MAX_LENGTH,
  FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH,
  FACILITATION_SUPPORT_DOCUMENT_MAX_COUNT,
  PERSPECTIVE_CONTEXT_MAX_LENGTH,
  PRESENTER_NOTES_MAX_LENGTH,
  facilitationSupportDocumentAggregateLength,
  facilitationSupportDocumentProblem,
  isFacilitationRuntimeSharingDefault,
  unicodeCodePointLength,
  type FacilitationSupportDocument,
} from '@/types/scenario';

/**
 * The action `type` discriminants the runtime knows (mirror of the `Action`
 * union in logic/types.ts). The gate certifies this ENVELOPE — an unknown
 * `type` reaches `applyActions` and matches no case (silent no-op today), but a
 * malformed one still travels with a malformed `var`; asserting both fails
 * closed at the boundary (P4). Keep in sync with the union.
 */
const ACTION_TYPES = new Set<string>([
  'set',
  'inc',
  'dec',
  'toggle',
  'setFlag',
  'clearFlag',
  'add',
  'remove',
  'clamp',
  'capture',
  'roll',
]);

/** The record-once action types (their VALUE is stamped once into the log). */
const RECORD_ONCE_TYPES = new Set<string>(['roll', 'capture']);

/**
 * The record keys (`id ?? var`) of the record-once (`roll`/`capture`) actions
 * in a list. Mirrors the key `evaluate.applyActions` stamps into the step's
 * record map, so a collision here is a real replay collision.
 */
function recordKeys(actions: unknown): string[] {
  if (!Array.isArray(actions)) return [];
  const out: string[] = [];
  for (const a of actions) {
    if (!a || typeof a !== 'object') continue;
    const rec = a as Record<string, unknown>;
    if (typeof rec.type !== 'string' || !RECORD_ONCE_TYPES.has(rec.type)) continue;
    const key =
      typeof rec.id === 'string' && rec.id.length > 0
        ? rec.id
        : typeof rec.var === 'string' && rec.var.length > 0
          ? rec.var
          : null;
    if (key !== null) out.push(key);
  }
  return out;
}

/** The set of keys that appear more than once (order-stable). */
function duplicateKeys(keys: string[]): string[] {
  const seen = new Set<string>();
  const dups = new Set<string>();
  for (const k of keys) {
    if (seen.has(k)) dups.add(k);
    seen.add(k);
  }
  return [...dups];
}

/**
 * Flatten the record-once (`roll`/`capture`) keys out of a COMPOSE rule LIST
 * (`enter`/`exit`/`rules`) — every rule's `do` plus, defensively, every
 * Phase-2 branch's `do` (branches aren't authored yet, but a record collision
 * inside one would be just as real a replay hazard). Mirrors `recordKeys` but
 * over the list shape instead of a single action array.
 */
function rulesRecordKeys(rules: unknown): string[] {
  if (!Array.isArray(rules)) return [];
  const out: string[] = [];
  for (const r of rules) {
    if (!r || typeof r !== 'object') continue;
    const rec = r as Record<string, unknown>;
    out.push(...recordKeys(rec.do));
    if (Array.isArray(rec.branches)) {
      for (const b of rec.branches) {
        if (!b || typeof b !== 'object') continue;
        out.push(...recordKeys((b as Record<string, unknown>).do));
      }
    }
  }
  return out;
}

export const MAX_NODES_PER_SCENARIO = 5000;
export const MAX_EDGES_PER_SCENARIO = 20000;

/**
 * The schema MAJOR this build reads and writes (storage.ts stamps the full
 * string, e.g. '2.0'). The gate refuses any scenario whose major is HIGHER —
 * a future format we can't interpret must fail closed, never half-load.
 * Minor bumps ('2.1') stay readable; majors are the breaking line.
 */
export const CURRENT_SCHEMA_MAJOR = 3;

/**
 * Parse the major out of a scenario `version` string: '2' and '2.0' (and
 * '2.1.3') all parse to 2. Returns null for absent/unparseable versions —
 * those are legacy (pre-versioning) scenarios and keep today's
 * accept-and-migrate behavior rather than being refused.
 */
export function parseSchemaMajor(version: unknown): number | null {
  if (typeof version !== 'string') return null;
  const m = /^\s*v?(\d+)(?:\.\d+)*\s*$/.exec(version);
  return m ? Number.parseInt(m[1], 10) : null;
}

/**
 * Payload byte caps (untrusted on receipt). Count caps bound the *number* of
 * nodes/edges but say nothing about *content* size, so a scenario with few
 * nodes but megabytes of content text would slip through. These caps bound the
 * actual payload: total serialized size and per-content-string length. Both
 * fail CLOSED — over the cap rejects the whole file (no partial trust).
 */
// ~2MB total serialized JSON. Quota math: localStorage stores strings as
// UTF-16, so each JSON character costs ~2 bytes on disk, and the WHOLE origin
// typically gets ~5MB. The old 5MB cap meant one max-size scenario (~10MB as
// UTF-16) could exceed the entire origin quota by itself and make every later
// save fail. 2MB (~4MB stored) leaves headroom for the scenario library
// wrapper, playthrough logs, and settings while still dwarfing any realistic
// scenario — and keeps load/parse/render bounded and the tab responsive.
export const MAX_SCENARIO_BYTES = 2_000_000;
// ~256KB per individual content/title string. A single scene's prose is tiny
// next to this; anything larger is hostile or a mistake.
export const MAX_CONTENT_STRING_LENGTH = 262_144;

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

/** Pull the expression AST(s) out of an action's value-bearing fields. */
function actionExprs(a: Partial<Action> & Record<string, unknown>): LogicNode[] {
  const out: LogicNode[] = [];
  for (const key of ['value', 'min', 'max'] as const) {
    if (a[key] !== undefined) out.push(a[key] as LogicNode);
  }
  return out;
}

function checkAst(node: LogicNode | undefined, where: string, errors: string[]): void {
  if (node === undefined) return;
  const r = validateAst(node);
  if (!r.ok) errors.push(`${where}: ${r.errors.join('; ')}`);
}

function checkActions(actions: unknown, where: string, errors: string[]): void {
  if (!Array.isArray(actions)) return;
  actions.forEach((a, i) => {
    if (!a || typeof a !== 'object') {
      errors.push(`${where}[${i}] is not an action object`);
      return;
    }
    const rec = a as Record<string, unknown>;
    // Envelope asserts (P4): the value ASTs below were the only thing certified,
    // so `{type:'inc', var:{evil:true}}` slipped the gate and threw a TypeError
    // at `applyActions` (`a.var.startsWith`) — uncaught through startSession /
    // rebuildStateFromLog, white-screening the player on play AND resume. Assert
    // the wrapping object too: `type` is a known action, `var` a non-empty
    // string. Fail closed.
    if (typeof rec.type !== 'string' || !ACTION_TYPES.has(rec.type)) {
      errors.push(`${where}[${i}].type "${String(rec.type)}" is not a known action`);
    }
    if (typeof rec.var !== 'string' || rec.var.length === 0) {
      errors.push(`${where}[${i}].var must be a non-empty string`);
    }
    for (const expr of actionExprs(rec)) {
      checkAst(expr, `${where}[${i}]`, errors);
    }
  });
}

/**
 * Validate a COMPOSE rule LIST (`logic.enter`/`logic.exit`/`logic.rules`) —
 * the ordered WHEN/IF/DO stack (Phase 3). Each rule's `id` must be a
 * non-empty string, its `if` guard is walked through the SAME AST
 * allow-list/depth/size validator as the legacy `enterIf`/`exitIf`/`guard`,
 * and its `do` actions through the SAME envelope validator (`checkActions`)
 * as the legacy `onEnter`/`onExit`/`onChoice`. `branches` (Phase 2, not yet
 * authored) are validated the same way and rejected if present ALONGSIDE a
 * non-empty `do` — the two are authoring-mutually-exclusive (the Phase-1
 * runtime folds `do` only). Fail closed on any malformed shape.
 */
function checkRules(rules: unknown, where: string, errors: string[]): void {
  if (!Array.isArray(rules)) return;
  rules.forEach((rule, i) => {
    if (!rule || typeof rule !== 'object') {
      errors.push(`${where}[${i}] is not a rule object`);
      return;
    }
    const rec = rule as Record<string, unknown>;
    if (typeof rec.id !== 'string' || rec.id.length === 0) {
      errors.push(`${where}[${i}].id must be a non-empty string`);
    }
    checkAst(rec.if as LogicNode, `${where}[${i}].if`, errors);
    const hasDo = Array.isArray(rec.do) && rec.do.length > 0;
    const hasBranches = Array.isArray(rec.branches) && rec.branches.length > 0;
    if (hasDo && hasBranches) {
      errors.push(`${where}[${i}] has both "do" and "branches". They are mutually exclusive`);
    }
    if (rec.do !== undefined) checkActions(rec.do, `${where}[${i}].do`, errors);
    if (Array.isArray(rec.branches)) {
      rec.branches.forEach((b, j) => {
        if (!b || typeof b !== 'object') {
          errors.push(`${where}[${i}].branches[${j}] is not a branch object`);
          return;
        }
        const brec = b as Record<string, unknown>;
        if (typeof brec.id !== 'string' || brec.id.length === 0) {
          errors.push(`${where}[${i}].branches[${j}].id must be a non-empty string`);
        }
        checkAst(brec.if as LogicNode, `${where}[${i}].branches[${j}].if`, errors);
        checkActions(brec.do, `${where}[${i}].branches[${j}].do`, errors);
      });
    }
  });
}

function checkScenarioPresentation(settings: unknown, errors: string[]): void {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return;
  const presentation = (settings as Record<string, unknown>).presentation;
  const problem = presentationByModeProblem(presentation);
  if (problem) errors.push(`settings.presentation ${problem}`);
}

function checkScenarioMarkup(settings: unknown, errors: string[]): void {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return;
  const markup = (settings as Record<string, unknown>).markup;
  if (markup === undefined) return;
  if (!markup || typeof markup !== 'object' || Array.isArray(markup)) {
    errors.push('settings.markup must be an object');
    return;
  }

  const record = markup as Record<string, unknown>;
  const allowedKeys = new Set(['v', 'engine']);
  for (const key of Object.keys(record)) {
    if (!allowedKeys.has(key)) errors.push(`settings.markup has unknown key "${key}"`);
  }
  if (record.v !== 1) errors.push('settings.markup.v must be 1');
  if (!['legacy', 'markdoc', 'remark'].includes(record.engine as string)) {
    errors.push('settings.markup.engine must be "legacy", "markdoc", or "remark"');
  }
}

function checkEndingStatuses(
  scenario: Record<string, unknown>,
  nodes: unknown[],
  errors: string[]
): void {
  const statuses = scenario.statuses;
  if (statuses !== undefined && !Array.isArray(statuses)) {
    errors.push('statuses must be an array');
    return;
  }

  if (Array.isArray(statuses)) {
    if (statuses.length > MAX_ENDING_STATUSES) {
      errors.push(`too many statuses (${statuses.length} > ${MAX_ENDING_STATUSES})`);
    }

    const seen = new Set<string>();
    statuses.forEach((status, i) => {
      const problem = endingStatusProblem(status);
      if (problem) {
        const hasFieldPrefix = /^(id|name|semanticType|colour)\b/.test(problem);
        errors.push(`statuses[${i}]${hasFieldPrefix ? '.' : ' '}${problem}`);
      }

      const id = (status as Record<string, unknown> | null)?.id;
      if (typeof id === 'string') {
        if (seen.has(id)) errors.push(`statuses[${i}].id "${id}" duplicates another status id`);
        seen.add(id);
      }
    });
  }

  // A dangling but well-formed reference is intentionally accepted: renderers
  // fall back to the outcome's own semantic type. Malformed ids are refused at
  // the import boundary instead of becoming an unbounded lookup key.
  nodes.forEach((node, i) => {
    const outcome = (
      (node as Record<string, unknown> | null)?.data as Record<string, unknown> | undefined
    )?.outcome as Record<string, unknown> | undefined;
    if (outcome?.statusId !== undefined && !isEndingStatusId(outcome.statusId)) {
      errors.push(`node[${i}].data.outcome.statusId is not a valid status id`);
    }
  });
}

function checkExactKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  where: string,
  errors: string[]
): void {
  const known = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (!known.has(key)) errors.push(`${where} has unknown key "${key}"`);
  }
}

function checkPresenterNodeData(data: unknown, where: string, errors: string[]): void {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return;
  const record = data as Record<string, unknown>;
  const limits = {
    perspectiveContext: PERSPECTIVE_CONTEXT_MAX_LENGTH,
    presenterNotes: PRESENTER_NOTES_MAX_LENGTH,
    aiGuidance: AI_GUIDANCE_MAX_LENGTH,
  } as const;
  for (const [key, maxLength] of Object.entries(limits)) {
    const value = record[key];
    if (value === undefined) continue;
    if (typeof value !== 'string') {
      errors.push(`${where}.${key} must be a string`);
    } else {
      const length = unicodeCodePointLength(value);
      if (length > maxLength) {
        errors.push(`${where}.${key} too large (${length} > ${maxLength} chars)`);
      }
    }
  }
}

function checkScenarioFacilitation(value: unknown, errors: string[]): void {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    errors.push('facilitation must be an object');
    return;
  }

  const facilitation = value as Record<string, unknown>;
  checkExactKeys(
    facilitation,
    ['v', 'supportDocuments', 'runtimeSharingDefault'],
    'facilitation',
    errors
  );
  if (facilitation.v !== 1) errors.push('facilitation.v must be 1');
  if (
    facilitation.runtimeSharingDefault !== undefined &&
    !isFacilitationRuntimeSharingDefault(facilitation.runtimeSharingDefault)
  ) {
    errors.push(
      'facilitation.runtimeSharingDefault must be "none", "participant-visible", or "full"'
    );
  }

  const documents = facilitation.supportDocuments;
  if (documents === undefined) return;
  if (!Array.isArray(documents)) {
    errors.push('facilitation.supportDocuments must be an array');
    return;
  }
  if (documents.length > FACILITATION_SUPPORT_DOCUMENT_MAX_COUNT) {
    errors.push(
      `too many facilitation support documents (${documents.length} > ${FACILITATION_SUPPORT_DOCUMENT_MAX_COUNT})`
    );
  }

  const validDocuments: FacilitationSupportDocument[] = [];
  const seenIds = new Set<string>();
  documents.forEach((document, index) => {
    const problem = facilitationSupportDocumentProblem(document);
    if (problem) errors.push(`facilitation.supportDocuments[${index}] ${problem}`);
    if (!document || typeof document !== 'object' || Array.isArray(document)) return;
    const id = (document as Record<string, unknown>).id;
    if (typeof id === 'string') {
      if (seenIds.has(id)) {
        errors.push(
          `facilitation.supportDocuments[${index}].id "${id}" duplicates another document id`
        );
      }
      seenIds.add(id);
    }
    if (!problem) validDocuments.push(document as FacilitationSupportDocument);
  });

  const aggregateLength = facilitationSupportDocumentAggregateLength(validDocuments);
  if (aggregateLength > FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH) {
    errors.push(
      `facilitation support document content too large (${aggregateLength} > ${FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH} chars)`
    );
  }
}

function checkImageSceneConfig(value: unknown, where: string, errors: string[]): void {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    errors.push(`${where} must be an object`);
    return;
  }
  const image = value as Record<string, unknown>;
  checkExactKeys(image, ['v', 'src', 'accessibility'], where, errors);
  if (image.v !== 1) errors.push(`${where}.v must be 1`);
  if (!parseAssetRef(image.src)) {
    errors.push(`${where}.src must be a canonical SHA-256 asset reference`);
  }

  const accessibility = image.accessibility;
  if (!accessibility || typeof accessibility !== 'object' || Array.isArray(accessibility)) {
    errors.push(`${where}.accessibility must be an object`);
    return;
  }
  const a11y = accessibility as Record<string, unknown>;
  if (a11y.kind === 'described') {
    checkExactKeys(a11y, ['kind', 'description'], `${where}.accessibility`, errors);
    if (
      typeof a11y.description !== 'string' ||
      a11y.description.trim().length === 0 ||
      a11y.description !== a11y.description.trim() ||
      a11y.description.length > 1000
    ) {
      errors.push(
        `${where}.accessibility.description must be trimmed, non-empty, and at most 1000 characters`
      );
    }
  } else if (a11y.kind === 'decorative') {
    checkExactKeys(a11y, ['kind'], `${where}.accessibility`, errors);
  } else {
    errors.push(`${where}.accessibility.kind must be "described" or "decorative"`);
  }
}

/**
 * Validate the Video Scene's playback-policy fields on STRICT import.
 *
 * Deliberately narrow: `node.data` and `node.data.video` have never carried an
 * exact-key check, so this does NOT add one — that would reject every existing
 * scenario and is outside this slice. It validates only the two new policy
 * fields, and it rejects rather than repairs: an import that ships a malformed
 * completion gate is refused outright.
 */
function checkVideoScenePolicy(
  value: unknown,
  where: string,
  errors: string[],
  sceneMode: unknown
): void {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const video = value as Record<string, unknown>;
  const problem = watchRequirementProblem(video.requireWatch);
  if (problem) {
    errors.push(`${where}.requireWatch ${problem}`);
    return;
  }
  if (video.requireWatch === undefined) return;
  // A gate with nothing to satisfy it is rejected on import rather than quietly
  // dropped: deleting it would turn a strict Scene permissive, and keeping it
  // would strand a learner on a Scene that shows no video. Both conditions are
  // authoring facts the importer can fix.
  if (coerceVideoSrc(video.src) === null) {
    errors.push(`${where}.requireWatch needs a playable ${where}.src`);
  }
  if (typeof sceneMode === 'string' && sceneMode !== 'video') {
    errors.push(`${where}.requireWatch is only valid on a video Scene, not "${sceneMode}"`);
  }
}

function checkBackPolicy(value: unknown, where: string, errors: string[]): void {
  if (value === undefined) return;
  if (coerceBackPolicy(value) === undefined) {
    errors.push(`${where} must be "inherit", "allow", or "deny"`);
  }
}

function checkLegacyImagePresentation(
  value: unknown,
  outputType: unknown,
  where: string,
  errors: string[]
): void {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    errors.push(`${where} must be an object`);
    return;
  }
  const presentations = value as Record<string, unknown>;
  checkExactKeys(presentations, ['image'], where, errors);
  if (presentations.image === undefined) return;
  if (outputType !== undefined && outputType !== 'button') {
    errors.push(`${where}.image is only valid on button Outputs`);
  }
  if (
    !presentations.image ||
    typeof presentations.image !== 'object' ||
    Array.isArray(presentations.image)
  ) {
    errors.push(`${where}.image must be an object`);
    return;
  }
  const image = presentations.image as Record<string, unknown>;
  checkExactKeys(image, ['v', 'geometry'], `${where}.image`, errors);
  if (image.v !== 1) errors.push(`${where}.image.v must be 1`);
  if (!image.geometry || typeof image.geometry !== 'object' || Array.isArray(image.geometry)) {
    errors.push(`${where}.image.geometry must be an object`);
    return;
  }
  const geometry = image.geometry as Record<string, unknown>;
  checkExactKeys(
    geometry,
    ['kind', 'x', 'y', 'width', 'height'],
    `${where}.image.geometry`,
    errors
  );
  if (geometry.kind !== 'rect') errors.push(`${where}.image.geometry.kind must be "rect"`);
  const x = geometry.x;
  const y = geometry.y;
  const width = geometry.width;
  const height = geometry.height;
  for (const [key, value] of Object.entries({ x, y, width, height })) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      errors.push(`${where}.image.geometry.${key} must be a finite number`);
    }
  }
  if (typeof x === 'number' && Number.isFinite(x) && x < 0) {
    errors.push(`${where}.image.geometry.x must be at least 0`);
  }
  if (typeof y === 'number' && Number.isFinite(y) && y < 0) {
    errors.push(`${where}.image.geometry.y must be at least 0`);
  }
  if (typeof width === 'number' && Number.isFinite(width) && width < 0.03) {
    errors.push(`${where}.image.geometry.width must be at least 0.03`);
  }
  if (typeof height === 'number' && Number.isFinite(height) && height < 0.03) {
    errors.push(`${where}.image.geometry.height must be at least 0.03`);
  }
  if (
    typeof x === 'number' &&
    Number.isFinite(x) &&
    typeof width === 'number' &&
    Number.isFinite(width) &&
    x + width > 1
  ) {
    errors.push(`${where}.image.geometry.x + width must be at most 1`);
  }
  if (
    typeof y === 'number' &&
    Number.isFinite(y) &&
    typeof height === 'number' &&
    Number.isFinite(height) &&
    y + height > 1
  ) {
    errors.push(`${where}.image.geometry.y + height must be at most 1`);
  }
}

function checkCurrentImagePresentation(
  value: unknown,
  outputType: unknown,
  where: string,
  errors: string[]
) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    errors.push(`${where} must be an object`);
    return;
  }
  const image = value as Record<string, unknown>;
  checkExactKeys(image, ['v', 'geometry'], where, errors);
  if (image.v !== 2) errors.push(`${where}.v must be 2`);
  if ((outputType ?? 'button') !== 'button')
    errors.push(`${where} is only valid on button Outputs`);
  const problem = spatialGeometryProblem(image.geometry, 0.03);
  if (problem) errors.push(`${where}.geometry ${problem}`);
}

function checkCurrentVideoPresentation(
  value: unknown,
  outputType: unknown,
  where: string,
  errors: string[]
) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    errors.push(`${where} must be an object`);
    return;
  }
  const video = value as Record<string, unknown>;
  checkExactKeys(
    video,
    ['v', 'geometry', 'start', 'end', 'pause', 'color', 'reveal', 'showLabel'],
    where,
    errors
  );
  if (video.v !== 1) errors.push(`${where}.v must be 1`);
  if ((outputType ?? 'button') !== 'area') errors.push(`${where} is only valid on area Outputs`);
  const problem = spatialGeometryProblem(video.geometry, 0.02);
  if (problem) errors.push(`${where}.geometry ${problem}`);
  if (typeof video.start !== 'number' || !Number.isFinite(video.start) || video.start < 0) {
    errors.push(`${where}.start must be a finite number at least 0`);
  }
  if (
    video.end !== null &&
    (typeof video.end !== 'number' ||
      !Number.isFinite(video.end) ||
      typeof video.start !== 'number' ||
      video.end <= video.start)
  ) {
    errors.push(`${where}.end must be null or a finite number after start`);
  }
  if (video.pause !== undefined && typeof video.pause !== 'boolean') {
    errors.push(`${where}.pause must be boolean`);
  }
  if (
    video.color !== undefined &&
    (!Number.isInteger(video.color) || (video.color as number) < 0 || (video.color as number) >= 8)
  ) {
    errors.push(`${where}.color must be an integer from 0 to 7`);
  }
  if (
    video.reveal !== undefined &&
    !['always', 'hover', 'hidden'].includes(video.reveal as string)
  ) {
    errors.push(`${where}.reveal must be "always", "hover", or "hidden"`);
  }
  if (video.showLabel !== undefined && typeof video.showLabel !== 'boolean') {
    errors.push(`${where}.showLabel must be boolean`);
  }
}

function checkOutputPresentations(
  value: unknown,
  metadata: unknown,
  outputType: unknown,
  schemaMajor: number,
  where: string,
  errors: string[]
): void {
  if (schemaMajor < 3) {
    checkLegacyImagePresentation(value, outputType, where, errors);
    return;
  }
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    if (Object.prototype.hasOwnProperty.call(metadata, 'region')) {
      errors.push(
        `${where.replace(/\.presentations$/, '')}.metadata.region is legacy and not allowed in Scenario 3`
      );
    }
  }
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    errors.push(`${where} must be an object`);
    return;
  }
  const presentations = value as Record<string, unknown>;
  checkExactKeys(presentations, ['image', 'video'], where, errors);
  if (presentations.image !== undefined) {
    checkCurrentImagePresentation(presentations.image, outputType, `${where}.image`, errors);
  }
  if (presentations.video !== undefined) {
    checkCurrentVideoPresentation(presentations.video, outputType, `${where}.video`, errors);
  }
}

function checkScenarioCover(meta: unknown, errors: string[]): void {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return;
  const cover = (meta as Record<string, unknown>).cover;
  if (cover === undefined) return;
  if (!cover || typeof cover !== 'object' || Array.isArray(cover)) {
    errors.push('meta.cover must be an object');
    return;
  }

  const record = cover as Record<string, unknown>;
  const allowedCoverKeys = new Set(['image', 'focalPoint']);
  for (const key of Object.keys(record)) {
    if (!allowedCoverKeys.has(key)) errors.push(`meta.cover has unknown key "${key}"`);
  }
  if (!parseAssetRef(record.image)) {
    errors.push('meta.cover.image must be a canonical SHA-256 asset reference');
  }

  if (record.focalPoint === undefined) return;
  if (
    !record.focalPoint ||
    typeof record.focalPoint !== 'object' ||
    Array.isArray(record.focalPoint)
  ) {
    errors.push('meta.cover.focalPoint must be an object');
    return;
  }
  const point = record.focalPoint as Record<string, unknown>;
  const allowedPointKeys = new Set(['x', 'y']);
  for (const key of Object.keys(point)) {
    if (!allowedPointKeys.has(key)) errors.push(`meta.cover.focalPoint has unknown key "${key}"`);
  }
  for (const axis of ['x', 'y'] as const) {
    const value = point[axis];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
      errors.push(`meta.cover.focalPoint.${axis} must be a finite number from 0 to 1`);
    }
  }
}

/**
 * Validate an untrusted scenario object. Defensive — fields may be malformed.
 * Returns the full error list (caller decides to reject).
 */
export function validateScenario(scenario: unknown): ValidationResult {
  const errors: string[] = [];
  if (!scenario || typeof scenario !== 'object') {
    return { ok: false, errors: ['scenario is not an object'] };
  }
  const s = scenario as Record<string, unknown>;

  // Version gate (fail closed): a scenario written by a NEWER major schema is
  // refused outright — we can't know what a future format means, so we don't
  // guess or half-load it. Old ('1.0') and absent versions pass through to the
  // migration ladder as before.
  const major = parseSchemaMajor(s.version);
  if (major !== null && major > CURRENT_SCHEMA_MAJOR) {
    return {
      ok: false,
      errors: [
        `scenario schema version "${s.version}" (major ${major}) is newer than this app supports (major ${CURRENT_SCHEMA_MAJOR}): refusing to load; update Cynario to open it`,
      ],
    };
  }
  const schemaMajor = major ?? 1;

  // Structural caps
  const nodes = Array.isArray(s.nodes) ? s.nodes : [];
  const edges = Array.isArray(s.edges) ? s.edges : [];
  if (nodes.length > MAX_NODES_PER_SCENARIO) {
    errors.push(`too many nodes (${nodes.length} > ${MAX_NODES_PER_SCENARIO})`);
  }
  if (edges.length > MAX_EDGES_PER_SCENARIO) {
    errors.push(`too many edges (${edges.length} > ${MAX_EDGES_PER_SCENARIO})`);
  }

  // Optional cover metadata is an import/render trust boundary. Old scenarios
  // omit it and remain valid; present covers must be exact and canonical.
  checkScenarioCover(s.meta, errors);
  // Optional author-set version text. Older Scenarios omit it and remain valid.
  if (s.meta && typeof s.meta === 'object' && !Array.isArray(s.meta)) {
    const versionProblem = contentVersionProblem(
      (s.meta as Record<string, unknown>).contentVersion
    );
    if (versionProblem) errors.push(versionProblem);
  }

  // The scenario-level markup declaration is a strict, versioned contract.
  // Absent means legacy-era content and remains valid; a present but unreadable
  // declaration is refused whole rather than guessed at render time.
  checkScenarioMarkup(s.settings, errors);
  checkScenarioPresentation(s.settings, errors);

  // Presenter-only scenario support is additive, but present data is a strict
  // versioned contract because it crosses the same import boundary as player text.
  checkScenarioFacilitation(s.facilitation, errors);

  // Reusable ending statuses are untrusted presentation data. Validate the full
  // definition before any renderer can consume its name or colour. Dangling
  // references stay readable and fall back to outcome.type by design.
  checkEndingStatuses(s, nodes, errors);

  // Payload byte caps (content size, not just count). Fail closed.
  let serializedLength = 0;
  try {
    serializedLength = JSON.stringify(s)?.length ?? 0;
  } catch {
    // Unserializable (circular / BigInt / hostile getter) → refuse, don't trust.
    errors.push('scenario content too large or not serializable');
  }
  if (serializedLength > MAX_SCENARIO_BYTES) {
    errors.push(`scenario content too large (${serializedLength} > ${MAX_SCENARIO_BYTES} bytes)`);
  }
  // Per-content-string cap: a single oversized title/content slips under the
  // total cap only if everything else is small, so guard the strings directly.
  for (let i = 0; i < nodes.length; i++) {
    const data = (nodes[i] as Record<string, unknown>)?.data as Record<string, unknown> | undefined;
    if (!data) continue;
    for (const key of ['content', 'title'] as const) {
      const v = data[key];
      if (typeof v === 'string' && v.length > MAX_CONTENT_STRING_LENGTH) {
        errors.push(
          `node[${i}].data.${key} too large (${v.length} > ${MAX_CONTENT_STRING_LENGTH} chars)`
        );
      }
    }
  }

  // Graph wiring — the Output⋈Edge join must be unambiguous on receipt. Every
  // edge names real nodes; a sourceHandle names a declared choice on its source
  // node; no two edges claim the same choice. Handle-less edges are legal (the
  // eventless/auto route — runtime `selectAutoEdge`), including on choice-bearing
  // nodes (the Submit/Continue fallback). Fail closed: a mis-wired file is
  // refused whole — otherwise the runtime's first-match join silently picks a
  // winner (see `getChoice`).
  const nodeIds = new Set<string>();
  const handlesByNode = new Map<string, Set<string>>();
  for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex++) {
    const n = nodes[nodeIndex];
    const node = n as Record<string, unknown> | null;
    const id = node?.id;
    const data = node?.data as Record<string, unknown> | undefined;
    checkPresenterNodeData(data, `node[${nodeIndex}].data`, errors);
    const presentationProblem = presentationByModeProblem(data?.presentation);
    if (presentationProblem) {
      errors.push(`node[${nodeIndex}].data.presentation ${presentationProblem}`);
    }
    checkImageSceneConfig(data?.image, `node[${nodeIndex}].data.image`, errors);
    checkVideoScenePolicy(data?.video, `node[${nodeIndex}].data.video`, errors, data?.sceneMode);
    checkBackPolicy(data?.backPolicy, `node[${nodeIndex}].data.backPolicy`, errors);
    // Image contracts are validated independently of graph identity/wiring. Even a
    // malformed node id must not let hostile Image data skip this trust boundary.
    const outputArrays = data?.outputs;
    if (Array.isArray(outputArrays)) {
      for (let outputIndex = 0; outputIndex < outputArrays.length; outputIndex++) {
        const output = outputArrays[outputIndex] as Record<string, unknown> | null;
        if (output) {
          checkOutputPresentations(
            output.presentations,
            output.metadata,
            output.type,
            schemaMajor,
            `node[${nodeIndex}].data.outputs[${outputIndex}].presentations`,
            errors
          );
        }
      }
    }
    if (typeof id !== 'string') continue;
    // Node ids must be unique: the runtime resolves the FIRST node with an id
    // while handlesByNode below keeps the LAST duplicate's handles, so a crafted
    // file can smuggle a dangling wire past the join. Refuse whole (fail closed).
    if (nodeIds.has(id)) {
      errors.push(`duplicate node id "${id}": node ids have to be unique`);
    }
    nodeIds.add(id);
    const handles = new Set<string>();
    // outputs + legacy choices — both are joinable handle ids (getNodeOutputs)
    for (const key of ['outputs', 'choices'] as const) {
      const arr = data?.[key];
      if (!Array.isArray(arr)) continue;
      for (let outputIndex = 0; outputIndex < arr.length; outputIndex++) {
        const o = arr[outputIndex];
        const output = o as Record<string, unknown> | null;
        const oid = output?.id;
        if (typeof oid === 'string') {
          // Reserved output id (P15 / contract §2): `'continue'` is the
          // synthetic passthrough-exit id replay fabricates for a step that
          // resolved to no declared Output. A declared Output claiming it would
          // make the log's `choice:'continue'` ambiguously resolve to a real
          // output (`getChoice` first-match) instead of the bare fabrication.
          // Authors and validators must not declare it — fail closed.
          if (oid === 'continue') {
            errors.push(
              `node "${id}" declares an output with the reserved id "continue": that id is reserved for the synthetic passthrough exit`
            );
          }
          if (handles.has(oid)) {
            errors.push(`node "${id}" declares duplicate output id "${oid}"`);
          }
          handles.add(oid);
        }
      }
    }
    handlesByNode.set(id, handles);
  }
  const claimed = new Set<string>();
  edges.forEach((e: unknown, i: number) => {
    const edge = e as Record<string, unknown> | null;
    const source = edge?.source;
    const target = edge?.target;
    const sourceOk = typeof source === 'string' && nodeIds.has(source);
    if (!sourceOk) errors.push(`edge[${i}] references a missing source node`);
    if (!(typeof target === 'string' && nodeIds.has(target))) {
      errors.push(`edge[${i}] references a missing target node`);
    }
    const handle = edge?.sourceHandle;
    // Absent/empty handle = eventless edge (the runtime join treats '' as none).
    if (handle === undefined || handle === null || handle === '') return;
    if (typeof handle !== 'string') {
      errors.push(`edge[${i}].sourceHandle is not a string`);
      return;
    }
    if (!sourceOk) return; // already reported above
    if (!handlesByNode.get(source as string)?.has(handle)) {
      errors.push(`edge[${i}].sourceHandle "${handle}" names no choice on its source node`);
      return;
    }
    const key = `${source}\u0000${handle}`;
    if (claimed.has(key)) {
      errors.push(`edge[${i}] claims choice "${handle}" already claimed by another edge`);
    }
    claimed.add(key);
  });

  // Scenario-level logic
  if (Array.isArray(s.computed)) {
    // Computed ids join the SAME flat runtime namespace as variables/segments
    // (buildContext layers them into one var map), so a computed id must be a
    // reference-safe token, must not claim the reserved `_` implicit-state
    // prefix or a proto key, and must not shadow another declared id.
    const otherIds = new Set<string>();
    for (const key of ['variables', 'segments'] as const) {
      if (!Array.isArray(s[key])) continue;
      for (const entry of s[key] as Record<string, unknown>[]) {
        if (typeof entry?.id === 'string') otherIds.add(entry.id);
      }
    }
    const seenComputed = new Set<string>();
    s.computed.forEach((c: Record<string, unknown>, i: number) => {
      const id = c?.id;
      if (typeof id !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(id)) {
        errors.push(`computed[${i}].id is not a valid identifier`);
      } else if (id.startsWith(RESERVED_PREFIX)) {
        errors.push(`computed[${i}].id "${id}" uses the reserved "_" prefix`);
      } else if (FORBIDDEN_KEYS.has(id)) {
        errors.push(`computed[${i}].id "${id}" is not allowed`);
      } else if (otherIds.has(id) || seenComputed.has(id)) {
        errors.push(`computed[${i}].id "${id}" duplicates another declared id`);
      }
      if (typeof id === 'string') seenComputed.add(id);
      checkAst(c?.expr as LogicNode, `computed[${i}].expr`, errors);
    });
  }
  if (Array.isArray(s.segments)) {
    s.segments.forEach((seg: Record<string, unknown>, i: number) =>
      checkAst(seg?.ast as LogicNode, `segments[${i}].ast`, errors)
    );
  }
  if (Array.isArray(s.outcomeRules)) {
    s.outcomeRules.forEach((r: Record<string, unknown>, i: number) =>
      checkAst(r?.when as LogicNode, `outcomeRules[${i}].when`, errors)
    );
  }
  if (Array.isArray(s.variables)) {
    s.variables.forEach((v: Record<string, unknown>, i: number) =>
      checkAst(v?.initial as LogicNode, `variables[${i}].initial`, errors)
    );
  }

  // Variable + segment id guard (P17). Variable/computed/segment ids share ONE
  // flat runtime namespace (buildContext) and are referenced verbatim from
  // markup + logic ASTs (`{{ score }}`, `{var:"score"}`). Computed ids are
  // guarded in their own block above; variable and segment ids were skipping
  // that SAME namespace guard on the untrusted import path (a `score.evil`,
  // reserved `_`-prefixed, or `__proto__` id would reach the flat namespace
  // unchecked). Wire in the canonical helper (identifiers.validateStateId) for
  // format / reserved-prefix / proto-key — fail closed. An EMPTY namespace is
  // passed so the helper enforces only the token rules; cross-namespace
  // uniqueness is done here with a shared seen-set (avoiding the helper's
  // self-match footgun). variable↔computed collisions already surface in the
  // computed block, so this seen-set covers variable↔variable / segment↔segment
  // / variable↔segment.
  const EMPTY_NS = { variables: [], computed: [], segments: [] };
  const seenStateIds = new Set<string>();
  for (const key of ['variables', 'segments'] as const) {
    const arr = s[key];
    if (!Array.isArray(arr)) continue;
    (arr as Record<string, unknown>[]).forEach((entry, i) => {
      const id = entry?.id;
      if (typeof id !== 'string') {
        errors.push(`${key}[${i}].id must be a string`);
        return;
      }
      const problem = validateStateId(id, EMPTY_NS);
      if (problem) errors.push(`${key}[${i}].id "${id}" is not a valid state name: ${problem}`);
      if (seenStateIds.has(id)) {
        errors.push(`${key}[${i}].id "${id}" duplicates another declared variable/segment id`);
      }
      seenStateIds.add(id);
    });
  }

  // Per-node logic
  nodes.forEach((node: Record<string, unknown>, i: number) => {
    const logic = (node?.data as Record<string, unknown>)?.logic as
      | Record<string, unknown>
      | undefined;
    if (!logic) return;
    // Lifecycle IF guards (WHEN/IF/DO) — validated like every other condition.
    checkAst(logic.enterIf as LogicNode, `node[${i}].logic.enterIf`, errors);
    checkAst(logic.exitIf as LogicNode, `node[${i}].logic.exitIf`, errors);
    checkActions(logic.onEnter, `node[${i}].logic.onEnter`, errors);
    checkActions(logic.onExit, `node[${i}].logic.onExit`, errors);
    // COMPOSE stacks (Phase 3) — validated IN ADDITION to the legacy fields
    // above (a scenario may carry both; never validate only the normalized
    // getEnterRules/getExitRules effective set, or a hostile shadowed legacy
    // field slips through unvalidated).
    checkRules(logic.enter, `node[${i}].logic.enter`, errors);
    checkRules(logic.exit, `node[${i}].logic.exit`, errors);
    if (logic.display && typeof logic.display === 'object') {
      for (const [k, expr] of Object.entries(logic.display)) {
        checkAst(expr as LogicNode, `node[${i}].logic.display.${k}`, errors);
      }
    }
  });

  // Per-edge logic
  edges.forEach((edge: Record<string, unknown>, i: number) => {
    const logic = (edge?.data as Record<string, unknown>)?.logic as
      | Record<string, unknown>
      | undefined;
    if (!logic) return;
    const vis = logic.visibility as Record<string, unknown> | undefined;
    if (vis) checkAst(vis.condition as LogicNode, `edge[${i}].logic.visibility.condition`, errors);
    checkAst(logic.guard as LogicNode, `edge[${i}].logic.guard`, errors);
    checkActions(logic.onChoice, `edge[${i}].logic.onChoice`, errors);
    // COMPOSE stack (Phase 3) — validated in addition to legacy `onChoice`.
    checkRules(logic.rules, `edge[${i}].logic.rules`, errors);
  });

  // Record-once key uniqueness (P3 / contract §2 writer MUST). A step's record
  // map (StepPayload.records) is ONE map shared across a node's onEnter (enter
  // phase) + its onExit and the taken edge's onChoice (exit phase). Two
  // record-once effects (`roll`/`capture`) that resolve to the SAME key
  // (`id ?? var`) silently overwrite each other AND desync the seeded RNG
  // stream position: live play draws twice but only one `roll` record survives,
  // so `countRolls` under-counts and every LATER transition re-reads a shifted
  // stream (repro: live enter=602 vs replay=449). New effects mint a unique
  // `id` at authoring time (actionsLogic); this gate refuses hand-authored /
  // imported files that still collide. Fail closed. COMPOSE (Phase 3) widens
  // this to span the WHOLE rule stack — a step's record map is shared across
  // EVERY rule's `do` in `enter[]`/`exit[]` (not just the legacy single list),
  // so the collision check flattens both.
  const recordKeysByNode = new Map<string, string[]>();
  nodes.forEach((n: unknown, i: number) => {
    const node = n as Record<string, unknown> | null;
    const logic = (node?.data as Record<string, unknown>)?.logic as
      | Record<string, unknown>
      | undefined;
    const keys = logic
      ? [
          ...recordKeys(logic.onEnter),
          ...recordKeys(logic.onExit),
          ...rulesRecordKeys(logic.enter),
          ...rulesRecordKeys(logic.exit),
        ]
      : [];
    const nid = node?.id;
    if (typeof nid === 'string' && !recordKeysByNode.has(nid)) recordKeysByNode.set(nid, keys);
    for (const dup of duplicateKeys(keys)) {
      errors.push(
        `node[${i}] reuses record-once key "${dup}". Each roll/capture effect in a scene must have a unique key (they share one step's record map)`
      );
    }
  });
  edges.forEach((e: unknown, i: number) => {
    const edge = e as Record<string, unknown> | null;
    const logic = (edge?.data as Record<string, unknown>)?.logic as
      | Record<string, unknown>
      | undefined;
    if (!logic) return;
    // COMPOSE (Phase 3): the collision set spans legacy `onChoice` AND every
    // rule's `do` in `logic.rules` — they share the same exit-phase step map.
    const onChoiceKeys = recordKeys(logic.onChoice);
    const ruleKeys = rulesRecordKeys(logic.rules);
    const choiceKeys = [...onChoiceKeys, ...ruleKeys];
    if (choiceKeys.length === 0) return;
    // onChoice/rules run in the SAME (exit-phase) step map as the source
    // node's enter/exit effects, so a key shared with them collides too.
    const source = typeof edge?.source === 'string' ? edge.source : undefined;
    const nodeKeys = source ? (recordKeysByNode.get(source) ?? []) : [];
    for (const dup of duplicateKeys([...nodeKeys, ...choiceKeys])) {
      // node-internal dups are already reported above — only flag keys this
      // edge's onChoice/rules list itself contributes to the collision.
      if (!choiceKeys.includes(dup)) continue;
      const label = onChoiceKeys.includes(dup) ? 'onChoice' : 'rules';
      errors.push(
        `edge[${i}] ${label} reuses record-once key "${dup}" already used on this transition: roll/capture keys must be unique per step`
      );
    }
  });

  return { ok: errors.length === 0, errors };
}
