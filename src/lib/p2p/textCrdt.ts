/**
 * CRDT-backed scene-prose text — the ONE surface (per
 * `dd-2026-07-13-concurrent-editing.md`) carved out of the live-collaboration
 * MVP's last-writer-wins model. Everything else in the app (titles, outputs,
 * variables, node positions, ...) stays exactly as `liveSession.ts` already
 * documents: plain ops, LWW per field. Only a Scene's markup `content` field,
 * and only while `settings.collabTextCrdt` is on, routes through here.
 *
 * WHY A SEPARATE MODULE, NOT A CHANGE TO scenarioStore's operation log: the
 * op-log/undo architecture (`scenarioStore.ts`, `historyStore.ts`) is
 * explicitly NOT to be broken — this module owns a completely independent
 * data structure (one `Y.Doc` per Scene node, keyed by nodeId) with its own
 * merge semantics and its own undo (a `Y.UndoManager` scoped to LOCAL edits
 * only, per the design doc's "acceptable" call). `scenarioStore.ts` mirrors
 * this module's resulting plain-text value into `currentScenario` so every
 * other part of the app (the player, save/export, the op-log's OTHER fields
 * on the same node) keeps reading `node.data.content` as an ordinary string —
 * they don't need to know a CRDT is behind it.
 *
 * PER-SCENE GRANULARITY: one `Y.Doc` per nodeId, containing exactly one
 * `Y.Text` (key `'content'`). A hostile/buggy peer sending updates for
 * arbitrarily many fake nodeIds is bounded by `MAX_TRACKED_PROSE_DOCS` (a
 * resource-exhaustion guard — the op/snapshot channels have their own size
 * caps; this is the analogous cap for "how many distinct CRDT docs will we
 * ever allocate for one peer's messages").
 *
 * ORIGIN DISCIPLINE (why correctness depends on this, read before changing):
 * Yjs's CRDT merge only converges two `Y.Doc`s that share a COMMON ANCESTOR —
 * if two peers each independently call `Y.Text.insert` on a freshly-created,
 * unrelated `Y.Doc` with "the same" starting text, Yjs has no way to know
 * those are meant to be the same document; merging them concatenates or
 * interleaves them, it does not deduplicate. So exactly ONE call path is
 * allowed to originate a doc's content from a plain string
 * (`getOrCreateProseDoc`'s seed argument, used by (a) a LOCAL edit the first
 * time a node's doc doesn't exist yet, and (b) the snapshot-sender building
 * the outgoing snapshot for EVERY node eagerly — see `buildProseSnapshotPayload`).
 * Every other path that learns about a doc (`applyRemoteProseUpdate`,
 * `bootstrapProseFromSnapshot`) NEVER seeds from a plain string — it only
 * ever creates an EMPTY doc (if the message concerns a node it hasn't seen
 * yet) and lets the incoming update/snapshot bytes be the entire origin. This
 * is what makes "both peers type into the SAME already-shared Scene at once"
 * converge correctly (proven by the collab-e2e convergence run): by the time
 * two peers are both "connected" (post-join, post-snapshot-exchange), every
 * node's prose doc that existed at join time was seeded EXACTLY ONCE (by
 * whichever peer built the snapshot) and replicated, never independently
 * re-derived. A brand-new node created live, mid-session, and typed into by
 * BOTH peers before either edit round-trips is a known, documented residual
 * race this spike does not solve (it would need a "claim origin" handshake) —
 * out of scope for a single-surface spike.
 */

import * as Y from 'yjs';
import { bytesToBase64 } from './base64';

/** One incremental update (a few keystrokes' worth). Generous vs. real typing
 * deltas, tiny vs. `MAX_SNAPSHOT_MESSAGE_CHARS` — mirrors the sizing rationale
 * already used for `MAX_OP_MESSAGE_CHARS` in `protocol.ts`. */
export const MAX_PROSE_CRDT_UPDATE_BYTES = 256 * 1024;

/** A full doc's encoded state (sent inside a snapshot) can legitimately be
 * larger than one incremental update — bounded to a generous multiple, never
 * unbounded. */
