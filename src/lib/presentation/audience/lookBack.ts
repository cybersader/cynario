/**
 * Participant look-back: a memory-only, bounded record of views this device has
 * already received live. Pure and synchronous; never persisted, never sent.
 *
 * Slide builds arrive as separate views. Every later step of the same slide
 * contains the earlier step's markup as an ordered token subsequence, so the
 * history keeps one entry per slide in the fullest build the participant saw.
 */
import { ENTER, SPEED } from '@/lib/slides/marks';
import type { AudienceView } from './types';
import { validateAudienceView } from './codec';

export const AUDIENCE_LOOK_BACK = Object.freeze({ entries: 50, totalChars: 4_000_000 });

export type SeenView = Extract<AudienceView, { kind: 'slides' | 'decision' }>;

export interface LookBackHistory {
  /** First-seen order, oldest first. */
  readonly entries: readonly SeenView[];
  /** Entry matching the live view, or -1 while live shows nothing. */
  readonly liveIndex: number;
}

export const EMPTY_LOOK_BACK: LookBackHistory = Object.freeze({
  entries: Object.freeze([]) as readonly SeenView[],
  liveIndex: -1,
});

export interface LookBackRecord {
  history: LookBackHistory;
  /** True when live moved to a different entry (a build on the same slide is silent). */
  changed: boolean;
  /** Entries dropped from the front to honor the bounds. */
  evicted: number;
}

/** Remove render-only entrance attributes so a past slide is shown built and static. */
export function settleSeenView(view: SeenView): SeenView {
  if (view.kind !== 'slides') return view;
  try {
    if (!view.bodyHtml.includes(ENTER) && !view.bodyHtml.includes(SPEED)) return view;
    const template = document.createElement('template');
    template.innerHTML = view.bodyHtml;
    for (const element of template.content.querySelectorAll(`[${ENTER}],[${SPEED}]`)) {
      element.removeAttribute(ENTER);
      element.removeAttribute(SPEED);
    }
    const settled = validateAudienceView({ ...view, bodyHtml: template.innerHTML });
    return settled && settled.kind === 'slides' ? settled : view;
  } catch {
    return view;
  }
}

/** Tags and trimmed text; hidden future steps leave only whitespace behind. */
function tokens(view: SeenView): string[] {
  const parts = view.bodyHtml.replaceAll(' pathLength="1"', '').match(/<[^>]*>|[^<]+/g) ?? [];
  const result: string[] = [];
  for (const part of parts) {
    const token = part.trim();
    if (token) result.push(token);
  }
  return result;
}

/** True when every token of `small` appears in `big` in the same order. */
function contains(big: SeenView, small: SeenView): boolean {
  const outer = tokens(big);
  const inner = tokens(small);
  if (inner.length > outer.length) return false;
  let position = 0;
  for (const token of outer) {
    if (position === inner.length) break;
    if (token === inner[position]) position += 1;
  }
  return position === inner.length;
}

function sameSlideFamily(left: SeenView, right: SeenView): boolean {
  return (
    left.kind === 'slides' &&
    right.kind === 'slides' &&
    left.sceneTitle === right.sceneTitle &&
    left.theme === right.theme &&
    left.logicalWidthPx === right.logicalWidthPx &&
    left.logicalHeightPx === right.logicalHeightPx
  );
}

export function markLiveUnavailable(history: LookBackHistory): LookBackHistory {
  return history.liveIndex === -1 ? history : { entries: history.entries, liveIndex: -1 };
}

function moveLive(history: LookBackHistory, index: number, entries = history.entries) {
  return {
    history: { entries, liveIndex: index },
    changed: history.liveIndex !== index,
    evicted: 0,
  };
}

export function recordSeenView(history: LookBackHistory, view: AudienceView): LookBackRecord {
  if (view.kind === 'unavailable')
    return { history: markLiveUnavailable(history), changed: false, evicted: 0 };
  const { entries, liveIndex } = history;

  if (view.kind === 'decision') {
    const index = entries.findIndex(
      (entry) =>
        entry.kind === 'decision' &&
        entry.sceneTitle === view.sceneTitle &&
        entry.bodyHtml === view.bodyHtml
    );
    if (index !== -1) {
      const next = entries.slice();
      next[index] = view;
      return moveLive(history, index, next);
    }
  } else {
    // Identical proof, a step back within a slide, or a revisit of a seen slide.
    const order: number[] = [];
    if (liveIndex !== -1) order.push(liveIndex);
    for (let index = entries.length - 1; index >= 0; index--)
      if (index !== liveIndex) order.push(index);
    for (const index of order) {
      const entry = entries[index];
      if (sameSlideFamily(entry, view) && contains(entry, view)) return moveLive(history, index);
    }
    // A further build of the live slide replaces it in place, silently.
    const live = liveIndex === -1 ? undefined : entries[liveIndex];
    if (live && sameSlideFamily(live, view) && contains(view, live)) {
      const next = entries.slice();
      next[liveIndex] = settleSeenView(view);
      return moveLive(history, liveIndex, next);
    }
  }

  const next = [...entries, view.kind === 'slides' ? settleSeenView(view) : view];
  let total = next.reduce((sum, entry) => sum + entry.bodyHtml.length, 0);
  let evicted = 0;
  while (
    next.length > 1 &&
    (next.length > AUDIENCE_LOOK_BACK.entries || total > AUDIENCE_LOOK_BACK.totalChars)
  ) {
    total -= next.shift()!.bodyHtml.length;
    evicted += 1;
  }
  return { history: { entries: next, liveIndex: next.length - 1 }, changed: true, evicted };
}
