/**
 * panelStore — persisted width/collapse state for the builder's resizable
 * side panels. Covers the pure clamp/sanitize helpers (what a restored
 * localStorage value goes through) and the per-panel persistence round-trip.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import {
  clampPanelWidth,
  sanitizePanelState,
  createPanelStore,
  inspectorMaxWidth,
  previewMaxHeight,
  previewPanel,
  EXPLORER_BOUNDS,
  INSPECTOR_MIN,
  PREVIEW_MIN,
  PREVIEW_PANEL_KEY,
} from './panelStore';

describe('clampPanelWidth', () => {
  it('passes through an in-range width (rounded)', () => {
    expect(clampPanelWidth(300, 200, 420)).toBe(300);
    expect(clampPanelWidth(300.6, 200, 420)).toBe(301);
  });

  it('clamps below min and above max', () => {
    expect(clampPanelWidth(50, 200, 420)).toBe(200);
    expect(clampPanelWidth(9999, 200, 420)).toBe(420);
  });

  it('keeps the Explorer minimum wide enough for its compact rail chrome', () => {
    expect(EXPLORER_BOUNDS.min).toBe(220);
    expect(clampPanelWidth(200, EXPLORER_BOUNDS.min, EXPLORER_BOUNDS.max)).toBe(220);
  });

  it('a persisted width saved on a wide monitor clamps to the panel bounds', () => {
    // e.g. Explorer restored from localStorage after the bounds shrank
    expect(clampPanelWidth(1200, EXPLORER_BOUNDS.min, EXPLORER_BOUNDS.max)).toBe(
      EXPLORER_BOUNDS.max
    );
  });

  it('non-finite input falls back to min (corrupt persistence)', () => {
    expect(clampPanelWidth(NaN, 200, 420)).toBe(200);
    expect(clampPanelWidth(Infinity, 200, 420)).toBe(200);
    expect(clampPanelWidth(-Infinity, 200, 420)).toBe(200);
  });

  it('an inverted range (tiny container ⇒ max < min) resolves to min', () => {
    expect(clampPanelWidth(500, 300, 100)).toBe(300);
    expect(clampPanelWidth(10, 300, 100)).toBe(300);
  });
});

describe('inspectorMaxWidth', () => {
  it('is 60% of the container, never below the minimum', () => {
    expect(inspectorMaxWidth(1000)).toBe(600);
    expect(inspectorMaxWidth(0)).toBe(INSPECTOR_MIN);
    expect(inspectorMaxWidth(100)).toBe(INSPECTOR_MIN);
  });
});

describe('previewMaxHeight (split-rail preview track — the HEIGHT axis)', () => {
  it('is ~70% of the aside height, never below the minimum', () => {
    expect(previewMaxHeight(1000)).toBe(700);
    expect(previewMaxHeight(0)).toBe(PREVIEW_MIN);
    // a short aside where 70% would fall under the floor clamps up to the min
    expect(previewMaxHeight(200)).toBe(PREVIEW_MIN);
  });
});

describe('previewPanel — clamp/sanitize reuse the axis-agnostic helpers on HEIGHT', () => {
  it('clampPanelWidth is axis-agnostic: a restored height clamps into [min, 70%]', () => {
    // a height saved on a tall monitor clamps down to 70% of the current aside
    expect(clampPanelWidth(900, PREVIEW_MIN, previewMaxHeight(800))).toBe(560);
    // a corrupt/too-small height clamps up to the floor
    expect(clampPanelWidth(40, PREVIEW_MIN, previewMaxHeight(800))).toBe(PREVIEW_MIN);
    // a degenerate aside (max < min) still resolves to the floor, never unusable
    expect(clampPanelWidth(500, PREVIEW_MIN, previewMaxHeight(0))).toBe(PREVIEW_MIN);
  });

  it('sanitizes a corrupt persisted height instead of throwing', () => {
    expect(sanitizePanelState({ width: 'tall', collapsed: 1 })).toEqual({
      width: null,
      collapsed: false,
    });
    expect(sanitizePanelState({ width: 260.4, collapsed: true })).toEqual({
      width: 260,
      collapsed: true,
    });
  });

  it('persists its HEIGHT (as width) + peek state under its own key', () => {
    localStorage.removeItem(PREVIEW_PANEL_KEY);
    previewPanel.reset();
    previewPanel.setWidth(240); // the along-axis height
    previewPanel.setCollapsed(true); // the peek state
    expect(JSON.parse(localStorage.getItem(PREVIEW_PANEL_KEY)!)).toEqual({
      width: 240,
      collapsed: true,
    });
    previewPanel.reset();
  });
});

describe('sanitizePanelState', () => {
  it('falls back to defaults on garbage input', () => {
    for (const raw of [null, undefined, 'x', 42, [], { width: '300', collapsed: 'yes' }]) {
      expect(sanitizePanelState(raw)).toEqual({ width: null, collapsed: false });
    }
  });

  it('keeps a valid width (rounded) and a literal true collapsed', () => {
    expect(sanitizePanelState({ width: 250.7, collapsed: true })).toEqual({
      width: 251,
      collapsed: true,
    });
  });

  it('rejects non-positive and non-finite widths', () => {
    expect(sanitizePanelState({ width: 0 }).width).toBeNull();
    expect(sanitizePanelState({ width: -50 }).width).toBeNull();
    expect(sanitizePanelState({ width: NaN }).width).toBeNull();
  });
});

describe('createPanelStore (persistence round-trip)', () => {
  const KEY = 'cynario_panel_test';

  beforeEach(() => {
    localStorage.removeItem(KEY);
  });

  it('starts at the defaults with nothing persisted', () => {
    const store = createPanelStore(KEY);
    expect(get(store)).toEqual({ width: null, collapsed: false });
  });

  it('persists width + collapsed under its own key and restores them', () => {
    const a = createPanelStore(KEY);
    a.setWidth(333);
    a.setCollapsed(true);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ width: 333, collapsed: true });

    // a fresh store (new session) restores the same state
    const b = createPanelStore(KEY);
    expect(get(b)).toEqual({ width: 333, collapsed: true });
  });

  it('sanitizes a corrupt persisted value instead of throwing', () => {
    localStorage.setItem(KEY, '{not json');
    expect(get(createPanelStore(KEY))).toEqual({ width: null, collapsed: false });

    localStorage.setItem(KEY, JSON.stringify({ width: 'wide', collapsed: 1 }));
    expect(get(createPanelStore(KEY))).toEqual({ width: null, collapsed: false });
  });

  it('toggleCollapsed flips without touching width; reset restores defaults', () => {
    const store = createPanelStore(KEY);
    store.setWidth(360);
    store.toggleCollapsed();
    expect(get(store)).toEqual({ width: 360, collapsed: true });
    store.toggleCollapsed();
    expect(get(store)).toEqual({ width: 360, collapsed: false });
    store.reset();
    expect(get(store)).toEqual({ width: null, collapsed: false });
  });
});
