const PREFIX = 'cynario:beta:';
export const MICRO_PROMPT_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
export type MicroPromptSurface =
  | 'builder'
  | 'player'
  | 'presenter'
  | 'import'
  | 'export'
  | 'ai-kit';
const surfaces: readonly string[] = [
  'builder',
  'player',
  'presenter',
  'import',
  'export',
  'ai-kit',
];

function read(key: string): string | null {
  try {
    return localStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}
function write(key: string, value: string): boolean {
  try {
    localStorage.setItem(PREFIX + key, value);
    return true;
  } catch {
    return false;
  }
}
export function isGlobalPrivacyControlEnabled(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true
  );
}
// Revoking consent takes effect in this page even if a newly full/blocked storage rejects writes.
const revoked = new Set<string>();
function setOptIn(key: string, enabled: boolean): boolean {
  if (enabled !== true) revoked.add(key);
  const saved = write(key, enabled === true ? 'true' : 'false');
  if (saved) revoked.delete(key);
  return saved;
}
export const getBetaTelemetryOptIn = (): boolean =>
  !revoked.has('telemetry') && read('telemetry') === 'true';
export const getBetaReplayOptIn = (): boolean =>
  !revoked.has('replay') && read('replay') === 'true';
export const setBetaTelemetryOptIn = (enabled: boolean): boolean => setOptIn('telemetry', enabled);
export const setBetaReplayOptIn = (enabled: boolean): boolean => setOptIn('replay', enabled);

export function canShowMicroPrompt(surface: MicroPromptSurface, now = Date.now()): boolean {
  if (!surfaces.includes(surface) || isGlobalPrivacyControlEnabled() || !getBetaTelemetryOptIn()) {
    return false;
  }
  if (read(`prompt:${surface}:dismissed`) === 'true') return false;
  const shown = read(`prompt:${surface}:shown`);
  if (shown === null) return true;
  const timestamp = Number(shown);
  return Number.isFinite(timestamp) && now - timestamp >= MICRO_PROMPT_COOLDOWN_MS;
}
export function markMicroPromptShown(surface: MicroPromptSurface, now = Date.now()): void {
  if (surfaces.includes(surface) && Number.isFinite(now))
    write(`prompt:${surface}:shown`, String(now));
}
export function dismissMicroPrompt(surface: MicroPromptSurface): void {
  if (surfaces.includes(surface)) write(`prompt:${surface}:dismissed`, 'true');
}
