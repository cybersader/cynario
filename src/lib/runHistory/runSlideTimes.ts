/**
 * The slides each solo run showed and when, so the run PDF can print each slide's time and each
 * build step the player stepped through, the way presented runs already do.
 *
 * While a Slides scene is on screen the Player records every slide position it shows
 * (horizontal, vertical, reveal step) with the time, per scene visit. A repeat of the position
 * already last recorded for that visit is skipped. No scene content, title or text is stored;
 * only scene ids, visit numbers, three small integers and a time per event.
 *
 * Sibling of `runSlideColors`, with the same identity, bounds and cleanup: one localStorage key
 * per Scenario, `cynario_run_slide_times::<scenarioId>`, runs identified by their PlayLog
 * `created` time, at most MAX_RUNS runs (oldest dropped first, and dropped further whenever the
 * record would grow past its size limit), MAX_VISITS visits per run, MAX_EVENTS_PER_VISIT
 * events per visit and MAX_EVENTS_PER_RUN events per run (oldest dropped first, so the record
 * keeps how each visit ended). Deleting a solo run deletes its record.
 */
import { safeSetItem } from '@/lib/safeStorage';

export const RUN_SLIDE_TIMES_FORMAT = 'cynario-run-slide-times/1' as const;
export const RUN_SLIDE_TIMES_MAX_RUNS = 40;
export const RUN_SLIDE_TIMES_MAX_VISITS = 120;
export const RUN_SLIDE_TIMES_MAX_EVENTS_PER_VISIT = 200;
export const RUN_SLIDE_TIMES_MAX_EVENTS_PER_RUN = 1000;
const MAX_ID = 200;
const MAX_INDEX = 10_000;
export const RUN_SLIDE_TIMES_MAX_CHARS = 512 * 1024;

/** One slide position a solo visit showed. `step` is the reveal step, 0 for the opening view. */
export interface RunSlideShown {
  readonly horizontal: number;
  readonly vertical: number;
  readonly step: number;
  /** ISO 8601 time the position was shown. */
  readonly at: string;
}

/** Stored compactly as `[horizontal, vertical, step, at]`. */
type StoredEvent = [number, number, number, string];

interface StoredRun {
  /** The PlayLog `created` time of the run. */
  readonly log: string;
  /** `<visit>:<sceneId>` to the positions shown, oldest first. */
  readonly visits: Record<string, StoredEvent[]>;
}

export const runSlideTimesKey = (scenarioId: string) =>
  `cynario_run_slide_times::${encodeURIComponent(scenarioId)}`;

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
const validIndex = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= MAX_INDEX;
const validTime = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));

function validEvent(value: unknown): value is StoredEvent {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    validIndex(value[0]) &&
    validIndex(value[1]) &&
    validIndex(value[2]) &&
    validTime(value[3])
  );
}

function readAll(scenarioId: string, storage: Storage | null): StoredRun[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(runSlideTimesKey(scenarioId));
    if (!raw || raw.length > RUN_SLIDE_TIMES_MAX_CHARS) return [];
    const value = JSON.parse(raw) as { format?: unknown; runs?: unknown };
    if (value?.format !== RUN_SLIDE_TIMES_FORMAT || !Array.isArray(value.runs)) return [];
    const runs: StoredRun[] = [];
    for (const run of value.runs.slice(-RUN_SLIDE_TIMES_MAX_RUNS)) {
      if (!run || typeof run !== 'object' || !validId(run.log)) continue;
      const visits: Record<string, StoredEvent[]> = {};
      const entries = Object.entries((run.visits ?? {}) as Record<string, unknown>);
      for (const [key, events] of entries.slice(-RUN_SLIDE_TIMES_MAX_VISITS)) {
        const match = /^(\d{1,5}):(.+)$/s.exec(key);
        if (!match || !validId(match[2]) || !Array.isArray(events)) continue;
        const kept = events.slice(-RUN_SLIDE_TIMES_MAX_EVENTS_PER_VISIT).filter(validEvent);
        if (kept.length) visits[key] = kept;
      }
      runs.push({ log: run.log, visits });
    }
    return runs;
  } catch {
    return [];
  }
}

