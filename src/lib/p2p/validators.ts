/**
 * Hand-rolled validators for the live-session wire protocol (protocol.ts).
 *
 * Everything here is UNTRUSTED INPUT — a message from a Trystero peer,
 * identical in trust to an imported file or a decrypted share link
 * (security-passes discipline). Every function:
 *   - checks size BEFORE any structural walk (a hostile peer shouldn't be
 *     able to force an expensive parse/traversal with an oversized payload),
 *   - checks shape+types explicitly (no `as` casts on untrusted data),
 *   - fails closed: returns `null`/`false` on anything unexpected, never
 *     throws, never returns a partially-trusted value.
 *
 * These are pure functions — no DOM, no Trystero, no store access — so they
 * round-trip in plain unit tests (validators.test.ts) including hostile-input
 * cases (malformed ops, oversized payloads, wrong-room ghosts).
 */

import type { Operation, OperationType } from '@/types/operations';
import {
  HANDOFF_PROTOCOL_VERSION,
  type HandoffMessage,
  MAX_HANDOFF_TITLE_CHARS,
  HEX_COLOR_RE,
  MAX_DISPLAY_NAME_CHARS,
  MAX_EJECT_MESSAGE_CHARS,
  MAX_OP_MESSAGE_CHARS,
  MAX_PROSE_CRDT_MESSAGE_CHARS,
  MAX_PROSE_CRDT_NODE_ID_CHARS,
  MAX_SNAPSHOT_MESSAGE_CHARS,
  MAX_SUPPORT_DOCUMENT_OP_ENVELOPE_CHARS,
  MAX_SUPPORT_DOCUMENT_OP_MESSAGE_CHARS,
  MAX_TRANSACTION_OPS,
  PROTOCOL_VERSION,
} from './protocol';
import { base64ToBytes } from './base64';
import { presentationOperationPatchProblem } from '@/lib/presentation/presentationSettings';
import {
  endingStatusPatchProblem,
  endingStatusProblem,
  isEndingStatusId,
} from '@/lib/endingStatuses';
import {
  AI_GUIDANCE_MAX_LENGTH,
  FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH,
  PERSPECTIVE_CONTEXT_MAX_LENGTH,
  PRESENTER_NOTES_MAX_LENGTH,
  facilitationSupportDocumentPatchProblem,
  facilitationSupportDocumentProblem,
  isCanonicalUuidV4,
  isFacilitationRuntimeSharingDefault,
  unicodeCodePointLength,
} from '@/types/scenario';

/** Defensive cap on how many `crdtDocs` entries a single snapshot message is
 * allowed to carry — independent of, and in addition to, `textCrdt.ts`'s own
 * `MAX_TRACKED_PROSE_DOCS` allocation guard and the whole-envelope
 * `MAX_SNAPSHOT_MESSAGE_CHARS` cap. Extra entries beyond this are silently
 * dropped (quarantined), not a reason to fail the whole snapshot. */
const MAX_SNAPSHOT_CRDT_DOC_ENTRIES = 1000;

// ============================================
// Generic helpers
// ============================================

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/**
 * Drop ASCII control characters (0x00–0x1F, 0x7F) from an untrusted string.
 * Written as an explicit char-code filter rather than a regex escape so the
 * intent is unambiguous — a hostile peer's display name shouldn't be able to
 * inject newlines/control bytes into presence UI.
 */
function stripControlChars(input: string): string {
  let out = '';
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 32 && code !== 127) out += ch;
  }
  return out;
}

/** Roughly-cheap size check on a wire message BEFORE JSON.stringify/parse
 * cost is paid on its contents. `raw` here is whatever Trystero handed us —
 * for JSON payloads that's already a parsed value, so we re-stringify only
 * to measure; this is intentionally the LAST line of defense, not the first
 * (Trystero itself caps message size in transit, but we don't trust that a
 * hostile peer's build of the protocol respects it).
 */
function exceedsCharBudget(value: unknown, maxChars: number): boolean {
  try {
    const json = JSON.stringify(value);
    return typeof json !== 'string' || json.length > maxChars;
  } catch {
    // Not JSON-serializable (e.g. a peer sent a Blob/ArrayBuffer where we
    // expected JSON) — treat as over-budget so it's rejected, not crashed on.
    return true;
  }
}

// ============================================
// Operation shape validation
// ============================================

