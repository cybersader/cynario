import { describe, it, expect } from 'vitest';
import type { ScenarioNode } from '@/types/scenario';
import { projectsOnSpatialStage } from '@/lib/spatial/spatialProjection';
import {
  timelineKeyIntent,
  coerceVideoSrc,
  coerceRegion,
  regionsFor,
  isRegionLive,
  videoConfigFor,
  regionRendersAsHotspot,
  parseYouTubeUrl,
  REGION_COLORS,
  regionColor,
  regionColorForId,
  colorForRegion,
  colorIndexFor,
  leastUsedColorIndex,
  isPaletteIndex,
  isVideoModeScene,
  watchRequirementFor,
  layoutTimeline,
  timelineTrackHeight,
  timelineBarTop,
  TIMELINE_BAR_FAT_H,
  TIMELINE_BAR_THIN_H,
  TIMELINE_LANE_H,
  TIMELINE_LANE_GAP,
  TIMELINE_TRACK_PAD,
  fallbackDuration,
  xToSeconds,
  moveWindow,
  resizeStart,
  resizeEnd,
  MIN_WINDOW,
  beginDraw,
  extendDraw,
  finishDraw,
  clampStartAt,
  roundVideoTime,
  createdRegionStartTime,
  isPlaybackActive,
  hotspotsInteractive,
  PAUSE_GRACE_MS,
  type VideoRegion,
} from './videoScene';

function node(data: Partial<ScenarioNode['data']> = {}): ScenarioNode {
  return {
    id: 'n',
    type: 'decision',
    position: { x: 0, y: 0 },
    data: { title: '', content: '', ...data },
  } as ScenarioNode;
}

describe('coerceVideoSrc — the source allowlist (fail-closed)', () => {
  it('accepts https URLs and root-relative paths', () => {
    expect(coerceVideoSrc('https://example.com/a.mp4')).toBe('https://example.com/a.mp4');
    expect(coerceVideoSrc('/media/brief.mp4')).toBe('/media/brief.mp4');
  });
  it('accepts a canonical content-addressed asset ref (a local upload)', () => {
    const ref = `asset:sha256-${'a'.repeat(64)}`;
    expect(coerceVideoSrc(ref)).toBe(ref);
    // tolerant of surrounding whitespace (trimmed to the canonical ref)
    expect(coerceVideoSrc(`  ${ref}  `)).toBe(ref);
  });
  it('DROPS every other scheme / shape (including malformed asset refs)', () => {
    for (const bad of [
      'http://example.com/a.mp4',
      'javascript:alert(1)',
      'data:video/mp4;base64,AAAA',
      'blob:https://x/y',
      '//evil.example/a.mp4',
      '/\\evil.example/a.mp4',
      'ftp://x/a.mp4',
      'asset:sha256-tooshort',
      `asset:sha256-${'A'.repeat(64)}`, // uppercase hex is not canonical
      `asset:md5-${'a'.repeat(64)}`,
      '',
      '   ',
      42,
      null,
      undefined,
    ])
      expect(coerceVideoSrc(bad)).toBeNull();
  });
});

describe('parseYouTubeUrl — provider sniffing (fail-closed)', () => {
  const ID = 'dQw4w9WgXcQ'; // canonical 11-char id
  it('accepts the four public YouTube URL shapes', () => {
    expect(parseYouTubeUrl(`https://www.youtube.com/watch?v=${ID}`)).toEqual({ videoId: ID });
    expect(parseYouTubeUrl(`https://youtu.be/${ID}`)).toEqual({ videoId: ID });
    expect(parseYouTubeUrl(`https://www.youtube.com/shorts/${ID}`)).toEqual({ videoId: ID });
    expect(parseYouTubeUrl(`https://www.youtube-nocookie.com/embed/${ID}`)).toEqual({
      videoId: ID,
    });
  });
  it('tolerates extra query params and bare / m. hosts, extracting the id', () => {
    expect(parseYouTubeUrl(`https://youtube.com/watch?v=${ID}&t=42s&feature=share`)).toEqual({
      videoId: ID,
    });
    expect(parseYouTubeUrl(`https://m.youtube.com/watch?v=${ID}`)).toEqual({ videoId: ID });
    expect(parseYouTubeUrl(`  https://youtu.be/${ID}?si=abc  `)).toEqual({ videoId: ID });
  });
  it('REJECTS hostile / lookalike / malformed inputs (fail-closed)', () => {
    for (const bad of [
      'javascript:alert(1)//youtube.com/watch?v=dQw4w9WgXcQ',
      'https://evilyoutube.com/watch?v=dQw4w9WgXcQ', // host contains, not equals
      'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ', // suffix trick
      'https://youtu.be.evil.com/dQw4w9WgXcQ',
      'https://notyoutu.be/dQw4w9WgXcQ',
      'http://www.youtube.com/watch?v=dQw4w9WgXcQ', // not https
      'https://www.youtube.com/watch?v=short', // id too short
      'https://www.youtube.com/watch?v=waytoolongforanid', // id too long
      'https://www.youtube.com/shorts/bad*id/xx', // illegal charset
      'https://www.youtube.com/', // no id
      'https://vimeo.com/123456',
      '',
      42,
      null,
      undefined,
    ])
      expect(parseYouTubeUrl(bad)).toBeNull();
  });
});

