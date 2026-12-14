/**
 * The slide colors each solo run actually showed, so the run PDF prints slides the way they
 * looked when they were played rather than with today's View setting.
 *
 * For every Slides scene visit the Player records the resolved choice as it was when the scene
 * was last on screen in that visit: `deck` for the deck's own colors, or the app Appearance name
 * whose palette "Use app colors" applied. It is a display preference only. No scene content,
 * title or text is stored; only scene ids, visit numbers and one closed-set value.
 *
 * One localStorage key per Scenario, `cynario_run_slide_colors::<scenarioId>`, holding at most
 * MAX_RUNS runs of at most MAX_VISITS visits each. A run is identified by its PlayLog `created`
 * time, which the solo run record keeps, so a visit can be recorded before the run has a history
 * id (history starts with the first choice). Deleting a solo run deletes its record.
 *
 * Presented runs are not recorded: Presenter surfaces always show the deck's own colors, so the
 * PDF prints them that way for every presented run.
 */
import { isRoomCanvas, type RoomCanvas } from '@/lib/slides/roomSurface';
import { safeSetItem } from '@/lib/safeStorage';

export const RUN_SLIDE_COLORS_FORMAT = 'cynario-run-slide-colors/1' as const;
export const RUN_SLIDE_COLORS_MAX_RUNS = 40;
export const RUN_SLIDE_COLORS_MAX_VISITS = 120;
const MAX_ID = 200;
const MAX_CHARS = 256 * 1024;

/** What a Slides scene visit showed: the deck's own colors or an app Appearance palette. */
export type RunSlideColor = 'deck' | RoomCanvas;

export const isRunSlideColor = (value: unknown): value is RunSlideColor =>
  value === 'deck' || isRoomCanvas(value);

interface StoredRun {
  /** The PlayLog `created` time of the run. */
  readonly log: string;
  /** `<visit>:<sceneId>` to the color shown. */
  readonly scenes: Record<string, RunSlideColor>;
}

export const runSlideColorsKey = (scenarioId: string) =>
  `cynario_run_slide_colors::${encodeURIComponent(scenarioId)}`;

const defaultStorage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

const visitKey = (sceneId: string, visit: number) => `${visit}:${sceneId}`;
const validId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_ID;
const validVisit = (value: number) => Number.isSafeInteger(value) && value >= 1 && value <= 10_000;

function readAll(scenarioId: string, storage: Storage | null): StoredRun[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(runSlideColorsKey(scenarioId));
    if (!raw || raw.length > MAX_CHARS) return [];
    const value = JSON.parse(raw) as { format?: unknown; runs?: unknown };
    if (value?.format !== RUN_SLIDE_COLORS_FORMAT || !Array.isArray(value.runs)) return [];
    const runs: StoredRun[] = [];
    for (const run of value.runs.slice(-RUN_SLIDE_COLORS_MAX_RUNS)) {
      if (!run || typeof run !== 'object' || !validId(run.log)) continue;
      const scenes: Record<string, RunSlideColor> = {};
      const entries = Object.entries((run.scenes ?? {}) as Record<string, unknown>);
      for (const [key, color] of entries.slice(-RUN_SLIDE_COLORS_MAX_VISITS)) {
        const match = /^(\d{1,5}):(.+)$/s.exec(key);
        if (match && validId(match[2]) && isRunSlideColor(color)) scenes[key] = color;
      }
      runs.push({ log: run.log, scenes });
    }
    return runs;
  } catch {
    return [];
  }
}

function writeAll(scenarioId: string, runs: StoredRun[], storage: Storage | null): boolean {
  if (!storage) return false;
  const key = runSlideColorsKey(scenarioId);
  if (!runs.length) {
    try {
      storage.removeItem(key);
      return true;
    } catch {
      return false;
    }
  }
  const raw = JSON.stringify({ format: RUN_SLIDE_COLORS_FORMAT, runs });
  if (raw.length > MAX_CHARS) return false;
  if (storage === defaultStorage()) return safeSetItem(key, raw);
  try {
    storage.setItem(key, raw);
    return true;
  } catch {
    return false;
  }
}

/** The visit number of the scene the run is on now, counted the way run reports count it
 * (1 + earlier steps on the same scene). Null when the last step is not that scene. */
export function sceneVisitNumber(
  steps: readonly { readonly nodeId: string }[],
  sceneId: string
): number | null {
  if (steps.at(-1)?.nodeId !== sceneId) return null;
  return steps.filter((step) => step.nodeId === sceneId).length;
}

/** Record the color a Slides scene visit is showing now. A later call for the same visit
 * replaces it, so the record keeps what the visit ended with. Returns false when not stored. */
export function recordRunSlideColor(
  scenarioId: string,
  logCreated: string,
  sceneId: string,
  visit: number,
  color: RunSlideColor,
  storage: Storage | null = defaultStorage()
): boolean {
  if (!validId(scenarioId) || !validId(logCreated) || !validId(sceneId) || !validVisit(visit))
    return false;
  if (!isRunSlideColor(color)) return false;
  const runs = readAll(scenarioId, storage);
  const index = runs.findIndex((run) => run.log === logCreated);
  const run = index >= 0 ? runs.splice(index, 1)[0] : { log: logCreated, scenes: {} };
  const key = visitKey(sceneId, visit);
  if (run.scenes[key] === color && index === runs.length) return true;
  const scenes = { ...run.scenes };
  delete scenes[key];
  scenes[key] = color;
  const keys = Object.keys(scenes);
  for (const old of keys.slice(0, Math.max(0, keys.length - RUN_SLIDE_COLORS_MAX_VISITS)))
    delete scenes[old];
  runs.push({ log: logCreated, scenes });
  while (runs.length > RUN_SLIDE_COLORS_MAX_RUNS) runs.shift();
  return writeAll(scenarioId, runs, storage);
}

/** The recorded colors of one run, as a lookup by scene and visit. Undefined when the run, or
 * that visit, has no record (older runs): callers fall back to the device's View setting. */
export function readRunSlideColors(
  scenarioId: string,
  logCreated: string,
  storage: Storage | null = defaultStorage()
): ((sceneId: string, visit: number) => RunSlideColor | undefined) | null {
  const run = readAll(scenarioId, storage).find((entry) => entry.log === logCreated);
  if (!run) return null;
  return (sceneId, visit) => run.scenes[visitKey(sceneId, visit)];
}

/** Remove one run's record (when the run is deleted from this device). */
export function deleteRunSlideColors(
  scenarioId: string,
  logCreated: string,
  storage: Storage | null = defaultStorage()
): void {
  const runs = readAll(scenarioId, storage);
  const kept = runs.filter((run) => run.log !== logCreated);
  if (kept.length !== runs.length) writeAll(scenarioId, kept, storage);
}
