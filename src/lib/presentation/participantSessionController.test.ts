import { describe, expect, it } from 'vitest';
import type { PlayerConfirmedProjection, PresenterProtocolBinding } from './presenterProtocol';
import {
  PARTICIPANT_COMMAND_CHECKPOINT_FORMAT,
  PARTICIPANT_COMMAND_CHECKPOINT_KEY,
  acceptParticipantClaim,
  beginParticipantCommand,
  clearParticipantCommandCheckpoint,
  closeParticipantProtocol,
  confirmParticipantCommand,
  createParticipantProtocolState,
  inspectSerializedParticipantCommandCheckpoint,
  observePresenterHeartbeat,
  readParticipantCommandCheckpoint,
  rejectParticipantCommand,
  saveParticipantCommandCheckpoint,
  serializeParticipantCommandCheckpoint,
  type ParticipantCommandCheckpointV2,
} from './participantSessionController';
import type { PresenterStorageLike } from './presenterSession';

const UPDATED = '2026-08-28T20:00:00.000Z';
const binding: PresenterProtocolBinding = {
  scenarioId: 'participant-controller-fixture',
  runId: '11111111-1111-4111-8111-111111111111',
  sessionNonce: '22222222-2222-4222-8222-222222222222',
};
const PRESENTER_ID = '33333333-3333-4333-8333-333333333333';

class MemoryStorage implements PresenterStorageLike {
  readonly values = new Map<string, string>();
  get length(): number {
    return this.values.size;
  }
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }
}

function checkpoint(overrides: Partial<ParticipantCommandCheckpointV2> = {}) {
  return {
    format: PARTICIPANT_COMMAND_CHECKPOINT_FORMAT,
    v: 2 as const,
    scenarioId: binding.scenarioId,
    runId: binding.runId,
    sessionNonce: binding.sessionNonce,
    lastHandledCommandId: 4,
    lastConfirmedCommandId: 4,
    facilitatedRevision: 8,
    modeStateRevision: 3,
    runFailed: false,
    updatedAt: UPDATED,
    ...overrides,
  } satisfies ParticipantCommandCheckpointV2;
}

function projection(overrides: Partial<PlayerConfirmedProjection> = {}): PlayerConfirmedProjection {
  return {
    facilitatedRevision: 9,
    modeStateRevision: 3,
    confirmedCommandId: 1,
    sceneId: 'next',
    sceneMode: 'decision',
    renderedTitle: 'Next decision',
    renderedBodyHtml: '<p>Participant-visible content</p>',
    specializedMode: null,
    modeAdapter: null,
    completion: { percent: 50, complete: false },
    affordances: [{ id: 'out-1', kind: 'choice', label: 'Continue response', enabled: true }],
    choices: [{ outputId: 'out-1', label: 'Continue response', enabled: true }],
    canContinue: false,
    canBack: true,
    presentationEvents: { revision: 3, count: 5, incomplete: false },
    persistence: { status: 'durable', reason: null },
    ...overrides,
  };
}

describe('participant command checkpoint', () => {
  it('round-trips an exact binding and preserves future or mismatched bytes', () => {
    const storage = new MemoryStorage();
    const value = checkpoint();
    expect(saveParticipantCommandCheckpoint(value, storage)).toBe(true);
    expect(readParticipantCommandCheckpoint(binding, storage)).toEqual({
      status: 'ok',
      checkpoint: value,
    });
    expect(JSON.parse(storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)!).format).toBe(
      PARTICIPANT_COMMAND_CHECKPOINT_FORMAT
    );
    expect(JSON.parse(serializeParticipantCommandCheckpoint(value))).toEqual(value);

    const legacy = JSON.stringify({
      ...value,
      format: 'cynario-participant-command-checkpoint/1',
      v: 1,
      modeStateRevision: undefined,
    });
    storage.setItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY, legacy);
    expect(readParticipantCommandCheckpoint(binding, storage)).toEqual({
      status: 'refused-version',
    });
    expect(storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)).toBe(legacy);

    const future = JSON.stringify({
      ...value,
      format: 'cynario-participant-command-checkpoint/3',
      v: 3,
    });
    storage.setItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY, future);
    expect(readParticipantCommandCheckpoint(binding, storage)).toEqual({
      status: 'refused-version',
    });
    expect(storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)).toBe(future);

    const other = JSON.stringify({ ...value, scenarioId: 'other' });
    storage.setItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY, other);
    expect(readParticipantCommandCheckpoint(binding, storage)).toEqual({
      status: 'binding-mismatch',
    });
    expect(storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)).toBe(other);
  });

  it('rejects extra keys, invalid values, oversized records, and write failures', () => {
    expect(
      inspectSerializedParticipantCommandCheckpoint(
        JSON.stringify({ ...checkpoint(), unexpected: true })
      )
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectSerializedParticipantCommandCheckpoint(
        JSON.stringify({ ...checkpoint(), lastHandledCommandId: -1 })
      )
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectSerializedParticipantCommandCheckpoint(
        JSON.stringify({ ...checkpoint(), lastConfirmedCommandId: 5 })
      )
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectSerializedParticipantCommandCheckpoint(JSON.stringify({ ...checkpoint(), v: '1' }))
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectSerializedParticipantCommandCheckpoint(
        JSON.stringify({
          ...checkpoint(),
          format: 'cynario-participant-command-checkpoint/2',
          v: 'invalid',
        })
      )
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectSerializedParticipantCommandCheckpoint(
        JSON.stringify({ ...checkpoint(), format: 42, v: 2 })
      )
    ).toEqual({ status: 'corrupt' });
    expect(inspectSerializedParticipantCommandCheckpoint('x'.repeat(9_000))).toEqual({
      status: 'corrupt',
    });

    const unavailable = new MemoryStorage();
    unavailable.setItem = () => {
      throw new Error('synthetic storage failure');
    };
    expect(saveParticipantCommandCheckpoint(checkpoint(), unavailable)).toBe(false);
    expect(
      saveParticipantCommandCheckpoint(checkpoint({ runId: 'not-a-run-id' }), new MemoryStorage())
    ).toBe(false);
  });

  it('clears only its exact session checkpoint key', () => {
    const storage = new MemoryStorage();
    storage.setItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY, 'remove');
    storage.setItem('other', 'keep');
    expect(clearParticipantCommandCheckpoint(storage)).toBe(true);
    expect(storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)).toBeNull();
    expect(storage.getItem('other')).toBe('keep');
  });
});