describe('coerceVideoSrc accepts YouTube URLs (kept raw for portability)', () => {
  it('returns the exact user URL for a valid YouTube link', () => {
    const raw = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5s';
    expect(coerceVideoSrc(raw)).toBe(raw);
    expect(coerceVideoSrc('https://youtu.be/dQw4w9WgXcQ')).toBe('https://youtu.be/dQw4w9WgXcQ');
  });
});

describe('regionRendersAsHotspot — fail-safe suppression key', () => {
  it('keeps the established Video truth table while delegating to shared spatial projection', () => {
    for (const playable of [false, true]) {
      for (const region of [false, true]) {
        expect(regionRendersAsHotspot(playable, region)).toBe(
          projectsOnSpatialStage(true, playable, region)
        );
      }
    }
  });
  it('renders as a hotspot ONLY when the video is playable AND the output has a region', () => {
    expect(regionRendersAsHotspot(true, true)).toBe(true);
  });
  it('degrades a region output to an ordinary button when the video is not playable', () => {
    // e.g. null config or a missing local asset → no dead-end choices (v1 bug).
    expect(regionRendersAsHotspot(false, true)).toBe(false);
  });
  it('never treats a region-less output as a hotspot', () => {
    expect(regionRendersAsHotspot(true, false)).toBe(false);
    expect(regionRendersAsHotspot(false, false)).toBe(false);
  });
});

describe('coerceRegion — canonical Scenario 3 geometry and live-window validation', () => {
  const rect = {
    v: 1,
    geometry: { kind: 'rect', x: 0.1, y: 0.15, width: 0.25, height: 0.2 },
    start: 3,
    end: 9,
  };

  it('accepts exact normalized rectangles and polygons', () => {
    expect(coerceRegion({ ...rect, pause: true })).toEqual({ ...rect, pause: true });
    expect(
      coerceRegion({
        ...rect,
        geometry: {
          kind: 'polygon',
          points: [
            { x: 0.1, y: 0.1 },
            { x: 0.8, y: 0.1 },
            { x: 0.4, y: 0.8 },
          ],
        },
      })?.geometry.kind
    ).toBe('polygon');
  });

  it('degrades an invalid end to an open window while preserving valid geometry', () => {
    expect(coerceRegion({ ...rect, start: 5, end: 3 })).toMatchObject({ start: 5, end: null });
  });

  it('drops malformed, legacy, or undersized geometry', () => {
    for (const bad of [
      null,
      'x',
      { x: 10, y: 10, w: 20, h: 20, start: 0 },
      { ...rect, start: -1 },
      { ...rect, geometry: { kind: 'rect', x: 0, y: 0, width: 0.01, height: 0.2 } },
      {
        ...rect,
        geometry: {
          kind: 'polygon',
          points: [
            [0.1, 0.1],
            [0.8, 0.1],
            [0.4, 0.8],
          ],
        },
      },
      { ...rect, unexpected: true },
    ]) {
      expect(coerceRegion(bad)).toBeNull();
    }
  });

  it('preserves valid paint-only presentation fields and drops invalid values', () => {
    expect(
      coerceRegion({ ...rect, reveal: 'hover', showLabel: false, color: 2, pause: false })
    ).toMatchObject({ reveal: 'hover', showLabel: false, color: 2, pause: false });
    expect(coerceRegion({ ...rect, reveal: 'sometimes', color: 99 })).toEqual(rect);
  });
});

