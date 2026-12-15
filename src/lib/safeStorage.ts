import { siteHooks } from '@/lib/telemetry/siteHooks';

/**
 * Shared localStorage write guard. Every persistence write funnels through
 * here so a failed write (quota exceeded, private-mode restrictions, disabled
 * storage) is NEVER silent: the failure is logged and reported to the caller
 * as `false`, and callers surface it honestly instead of pretending the save
 * landed. Reads are left to callers — only writes can lose data quietly.
 */
export function safeSetItem(
  key: string,
  value: string,
  onFailure?: (error: unknown) => void
): boolean {
  // No storage at all (SSR / non-browser): the write cannot land.
  if (typeof localStorage === 'undefined') {
    onFailure?.(null);
    return false;
  }
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (e) {
    siteHooks?.storageFailed('write', e);
    // Most common cause: the origin's localStorage quota (~5MB of UTF-16) is
    // full. Log and fail soft — the caller decides how to surface it.
    onFailure?.(e);
    console.warn(`localStorage write failed for "${key}" (storage quota exceeded?):`, e);
    return false;
  }
}
