/**
 * Solo run history: runs played alone in the Player, recorded on this device.
 *
 * On by default (owner decision, 2026-12-02). Each run keeps its own copy of the PlayLog so it can
 * be reviewed and exported after the Player starts a new attempt. Nothing leaves the device; every
 * run can be deleted on its own; recording can be turned off for the device.
 *
 * Storage keys (localStorage, browser-local only):
 * - `cynario_solo_runs::<scenarioId>`              index: newest last, at most MAX_RUNS ids
 * - `cynario_solo_run::<scenarioId>::<runId>`      one run
 * - `cynario_solo_current::<scenarioId>`           which run the Player's current log belongs to
 * - `cynario_solo_runs_off`                        present when the device opted out
 */
import { inspectSerializedLog, type PlayLog } from '@/lib/runtime/playLog';
import { safeSetItem } from '@/lib/safeStorage';
import type { Scenario } from '@/types/scenario';
import { deleteRunDetails } from '@/lib/runExport/runDetails';
import { deleteRunSlideColors } from './runSlideColors';
import { deleteRunSlideTimes } from './runSlideTimes';

export const SOLO_RUN_FORMAT = 'cynario-solo-run/1' as const;
export const SOLO_RUNS_MAX = 30;
/** A run larger than this is not copied into history (the Player's own save is unaffected). */
export const SOLO_RUN_MAX_CHARS = 512 * 1024;
const OFF_KEY = 'cynario_solo_runs_off';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export interface SoloRunV1 {
  readonly format: typeof SOLO_RUN_FORMAT;
  readonly runId: string;
  readonly scenarioId: string;
  /** The Scenario's `meta.modified` when the run started; a later edit is shown, never hidden. */
  readonly scenarioModified: string | null;
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly playLog: PlayLog;
}

export interface SoloRunSummary {
  readonly runId: string;
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly steps: number;
}

const enc = encodeURIComponent;
export const soloRunIndexKey = (scenarioId: string) => `cynario_solo_runs::${enc(scenarioId)}`;
export const soloRunKey = (scenarioId: string, runId: string) =>
  `cynario_solo_run::${enc(scenarioId)}::${enc(runId)}`;
const currentKey = (scenarioId: string) => `cynario_solo_current::${enc(scenarioId)}`;