export const MAX_PROSE_CRDT_SNAPSHOT_DOC_BYTES = MAX_PROSE_CRDT_UPDATE_BYTES * 8;

/** Resource-exhaustion guard: caps the number of DISTINCT nodeIds this device
 * will ever allocate a `Y.Doc` for from REMOTE traffic (a hostile peer
 * claiming thousands of fake nodeIds must not be able to force unbounded
 * memory allocation). Real scenarios have, realistically, tens to low
 * hundreds of Scenes — 500 is comfortably generous. */
export const MAX_TRACKED_PROSE_DOCS = 500;

// Transaction origins — how the persistent `doc.on('update', ...)` listener
// (below) decides whether an update is "broadcast-worthy" (this device is the
// author) vs. something that arrived FROM a peer or a snapshot (must never be
// rebroadcast — that would be an echo loop, the same discipline
// `applyRemoteOperation` already documents for the plain op-log).
const LOCAL_ORIGIN = Symbol('cynario:prose-local-origin');
const REMOTE_ORIGIN = Symbol('cynario:prose-remote-origin');
const SNAPSHOT_ORIGIN = Symbol('cynario:prose-snapshot-origin');

interface ProseDocEntry {
  doc: Y.Doc;
  text: Y.Text;
  undoManager: Y.UndoManager;
}

const docs = new Map<string, ProseDocEntry>();

type ProseUpdateListener = (nodeId: string, update: Uint8Array) => void;
const localProseUpdateListeners = new Set<ProseUpdateListener>();

/**
 * Subscribe to LOCALLY-originated prose updates (both fresh edits and local
 * undo/redo — both are ordinary forward CRDT operations from Yjs's point of
 * view, which is exactly why CRDT-undo composes cleanly with concurrent
 * edits, unlike the op-log's inverse-apply undo model). `liveSession.ts`
 * subscribes here to broadcast, mirroring the `onLocalOperation` pattern in
 * `scenarioStore.ts`. Returns an unsubscribe function.
 */
export function onLocalProseUpdate(listener: ProseUpdateListener): () => void {
  localProseUpdateListeners.add(listener);
  return () => localProseUpdateListeners.delete(listener);
}

function notifyLocalProseUpdate(nodeId: string, update: Uint8Array): void {
  for (const listener of localProseUpdateListeners) listener(nodeId, update);
}

function createEntry(nodeId: string): ProseDocEntry {
  const doc = new Y.Doc();
  const text = doc.getText('content');
  // captureTimeout: 0 — disable Yjs's default 500ms "merge rapid edits into
  // one undo step" behavior. Every committed content change (already a
  // debounced 400ms coalescing of keystrokes, see SceneSource.svelte) becomes
  // its OWN undo step, matching the granularity every other field already
  // gets from the op-log (one recorded change = one undo step) instead of a
  // second, timing-dependent layer of merging on top.
  const undoManager = new Y.UndoManager(text, {
    trackedOrigins: new Set([LOCAL_ORIGIN]),
    captureTimeout: 0,
  });
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    // Broadcast-worthy origins: a fresh local edit (LOCAL_ORIGIN) or a local
    // undo/redo (Y.UndoManager tags its own transactions with the manager
    // instance itself). Anything else (REMOTE_ORIGIN, SNAPSHOT_ORIGIN, or no
    // origin) came from a peer/snapshot and must never be rebroadcast.
    if (origin === LOCAL_ORIGIN || origin === undoManager) {
      notifyLocalProseUpdate(nodeId, update);
    }
  });
  return { doc, text, undoManager };
}

function canAllocateDoc(nodeId: string): boolean {
  return docs.has(nodeId) || docs.size < MAX_TRACKED_PROSE_DOCS;
}

