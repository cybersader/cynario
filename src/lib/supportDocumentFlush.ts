// Separate from the Scene editor flush: a reference and a Scene can be
// edited at the same time. Explicit save/export must see both drafts.
const pending = new Set<() => boolean>();

export function registerSupportDocumentFlush(flush: () => boolean): () => void {
  pending.add(flush);
  return () => pending.delete(flush);
}

export function flushPendingSupportDocuments(): boolean {
  let ok = true;
  for (const flush of pending) if (!flush()) ok = false;
  return ok;
}