describe('participant protocol reducer', () => {
  it('claims one canonical presenter and rejects a different second claimant', () => {
    const initial = createParticipantProtocolState(checkpoint());
    const accepted = acceptParticipantClaim(initial, PRESENTER_ID);
    expect(accepted).toMatchObject({
      status: 'accepted',
      state: {
        connection: 'claimed',
        presenterInstanceId: PRESENTER_ID,
        lastHandledCommandId: 4,
        lastConfirmedCommandId: 4,
        facilitatedRevision: 8,
      },
    });
    if (accepted.status !== 'accepted') throw new Error(accepted.status);
    expect(acceptParticipantClaim(accepted.state, PRESENTER_ID).status).toBe('duplicate');
    expect(
      acceptParticipantClaim(accepted.state, '44444444-4444-4444-8444-444444444444')
    ).toMatchObject({ status: 'rejected', state: { connection: 'protocol-error' } });
  });

  it('accepts only the next command on the confirmed facilitated revision', () => {
    const claimed = acceptParticipantClaim(
      createParticipantProtocolState(checkpoint()),
      PRESENTER_ID
    );
    if (claimed.status !== 'accepted') throw new Error(claimed.status);
    expect(
      beginParticipantCommand(claimed.state, {
        commandId: 5,
        baseRevision: 8,
        baseModeStateRevision: 3,
        command: { kind: 'continue' },
      })
    ).toMatchObject({ status: 'accept', state: { commandInFlight: true } });
    expect(
      beginParticipantCommand(claimed.state, {
        commandId: 4,
        baseRevision: 8,
        baseModeStateRevision: 3,
        command: { kind: 'back' },
      })
    ).toMatchObject({ status: 'duplicate', sendSnapshot: true });
    expect(
      beginParticipantCommand(claimed.state, {
        commandId: 6,
        baseRevision: 8,
        baseModeStateRevision: 3,
        command: { kind: 'continue' },
      })
    ).toMatchObject({ status: 'reject', reason: 'out-of-order' });
    expect(
      beginParticipantCommand(claimed.state, {
        commandId: 5,
        baseRevision: 7,
        baseModeStateRevision: 3,
        command: { kind: 'continue' },
      })
    ).toMatchObject({ status: 'reject', reason: 'stale-base' });
    expect(
      beginParticipantCommand(claimed.state, {
        commandId: 5,
        baseRevision: 8,
        baseModeStateRevision: 2,
        command: { kind: 'continue' },
      })
    ).toMatchObject({ status: 'reject', reason: 'stale-mode-base' });
    expect(
      beginParticipantCommand(createParticipantProtocolState(), {
        commandId: 1,
        baseRevision: 0,
        baseModeStateRevision: 0,
        command: { kind: 'continue' },
      })
    ).toMatchObject({ status: 'reject', reason: 'not-claimed' });
  });

  it('normalizes the Player-local command counter to the persisted wire command id', () => {
    const claimed = acceptParticipantClaim(
      createParticipantProtocolState(checkpoint()),
      PRESENTER_ID
    );
    if (claimed.status !== 'accepted') throw new Error(claimed.status);
    const begun = beginParticipantCommand(claimed.state, {
      commandId: 5,
      baseRevision: 8,
      baseModeStateRevision: 3,
      command: { kind: 'continue' },
    });
    if (begun.status !== 'accept') throw new Error(begun.status);
    const confirmed = confirmParticipantCommand(begun.state, binding, 5, projection(), UPDATED);
    expect(confirmed).toMatchObject({
      status: 'confirmed',
      state: {
        commandInFlight: false,
        lastHandledCommandId: 5,
        lastConfirmedCommandId: 5,
        facilitatedRevision: 9,
      },
      projection: { confirmedCommandId: 5, facilitatedRevision: 9 },
      checkpoint: {
        lastHandledCommandId: 5,
        lastConfirmedCommandId: 5,
        facilitatedRevision: 9,
      },
    });
  });

  it('consumes a rejected command id so the next monotonic command remains usable', () => {
    const claimed = acceptParticipantClaim(
      createParticipantProtocolState(checkpoint()),
      PRESENTER_ID
    );
    if (claimed.status !== 'accepted') throw new Error(claimed.status);
    const begun = beginParticipantCommand(claimed.state, {
      commandId: 5,
      baseRevision: 8,
      baseModeStateRevision: 3,
      command: { kind: 'continue' },
    });
    if (begun.status !== 'accept') throw new Error(begun.status);
    const rejected = rejectParticipantCommand(begun.state, 5);
    expect(rejected).toMatchObject({
      commandInFlight: false,
      lastHandledCommandId: 5,
      lastConfirmedCommandId: 4,
    });
    expect(
      beginParticipantCommand(rejected, {
        commandId: 6,
        baseRevision: 8,
        baseModeStateRevision: 3,
        command: { kind: 'back' },
      })
    ).toMatchObject({ status: 'accept', state: { commandInFlight: true } });
  });

  it('checkpoints a shown persistence failure as a terminal run failure', () => {
    const claimed = acceptParticipantClaim(
      createParticipantProtocolState(checkpoint()),
      PRESENTER_ID
    );
    if (claimed.status !== 'accepted') throw new Error(claimed.status);
    const begun = beginParticipantCommand(claimed.state, {
      commandId: 5,
      baseRevision: 8,
      baseModeStateRevision: 3,
      command: { kind: 'continue' },
    });
    if (begun.status !== 'accept') throw new Error(begun.status);
    const confirmed = confirmParticipantCommand(
      begun.state,
      binding,
      5,
      projection({ persistence: { status: 'failed', reason: 'write-failed' } }),
      UPDATED
    );
    expect(confirmed).toMatchObject({
      status: 'confirmed',
      state: { lastHandledCommandId: 5, lastConfirmedCommandId: 5, runFailed: true },
      checkpoint: { lastHandledCommandId: 5, lastConfirmedCommandId: 5, runFailed: true },
    });
    if (confirmed.status !== 'confirmed') throw new Error(confirmed.status);
    expect(
      beginParticipantCommand(confirmed.state, {
        commandId: 6,
        baseRevision: 9,
        baseModeStateRevision: 3,
        command: { kind: 'back' },
      })
    ).toMatchObject({ status: 'reject', reason: 'persistence-failed' });
  });

  it('fails closed on invalid confirmation and advances heartbeats', () => {
    const claimed = acceptParticipantClaim(
      createParticipantProtocolState(checkpoint()),
      PRESENTER_ID
    );
    if (claimed.status !== 'accepted') throw new Error(claimed.status);
    const begun = beginParticipantCommand(claimed.state, {
      commandId: 5,
      baseRevision: 8,
      baseModeStateRevision: 3,
      command: { kind: 'continue' },
    });
    if (begun.status !== 'accept') throw new Error(begun.status);
    expect(
      confirmParticipantCommand(
        begun.state,
        binding,
        6,
        projection({ facilitatedRevision: 7 }),
        UPDATED
      )
    ).toMatchObject({ status: 'rejected', state: { connection: 'protocol-error' } });
    expect(
      confirmParticipantCommand(
        begun.state,
        { ...binding, runId: 'not-a-run-id' },
        5,
        projection(),
        UPDATED
      )
    ).toMatchObject({ status: 'rejected', state: { connection: 'protocol-error' } });
    const heartbeat = observePresenterHeartbeat(claimed.state, 3);
    expect(heartbeat.lastHeartbeatSequence).toBe(3);
    expect(observePresenterHeartbeat(heartbeat, 2)).toBe(heartbeat);
    expect(closeParticipantProtocol(heartbeat)).toMatchObject({
      connection: 'closed',
      commandInFlight: false,
    });
  });
});
