import { describe, expect, it } from 'vitest';
import { findReloadHandshake, type HandshakeTransition } from './reloadHandshakeTrace';

const binding = { scenarioId: 's', runId: 'r', sessionNonce: 'n' };
const t = (
  receiver: HandshakeTransition['receiver'],
  type: string,
  at: number,
  extra: Partial<HandshakeTransition> = {}
): HandshakeTransition => ({
  at,
  receiver,
  type,
  ...binding,
  confirmedCommandId: null,
  ...extra,
});

describe('findReloadHandshake', () => {
  it('accepts the CI trace where the CLAIM stamp ties with, or is a hair before, the READY it answered', () => {
    // Recorded on CI (run 46640812362): each window stamps its own clock.
    const presenter = [
      t('presenter', 'CLOSED', 1796126064704.8),
      t('presenter', 'READY', 1796126064818.4001),
      t('presenter', 'SNAPSHOT', 1796126064822.8, { confirmedCommandId: 1 }),
    ];
    const participant = [
      t('participant', 'CLOSED', 1796126064704.2),
      t('participant', 'CLAIM', 1796126064818.4),
    ];
    const found = findReloadHandshake(presenter, participant, binding, 1);
    expect(found?.ready.type).toBe('READY');
    expect(found?.claim.type).toBe('CLAIM');
    expect(found?.snapshot.confirmedCommandId).toBe(1);
  });

  it('requires READY before SNAPSHOT in the Presenter window, by position not stamp', () => {
    const presenter = [
      t('presenter', 'SNAPSHOT', 1000, { confirmedCommandId: 1 }),
      t('presenter', 'READY', 999),
    ];
    const participant = [t('participant', 'CLAIM', 999.5)];
    expect(findReloadHandshake(presenter, participant, binding, 1)).toBeNull();
  });

  it('refuses a CLAIM far outside the READY to SNAPSHOT window, a wrong binding, or a wrong checkpoint', () => {
    const presenter = [
      t('presenter', 'READY', 10_000),
      t('presenter', 'SNAPSHOT', 10_010, { confirmedCommandId: 1 }),
    ];
    expect(
      findReloadHandshake(presenter, [t('participant', 'CLAIM', 5_000)], binding, 1)
    ).toBeNull();
    expect(
      findReloadHandshake(
        presenter,
        [t('participant', 'CLAIM', 10_005, { runId: 'old' })],
        binding,
        1
      )
    ).toBeNull();
    expect(
      findReloadHandshake(presenter, [t('participant', 'CLAIM', 10_005)], binding, 2)
    ).toBeNull();
    expect(
      findReloadHandshake(presenter, [t('participant', 'CLAIM', 10_005)], binding, 1)
    ).not.toBeNull();
  });

  it('ignores messages recorded by the wrong window', () => {
    const presenter = [
      t('presenter', 'READY', 10_000),
      t('presenter', 'SNAPSHOT', 10_010, { confirmedCommandId: 1 }),
    ];
    expect(
      findReloadHandshake(presenter, [t('presenter', 'CLAIM', 10_005)], binding, 1)
    ).toBeNull();
  });
});
