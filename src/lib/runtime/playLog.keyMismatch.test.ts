/**
 * A play log must belong to the Scenario whose key it sits under.
 *
 * The reader used the requested id only to LOOK UP the record, and validation
 * never compared the record's own `scenarioId` with it — while `persistLog`
 * keys its write off the record's own id. So a log under `cynario_playlog_A`
 * that declares itself B was accepted while playing A, and the next persisted
 * step went to B: A frozen at a stale point on every reload, B quietly taking
 * on someone else's progress.
 *
 * Found by an adversarial storage sweep (2026-08-18).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { readLogEntry, loadLog, PLAY_LOG_VERSION } from './playLog';

const key = (id: string) => `cynario_playlog_${id}`;

function log(declaredScenarioId: string) {
  return JSON.stringify({
    v: PLAY_LOG_VERSION,
    scenarioId: declaredScenarioId,
    steps: [{ nodeId: 'n1' }],
  });
}

beforeEach(() => localStorage.clear());

describe('a log filed under the wrong Scenario', () => {
  it('is refused rather than adopted by whoever opened the key', () => {
    localStorage.setItem(key('A'), log('B'));

    expect(readLogEntry('A').status).toBe('corrupt');
    expect(loadLog('A')).toBeNull();
  });

  it('is left in place, not silently overwritten', () => {
    const planted = log('B');
    localStorage.setItem(key('A'), planted);

    readLogEntry('A');

    // The reader never mutates storage — the player gets told, and only an
    // explicit action replaces it.
    expect(localStorage.getItem(key('A'))).toBe(planted);
  });

  it('still accepts a log that agrees with its own key', () => {
    localStorage.setItem(key('A'), log('A'));

    const res = readLogEntry('A');

    expect(res.status).toBe('ok');
    expect(loadLog('A')?.scenarioId).toBe('A');
  });
});
