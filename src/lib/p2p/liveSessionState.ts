import { get, writable } from 'svelte/store';

export type LiveSessionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'alone-in-session'
  | 'error'
  | 'ended';

/** Shared status lives outside liveSession.ts so scenarioStore can fail closed
 * without creating a scenarioStore ↔ liveSession module cycle. */
export const liveSessionStatus = writable<LiveSessionStatus>('idle');

export function isLiveSessionStatusActive(status: LiveSessionStatus): boolean {
  return (
    status === 'connecting' ||
    status === 'connected' ||
    status === 'reconnecting' ||
    status === 'alone-in-session'
  );
}

/**
 * Scenario change sets must fail closed until a live-session lifecycle is
 * definitely over. An `error` status can still retain a room, subscriptions,
 * and inbound operation handlers, so it is not safe to treat it like solo mode.
 */
export function blocksScenarioChangeCommit(status: LiveSessionStatus): boolean {
  return status !== 'idle' && status !== 'ended';
}

export function isLiveSessionActive(): boolean {
  return isLiveSessionStatusActive(get(liveSessionStatus));
}
