const PRESENTATION_SCENARIO_LOCK_PREFIX = 'cynario:presentation-scenario:';

export interface PresentationLockManagerLike {
  request<T>(
    name: string,
    options: { mode: 'exclusive'; signal?: AbortSignal },
    callback: () => T | PromiseLike<T>
  ): Promise<T>;
}

export interface PresentationScenarioLockContext {
  /** True only when the callback is executing under the browser Web Lock. */
  serialized: boolean;
}

export type PresentationScenarioLockResult<T> =
  | { status: 'ok'; value: T; serialized: boolean }
  | { status: 'blocked' };

function browserLockManager(): PresentationLockManagerLike | null {
  try {
    const locks = typeof navigator === 'undefined' ? null : navigator.locks;
    return locks && typeof locks.request === 'function'
      ? (locks as unknown as PresentationLockManagerLike)
      : null;
  } catch {
    return null;
  }
}

export function presentationScenarioLockName(scenarioId: string): string {
  return `${PRESENTATION_SCENARIO_LOCK_PREFIX}${encodeURIComponent(scenarioId)}`;
}

/**
 * Serializes presentation start/removal across same-origin documents when Web
 * Locks are available. The no-Web-Locks path intentionally adds no substitute
 * mutex or tombstone: callers retain optimistic compare/recheck/verify duties.
 */
export async function withPresentationScenarioLock<T>(
  scenarioId: string,
  callback: (context: PresentationScenarioLockContext) => T | PromiseLike<T>,
  options: { locks?: PresentationLockManagerLike | null; signal?: AbortSignal } = {}
): Promise<PresentationScenarioLockResult<T>> {
  if (options.signal?.aborted) return { status: 'blocked' };
  const locks = options.locks === undefined ? browserLockManager() : options.locks;
  if (!locks) {
    try {
      return { status: 'ok', value: await callback({ serialized: false }), serialized: false };
    } catch {
      return { status: 'blocked' };
    }
  }
  try {
    const value = await locks.request(
      presentationScenarioLockName(scenarioId),
      { mode: 'exclusive', ...(options.signal ? { signal: options.signal } : {}) },
      () => callback({ serialized: true })
    );
    return { status: 'ok', value, serialized: true };
  } catch {
    return { status: 'blocked' };
  }
}
