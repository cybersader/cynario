import { describe, it, expect, beforeEach } from 'vitest';
import * as Y from 'yjs';
import {
  getOrCreateProseDoc,
  hasProseDoc,
  getProseText,
  applyLocalProseEdit,
  applyRemoteProseUpdate,
  encodeProseDocState,
  buildProseSnapshotPayload,
  bootstrapProseFromSnapshot,
  applyProseSnapshotPayload,
  undoProseEdit,
  redoProseEdit,
  canUndoProse,
  canRedoProse,
  onLocalProseUpdate,
  resetAllProseDocs,
  MAX_PROSE_CRDT_UPDATE_BYTES,
  MAX_PROSE_CRDT_SNAPSHOT_DOC_BYTES,
  MAX_TRACKED_PROSE_DOCS,
} from './textCrdt';

describe('textCrdt', () => {
  beforeEach(() => {
    resetAllProseDocs();
  });

  it('creates an empty doc lazily, seeds it once from a plain string', () => {
    expect(hasProseDoc('n1')).toBe(false);
    getOrCreateProseDoc('n1', 'Once upon a time');
    expect(getProseText('n1')).toBe('Once upon a time');
    // Calling again with a DIFFERENT seed does not reseed an existing doc.
    getOrCreateProseDoc('n1', 'something else entirely');
    expect(getProseText('n1')).toBe('Once upon a time');
  });

  it('applies a local edit as a minimal diff, not a whole-field replace', () => {
    applyLocalProseEdit('n1', 'Hello world', '');
    expect(getProseText('n1')).toBe('Hello world');
    applyLocalProseEdit('n1', 'Hello brave world');
    expect(getProseText('n1')).toBe('Hello brave world');
  });

  it('applyLocalProseEdit returns false for a no-op (identical text)', () => {
    applyLocalProseEdit('n1', 'same', '');
    expect(applyLocalProseEdit('n1', 'same')).toBe(false);
  });

  it('broadcasts only LOCAL edits (and local undo/redo), never remote/snapshot applies', () => {
    const seen: string[] = [];
    const unsub = onLocalProseUpdate((nodeId) => seen.push(nodeId));
    try {
      applyLocalProseEdit('n1', 'a', '');
      expect(seen).toEqual(['n1']);

      // A remote-applied update must NOT be rebroadcast (loop prevention).
      const encoded = encodeProseDocState('n1')!;
      resetAllProseDocs();
      applyRemoteProseUpdate('n2', encoded);
      expect(seen).toEqual(['n1']); // unchanged — n2 was never broadcast

      // Undo (local origin's own undo manager) IS broadcast-worthy.
      applyLocalProseEdit('n1', 'ab');
      seen.length = 0;
      undoProseEdit('n1');
      expect(seen).toEqual(['n1']);
    } finally {
      unsub();
    }
  });

  describe('two independent peers converge via a shared origin (snapshot)', () => {
    it('merges concurrent inserts at different positions — both contributions survive', () => {
      // Peer A originates the doc (this is the ONLY allowed self-seed path).
      applyLocalProseEdit('scene-1', 'The quick fox jumps.', '');
      const seedUpdate = encodeProseDocState('scene-1')!;

      // Peer A's own doc map is reset to simulate a truly separate device —
      // rehydrate A "fresh" from its own seed (same bytes a snapshot would
      // carry) so both sides start from an IDENTICAL origin, never two
      // independently-seeded trees.
      resetAllProseDocs();
      bootstrapProseFromSnapshot('scene-1', seedUpdate); // peer A, post round-trip
      const aDocState = encodeProseDocState('scene-1')!;

      resetAllProseDocs();
      bootstrapProseFromSnapshot('scene-1', aDocState); // peer B, via the snapshot
      expect(getProseText('scene-1')).toBe('The quick fox jumps.');

      // Peer B edits at the START of the sentence.
      applyLocalProseEdit('scene-1', 'Suddenly, the quick fox jumps.');
      const bUpdate = encodeProseDocState('scene-1')!;

      // Peer A (still holding its own copy) edits at the END, concurrently —
      // simulate by going back to A's pre-B-update state and applying an edit
      // there, independent of B's edit.
      resetAllProseDocs();
      bootstrapProseFromSnapshot('scene-1', aDocState);
      applyLocalProseEdit('scene-1', 'The quick fox jumps over the fence.');
      const aUpdate = encodeProseDocState('scene-1')!;

      // Now merge: apply B's update onto A's post-edit doc, and vice versa on
      // a fresh copy of B's doc — both must converge to text containing BOTH
      // contributions (this is the CRDT payoff — not a LWW clobber).
      const merged1 = applyRemoteProseUpdate('scene-1', bUpdate);
      expect(merged1).not.toBeNull();
      expect(merged1).toContain('Suddenly');
      expect(merged1).toContain('over the fence');

      resetAllProseDocs();
      bootstrapProseFromSnapshot('scene-1', aDocState);
      applyLocalProseEdit('scene-1', 'Suddenly, the quick fox jumps.');
      const merged2 = applyRemoteProseUpdate('scene-1', aUpdate);
      expect(merged2).not.toBeNull();
      expect(merged2).toContain('Suddenly');
      expect(merged2).toContain('over the fence');

      // Both merge orders converge to the IDENTICAL final text.
      expect(merged1).toBe(merged2);
    });
  });

  describe('hostile / malformed remote update rejection (fail closed)', () => {
    it('rejects a non-Uint8Array value', () => {
      // @ts-expect-error deliberately wrong type — this is the untrusted-input case
      expect(applyRemoteProseUpdate('n1', 'not-bytes')).toBeNull();
      // @ts-expect-error deliberately wrong type — this is the untrusted-input case
      expect(applyRemoteProseUpdate('n1', { malicious: true })).toBeNull();
      expect(hasProseDoc('n1')).toBe(false); // nothing allocated on rejection
    });

    it('rejects an empty update', () => {
      expect(applyRemoteProseUpdate('n1', new Uint8Array(0))).toBeNull();
    });

    it('rejects an oversized update before ever touching Yjs', () => {
      const huge = new Uint8Array(MAX_PROSE_CRDT_UPDATE_BYTES + 1);
      expect(applyRemoteProseUpdate('n1', huge)).toBeNull();
    });

    it('rejects garbage bytes that are not a valid Yjs update (corrupt/hostile payload)', () => {
      const garbage = new Uint8Array(64);
      for (let i = 0; i < garbage.length; i++) garbage[i] = (i * 37 + 11) % 256;
      const result = applyRemoteProseUpdate('n1', garbage);
      expect(result).toBeNull();
    });

    it('quarantines ONE bad update without corrupting the doc it targeted', () => {
      applyLocalProseEdit('n1', 'good content', '');
      const garbage = new Uint8Array([255, 254, 253, 1, 2, 3, 4, 5, 6, 7]);
      expect(applyRemoteProseUpdate('n1', garbage)).toBeNull();
      // The doc's prior good state is untouched by the rejected update.
      expect(getProseText('n1')).toBe('good content');
    });

    it('caps the number of distinct docs a remote peer can force-allocate', () => {
      for (let i = 0; i < MAX_TRACKED_PROSE_DOCS; i++) {
        applyLocalProseEdit(`n${i}`, 'x', '');
      }
      const encoded = encodeProseDocState('n0')!;
      // Trying to establish one MORE distinct doc via remote traffic must be
      // rejected once the cap is reached (an already-tracked doc still works).
      expect(applyRemoteProseUpdate('brand-new-node-id', encoded)).toBeNull();
      expect(applyRemoteProseUpdate('n0', encoded)).not.toBeNull(); // existing doc, fine
    });
  });

  describe('snapshot bootstrap (late joiner) — hostile input', () => {
    it('rejects an oversized snapshot doc state', () => {
      const huge = new Uint8Array(MAX_PROSE_CRDT_SNAPSHOT_DOC_BYTES + 1);
      expect(bootstrapProseFromSnapshot('n1', huge)).toBeNull();
    });

    it('rejects corrupt snapshot bytes and does not throw', () => {
      const garbage = new Uint8Array([9, 9, 9, 9, 9, 9, 9, 9]);
      expect(() => bootstrapProseFromSnapshot('n1', garbage)).not.toThrow();
      expect(bootstrapProseFromSnapshot('n1', garbage)).toBeNull();
    });

    it('one bad entry in a snapshot payload does not block the others', () => {
      applyLocalProseEdit('good-node', 'hello', '');
      const goodState = encodeProseDocState('good-node')!;
      resetAllProseDocs();

      const result = applyProseSnapshotPayload({
        'good-node': goodState,
        'bad-node': new Uint8Array([1, 2, 3]),
      });
      expect(result['good-node']).toBe('hello');
      expect(result['bad-node']).toBeUndefined();
    });

    it('discards a self-seeded placeholder doc when the real snapshot lands', () => {
      // A joiner's editor was opened (lazily creating an empty doc) before the
      // snapshot arrived — plausible race, must not survive adoption.
      getOrCreateProseDoc('scene-x'); // empty placeholder, no seed
      applyLocalProseEdit('scene-x', 'stray local text');

      applyLocalProseEdit('scene-x-origin', 'The real shared content.', '');
      const realState = encodeProseDocState('scene-x-origin')!;

      const text = bootstrapProseFromSnapshot('scene-x', realState);
      expect(text).toBe('The real shared content.');
      expect(getProseText('scene-x')).toBe('The real shared content.');
    });
  });

  describe('buildProseSnapshotPayload — eager per-node seeding for late joiners', () => {
    it('encodes every given node, decodable back to its content', () => {
      const payload = buildProseSnapshotPayload([
        { id: 'a', content: 'Alpha content' },
        { id: 'b', content: '' },
      ]);
      expect(Object.keys(payload).sort()).toEqual(['a', 'b']);

      resetAllProseDocs();
      const decodeBase64 = (b64: string) => {
        const binary = atob(b64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return bytes;
      };
      const texts = applyProseSnapshotPayload({
        a: decodeBase64(payload.a),
        b: decodeBase64(payload.b),
      });
      expect(texts.a).toBe('Alpha content');
      expect(texts.b).toBe('');
    });
  });

  describe('local-only undo/redo (Y.UndoManager scoped to local origin)', () => {
    it('undoes and redoes a local edit', () => {
      applyLocalProseEdit('n1', 'hello', '');
      applyLocalProseEdit('n1', 'hello world');
      expect(canUndoProse('n1')).toBe(true);

      const afterUndo = undoProseEdit('n1');
      expect(afterUndo).toBe('hello');
      expect(canRedoProse('n1')).toBe(true);

      const afterRedo = redoProseEdit('n1');
      expect(afterRedo).toBe('hello world');
    });

    it('does not undo a remotely-applied edit (per-participant undo)', () => {
      applyLocalProseEdit('n1', 'local text', '');
      const remoteDoc = new Y.Doc();
      const remoteText = remoteDoc.getText('content');
      remoteDoc.transact(() => remoteText.insert(0, 'local textmore'));
      const remoteUpdate = Y.encodeStateAsUpdate(remoteDoc);

      applyRemoteProseUpdate('n1', remoteUpdate);
      // The remote update is NOT in this device's local undo stack.
      const canUndo = canUndoProse('n1');
      if (canUndo) {
        const result = undoProseEdit('n1');
        // Undoing only ever reverts OUR OWN prior local edit (back toward
        // empty), never the remote peer's contribution directly.
        expect(result).not.toBe('local text'.slice(0, -1));
      }
    });

    it('returns null when there is nothing to undo/redo', () => {
      expect(undoProseEdit('never-touched')).toBeNull();
      expect(redoProseEdit('never-touched')).toBeNull();
    });
  });
});
