/**
 * "Preview as": the Builder Preview's own copy of the Player's View settings,
 * plus a screen to preview on.
 *
 * Each value starts from what this browser's Player would use for the Scene
 * (read only from the View cascade). Changing one here records a local preview
 * override. Nothing in this module writes the View cascade, browser settings or
 * Scenario data; the overrides live only in memory for this Builder tab.
 */
import { writable } from 'svelte/store';
import type { AppTheme } from '@/lib/theme/appTheme';
import type { SlidesDisplayLayout } from './presentationSettings';
import {
  resolveChoiceTextSize,
  resolveViewValue,
  type ViewCascadeV1,
  type ViewKey,
  type ViewSceneType,
  type ViewTarget,
  type ViewValues,
} from './viewCascade';

export interface PreviewScreen {
  id: string;
  label: string;
  /** Short label for the toolbar button. */
  short: string;
  /** Browser viewport in CSS pixels: what the Player actually lays out in. */
  width: number;
  height: number;
  /** Plain description shown under the picker. */
  help: string;
  /** Touch screens use the Player's automatic Keep shape framing. */
  touch?: boolean;
}

/** Windowed browsers lose about this much height to tabs and the address bar. */
const BROWSER_BARS = 111;

export const PREVIEW_SCREENS = [
  {
    id: 'laptop',
    label: 'Laptop 1920x1080',
    short: 'Laptop',
    width: 1920,
    height: 1080 - BROWSER_BARS,
    help: 'A 1920x1080 screen at 100 percent, in a browser window with tabs and address bar.',
  },
  {
    id: 'scaled-laptop',
    label: 'Scaled laptop 1366x768',
    short: '1366x768',
    width: 1366,
    height: 768 - BROWSER_BARS,
    help: 'A small or scaled laptop screen, in a browser window. The tightest common desktop.',
  },
  {
    id: 'hd-150',
    label: '1280x720 at 150%',
    short: '1280x720',
    width: 1280,
    height: 720 - BROWSER_BARS,
    help: 'A 1920x1080 screen with Windows display scaling at 150 percent, in a browser window.',
  },
  {
    id: 'projector',
    label: 'Projector 1920x1080',
    short: 'Projector',
    width: 1920,
    height: 1080,
    help: 'A room screen or projector with the browser in full screen.',
  },
  {
    id: 'tablet',
    label: 'Tablet',
    short: 'Tablet',
    width: 1024,
    height: 700,
    touch: true,
    help: 'A tablet held sideways. Touch screens always keep the slide shape.',
  },
  {
    id: 'phone',
    label: 'Phone',
    short: 'Phone',
    width: 393,
    height: 660,
    touch: true,
    help: 'A phone held upright. Touch screens always keep the slide shape.',
  },
] as const satisfies readonly PreviewScreen[];

export type PreviewScreenId = (typeof PREVIEW_SCREENS)[number]['id'];
/** `pane` is the Builder's own preview: fitted to the pane, no screen. */
export type PreviewScreenChoice = PreviewScreenId | 'pane';

export function previewScreen(id: PreviewScreenChoice): PreviewScreen | null {
  return PREVIEW_SCREENS.find((screen) => screen.id === id) ?? null;
}

export interface PreviewViewOverrides {
  screen: PreviewScreenChoice;
  /** Null follows the Builder's own Appearance. */
  appearance: AppTheme | null;
  values: ViewValues;
}

export const EMPTY_PREVIEW_VIEW: PreviewViewOverrides = {
  screen: 'pane',
  appearance: null,
  values: {},
};

/** Session-only, never persisted. */
export const previewViewStore = writable<PreviewViewOverrides>(EMPTY_PREVIEW_VIEW);

export interface EffectivePreviewView {
  screen: PreviewScreen | null;
  appearance: AppTheme | null;
  textSize: NonNullable<ViewValues['textSize']>;
  choiceTextSize: NonNullable<ViewValues['choiceTextSize']>;
  slideColors: NonNullable<ViewValues['slideColors']>;
  slideSize: NonNullable<ViewValues['slideSize']>;
  decisionSize: NonNullable<ViewValues['decisionSize']>;
  /** Keys changed in Preview, so the control can say they differ from the Player. */
  changed: ViewKey[];
}

/** Preview override, else what this browser's Player would use for the Scene. */
export function effectivePreviewView(
  overrides: PreviewViewOverrides,
  cascade: ViewCascadeV1,
  target: ViewTarget
): EffectivePreviewView {
  const pick = <K extends ViewKey>(key: K, type: ViewSceneType) =>
    (overrides.values[key] ??
      resolveViewValue(cascade, key, { ...target, type: target.type ?? type })
        .value) as NonNullable<ViewValues[K]>;
  return {
    screen: previewScreen(overrides.screen),
    appearance: overrides.appearance,
    textSize: pick('textSize', 'slides'),
    choiceTextSize:
      overrides.values.choiceTextSize ?? resolveChoiceTextSize(cascade, target.scene).value,
    slideColors: pick('slideColors', 'slides'),
    slideSize: pick('slideSize', 'slides'),
    decisionSize: pick('decisionSize', 'decision'),
    changed: (Object.keys(overrides.values) as ViewKey[]).filter(
      (key) => overrides.values[key] !== undefined
    ),
  };
}

/** Record one Preview-only value. Returns a new object; the input is unchanged. */
export function setPreviewValue<K extends ViewKey>(
  overrides: PreviewViewOverrides,
  key: K,
  value: ViewValues[K]
): PreviewViewOverrides {
  return { ...overrides, values: { ...overrides.values, [key]: value } };
}

/** Back to what the Player uses; keeps the chosen screen. */
export function matchPlayerSettings(overrides: PreviewViewOverrides): PreviewViewOverrides {
  return { ...overrides, appearance: null, values: {} };
}

/** The Player frames slides on touch screens with Keep shape, whatever is saved. */
export function previewSlidesLayout(view: EffectivePreviewView): SlidesDisplayLayout {
  return view.screen?.touch ? 'fit' : view.slideSize;
}

/** Scale that fits a screen inside the pane, never enlarging it. */
export function previewScreenScale(
  screen: Pick<PreviewScreen, 'width' | 'height'>,
  paneWidth: number,
  paneHeight: number
): number {
  if (!(paneWidth > 0) || !(paneHeight > 0)) return 1;
  const scale = Math.min(1, paneWidth / screen.width, paneHeight / screen.height);
  return Math.max(0.05, Math.floor(scale * 1000) / 1000);
}
