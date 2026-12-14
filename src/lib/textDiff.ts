/**
 * Minimal-diff helper for turning "here is the whole next string" into "here
 * is the smallest {from,to,insert} range that changed" — shared by two
 * consumers that both need it for the same underlying reason:
 *
 *   - `p2p/textCrdt.ts` applies a scene-prose edit to a Y.Text as a
 *     delete+insert over the changed range (not a blind clear+reinsert of the
 *     whole field) so concurrent edits at DIFFERENT positions in the same
 *     field merge as two independent ops instead of one edit clobbering the
 *     other — the whole point of routing prose through a CRDT instead of
 *     last-writer-wins.
 *   - `CodeMirrorEditor.svelte`'s reactive `value` sync (external content
 *     changes — undo/redo, switching Scenes, and now a remote collaborator's
 *     merged edit arriving mid-keystroke) used to reset the ENTIRE document
 *     (`from:0, to:doc.length`) whenever the prop differed from the live doc.
 *     That's harmless for "switched to a different Scene" but actively
 *     destructive for "a peer's edit merged into a DIFFERENT part of the SAME
 *     field while I'm still typing" — CodeMirror maps your selection/caret
 *     through a dispatched change set, but only if the change set is the
 *     actual (small) edit, not "delete everything, retype everything."
 *
 * Pure, dependency-free, and deterministic — same algorithm a lot of minimal
 * Yjs plain-text bindings use: common-prefix + common-suffix, everything
 * remaining in between is "the edit."
 */

export interface TextRangeDiff {
  from: number;
  to: number;
  insert: string;
}

/** Returns `null` when the two strings are identical (nothing to apply). */
export function diffRange(oldText: string, nextText: string): TextRangeDiff | null {
  if (oldText === nextText) return null;

  const maxCompare = Math.min(oldText.length, nextText.length);
  let prefix = 0;
  while (prefix < maxCompare && oldText.charCodeAt(prefix) === nextText.charCodeAt(prefix)) {
    prefix++;
  }

  const maxSuffix = maxCompare - prefix;
  let suffix = 0;
  while (
    suffix < maxSuffix &&
    oldText.charCodeAt(oldText.length - 1 - suffix) ===
      nextText.charCodeAt(nextText.length - 1 - suffix)
  ) {
    suffix++;
  }

  return {
    from: prefix,
    to: oldText.length - suffix,
    insert: nextText.slice(prefix, nextText.length - suffix),
  };
}
