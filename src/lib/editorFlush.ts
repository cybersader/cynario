/**
 * Pending-prose flush seam (review repair, 2026-08-10).
 *
 * The Scene source editor commits prose through a 400ms debounce. Any action
 * that READS the store's content and then writes (Explorer Duplicate clones it;
 * Add-path rewrites it with a placed marker) races that window two ways:
 * Duplicate clones content missing the last keystrokes, and Add-path's marker
 * gets OVERWRITTEN when the surviving timer later commits the pre-marker text.
 *
 * The active editor registers a flush here; store-reading actions call
 * `flushPendingProse()` first so the store is current before they act. One
 * registrant at a time — there is exactly one active source editor; a second
 * registration replaces the first (the old editor unmounted or lost focus).
 */
let pending: (() => void) | null = null;

/** Register the active editor's flush. Returns an unregister function that
 *  only clears the slot if it still belongs to this registrant. */
export function registerProseFlush(flush: () => void): () => void {
  pending = flush;
  return () => {
    if (pending === flush) pending = null;
  };
}

/** Commit any pending debounced prose NOW. Safe to call with nothing pending. */
export function flushPendingProse(): void {
  pending?.();
}