function diffApply(text: Y.Text, nextValue: string): boolean {
  const oldText = text.toString();
  if (oldText === nextValue) return false;
  const maxCompare = Math.min(oldText.length, nextValue.length);
  let prefix = 0;
  while (prefix < maxCompare && oldText.charCodeAt(prefix) === nextValue.charCodeAt(prefix)) {
    prefix++;
  }
  const maxSuffix = maxCompare - prefix;
  let suffix = 0;
  while (
    suffix < maxSuffix &&
    oldText.charCodeAt(oldText.length - 1 - suffix) ===
      nextValue.charCodeAt(nextValue.length - 1 - suffix)
  ) {
    suffix++;
  }
  const from = prefix;
  const to = oldText.length - suffix;
  const insert = nextValue.slice(prefix, nextValue.length - suffix);
  if (to > from) text.delete(from, to - from);
  if (insert.length > 0) text.insert(from, insert);
  return true;
}

/**
 * Get (or lazily create) the `Y.Doc` for a Scene's prose. `seedContent`, when
 * provided AND the doc is brand-new, becomes the doc's ORIGINATING content —
 * see the module header's origin-discipline note. Only ever pass a seed from
 * a LOCAL edit's caller (`scenarioStore.updateNodeProse`) or the snapshot
 * builder (`buildProseSnapshotPayload`) — never from a remote-message
 * handler.
 */
export function getOrCreateProseDoc(nodeId: string, seedContent = ''): Y.Doc {
  let entry = docs.get(nodeId);
  if (!entry) {
    entry = createEntry(nodeId);
    docs.set(nodeId, entry);
    if (seedContent) {
      entry.doc.transact(() => diffApply(entry!.text, seedContent), LOCAL_ORIGIN);
    }
  }
  return entry.doc;
}

export function hasProseDoc(nodeId: string): boolean {
  return docs.has(nodeId);
}

export function getProseText(nodeId: string): string {
  return docs.get(nodeId)?.text.toString() ?? '';
}

/**
 * Apply a LOCAL edit (the user typed something — `nextText` is the editor's
 * full current value). Diffs against the doc's current text so only the
 * changed range becomes a Yjs delete/insert (this is what lets two peers'
 * edits at different positions merge instead of clobbering). Returns whether
 * anything actually changed. The resulting update is delivered to
 * `onLocalProseUpdate` listeners for broadcast — not returned directly.
 */
export function applyLocalProseEdit(nodeId: string, nextText: string, seedContent = ''): boolean {
  getOrCreateProseDoc(nodeId, seedContent);
  const entry = docs.get(nodeId)!;
  let changed = false;
  entry.doc.transact(() => {
    changed = diffApply(entry.text, nextText);
  }, LOCAL_ORIGIN);
  return changed;
}

/**
 * Apply an incoming CRDT update FROM A PEER. UNTRUSTED INPUT — every branch
 * below fails closed (returns `null`, applies nothing) rather than throwing
 * or partially applying, matching the discipline `validators.ts` already uses
 * for ops/snapshots/presence. A corrupt/hostile update quarantines only this
 * ONE message (Yjs's `applyUpdate` either fully applies or throws — there is
 * no partial-apply state to worry about).
 */
export function applyRemoteProseUpdate(nodeId: string, update: Uint8Array): string | null {
  if (
    !(update instanceof Uint8Array) ||
    update.byteLength === 0 ||
    update.byteLength > MAX_PROSE_CRDT_UPDATE_BYTES
  ) {
    return null;
  }
  if (!canAllocateDoc(nodeId)) return null; // resource-exhaustion guard
  const doc = getOrCreateProseDoc(nodeId);
  try {
    Y.applyUpdate(doc, update, REMOTE_ORIGIN);
  } catch {
    return null; // hostile/corrupt update — fail closed, quarantines only this message
  }
  return getProseText(nodeId);
}

/** Full current state of one node's prose doc, for the outgoing snapshot. */
export function encodeProseDocState(nodeId: string): Uint8Array | null {
  const entry = docs.get(nodeId);
  if (!entry) return null;
  return Y.encodeStateAsUpdate(entry.doc);
}

/**
 * Build the `crdtDocs` payload for an outgoing snapshot: EAGERLY seed (or
 * reuse an already-seeded) doc for every given node, then encode+base64 each.
 * "Eager" (every node, not just ones already touched) is what guarantees a
 * late joiner shares the identical origin for every Scene present at join
 * time — see the module header. Bounded in practice by real scenario sizes
 * (tens of Scenes, paragraphs of content); `MAX_SNAPSHOT_MESSAGE_CHARS`
 * (protocol.ts) is still the hard ceiling on the whole envelope.
 */