function writeAll(scenarioId: string, runs: StoredRun[], storage: Storage | null): boolean {
  if (!storage) return false;
  const key = runSlideTimesKey(scenarioId);
  let raw = runs.length ? JSON.stringify({ format: RUN_SLIDE_TIMES_FORMAT, runs }) : '';
  // Drop the oldest runs until the record fits; the run being written is always the newest.
  while (runs.length > 1 && raw.length > RUN_SLIDE_TIMES_MAX_CHARS) {
    runs.shift();
    raw = JSON.stringify({ format: RUN_SLIDE_TIMES_FORMAT, runs });
  }
  if (!runs.length) {
    try {
      storage.removeItem(key);
      return true;
    } catch {
      return false;
    }
  }
  if (raw.length > RUN_SLIDE_TIMES_MAX_CHARS) return false;
  if (storage === defaultStorage()) return safeSetItem(key, raw);
  try {
    storage.setItem(key, raw);
    return true;
  } catch {
    return false;
  }
}

/**
 * Record that a solo Slides scene visit is showing a slide position now. Skipped when the visit's
 * last recorded position is the same one (a re-render or a reload that resumes in place).
 * Returns false when nothing was stored.
 */
export function recordRunSlideShown(
  scenarioId: string,
  logCreated: string,
  sceneId: string,
  visit: number,
  position: { readonly horizontal: number; readonly vertical: number; readonly step?: number },
  at: string = new Date().toISOString(),
  storage: Storage | null = defaultStorage()
): boolean {
  if (!validId(scenarioId) || !validId(logCreated) || !validId(sceneId) || !validVisit(visit))
    return false;
  const step = position.step ?? 0;
  if (!validIndex(position.horizontal) || !validIndex(position.vertical) || !validIndex(step))
    return false;
  if (!validTime(at)) return false;
  const runs = readAll(scenarioId, storage);
  const index = runs.findIndex((run) => run.log === logCreated);
  const run = index >= 0 ? runs.splice(index, 1)[0] : { log: logCreated, visits: {} };
  const key = visitKey(sceneId, visit);
  const events = [...(run.visits[key] ?? [])];
  const last = events.at(-1);
  if (last && last[0] === position.horizontal && last[1] === position.vertical && last[2] === step)
    return true;
  events.push([position.horizontal, position.vertical, step, at]);
  while (events.length > RUN_SLIDE_TIMES_MAX_EVENTS_PER_VISIT) events.shift();
  const visits = { ...run.visits };
  delete visits[key];
  visits[key] = events;
  const keys = Object.keys(visits);
  for (const old of keys.slice(0, Math.max(0, keys.length - RUN_SLIDE_TIMES_MAX_VISITS)))
    delete visits[old];
  // Keep the run's total bounded: drop the oldest events of the oldest visits first.
  let total = Object.values(visits).reduce((sum, list) => sum + list.length, 0);
  for (const old of Object.keys(visits)) {
    if (total <= RUN_SLIDE_TIMES_MAX_EVENTS_PER_RUN) break;
    if (old === key) continue;
    const list = visits[old];
    const drop = Math.min(list.length, total - RUN_SLIDE_TIMES_MAX_EVENTS_PER_RUN);
    total -= drop;
    if (drop === list.length) delete visits[old];
    else visits[old] = list.slice(drop);
  }
  runs.push({ log: logCreated, visits });
  while (runs.length > RUN_SLIDE_TIMES_MAX_RUNS) runs.shift();
  return writeAll(scenarioId, runs, storage);
}

/** A recorded run's slide positions, by scene and visit. */
export type RunSlideTimes = (
  sceneId: string,
  visit: number
) => readonly RunSlideShown[] | undefined;

/** The recorded slide positions of one run. Null when the run has no record (older runs);
 * the lookup returns undefined for a visit with no record. */
export function readRunSlideTimes(
  scenarioId: string,
  logCreated: string,
  storage: Storage | null = defaultStorage()
): RunSlideTimes | null {
  const run = readAll(scenarioId, storage).find((entry) => entry.log === logCreated);
  if (!run) return null;
  return (sceneId, visit) =>
    run.visits[visitKey(sceneId, visit)]?.map(([horizontal, vertical, step, at]) => ({
      horizontal,
      vertical,
      step,
      at,
    }));
}

/** Remove one run's record (when the run is deleted from this device). */
export function deleteRunSlideTimes(
  scenarioId: string,
  logCreated: string,
  storage: Storage | null = defaultStorage()
): void {
  const runs = readAll(scenarioId, storage);
  const kept = runs.filter((run) => run.log !== logCreated);
  if (kept.length !== runs.length) writeAll(scenarioId, kept, storage);
}
