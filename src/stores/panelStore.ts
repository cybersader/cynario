/**
 * Panel layout store — persisted width + collapsed state for the builder's
 * resizable side panels (the Explorer left rail and the Scene editor's
 * Preview/Inspector aside).
 *
 * Desktop-only presentation state: mobile keeps its tab/sheet chrome and
 * simply ignores these values. Persistence follows settingsStore's
 * localStorage pattern (load on create, save on every change, SSR-guarded),
 * but with ONE KEY PER PANEL so panels stay independent.
 */

import { writable } from 'svelte/store';
import { safeSetItem } from '@/lib/safeStorage';

export interface PanelState {
  /** Explicit width in px; `null` = the panel's built-in (CSS) default. */
  width: number | null;
  /** Collapsed to the slim rail (desktop only). */
  collapsed: boolean;
}

const DEFAULT_STATE: PanelState = { width: null, collapsed: false };

// ── bounds ───────────────────────────────────────────────────────────────────

export interface PanelBounds {
  min: number;
  max: number;
  /** The width `width: null` resolves to (the CSS default), for reference. */
  defaultWidth: number;
}

/** Explorer (builder left rail): 220–420px; default = the classic w-60. */
export const EXPLORER_BOUNDS: PanelBounds = { min: 220, max: 420, defaultWidth: 240 };

/** Scene-editor right aside: min 300px; max = 60% of its split container. */
export const INSPECTOR_MIN = 300;
export const INSPECTOR_MAX_FRACTION = 0.6;

/** Upper clamp for the editor's right aside, given its container width. */
export function inspectorMaxWidth(containerWidth: number): number {
  return Math.max(INSPECTOR_MIN, Math.round(containerWidth * INSPECTOR_MAX_FRACTION));
}

/**
 * Preview track (split-rail variant): the persisted PANE is a HEIGHT here, not a
 * width — `PanelState.width` doubles as the along-axis size and `collapsed` is
 * the peek state. `clampPanelWidth` is axis-agnostic, so the same clamp/sanitize
 * path guards a restored height. Min 180; max ~70% of the aside so the work pane
 * above it always keeps a usable share.
 */
export const PREVIEW_MIN = 180;
export const PREVIEW_MAX_FRACTION = 0.7;

/** Upper clamp for the preview track, given the aside's live height. */
export function previewMaxHeight(containerHeight: number): number {
  return Math.max(PREVIEW_MIN, Math.round(containerHeight * PREVIEW_MAX_FRACTION));
}

// ── pure helpers (unit-tested) ───────────────────────────────────────────────

/**
 * Clamp a panel width into [min, max]. Defensive: a non-finite width (corrupt
 * persistence) and an inverted range (tiny container ⇒ max < min) both resolve
 * to `min` — the panel never restores to something unusable.
 */
export function clampPanelWidth(width: number, min: number, max: number): number {
  if (!Number.isFinite(width)) return min;
  const hi = Math.max(min, max);
  return Math.min(hi, Math.max(min, Math.round(width)));
}

/**
 * Shape-check a persisted value into a valid PanelState. Anything that isn't a
 * positive finite width falls back to `null` (= default width); `collapsed`
 * must be literally `true` to stick. Never throws on hostile/corrupt input.
 */
export function sanitizePanelState(raw: unknown): PanelState {
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_STATE };
  const r = raw as Record<string, unknown>;
  const width =
    typeof r.width === 'number' && Number.isFinite(r.width) && r.width > 0
      ? Math.round(r.width)
      : null;
  return { width, collapsed: r.collapsed === true };
}

// ── persisted per-panel store ────────────────────────────────────────────────

export interface PanelStore {
  subscribe: (run: (value: PanelState) => void) => () => void;
  /** Set an explicit width in px, or `null` to return to the default. */
  setWidth: (width: number | null) => void;
  setCollapsed: (collapsed: boolean) => void;
  toggleCollapsed: () => void;
  reset: () => void;
}