export function buildProseSnapshotPayload(
  nodes: { id: string; content: string }[]
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const n of nodes) {
    if (!canAllocateDoc(n.id)) continue; // extremely unlikely locally, but stay bounded
    getOrCreateProseDoc(n.id, n.content ?? '');
    const state = encodeProseDocState(n.id);
    if (state) out[n.id] = bytesToBase64(state);
  }
  return out;
}

/**
 * Adopt a node's prose doc from a snapshot. ALWAYS discards any existing
 * local doc for this nodeId and replaces it wholesale — a joiner must never
 * keep a self-seeded placeholder around once the authoritative origin
 * arrives (see module header). Fails closed on a corrupt entry (returns
 * `null`) without touching any other node's doc — one bad entry in a
 * snapshot's `crdtDocs` map quarantines only itself.
 */
export function bootstrapProseFromSnapshot(nodeId: string, update: Uint8Array): string | null {
  if (
    !(update instanceof Uint8Array) ||
    update.byteLength === 0 ||
    update.byteLength > MAX_PROSE_CRDT_SNAPSHOT_DOC_BYTES
  ) {
    return null;
  }
  if (!canAllocateDoc(nodeId)) return null;
  const entry = createEntry(nodeId);
  try {
    Y.applyUpdate(entry.doc, update, SNAPSHOT_ORIGIN);
  } catch {
    return null;
  }
  docs.set(nodeId, entry);
  return entry.text.toString();
}

/** Apply every entry of a validated snapshot's `crdtDocs` map. Returns the
 * resulting text per nodeId that adopted successfully (a caller mirrors these
 * into `currentScenario`); entries that fail validation are silently skipped
 * (already logged/dropped by the caller's validator), never abort the rest. */
export function applyProseSnapshotPayload(
  crdtDocs: Record<string, Uint8Array>
): Record<string, string> {
  const texts: Record<string, string> = {};
  for (const [nodeId, bytes] of Object.entries(crdtDocs)) {
    const text = bootstrapProseFromSnapshot(nodeId, bytes);
    if (text !== null) texts[nodeId] = text;
  }
  return texts;
}

// ============================================
// Local-only undo/redo (Y.UndoManager, scoped to LOCAL_ORIGIN)
// ============================================

/**
 * Undo the last LOCAL prose edit for this node. Scoped to `LOCAL_ORIGIN` —
 * remote peers' edits are never in this device's undo stack (a peer's own
 * device has its own UndoManager for its own edits; this is the "per-
 * participant undo" model `liveSession.ts` already documents for the ordinary
 * op-log, applied here via Yjs's native mechanism instead of the op-log's
 * inverse-apply). Undoing is itself a forward CRDT operation (tagged with the
 * UndoManager's own origin, which the persistent listener above treats as
 * broadcast-worthy) — so a local undo composes correctly with whatever a
 * concurrent peer typed in the meantime, rather than reverting to a stale
 * whole-field snapshot.
 */
export function undoProseEdit(nodeId: string): string | null {
  const entry = docs.get(nodeId);
  if (!entry || !entry.undoManager.canUndo()) return null;
  entry.undoManager.undo();
  return entry.text.toString();
}

export function redoProseEdit(nodeId: string): string | null {
  const entry = docs.get(nodeId);
  if (!entry || !entry.undoManager.canRedo()) return null;
  entry.undoManager.redo();
  return entry.text.toString();
}

export function canUndoProse(nodeId: string): boolean {
  return docs.get(nodeId)?.undoManager.canUndo() ?? false;
}

export function canRedoProse(nodeId: string): boolean {
  return docs.get(nodeId)?.undoManager.canRedo() ?? false;
}

/** Test/teardown helper — not wired into any app lifecycle (see the design
 * doc's note on why prose docs deliberately outlive a single live session). */
export function resetAllProseDocs(): void {
  docs.clear();
}