const KNOWN_OPERATION_TYPES: ReadonlySet<OperationType> = new Set([
  'node:add',
  'node:remove',
  'node:update',
  'node:move',
  'edge:add',
  'edge:remove',
  'edge:update',
  'output:add',
  'output:remove',
  'output:update',
  'meta:update',
  'scenario:setStart',
  'presentation:update',
  'computed:add',
  'computed:update',
  'computed:remove',
  'computed:rename',
  'variable:add',
  'variable:update',
  'variable:remove',
  'variable:rename',
  'status:add',
  'status:update',
  'status:remove',
  'facilitation:update',
  'facilitation-document:add',
  'facilitation-document:update',
  'facilitation-document:remove',
  'transaction',
]);

/**
 * Validate the BASE fields every operation must carry, regardless of type.
 * Does not validate `payload`/`inverse` contents (see `hasValidPayloadShape`
 * for the per-type check) — this only proves "this looks like an Operation
 * envelope," not "this operation is semantically complete."
 */
function hasValidBaseShape(op: unknown): op is Record<string, unknown> & { type: OperationType } {
  if (!isPlainObject(op)) return false;
  if (!isNonEmptyString(op.id)) return false;
  if (!isNonEmptyString(op.type) || !KNOWN_OPERATION_TYPES.has(op.type as OperationType)) {
    return false;
  }
  if (!isFiniteNumber(op.timestamp)) return false;
  if (typeof op.scenarioId !== 'string') return false;
  // actorId/seq are optional on the type, but if PRESENT they must be the
  // right primitive type — a peer claiming a non-string actorId or non-number
  // seq is malformed, not merely "an older op."
  if (op.actorId !== undefined && typeof op.actorId !== 'string') return false;
  if (op.seq !== undefined && !isFiniteNumber(op.seq)) return false;
  return true;
}

function hasExactKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  const known = new Set(allowed);
  return Object.keys(value).every((key) => known.has(key));
}