export function createPanelStore(storageKey: string): PanelStore {
  function load(): PanelState {
    if (typeof window === 'undefined') return { ...DEFAULT_STATE };
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored) return sanitizePanelState(JSON.parse(stored));
    } catch (e) {
      console.warn('Failed to load panel state:', e);
    }
    return { ...DEFAULT_STATE };
  }

  function save(state: PanelState): void {
    if (typeof window === 'undefined') return;
    safeSetItem(storageKey, JSON.stringify(state));
  }

  const store = writable<PanelState>(load());
  store.subscribe(save);

  return {
    subscribe: store.subscribe,
    setWidth: (width) => store.update((s) => ({ ...s, width })),
    setCollapsed: (collapsed) => store.update((s) => ({ ...s, collapsed })),
    toggleCollapsed: () => store.update((s) => ({ ...s, collapsed: !s.collapsed })),
    reset: () => store.set({ ...DEFAULT_STATE }),
  };
}

// One key per panel (independent persistence).
export const EXPLORER_PANEL_KEY = 'cynario_panel_explorer';
export const INSPECTOR_PANEL_KEY = 'cynario_panel_inspector';
export const PREVIEW_PANEL_KEY = 'cynario_panel_preview';

/** The builder's left Explorer rail. */
export const explorerPanel = createPanelStore(EXPLORER_PANEL_KEY);
/** The Scene editor's right Preview/Inspector aside. */
export const inspectorPanel = createPanelStore(INSPECTOR_PANEL_KEY);
/**
 * The split-rail variant's preview track. `width` is reused as its persisted
 * HEIGHT and `collapsed` as the peek state (see PREVIEW_MIN / previewMaxHeight).
 */
export const previewPanel = createPanelStore(PREVIEW_PANEL_KEY);

/**
 * Auto-collapse signal for BOTH editor rails (owner, 2026-08-17 — option D).
 *
 * The Inspector lives in the Scene editor and the Explorer in the builder shell,
 * so neither can see the other's width decision — the same split that stopped
 * Full Preview from ever hiding the Explorer. The editor resolves the topology,
 * so it publishes here and the shell reads it.
 *
 * DISPLAY ONLY. It is deliberately NOT written into `explorerPanel` /
 * `inspectorPanel`: those persist, and folding an automatic collapse into them
 * would leave the author collapsed after they widened the window again.
 */
export const railsAutoCollapsed = writable(false);

/**
 * Is the editor in focus mode (Lab axis, owner 2026-08-19)?
 *
 * Lives here rather than inside `AiryEditor` because the SHELL owns the Escape
 * ladder — cancel a connection, then deselect, then close a panel, then leave
 * the editor. Focus has to be a rung in that ladder, above "leave the editor":
 * a window listener inside the editor cannot work, since the shell's own
 * listener is registered first and closes the editor before the editor's
 * handler ever sees the key.
 *
 * Display-only, exactly like `railsAutoCollapsed`: never written back to
 * `explorerPanel`/`inspectorPanel`, so leaving focus restores precisely the
 * rails the author had — including ones they had collapsed themselves.
 */
export const focusEngaged = writable(false);

/**
 * Did the author explicitly re-open a rail that the WIDTH had collapsed?
 *
 * `railsAutoCollapsed` is OR-ed into each rail's collapsed state, which made the
 * expand handle inert at the tablet band: the stored flag could be cleared and
 * the width term kept it shut, so clicking did nothing at all (owner report,
 * 2026-08-19). An automatic default has to yield to a deliberate act — otherwise
 * it is not a default, it is a lock.
 *
 * Per rail, because expanding the Inspector says nothing about the Explorer.
 * Display-only, like the signal it overrides, and cleared the moment the rails
 * stop being auto-collapsed — leaving the band (or leaving focus) restores the
 * automatic behaviour rather than making one impatient click permanent.
 */
export const explorerAutoOverride = writable(false);
export const inspectorAutoOverride = writable(false);

railsAutoCollapsed.subscribe((auto) => {
  if (auto) return;
  explorerAutoOverride.set(false);
  inspectorAutoOverride.set(false);
});