describe('draw gesture reducer — normalized shared spatial state machine', () => {
  it('rect: begin and extend produce normalized canonical geometry', () => {
    let gesture = beginDraw('rect', { x: 0.2, y: 0.3 });
    expect(gesture).toEqual({
      tool: 'rect',
      from: { x: 0.2, y: 0.3 },
      draft: { kind: 'rect', x: 0.2, y: 0.3, width: 0, height: 0 },
    });
    gesture = extendDraw(gesture, { x: 0.1, y: 0.12 });
    expect(gesture).toMatchObject({
      tool: 'rect',
      draft: { kind: 'rect', x: 0.1, y: 0.12, width: 0.1, height: 0.18 },
    });
  });

  it('rect: finish emits a canonical Video presentation live at the capture time', () => {
    let gesture = beginDraw('rect', { x: 0.1, y: 0.1 });
    gesture = extendDraw(gesture, { x: 0.4, y: 0.25 });
    expect(finishDraw(gesture, 12.95)).toEqual({
      v: 1,
      geometry: { kind: 'rect', x: 0.1, y: 0.1, width: 0.3, height: 0.15 },
      start: 12.9,
      end: null,
      pause: false,
    });
  });

  it('rect: finish rejects a sub-2% box', () => {
    let gesture = beginDraw('rect', { x: 0.1, y: 0.1 });
    gesture = extendDraw(gesture, { x: 0.11, y: 0.11 });
    expect(finishDraw(gesture, 5)).toBeNull();
  });

  it('lasso: finish emits the same canonical polygon geometry model', () => {
    let gesture = beginDraw('lasso', { x: 0.1, y: 0.1 });
    for (const point of [
      { x: 0.4, y: 0.1 },
      { x: 0.4, y: 0.4 },
      { x: 0.1, y: 0.4 },
    ]) {
      gesture = extendDraw(gesture, point, 0.0075);
    }
    expect(finishDraw(gesture, 8.4)).toEqual({
      v: 1,
      geometry: {
        kind: 'polygon',
        points: [
          { x: 0.1, y: 0.1 },
          { x: 0.4, y: 0.1 },
          { x: 0.4, y: 0.4 },
          { x: 0.1, y: 0.4 },
        ],
      },
      start: 8.4,
      end: null,
      pause: false,
    });
  });

  it('a fresh beginDraw discards the prior gesture', () => {
    const stale = extendDraw(beginDraw('lasso', { x: 0.1, y: 0.1 }), { x: 0.5, y: 0.5 });
    expect(stale.tool).toBe('lasso');
    const fresh = beginDraw('rect', { x: 0.2, y: 0.2 });
    expect(fresh.tool).toBe('rect');
  });
});

describe('regionsFor + isRegionLive', () => {
  const n = node({
    outputs: [
      {
        id: 'a',
        type: 'area',
        label: 'A',
        presentations: {
          video: {
            v: 1,
            geometry: { kind: 'rect', x: 0.1, y: 0.1, width: 0.05, height: 0.05 },
            start: 2,
            end: 8,
          },
        },
      },
      {
        id: 'b',
        type: 'area',
        label: 'B',
        presentations: {
          video: {
            v: 1,
            geometry: { kind: 'rect', x: 0.1, y: 0.1, width: 0, height: 0.05 },
            start: 0,
            end: null,
          },
        },
      }, // invalid
      {
        id: 'c',
        type: 'button',
        label: 'C',
        presentations: {
          video: {
            v: 1,
            geometry: { kind: 'rect', x: 0.1, y: 0.1, width: 0.05, height: 0.05 },
            start: 0,
            end: null,
          },
        },
      }, // not area
    ],
  });
  it('maps only valid regions on area outputs (invalid → degrades to a button)', () => {
    const m = regionsFor(n);
    expect([...m.keys()]).toEqual(['a']);
  });
  it('live window respects start/end and null end', () => {
    const r = regionsFor(n).get('a')!;
    expect(isRegionLive(r, 1)).toBe(false);
    expect(isRegionLive(r, 5)).toBe(true);
    expect(isRegionLive(r, 9)).toBe(false);
    expect(isRegionLive({ ...r, end: null }, 999)).toBe(true);
  });
});

describe('videoConfigFor', () => {
  it('validates the src through the allowlist', () => {
    expect(videoConfigFor(node({ video: { src: 'https://x.example/v.mp4' } }))?.src).toBe(
      'https://x.example/v.mp4'
    );
    expect(videoConfigFor(node({ video: { src: 'javascript:alert(1)' } }))).toBeNull();
    expect(videoConfigFor(node())).toBeNull();
  });

  it('accepts a finite, non-negative startAt (provider-agnostic seek)', () => {
    expect(
      videoConfigFor(node({ video: { src: 'https://x.example/v.mp4', startAt: 22 } }))?.startAt
    ).toBe(22);
    expect(
      videoConfigFor(node({ video: { src: 'https://x.example/v.mp4', startAt: 0 } }))?.startAt
    ).toBe(0);
  });

  it('drops an invalid startAt fail-closed (negative / NaN / non-number)', () => {
    for (const bad of [
      -1,
      -0.5,
      NaN,
      Infinity,
      '5' as unknown as number,
      null as unknown as number,
    ])
      expect(
        videoConfigFor(node({ video: { src: 'https://x.example/v.mp4', startAt: bad } }))?.startAt
      ).toBeUndefined();
  });
});

