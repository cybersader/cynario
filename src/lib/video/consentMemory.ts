/**
 * Video consent memory (video-polish sprint 1).
 *
 * The remote-video consent gate ("This scene plays a video from <host>. Load
 * video") is the img-exfil posture: an imported scenario must not ping a
 * third-party server just by being opened. But re-prompting on EVERY load is
 * friction (owner: "'Load video' every time is annoying"). We remember an
 * explicit opt-in for the rest of the SESSION, keyed by (scenario id + source
 * host) so consent is scoped to the exact source the viewer approved — a
 * different host in the same scenario still gates, and consent evaporates when
 * the tab closes (sessionStorage, not localStorage: never a persisted grant).
 *
 * Local/asset sources never reach the gate (they play from on-device bytes with
 * no remote fetch), so they never touch this store.
 *
 * FAIL-SAFE: every storage access is guarded. If sessionStorage is unavailable
 * (SSR, private mode, disabled) we fail CLOSED for recall (return false → the
 * gate still shows) and silently no-op the write — the worst case is the viewer
 * clicking "Load video" again, never an ungated auto-fetch.
 */

const STORE_KEY = 'cynario:video-consent';

/** Stable per-(scenario, host) key. Both parts are encoded so a `::` inside a
 *  host can't collide with a different (scenario, host) pair. */
export function consentKey(scenarioId: string, host: string): string {
  return `${encodeURIComponent(scenarioId)}::${encodeURIComponent(host)}`;
}

/** Read the remembered-consent set for this session (fail-safe → empty set). */
function load(): Set<string> {
  if (typeof sessionStorage === 'undefined') return new Set();
  try {
    const raw = sessionStorage.getItem(STORE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === 'string'));
  } catch {
    return new Set();
  }
}

/** Has the viewer already opted into this (scenario, host) THIS session? */
export function recallConsent(scenarioId: string, host: string): boolean {
  if (!scenarioId || !host) return false;
  return load().has(consentKey(scenarioId, host));
}

/** Remember an explicit opt-in for the rest of the session. Silent no-op if
 *  storage is unavailable (the gate simply shows again next time). */
export function rememberConsent(scenarioId: string, host: string): void {
  if (!scenarioId || !host) return;
  if (typeof sessionStorage === 'undefined') return;
  const set = load();
  set.add(consentKey(scenarioId, host));
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify([...set]));
  } catch {
    /* quota / disabled storage — fail soft; consent just isn't remembered */
  }
}
