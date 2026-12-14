import { describe, expect, it } from 'vitest';
import { SVG_BUILD_EXAMPLE } from '@/lib/slides/marks';
import { renderAudienceSlideBody } from './surface';
import type { AudienceView } from './types';
import {
  AUDIENCE_LOOK_BACK,
  EMPTY_LOOK_BACK,
  recordSeenView,
  settleSeenView,
  type LookBackHistory,
  type SeenView,
} from './lookBack';

type Slide = Extract<AudienceView, { kind: 'slides' }>;
type Decision = Extract<AudienceView, { kind: 'decision' }>;
const slide = (bodyHtml: string, extra: Partial<Slide> = {}): Slide => ({
  version: 1,
  kind: 'slides',
  sceneTitle: 'Harbor drill',
  bodyHtml,
  theme: 'white',
  logicalWidthPx: 1200,
  logicalHeightPx: 800,
  ...extra,
});
const decision = (availability: 'available' | 'unavailable'): Decision => ({
  version: 1,
  kind: 'decision',
  sceneTitle: 'Isolate the depot',
  bodyHtml: '<p>The depot link is noisy.</p>',
  choices: [{ label: 'Cut the link', availability }],
});
function replay(views: AudienceView[], start: LookBackHistory = EMPTY_LOOK_BACK) {
  let history = start;
  const changes: boolean[] = [];
  for (const view of views) {
    const record = recordSeenView(history, view);
    history = record.history;
    changes.push(record.changed);
  }
  return { history, changes };
}
const BUILT =
  '<div data-build="rise"><p>Survey the site</p><p>Hold the gate</p><p>Report</p></div>';

describe('Audience look-back history', () => {
  it('records distinct slides in order, ignores identical proofs and never records unavailable', () => {
    const a = slide('<p>Alpha</p>');
    const b = slide('<p>Bravo</p>', { sceneTitle: 'Second' });
    const { history, changes } = replay([a, { ...a }, b]);
    expect(history.entries.map((e) => e.bodyHtml)).toEqual(['<p>Alpha</p>', '<p>Bravo</p>']);
    expect(history.liveIndex).toBe(1);
    expect(changes).toEqual([true, false, true]);
    const blank = recordSeenView(history, { version: 1, kind: 'unavailable', reason: 'pending' });
    expect(blank.history.entries).toHaveLength(2);
    expect(blank.history.liveIndex).toBe(-1);
    expect(blank.changed).toBe(false);
  });

  it('collapses a real build sequence into one fully built, static entry', () => {
    const steps = [0, 1, 2, 3].map((n) => slide(renderAudienceSlideBody(BUILT, n, true)!));
    expect(steps[2].bodyHtml).toContain('data-cynario-enter');
    const { history, changes } = replay(steps);
    expect(history.entries).toHaveLength(1);
    expect(history.entries[0].bodyHtml).toBe(renderAudienceSlideBody(BUILT, 3, false));
    expect(history.entries[0].bodyHtml).not.toContain('data-cynario-enter');
    expect(history.entries[0].bodyHtml).not.toContain('data-cynario-pace');
    expect(changes).toEqual([true, false, false, false]);
  });

  it('collapses an animated SVG draw build despite the render-only path length', () => {
    const steps = [0, 1, 2].map((n) => slide(renderAudienceSlideBody(SVG_BUILD_EXAMPLE, n, true)!));
    const { history } = replay(steps);
    expect(history.entries).toHaveLength(1);
    expect(history.entries[0].bodyHtml).not.toContain('data-cynario-enter');
  });

  it('keeps the fuller entry when stepping back and moves live on a revisit without duplicates', () => {
    const full = slide(renderAudienceSlideBody(BUILT, 3, false)!);
    const partial = slide(renderAudienceSlideBody(BUILT, 1, false)!);
    const other = slide('<p>Next</p>', { sceneTitle: 'Next' });
    let { history } = replay([full, partial]);
    expect(history.entries).toHaveLength(1);
    expect(history.entries[0].bodyHtml).toBe(full.bodyHtml);
    history = replay([other], history).history;
    const revisit = recordSeenView(history, partial);
    expect(revisit.history.entries).toHaveLength(2);
    expect(revisit.history.liveIndex).toBe(0);
    expect(revisit.changed).toBe(true);
  });

  it('appends same-titled slides with different content and never collapses across themes', () => {
    const { history } = replay([
      slide('<p>One</p>'),
      slide('<p>Two</p>'),
      slide('<p>Two</p>', { theme: 'night' }),
    ]);
    expect(history.entries).toHaveLength(3);
  });

  it('replaces a Decision in place when choice availability changes', () => {
    const { history, changes } = replay([decision('available'), decision('unavailable')]);
    expect(history.entries).toHaveLength(1);
    expect((history.entries[0] as Decision).choices[0].availability).toBe('unavailable');
    expect(changes).toEqual([true, false]);
  });

  it('caps entries and characters, always keeping the newest entry', () => {
    const views = Array.from({ length: AUDIENCE_LOOK_BACK.entries + 1 }, (_, i) =>
      slide(`<p>Slide ${i}</p>`, { sceneTitle: `S${i}` })
    );
    const { history } = replay(views.slice(0, -1));
    const record = recordSeenView(history, views.at(-1)!);
    expect(record.history.entries).toHaveLength(AUDIENCE_LOOK_BACK.entries);
    expect(record.evicted).toBe(1);
    expect(record.history.entries[0].sceneTitle).toBe('S1');
    expect(record.history.liveIndex).toBe(AUDIENCE_LOOK_BACK.entries - 1);

    const big: SeenView = { ...decision('available'), bodyHtml: 'x'.repeat(2_500_000) };
    const huge: SeenView = {
      ...decision('available'),
      sceneTitle: 'Other',
      bodyHtml: 'y'.repeat(4_100_000),
    };
    const first = recordSeenView(EMPTY_LOOK_BACK, big).history;
    const second = recordSeenView(first, huge);
    expect(second.evicted).toBe(1);
    expect(second.history.entries).toEqual([huge]);
  });

  it('returns the original view when the settled markup would not validate', () => {
    const invalid = slide('<p data-cynario-enter="rise">x</p>', { logicalWidthPx: -1 });
    expect(settleSeenView(invalid)).toBe(invalid);
    const plain = slide('<p>Mentions data-cynario-enter in text</p>');
    expect(settleSeenView(plain).bodyHtml).toBe(plain.bodyHtml);
  });
});
