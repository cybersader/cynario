const MAX_SAFE_SECONDS = Number.MAX_SAFE_INTEGER;

/** Serialize one launch session duration using SCORM 1.2's HHHH:MM:SS shape. */
export function serializeScorm12SessionTime(elapsedMs: number): string | null {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return null;
  const totalSeconds = Math.floor(elapsedMs / 1000);
  if (!Number.isSafeInteger(totalSeconds) || totalSeconds > MAX_SAFE_SECONDS) return null;
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  return `${String(hours).padStart(4, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export interface MonotonicClock {
  now(): number;
}

export function defaultMonotonicClock(): MonotonicClock {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return { now: () => performance.now() };
  }
  return { now: () => Date.now() };
}