describe('region colors (foundation) — stable, deterministic palette selection', () => {
  it('every palette entry is a valid hex hue', () => {
    expect(REGION_COLORS.length).toBeGreaterThanOrEqual(6);
    for (const c of REGION_COLORS) expect(c).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('regionColor is deterministic and wraps by modulo', () => {
    for (let i = 0; i < 3 * REGION_COLORS.length; i++) {
      expect(regionColor(i)).toBe(REGION_COLORS[i % REGION_COLORS.length]);
      expect(regionColor(i)).toBe(regionColor(i)); // same input → same output
    }
  });

  it('regionColor folds non-finite / negative indices to the first hue (fail-safe)', () => {
    expect(regionColor(-1)).toBe(REGION_COLORS[0]);
    expect(regionColor(NaN)).toBe(REGION_COLORS[0]);
    expect(regionColor(Infinity)).toBe(REGION_COLORS[0]);
    expect(regionColor(2.9)).toBe(REGION_COLORS[2]); // floored, not rounded
  });

  it('regionColorForId is stable per id and always in-palette', () => {
    const ids = ['out-1', 'out-2', 'area:abc', '', 'a-very-long-output-id-0000'];
    for (const id of ids) {
      const c = regionColorForId(id);
      expect(regionColorForId(id)).toBe(c); // deterministic per id
      expect(REGION_COLORS).toContain(c); // never off-palette
    }
  });
});

describe('collision-aware region colours (round 2)', () => {
  it('isPaletteIndex accepts in-range integers and rejects everything else', () => {
    expect(isPaletteIndex(0)).toBe(true);
    expect(isPaletteIndex(REGION_COLORS.length - 1)).toBe(true);
    expect(isPaletteIndex(REGION_COLORS.length)).toBe(false); // out of range
    expect(isPaletteIndex(-1)).toBe(false);
    expect(isPaletteIndex(1.5)).toBe(false); // non-integer
    expect(isPaletteIndex('2')).toBe(false);
    expect(isPaletteIndex(undefined)).toBe(false);
    expect(isPaletteIndex(NaN)).toBe(false);
  });

  it('colorIndexFor uses a valid stored index, else the id hash (fallback)', () => {
    expect(colorIndexFor('anything', 3)).toBe(3); // stored index wins
    // Out-of-range / non-integer stored → fall back to the deterministic hash.
    const fallbackColor = regionColorForId('out-x');
    expect(REGION_COLORS[colorIndexFor('out-x', undefined)]).toBe(fallbackColor);
    expect(REGION_COLORS[colorIndexFor('out-x', 99)]).toBe(fallbackColor);
    expect(REGION_COLORS[colorIndexFor('out-x', 1.2)]).toBe(fallbackColor);
  });

  it('colorForRegion reads the stored index from presentations.video.color', () => {
    const presentation = {
      v: 1 as const,
      geometry: { kind: 'rect' as const, x: 0, y: 0, width: 0.05, height: 0.05 },
      start: 0,
      end: null,
    };
    const stored = { id: 'o1', presentations: { video: { ...presentation, color: 4 } } };
    expect(colorForRegion(stored)).toBe(REGION_COLORS[4]);
    const noColor = { id: 'o2', presentations: { video: presentation } };
    expect(colorForRegion(noColor)).toBe(regionColorForId('o2'));
    expect(REGION_COLORS).toContain(colorForRegion({ id: 'o3' }));
  });

  it('coerceRegion keeps a valid color index and drops an invalid one (fail-closed)', () => {
    const presentation = {
      v: 1,
      geometry: { kind: 'rect', x: 0, y: 0, width: 0.05, height: 0.05 },
      start: 0,
      end: null,
    };
    expect(coerceRegion({ ...presentation, color: 2 })?.color).toBe(2);
    expect(coerceRegion({ ...presentation, color: 99 })?.color).toBeUndefined();
    expect(coerceRegion({ ...presentation, color: 1.5 })?.color).toBeUndefined();
  });

  it('leastUsedColorIndex picks the least-used slot (lowest index breaks ties)', () => {
    // Empty node → the first slot.
    expect(leastUsedColorIndex([])).toBe(0);
    // Slot 0 taken → next pick avoids it (slot 1, the next least-used).
    expect(leastUsedColorIndex([{ id: 'x', color: 0 }])).toBe(1);
    // Slots 0 and 1 taken once each → tie at 0 usage from slot 2 up; lowest wins.
    expect(
      leastUsedColorIndex([
        { id: 'x', color: 0 },
        { id: 'y', color: 1 },
      ])
    ).toBe(2);
  });

  it('leastUsedColorIndex counts a region WITHOUT a stored index by its hash hue', () => {
    // Two hash-coloured regions that COLLIDE onto one slot leave every OTHER slot
    // free; the pick must avoid the doubled slot (the "two regions, same colour" bug).
    const hashIdxA = REGION_COLORS.indexOf(regionColorForId('a'));
    const picked = leastUsedColorIndex([
      { id: 'a' }, // hash → some slot
      { id: 'a' }, // same hash slot again (simulated collision)
    ]);
    expect(picked).not.toBe(hashIdxA);
  });
});

describe('layoutTimeline — the region-browser track (sprint 2)', () => {
  const reg = (start: number, end: number | null): VideoRegion => ({
    v: 1,
    geometry: { kind: 'rect', x: 0, y: 0, width: 0.1, height: 0.1 },
    start,
    end,
  });

  it('places non-overlapping regions all on row 0', () => {
    const { bars, rows } = layoutTimeline(
      [
        { id: 'a', region: reg(0, 10) },
        { id: 'b', region: reg(10, 20) }, // touches a's end — still fits row 0
        { id: 'c', region: reg(30, 40) },
      ],
      100
    );
    expect(rows).toBe(1);
    expect(bars.every((b) => b.row === 0)).toBe(true);
  });

  it('stacks overlapping regions onto separate rows', () => {
    const { bars, rows } = layoutTimeline(
      [
        { id: 'a', region: reg(0, 30) },
        { id: 'b', region: reg(10, 40) }, // overlaps a → row 1
        { id: 'c', region: reg(20, 25) }, // overlaps both → row 2
      ],
      100
    );
    expect(rows).toBe(3);
    const byId = Object.fromEntries(bars.map((b) => [b.id, b.row]));
    expect(byId.a).toBe(0);
    expect(byId.b).toBe(1);
    expect(byId.c).toBe(2);
  });

  it('runs an open-ended window (end: null) to the duration', () => {
    const { bars } = layoutTimeline([{ id: 'a', region: reg(5, null) }], 60);
    expect(bars[0].start).toBe(5);
    expect(bars[0].end).toBe(60);
  });

  it('clamps a bar end to the duration and guarantees a non-zero span', () => {
    const { bars } = layoutTimeline(
      [
        { id: 'a', region: reg(10, 999) }, // end past duration → clamped
        { id: 'b', region: reg(50, 50) }, // zero-width → widened to ≥ start
      ],
      100
    );
    const byId = Object.fromEntries(bars.map((b) => [b.id, b]));
    expect(byId.a.end).toBe(100);
    expect(byId.b.end).toBeGreaterThanOrEqual(byId.b.start);
  });

  it('reserves at least one row even with no regions', () => {
    const { bars, rows } = layoutTimeline([], 100);
    expect(bars).toEqual([]);
    expect(rows).toBe(1);
  });

  it('row assignment is a pure function of the windows — independent of input order', () => {
    // Same three regions, shuffled input order → identical row map. Rows must never
    // depend on which order the caller happens to pass regions (nor, by extension,
    // on which one is selected/dragged — the component passes them in a stable
    // hotspot order, but the layout itself owns the determinism).
    const regs = [
      { id: 'a', region: reg(0, 30) },
      { id: 'b', region: reg(10, 40) },
      { id: 'c', region: reg(20, 25) },
    ];
    const forward = layoutTimeline(regs, 100);
    const shuffled = layoutTimeline([regs[2], regs[0], regs[1]], 100);
    const rowMap = (r: ReturnType<typeof layoutTimeline>) =>
      Object.fromEntries(r.bars.map((b) => [b.id, b.row]));
    expect(rowMap(shuffled)).toEqual(rowMap(forward));
    expect(shuffled.rows).toBe(forward.rows);
  });

  it('a selected/dragged bar never changes any row (no lift reflow)', () => {
    // The row a bar sits on is fixed by the region windows. Selecting or dragging a
    // bar must NOT move it (or anything else) to a new row — the earlier "grab a bar
    // and it jumps below its neighbour" bug. There is no lift arg anymore: the same
    // input always yields the same row map, so this is stability by construction.
    const regs = [
      { id: 'a', region: reg(0, 10) },
      { id: 'b', region: reg(20, 30) },
    ];
    const before = layoutTimeline(regs, 100);
    const afterSelect = layoutTimeline(regs, 100); // "selecting b" changes no input
    expect(afterSelect).toEqual(before);
    // Non-overlapping windows stay packed on row 0 regardless.
    expect(before.rows).toBe(1);
    expect(before.bars.every((b) => b.row === 0)).toBe(true);
  });
});

describe('timeline lane geometry — uniform lanes so selection never reflows', () => {
  it('track height is a pure function of row count (never of selection)', () => {
    // Same rows → same height whether or not a bar is selected: there is no
    // selection input to timelineTrackHeight, so selecting can't resize the track.
    expect(timelineTrackHeight(1)).toBe(TIMELINE_LANE_H + 2 * TIMELINE_TRACK_PAD);
    expect(timelineTrackHeight(3)).toBe(3 * TIMELINE_LANE_H + 2 * TIMELINE_TRACK_PAD);
    // Fail-safe: a non-positive/NaN row count reserves one lane.
    expect(timelineTrackHeight(0)).toBe(timelineTrackHeight(1));
    expect(timelineTrackHeight(NaN)).toBe(timelineTrackHeight(1));
  });

  it('thin and fat bars share a lane centre — selecting grows in place, no jump', () => {
    const thinTop = timelineBarTop(0, TIMELINE_BAR_THIN_H);
    const fatTop = timelineBarTop(0, TIMELINE_BAR_FAT_H);
    const thinCentre = thinTop + TIMELINE_BAR_THIN_H / 2;
    const fatCentre = fatTop + TIMELINE_BAR_FAT_H / 2;
    expect(thinCentre).toBeCloseTo(fatCentre);
  });

  it('the fat (selected) bar fits inside its lane and never overflows a neighbour', () => {
    // A fat bar in row 0 must stay above the start of row 1 — the "selected bar
    // paints over the bar below" bug is impossible when the geometry closes.
    const fatTop = timelineBarTop(0, TIMELINE_BAR_FAT_H);
    const fatBottom = fatTop + TIMELINE_BAR_FAT_H;
    const nextLaneTop = timelineBarTop(1, TIMELINE_BAR_FAT_H);
    expect(fatBottom).toBeLessThanOrEqual(nextLaneTop);
    // And there is a real free gap between adjacent fat bars (the click-to-seek band).
    expect(nextLaneTop - fatBottom).toBe(TIMELINE_LANE_GAP);
  });

  it('centres bars within a positive top offset (no bar clipped at the track edge)', () => {
    expect(timelineBarTop(0, TIMELINE_BAR_FAT_H)).toBeGreaterThanOrEqual(TIMELINE_TRACK_PAD);
    // Fail-safe on a bad row index folds to row 0.
    expect(timelineBarTop(-1, TIMELINE_BAR_FAT_H)).toBe(timelineBarTop(0, TIMELINE_BAR_FAT_H));
  });
});

describe('fallbackDuration — track scale before the player reports length', () => {
  const reg = (start: number, end: number | null): VideoRegion => ({
    v: 1,
    geometry: { kind: 'rect', x: 0, y: 0, width: 0.1, height: 0.1 },
    start,
    end,
  });

  it('defaults to 60s with no regions', () => {
    expect(fallbackDuration([])).toBe(60);
  });

  it('uses the furthest closed window end + a 30s tail', () => {
    expect(fallbackDuration([{ region: reg(0, 40) }, { region: reg(10, 22) }])).toBe(70);
  });

  it('uses an open window start when no end is set', () => {
    expect(fallbackDuration([{ region: reg(15, null) }])).toBe(45);
  });
});

describe('timeline drag math (sprint 3) — px↔seconds + window mutation', () => {
  const reg = (start: number, end: number | null): VideoRegion => ({
    v: 1,
    geometry: { kind: 'rect', x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
    start,
    end,
  });

  describe('xToSeconds', () => {
    it('maps a pointer X to a time on the duration scale', () => {
      expect(xToSeconds(50, 0, 100, 200)).toBe(100); // halfway → half the duration
      expect(xToSeconds(25, 0, 100, 200)).toBe(50);
    });
    it('clamps past either end and fails safe on a bad track/duration', () => {
      expect(xToSeconds(-10, 0, 100, 200)).toBe(0);
      expect(xToSeconds(999, 0, 100, 200)).toBe(200);
      expect(xToSeconds(50, 0, 0, 200)).toBe(0); // zero-width track
      expect(xToSeconds(50, 0, 100, 0)).toBe(0); // no duration
    });
    it('accounts for the track left offset', () => {
      expect(xToSeconds(120, 20, 100, 100)).toBe(100); // (120-20)/100 * 100
    });
  });

  describe('moveWindow', () => {
    it('shifts start and end together, preserving the span', () => {
      expect(moveWindow(reg(22, 31.5), 5, 200)).toEqual(reg(27, 36.5));
      expect(moveWindow(reg(22, 31.5), -2, 200)).toEqual(reg(20, 29.5));
    });
    it('clamps at 0 without shrinking the span (delta past the start)', () => {
      expect(moveWindow(reg(10, 30), -50, 200)).toEqual(reg(0, 20));
    });
    it('clamps at duration without shrinking the span (delta past the end)', () => {
      expect(moveWindow(reg(180, 195), 50, 200)).toEqual(reg(185, 200));
    });
    it('moves only the start and keeps end null for an open window', () => {
      expect(moveWindow(reg(20, null), 10, 200)).toEqual(reg(30, null));
      expect(moveWindow(reg(20, null), -50, 200)).toEqual(reg(0, null));
      expect(moveWindow(reg(20, null), 999, 200)).toEqual(reg(200, null));
    });
  });

  describe('resizeStart', () => {
    it('sets the start independently of the end', () => {
      expect(resizeStart(reg(22, 40), 30, 200)).toEqual(reg(30, 40));
    });
    it('never crosses the end — clamps to end − MIN_WINDOW', () => {
      expect(resizeStart(reg(22, 40), 45, 200)).toEqual(reg(40 - MIN_WINDOW, 40));
    });
    it('clamps at 0 and, for an open window, at duration − MIN_WINDOW', () => {
      expect(resizeStart(reg(22, 40), -5, 200)).toEqual(reg(0, 40));
      expect(resizeStart(reg(22, null), 999, 200)).toEqual(reg(200 - MIN_WINDOW, null));
    });
  });

  describe('resizeEnd', () => {
    it('sets the end independently of the start', () => {
      expect(resizeEnd(reg(22, 31.5), 40, 200)).toEqual(reg(22, 40));
    });
    it('never crosses the start — clamps to start + MIN_WINDOW', () => {
      expect(resizeEnd(reg(22, 40), 10, 200)).toEqual(reg(22, 22 + MIN_WINDOW));
    });
    it('clamps to the duration', () => {
      expect(resizeEnd(reg(22, 40), 999, 200)).toEqual(reg(22, 200));
    });
    it('makes an open window concrete at the dragged time', () => {
      expect(resizeEnd(reg(22, null), 55, 200)).toEqual(reg(22, 55));
    });
  });

  // Regression: a drag whose pointer leaves the track (capture lost, out-of-range
  // client coords) must NEVER emit NaN/invalid — the persist-on-release path runs
  // coerceRegion, and an invalid window would be dropped (the "drag deleted my
  // region" bug). The pure helpers clamp/sanitize so every result stays valid.
  describe('out-of-track / non-finite pointer coords stay clamped-valid', () => {
    it('never emits NaN for non-finite inputs (returns the region unchanged)', () => {
      expect(xToSeconds(NaN, 0, 100, 200)).toBe(0);
      expect(Number.isFinite(xToSeconds(NaN, 0, 100, 200))).toBe(true);
      expect(moveWindow(reg(22, 31.5), NaN, 200)).toEqual(reg(22, 31.5));
      expect(resizeStart(reg(22, 40), NaN, 200)).toEqual(reg(22, 40));
      expect(resizeEnd(reg(22, 40), NaN, 200)).toEqual(reg(22, 40));
    });
    it('extreme out-of-range coords produce coerceRegion-valid windows', () => {
      expect(coerceRegion(resizeStart(reg(22, 40), -9999, 200))).not.toBeNull();
      expect(coerceRegion(resizeEnd(reg(22, 40), 9999, 200))).not.toBeNull();
      expect(coerceRegion(moveWindow(reg(180, 195), 99999, 200))).not.toBeNull();
      expect(coerceRegion(moveWindow(reg(10, 30), -99999, 200))).not.toBeNull();
    });
  });
});

describe('roundVideoTime — human-scale authoring precision', () => {
  it('rounds finite positive seconds to tenths and fails closed otherwise', () => {
    expect(roundVideoTime(62.81741573033708)).toBe(62.8);
    expect(roundVideoTime(1.25)).toBe(1.3);
    expect(roundVideoTime(-1)).toBe(0);
    expect(roundVideoTime(NaN)).toBe(0);
  });
});

describe('createdRegionStartTime — immediate authoring visibility', () => {
  it('floors to tenths so a fresh region never starts after the paused playhead', () => {
    for (const currentTime of [0.04, 0.05, 1.24, 1.25, 62.899]) {
      const start = createdRegionStartTime(currentTime);
      expect(start).toBeLessThanOrEqual(currentTime);
      expect(start * 10).toBe(Math.floor(start * 10));
    }
    expect(createdRegionStartTime(1.25)).toBe(1.2);
  });

  it('fails closed for non-positive and non-finite times', () => {
    expect(createdRegionStartTime(-1)).toBe(0);
    expect(createdRegionStartTime(NaN)).toBe(0);
    expect(createdRegionStartTime(Infinity)).toBe(0);
  });
});

describe('clampStartAt — the timeline start-at marker clamp (video-stage sweep)', () => {
  it('keeps an in-range value on the duration scale', () => {
    expect(clampStartAt(30, 200)).toBe(30);
    expect(clampStartAt(0.5, 200)).toBe(0.5);
  });
  it('clamps to [0, duration]', () => {
    expect(clampStartAt(999, 200)).toBe(200); // past the end pins to duration
    expect(clampStartAt(-10, 200)).toBe(0); // negative → 0 (cleared)
    expect(clampStartAt(200, 200)).toBe(200);
  });
  it('treats ≤0 as 0 (a cleared start-at — no negative/no-op seek)', () => {
    expect(clampStartAt(0, 200)).toBe(0);
    expect(clampStartAt(-0.0001, 200)).toBe(0);
  });
  it('never emits a non-finite value (∞/NaN seconds are invalid → 0, fail-closed)', () => {
    expect(clampStartAt(NaN, 200)).toBe(0);
    expect(clampStartAt(Infinity, 200)).toBe(0);
    expect(clampStartAt(-Infinity, 200)).toBe(0);
    for (const v of [clampStartAt(NaN, 200), clampStartAt(Infinity, 200), clampStartAt(50, 200)])
      expect(Number.isFinite(v)).toBe(true);
  });
  it('before the player reports a length (duration ≤ 0), only floors at 0', () => {
    expect(clampStartAt(45, 0)).toBe(45); // no upper bound yet
    expect(clampStartAt(45, NaN)).toBe(45);
    expect(clampStartAt(-5, 0)).toBe(0);
    expect(clampStartAt(Infinity, 0)).toBe(0); // non-finite seconds → 0 even with no cap
  });
});

describe('isPlaybackActive — scrub-flash guard classifier (video-stage sweep)', () => {
  it('true when playing', () => {
    expect(isPlaybackActive({ playing: true })).toBe(true);
  });
  it('folds transient scrub states into active (HTML5 seeking, YouTube buffering)', () => {
    expect(isPlaybackActive({ playing: false, seeking: true })).toBe(true);
    expect(isPlaybackActive({ playing: false, buffering: true })).toBe(true);
    expect(isPlaybackActive({ seeking: true })).toBe(true);
    expect(isPlaybackActive({ buffering: true })).toBe(true);
  });
  it('false only on a genuine idle pause (nothing active)', () => {
    expect(isPlaybackActive({ playing: false, seeking: false, buffering: false })).toBe(false);
    expect(isPlaybackActive({})).toBe(false);
  });
  it('exposes a sane pause grace (a positive, sub-second flash window)', () => {
    expect(PAUSE_GRACE_MS).toBeGreaterThan(0);
    expect(PAUSE_GRACE_MS).toBeLessThanOrEqual(1000);
  });
});

describe('hotspotsInteractive — play-button steal fix (regions round 3)', () => {
  it('PLAY hotspots are inert until playback has first started', () => {
    expect(hotspotsInteractive('play', false)).toBe(false); // pre-start: play control reachable
    expect(hotspotsInteractive('play', true)).toBe(true); // after first play: hotspots live
  });
  it('edit and view are always interactive (never gate on hasStarted)', () => {
    expect(hotspotsInteractive('edit', false)).toBe(true);
    expect(hotspotsInteractive('view', false)).toBe(true);
  });
});

describe('timelineKeyIntent — slider keyboard contract', () => {
  it('steps 0.1s on arrows and 1s with Shift', () => {
    expect(timelineKeyIntent('ArrowLeft', false)).toEqual({ kind: 'step', delta: -0.1 });
    expect(timelineKeyIntent('ArrowRight', false)).toEqual({ kind: 'step', delta: 0.1 });
    expect(timelineKeyIntent('ArrowLeft', true)).toEqual({ kind: 'step', delta: -1 });
    expect(timelineKeyIntent('ArrowRight', true)).toEqual({ kind: 'step', delta: 1 });
  });

  it('treats ArrowUp as increase and ArrowDown as decrease (ARIA slider pattern)', () => {
    expect(timelineKeyIntent('ArrowUp', false)).toEqual({ kind: 'step', delta: 0.1 });
    expect(timelineKeyIntent('ArrowDown', false)).toEqual({ kind: 'step', delta: -0.1 });
    expect(timelineKeyIntent('ArrowUp', true)).toEqual({ kind: 'step', delta: 1 });
    expect(timelineKeyIntent('ArrowDown', true)).toEqual({ kind: 'step', delta: -1 });
  });

  it('maps Home/End to the bounds and leaves every other key alone', () => {
    expect(timelineKeyIntent('Home', false)).toEqual({ kind: 'bound', to: 'min' });
    expect(timelineKeyIntent('End', true)).toEqual({ kind: 'bound', to: 'max' });
    for (const key of ['Enter', ' ', 'PageUp', 'PageDown', 'a']) {
      expect(timelineKeyIntent(key, false)).toBeNull();
    }
  });
});

describe('watchRequirementFor — a gate only exists where a video is rendered', () => {
  const CLIP = 'https://example.invalid/clip.mp4';

  it('reports a valid requirement on a video Scene', () => {
    expect(
      watchRequirementFor(
        node({ sceneMode: 'video', video: { src: CLIP, requireWatch: { v: 1 } } })
      )
    ).toBe('valid');
  });

  it('reports a malformed requirement as invalid, so the gate can fail closed', () => {
    expect(
      watchRequirementFor(
        node({ sceneMode: 'video', video: { src: CLIP, requireWatch: { v: 2 } as never } })
      )
    ).toBe('invalid');
  });

  it('is ABSENT outside video Mode, even though the field is still stored', () => {
    // REGRESSION (review F4): the runtime resolves no video config outside video
    // Mode, so a surviving `requireWatch` read as present there produced a gate with
    // no source key — `invalid`, a permanent forward block, with the gate control
    // itself only reachable from the video rail. The field is preserved, not
    // deleted: switching back to video re-arms it.
    const nonVideoModes = ['decision', 'slides', 'quiz', 'image', 'custom'] as const;
    for (const mode of nonVideoModes) {
      const scene = node({ sceneMode: mode, video: { src: CLIP, requireWatch: { v: 1 } } });
      expect(isVideoModeScene(scene)).toBe(false);
      expect(watchRequirementFor(scene)).toBe('absent');
    }
    // ...and a malformed one outside video Mode is absent too, not invalid.
    expect(
      watchRequirementFor(
        node({ sceneMode: 'quiz', video: { src: CLIP, requireWatch: 7 as never } })
      )
    ).toBe('absent');
  });

  it('falls back to the legacy rule when no Mode is persisted: a usable video config', () => {
    const legacy = node({ video: { src: CLIP, requireWatch: { v: 1 } } });
    expect(isVideoModeScene(legacy)).toBe(true);
    expect(watchRequirementFor(legacy)).toBe('valid');

    const noVideo = node({});
    expect(isVideoModeScene(noVideo)).toBe(false);
    expect(watchRequirementFor(noVideo)).toBe('absent');
    expect(watchRequirementFor(null)).toBe('absent');
  });

  it('is absent on a video Scene that carries no requirement at all', () => {
    expect(watchRequirementFor(node({ sceneMode: 'video', video: { src: CLIP } }))).toBe('absent');
  });
});