function store(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
function readJson(key: string): unknown {
  try {
    const raw = store()?.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function remove(key: string): void {
  try {
    store()?.removeItem(key);
  } catch {
    /* Best effort. */
  }
}

export function soloRunsEnabled(): boolean {
  try {
    return store()?.getItem(OFF_KEY) === null;
  } catch {
    return false;
  }
}
export function setSoloRunsEnabled(enabled: boolean): boolean {
  const target = store();
  if (!target) return false;
  try {
    if (enabled) target.removeItem(OFF_KEY);
    else target.setItem(OFF_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

function readIndex(scenarioId: string): string[] {
  const value = readJson(soloRunIndexKey(scenarioId));
  return Array.isArray(value)
    ? value.filter((id): id is string => typeof id === 'string' && UUID.test(id))
    : [];
}

function newRunId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Copy the Player's current log into this device's run history. The same log (same `created`)
 * keeps the same run id across saves and reloads; a restart is a new log and a new run.
 * Returns the run id, or null when recording is off or the write did not land.
 */
export function recordSoloRun(
  scenario: Pick<Scenario, 'id' | 'meta'>,
  log: PlayLog
): string | null {
  // Opening the Player is not a run: history starts with the first choice.
  if (
    !soloRunsEnabled() ||
    log.scenarioId !== scenario.id ||
    !log.steps.some((step) => step.choice)
  )
    return null;
  const current = readJson(currentKey(scenario.id)) as {
    runId?: unknown;
    logCreated?: unknown;
    deleted?: unknown;
  } | null;
  // A run deleted while it was still being played stays deleted for that attempt.
  if (current?.deleted === true && current.logCreated === log.created) return null;
  let runId =
    current &&
    current.logCreated === log.created &&
    typeof current.runId === 'string' &&
    UUID.test(current.runId)
      ? current.runId
      : null;
  const existing = runId ? readSoloRun(scenario.id, runId) : null;
  if (!runId) {
    runId = newRunId();
    if (!safeSetItem(currentKey(scenario.id), JSON.stringify({ runId, logCreated: log.created })))
      return null;
  }
  const record: SoloRunV1 = {
    format: SOLO_RUN_FORMAT,
    runId,
    scenarioId: scenario.id,
    scenarioModified:
      existing?.scenarioModified ?? log.scenarioModified ?? scenario.meta.modified ?? null,
    startedAt: existing?.startedAt ?? log.steps[0]?.at ?? log.created,
    updatedAt: new Date().toISOString(),
    playLog: log,
  };
  const raw = JSON.stringify(record);
  if (raw.length > SOLO_RUN_MAX_CHARS) return null;
  if (!safeSetItem(soloRunKey(scenario.id, runId), raw)) return null;
  const index = readIndex(scenario.id).filter((id) => id !== runId);
  index.push(runId);
  while (index.length > SOLO_RUNS_MAX) {
    const dropped = index.shift()!;
    const created = readSoloRun(scenario.id, dropped)?.playLog.created;
    remove(soloRunKey(scenario.id, dropped));
    if (created) {
      deleteRunSlideColors(scenario.id, created);
      deleteRunSlideTimes(scenario.id, created);
    }
  }
  safeSetItem(soloRunIndexKey(scenario.id), JSON.stringify(index));
  return runId;
}

/** Which recorded run the Player's current log belongs to, if any. */
export function currentSoloRunId(scenarioId: string, log: PlayLog | null): string | null {
  if (!log) return null;
  const current = readJson(currentKey(scenarioId)) as {
    runId?: unknown;
    logCreated?: unknown;
  } | null;
  return current && current.logCreated === log.created && typeof current.runId === 'string'
    ? current.runId
    : null;
}

export function readSoloRun(scenarioId: string, runId: string): SoloRunV1 | null {
  if (!UUID.test(runId)) return null;
  let raw: string | null = null;
  try {
    raw = store()?.getItem(soloRunKey(scenarioId, runId)) ?? null;
  } catch {
    return null;
  }
  if (!raw || raw.length > SOLO_RUN_MAX_CHARS) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (
      !value ||
      value.format !== SOLO_RUN_FORMAT ||
      value.runId !== runId ||
      value.scenarioId !== scenarioId ||
      typeof value.startedAt !== 'string' ||
      typeof value.updatedAt !== 'string'
    )
      return null;
    const log = inspectSerializedLog(JSON.stringify(value.playLog));
    if (log.status !== 'ok' || log.log.scenarioId !== scenarioId) return null;
    return {
      format: SOLO_RUN_FORMAT,
      runId,
      scenarioId,
      scenarioModified: typeof value.scenarioModified === 'string' ? value.scenarioModified : null,
      startedAt: value.startedAt,
      updatedAt: value.updatedAt,
      playLog: log.log,
    };
  } catch {
    return null;
  }
}

export function listSoloRuns(scenarioId: string): SoloRunV1[] {
  return readIndex(scenarioId)
    .map((runId) => readSoloRun(scenarioId, runId))
    .filter((run): run is SoloRunV1 => run !== null);
}

/** Delete one solo run and its typed details. The Player's own saved progress is not touched. */
export function deleteSoloRun(scenarioId: string, runId: string): void {
  const logCreated = readSoloRun(scenarioId, runId)?.playLog.created;
  remove(soloRunKey(scenarioId, runId));
  if (logCreated) {
    deleteRunSlideColors(scenarioId, logCreated);
    deleteRunSlideTimes(scenarioId, logCreated);
  }
  deleteRunDetails(scenarioId, runId);
  const index = readIndex(scenarioId).filter((id) => id !== runId);
  safeSetItem(soloRunIndexKey(scenarioId), JSON.stringify(index));
  const current = readJson(currentKey(scenarioId)) as {
    runId?: unknown;
    logCreated?: unknown;
  } | null;
  if (current?.runId === runId)
    safeSetItem(
      currentKey(scenarioId),
      JSON.stringify({ runId: null, logCreated: current.logCreated, deleted: true })
    );
}
