import { describe, expect, it } from 'vitest';
import {
  blocksScenarioChangeCommit,
  isLiveSessionStatusActive,
  type LiveSessionStatus,
} from './liveSessionState';

const statuses: LiveSessionStatus[] = [
  'idle',
  'connecting',
  'connected',
  'reconnecting',
  'alone-in-session',
  'error',
  'ended',
];

describe('liveSessionState Scenario change-set gate', () => {
  it('keeps ordinary active-session semantics distinct from the fail-closed commit gate', () => {
    expect(statuses.filter(isLiveSessionStatusActive)).toEqual([
      'connecting',
      'connected',
      'reconnecting',
      'alone-in-session',
    ]);
    expect(statuses.filter(blocksScenarioChangeCommit)).toEqual([
      'connecting',
      'connected',
      'reconnecting',
      'alone-in-session',
      'error',
    ]);
  });
});
