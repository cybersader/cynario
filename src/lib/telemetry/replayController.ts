import { getDeployConfig } from '../deployConfig';
import { getBetaReplayOptIn, isGlobalPrivacyControlEnabled } from './preferences';

export type ReplayState = 'disabled' | 'eligible';
let requested = false;

/** Eligibility seam only. No DOM capture, SDK load or external script injection. */
export function isReplayEligible(): boolean {
  const config = getDeployConfig()?.telemetry;
  const replay = config?.replay;
  return (
    !!config &&
    config.mode !== 'off' &&
    !!replay &&
    replay.provider !== 'none' &&
    replay.optInOnly === true &&
    getBetaReplayOptIn() &&
    !isGlobalPrivacyControlEnabled()
  );
}
export function enableOptInReplay(): boolean {
  requested = isReplayEligible();
  return requested;
}
export function disableOptInReplay(): void {
  requested = false;
}
export function getReplayState(): ReplayState {
  if (!isReplayEligible()) requested = false;
  return requested ? 'eligible' : 'disabled';
}