function hasValidPresenterNodeDataPatch(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  if (
    !hasExactKeys(value, [
      'title',
      'content',
      'perspectiveContext',
      'presenterNotes',
      'aiGuidance',
      'contentType',
      'sceneMode',
      'presentation',
      'image',
      'video',
      'outputs',
      'choices',
      'outcome',
      'visualPreset',
      'logic',
    ])
  ) {
    return false;
  }
  if (
    value.presentation !== undefined &&
    presentationOperationPatchProblem(value.presentation) !== null
  ) {
    return false;
  }
  const limits = {
    perspectiveContext: PERSPECTIVE_CONTEXT_MAX_LENGTH,
    presenterNotes: PRESENTER_NOTES_MAX_LENGTH,
    aiGuidance: AI_GUIDANCE_MAX_LENGTH,
  } as const;
  for (const [key, field] of Object.entries(value)) {
    if (field === null) {
      if (!(key in limits)) return false;
      continue;
    }
    const limit = limits[key as keyof typeof limits];
    if (
      limit !== undefined &&
      (typeof field !== 'string' || unicodeCodePointLength(field) > limit)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Minimal per-type payload shape check — just enough that `applyOperation`
 * (operationExecutor.ts) won't be handed a payload shaped so wrongly it
 * throws or silently corrupts state. This is NOT a full schema validator for
 * the operation's semantic correctness (e.g. it doesn't confirm a referenced
 * nodeId actually exists — applyOperation's own no-op-on-missing-id guards
 * already handle that safely), only that the fields applyOperation reads
 * have the right JS type.
 */
function hasValidPayloadShape(op: Record<string, unknown> & { type: OperationType }): boolean {
  const payload = op.payload as Record<string, unknown> | undefined;

  switch (op.type) {
    case 'node:add':
      return isPlainObject(payload) && isPlainObject(payload.node);
    case 'node:remove':
      return isPlainObject(payload) && isNonEmptyString(payload.nodeId);
    case 'node:update': {
      if (
        !isPlainObject(payload) ||
        !hasExactKeys(payload, ['nodeId', 'updates']) ||
        !isNonEmptyString(payload.nodeId) ||
        !isPlainObject(payload.updates) ||
        !hasExactKeys(payload.updates, ['id', 'type', 'position', 'style', 'data'])
      ) {
        return false;
      }
      for (const [key, value] of Object.entries(payload.updates)) {
        if (value === null && key !== 'data') return false;
      }
      return (
        payload.updates.data === undefined || hasValidPresenterNodeDataPatch(payload.updates.data)
      );
    }
    case 'node:move':
      return (
        isPlainObject(payload) &&
        isNonEmptyString(payload.nodeId) &&
        isPlainObject(payload.position)
      );
    case 'edge:add':
      return isPlainObject(payload) && isPlainObject(payload.edge);
    case 'edge:remove':
      return isPlainObject(payload) && isNonEmptyString(payload.edgeId);
    case 'edge:update':
      return (
        isPlainObject(payload) && isNonEmptyString(payload.edgeId) && isPlainObject(payload.updates)
      );
    case 'output:add':
      return (
        isPlainObject(payload) && isNonEmptyString(payload.nodeId) && isPlainObject(payload.output)
      );
    case 'output:remove':
      return (
        isPlainObject(payload) &&
        isNonEmptyString(payload.nodeId) &&
        isNonEmptyString(payload.outputId)
      );
    case 'output:update':
      return (
        isPlainObject(payload) &&
        isNonEmptyString(payload.nodeId) &&
        isNonEmptyString(payload.outputId) &&
        isPlainObject(payload.updates)
      );
    case 'meta:update':
      return isPlainObject(payload) && isPlainObject(payload.updates);
    case 'scenario:setStart':
      return isPlainObject(payload) && isNonEmptyString(payload.startNodeId);
    case 'presentation:update':
      return presentationOperationPatchProblem(payload) === null;
    case 'computed:add':
      return isPlainObject(payload) && isPlainObject(payload.computed);
    case 'computed:update':
      return (
        isPlainObject(payload) &&
        isNonEmptyString(payload.computedId) &&
        isPlainObject(payload.updates)
      );
    case 'computed:remove':
      return isPlainObject(payload) && isNonEmptyString(payload.computedId);
    case 'computed:rename':
      return (
        isPlainObject(payload) && isNonEmptyString(payload.from) && isNonEmptyString(payload.to)
      );
    case 'variable:add':
      return isPlainObject(payload) && isPlainObject(payload.variable);
    case 'variable:update':
      return (
        isPlainObject(payload) &&
        isNonEmptyString(payload.variableId) &&
        isPlainObject(payload.updates)
      );
    case 'variable:remove':
      return isPlainObject(payload) && isNonEmptyString(payload.variableId);
    case 'variable:rename':
      return (
        isPlainObject(payload) && isNonEmptyString(payload.from) && isNonEmptyString(payload.to)
      );
    case 'status:add':
      return isPlainObject(payload) && endingStatusProblem(payload.status) === null;
    case 'status:update':
      return (
        isPlainObject(payload) &&
        isEndingStatusId(payload.statusId) &&
        endingStatusPatchProblem(payload.updates) === null
      );
    case 'status:remove':
      return isPlainObject(payload) && isEndingStatusId(payload.statusId);
    case 'facilitation:update': {
      if (
        !isPlainObject(payload) ||
        !hasExactKeys(payload, ['updates']) ||
        !isPlainObject(payload.updates) ||
        !hasExactKeys(payload.updates, ['runtimeSharingDefault']) ||
        !Object.prototype.hasOwnProperty.call(payload.updates, 'runtimeSharingDefault')
      ) {
        return false;
      }
      const value = payload.updates.runtimeSharingDefault;
      return value === null || isFacilitationRuntimeSharingDefault(value);
    }
    case 'facilitation-document:add':
      return (
        isPlainObject(payload) &&
        hasExactKeys(payload, ['document']) &&
        isPlainObject(payload.document) &&
        facilitationSupportDocumentProblem(payload.document) === null &&
        isWithinSupportBodyLimit(payload.document.content)
      );
    case 'facilitation-document:update':
      return (
        isPlainObject(payload) &&
        hasExactKeys(payload, ['documentId', 'updates']) &&
        isCanonicalUuidV4(payload.documentId) &&
        isPlainObject(payload.updates) &&
        facilitationSupportDocumentPatchProblem(payload.updates) === null &&
        (!('content' in payload.updates) || isWithinSupportBodyLimit(payload.updates.content))
      );
    case 'facilitation-document:remove':
      return (
        isPlainObject(payload) &&
        hasExactKeys(payload, ['documentId']) &&
        isCanonicalUuidV4(payload.documentId)
      );
    case 'transaction': {
      const ops = (op as Record<string, unknown>).operations;
      if (!Array.isArray(ops) || ops.length === 0 || ops.length > MAX_TRANSACTION_OPS) return false;
      // A transaction nested inside a transaction is not a shape this codebase
      // ever produces — reject rather than recurse into it (also caps
      // processing cost from a hostile deeply-nested payload).
      return ops.every(
        (child) =>
          hasValidBaseShape(child) && child.type !== 'transaction' && hasValidPayloadShape(child)
      );
    }
    default:
      return false;
  }
}

function isWithinSupportBodyLimit(content: unknown): boolean {
  return (
    typeof content === 'string' &&
    unicodeCodePointLength(content) <= FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH
  );
}

function supportsLargeBodyEnvelope(raw: Record<string, unknown>): boolean {
  const op = raw.op;
  if (
    !hasExactKeys(raw, ['v', 'op']) ||
    !isPlainObject(op) ||
    !hasExactKeys(op, ['id', 'type', 'timestamp', 'scenarioId', 'actorId', 'seq', 'payload']) ||
    !isPlainObject(op.payload)
  ) {
    return false;
  }
  const field =
    op.type === 'facilitation-document:add'
      ? 'document'
      : op.type === 'facilitation-document:update'
        ? 'updates'
        : null;
  if (field === null) return false;
  const body = op.payload[field];
  if (!isPlainObject(body) || typeof body.content !== 'string') return false;
  // Only the actual body gets extra room, not other fields or inverse data.
  const payload = { ...op.payload, [field]: { ...body, content: '' } };
  return !exceedsCharBudget(
    { v: raw.v, op: { ...op, payload } },
    MAX_SUPPORT_DOCUMENT_OP_ENVELOPE_CHARS
  );
}

/**
 * Validate a full incoming op message.
 *
 * `expectedScenarioId` is deliberately `string | null`, NOT simply "the id of
 * the scenario open locally" — the untrusted-import gate (`inspectImport` /
 * `storage.ts`) mints a FRESH random id on every import by design (so a
 * decrypted/imported scenario never collides with something already in the
 * recipient's library). That means two peers legitimately collaborating on
 * the "same" live document almost always have DIFFERENT local scenario ids —
 * comparing against our own `currentScenario.id` would reject every real op
 * as a false "wrong-room ghost."
 *
 * The actual room-boundary defense is Trystero's room isolation itself (a
 * peer cannot send us anything without holding our derived room id +
 * password — see roomDerivation.ts). This check is a SECONDARY, session-scoped
 * consistency guard on top of that: pass `null` for the first op of a
 * session to accept whatever scenarioId it declares (trust-on-first-use,
 * still subject to every other shape/size check below); the caller then pins
 * that value and passes it as `expectedScenarioId` for every SUBSEQUENT op.
 * An op that suddenly declares a DIFFERENT scenarioId mid-session — the
 * actual "wrong-room ghost" case (a stray, replayed, or cross-session
 * message) — is dropped. Passing `''` (falsy but not `null`) means "no
 * scenario is open at all" and rejects unconditionally.
 *
 * Returns the validated Operation, or `null` on ANY problem (fail closed).
 */
export function validateIncomingOp(
  raw: unknown,
  expectedScenarioId: string | null
): Operation | null {
  if (!isPlainObject(raw) || raw.v !== PROTOCOL_VERSION) return null;
  const maxChars = supportsLargeBodyEnvelope(raw)
    ? MAX_SUPPORT_DOCUMENT_OP_MESSAGE_CHARS
    : MAX_OP_MESSAGE_CHARS;
  if (exceedsCharBudget(raw, maxChars)) return null;
  const op = raw.op;
  if (!hasValidBaseShape(op)) return null;
  if (expectedScenarioId === null) {
    if (!op.scenarioId) return null; // still must declare SOME non-empty scenarioId
  } else if (!expectedScenarioId || op.scenarioId !== expectedScenarioId) {
    return null;
  }
  if (!hasValidPayloadShape(op)) return null;
  return op as unknown as Operation;
}

export interface ValidatedSnapshot {
  scenarioJson: string;
  /** nodeId → decoded Yjs update bytes. Always present (possibly empty) —
   * callers don't need to distinguish "flag was off when sent" from "no
   * Scenes had prose docs yet." Entries that fail validation are dropped
   * individually, never fail the whole snapshot. */
  crdtDocs: Record<string, Uint8Array>;
}

/**
 * Validate an incoming snapshot message. Only checks the WIRE envelope
 * (version + size cap + that `scenarioJson` is actually a string, and that
 * any `crdtDocs` entries are well-formed base64 within size bounds) — the
 * scenario content itself is untouched here and must still pass through the
 * existing `inspectImport`/`validateScenario` gate before it's trusted as a
 * Scenario, exactly like a decrypted share link (no parallel trust path).
 * Same for `crdtDocs`: this only proves "these bytes decode from base64
 * within budget" — `textCrdt.ts`'s `applyProseSnapshotPayload` still runs
 * each one through `Y.applyUpdate` inside a try/catch (a valid-looking base64
 * blob can still be garbage as a Yjs update).
 */
export function validateIncomingSnapshot(
  raw: unknown,
  version: number = PROTOCOL_VERSION
): ValidatedSnapshot | null {
  if (exceedsCharBudget(raw, MAX_SNAPSHOT_MESSAGE_CHARS)) return null;
  if (!isPlainObject(raw)) return null;
  if (raw.v !== version) return null;
  const { scenarioJson } = raw;
  if (typeof scenarioJson !== 'string' || scenarioJson.length === 0) return null;
  if (scenarioJson.length > MAX_SNAPSHOT_MESSAGE_CHARS) return null;

  const crdtDocs: Record<string, Uint8Array> = {};
  if (raw.crdtDocs !== undefined) {
    if (!isPlainObject(raw.crdtDocs)) return null; // present but wrong shape — reject the whole envelope
    let seen = 0;
    for (const [nodeId, value] of Object.entries(raw.crdtDocs)) {
      if (seen >= MAX_SNAPSHOT_CRDT_DOC_ENTRIES) break; // quarantine the excess, not the whole snapshot
      seen++;
      if (!isNonEmptyString(nodeId) || nodeId.length > MAX_PROSE_CRDT_NODE_ID_CHARS) continue;
      if (typeof value !== 'string' || value.length === 0) continue;
      try {
        const bytes = base64ToBytes(value);
        if (bytes.byteLength > 0) crdtDocs[nodeId] = bytes;
      } catch {
        // malformed base64 for this ONE entry — skip it, not the snapshot
      }
    }
  }

  return { scenarioJson, crdtDocs };
}

/**
 * Validate an incoming scene-prose CRDT update (`ProseCrdtMessage`). Untrusted
 * input, same discipline as every other validator here: size-capped before
 * any decode, shape-checked, fails closed. The DECODED bytes are still only
 * "plausibly a Yjs update" at this point — `textCrdt.ts`'s
 * `applyRemoteProseUpdate` is what actually runs `Y.applyUpdate` inside a
 * try/catch and rejects a corrupt/hostile payload that merely LOOKED like
 * valid base64.
 */
export function validateIncomingProseCrdtMessage(
  raw: unknown
): { nodeId: string; update: Uint8Array } | null {
  if (exceedsCharBudget(raw, MAX_PROSE_CRDT_MESSAGE_CHARS)) return null;
  if (!isPlainObject(raw)) return null;
  if (raw.v !== PROTOCOL_VERSION) return null;
  if (!isNonEmptyString(raw.nodeId) || raw.nodeId.length > MAX_PROSE_CRDT_NODE_ID_CHARS)
    return null;
  if (typeof raw.update !== 'string' || raw.update.length === 0) return null;

  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(raw.update);
  } catch {
    return null;
  }
  if (bytes.byteLength === 0) return null;
  return { nodeId: raw.nodeId, update: bytes };
}

export interface ValidatedPresence {
  displayName: string;
  color: string;
  ready: boolean;
}

/**
 * Validate + sanitize an incoming presence message.
 *   - `displayName` is capped, trimmed, and stripped of control characters
 *     (Svelte auto-escapes text interpolation, so this isn't preventing
 *     script injection — it's preventing a hostile peer from breaking layout
 *     with control characters or an oversized name).
 *   - `color` MUST match a strict 6-hex-digit pattern. It is rendered
 *     directly into a CSS `background-color:` value (AvatarStack.svelte) —
 *     anything looser is a CSS-injection vector from an untrusted peer, so an
 *     invalid color is rejected outright (caller should substitute a
 *     deterministic local fallback, never pass through unvalidated input).
 *   - `ready` (dd-2026-07-12 §7) feeds snapshot-responder election
 *     (`election.ts`) — unlike `color`, it's not a rendering/injection
 *     surface, so a missing or wrong-typed value degrades LENIENTLY to
 *     `false` (treat the sender as "not yet known to be ready") rather than
 *     rejecting the whole presence message: worst case a hostile/buggy peer
 *     never gets elected to serve a snapshot, which is a safe failure mode,
 *     not a security one.
 */
export function validateIncomingPresence(raw: unknown): ValidatedPresence | null {
  if (exceedsCharBudget(raw, MAX_OP_MESSAGE_CHARS)) return null;
  if (!isPlainObject(raw)) return null;
  if (raw.v !== PROTOCOL_VERSION) return null;
  if (typeof raw.displayName !== 'string') return null;
  if (typeof raw.color !== 'string' || !HEX_COLOR_RE.test(raw.color)) return null;

  const cleaned = stripControlChars(raw.displayName).trim();
  const displayName = (cleaned || 'Guest').slice(0, MAX_DISPLAY_NAME_CHARS);
  const ready = typeof raw.ready === 'boolean' ? raw.ready : false;

  return { displayName, color: raw.color, ready };
}

/**
 * Validate an incoming "please also ignore this peer" eject broadcast
 * (`EjectMessage` — see protocol.ts). Only proves the wire shape is sane
 * (version, size, a non-empty string target id) — it is NOT an authorization
 * check. Any peer, ejected or not, can send one of these; the receiver
 * decides locally whether to honor it (see `boundedTrust.ts`'s
 * `applyEjectAdvisory` and its honest best-effort documentation).
 */
export function validateIncomingEject(raw: unknown): string | null {
  if (exceedsCharBudget(raw, MAX_EJECT_MESSAGE_CHARS)) return null;
  if (!isPlainObject(raw)) return null;
  if (raw.v !== PROTOCOL_VERSION) return null;
  if (!isNonEmptyString(raw.targetPeerId)) return null;
  return raw.targetPeerId;
}

export function cleanHandoffTitle(title: string): string {
  return title
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim()
    .slice(0, MAX_HANDOFF_TITLE_CHARS);
}

export function validateHandoffMessage(raw: unknown): HandoffMessage | 'too-large' | null {
  const v = HANDOFF_PROTOCOL_VERSION;
  if (!isPlainObject(raw) || raw.v !== v) return null;
  // Stop after the largest possible field count rather than walking extra values.
  let fields = 0;
  for (const field in raw) {
    if (Object.hasOwn(raw, field) && ++fields > 4) return null;
  }
  switch (raw.type) {
    case 'hello':
      return fields === 2 ? { v, type: 'hello' } : null;
    case 'meta': {
      const { title, sizeChars } = raw;
      if (
        fields !== 4 ||
        typeof title !== 'string' ||
        title.length > MAX_HANDOFF_TITLE_CHARS ||
        !isFiniteNumber(sizeChars) ||
        !Number.isInteger(sizeChars) ||
        sizeChars <= 0
      )
        return null;
      if (sizeChars > MAX_SNAPSHOT_MESSAGE_CHARS) return 'too-large';
      return { v, type: 'meta', title: cleanHandoffTitle(title), sizeChars };
    }
    case 'offer': {
      if (fields !== 3 || typeof raw.scenarioJson !== 'string' || !raw.scenarioJson) return null;
      if (raw.scenarioJson.length > MAX_SNAPSHOT_MESSAGE_CHARS) return 'too-large';
      const snapshot = validateIncomingSnapshot(raw, v);
      return snapshot ? { v, type: 'offer', scenarioJson: snapshot.scenarioJson } : 'too-large';
    }
    case 'ack':
      if (fields === 3 && raw.ok === true) return { v, type: 'ack', ok: true };
      if (fields !== 4 || raw.ok !== false) return null;
      if (raw.reason !== 'invalid' && raw.reason !== 'save-failed' && raw.reason !== 'too-large') {
        return null;
      }
      return { v, type: 'ack', ok: false, reason: raw.reason };
    default:
      return null;
  }
}
