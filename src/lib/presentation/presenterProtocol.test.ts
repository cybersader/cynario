import { describe, expect, it } from 'vitest';
import {
  PRESENTER_PROTOCOL,
  PRESENTER_PROTOCOL_MAX_BYTES,
  PRESENTER_PROTOCOL_MAX_NOTE_HTML_BYTES,
  PRESENTER_PROTOCOL_MAX_PREVIEW_HTML_BYTES,
  ackMatchesPendingCommand,
  createPresenterProtocolMessage,
  evaluateParticipantCommandOrder,
  heartbeatAdvances,
  inspectPresenterProtocolMessage,
  isPlayerConfirmedProjection,
  isPresenterCommand,
  nextPresenterCommandId,
  serializePresenterProtocolMessage,
  snapshotAdvancesConfirmation,
  validatePresenterMessageEvent,
  type PlayerConfirmedProjection,
  type PresenterProtocolBinding,
  type PresenterProtocolMessage,
  type PresenterProtocolType,
  type SlidesModeAdapterProjection,
} from './presenterProtocol';

const binding: PresenterProtocolBinding = {
  scenarioId: 'scenario-protocol',
  runId: '11111111-1111-4111-8111-111111111111',
  sessionNonce: '22222222-2222-4222-8222-222222222222',
};
const INSTANCE = '33333333-3333-4333-8333-333333333333';
const CREATED = '2026-08-28T10:00:00.000Z';

function projection(overrides: Partial<PlayerConfirmedProjection> = {}): PlayerConfirmedProjection {
  return {
    facilitatedRevision: 2,
    modeStateRevision: 3,
    confirmedCommandId: 1,
    sceneId: 'decision',
    sceneMode: 'decision',
    renderedTitle: 'Choose a response',
    renderedBodyHtml: '<p>Visible participant content</p>',
    specializedMode: null,
    modeAdapter: null,
    completion: { percent: 50, complete: false },
    affordances: [{ id: 'out-1', kind: 'choice', label: 'Escalate', enabled: true }],
    choices: [{ outputId: 'out-1', label: 'Escalate', enabled: true }],
    canContinue: false,
    canBack: true,
    presentationEvents: { revision: 2, count: 4, incomplete: false },
    persistence: { status: 'durable', reason: null },
    ...overrides,
  };
}

function slidesAdapter(
  overrides: Partial<Extract<SlidesModeAdapterProjection, { status: 'available' }>> = {}
): Extract<SlidesModeAdapterProjection, { status: 'available' }> {
  return {
    mode: 'slides',
    status: 'available',
    position: { horizontal: 0, vertical: 0 },
    ordinal: 1,
    total: 3,
    previous: null,
    next: { horizontal: 0, vertical: 1 },
    currentPreviewHtml: '<h2>Current surface</h2>',
    nextPreviewHtml: '<h2>Next surface</h2>',
    currentSpeakerNoteHtml: '<p>Private current note</p>',
    exit: null,
    ...overrides,
  };
}

function slidesProjection(
  adapter: SlidesModeAdapterProjection = slidesAdapter(),
  overrides: Partial<PlayerConfirmedProjection> = {}
): PlayerConfirmedProjection {
  const canBack = adapter.status === 'available' && adapter.ordinal === 1;
  return projection({
    sceneId: 'slides',
    sceneMode: 'slides',
    renderedBodyHtml: null,
    specializedMode: 'slides',
    modeAdapter: adapter,
    affordances: canBack ? [{ id: '__back__', kind: 'back', label: 'Go back', enabled: true }] : [],
    choices: [],
    canContinue: false,
    canBack,
    ...overrides,
  });
}

function messages(): Array<[PresenterProtocolType, PresenterProtocolMessage]> {
  return [
    [
      'READY',
      createPresenterProtocolMessage('READY', binding, { participantInstanceId: INSTANCE }),
    ],
    ['CLAIM', createPresenterProtocolMessage('CLAIM', binding, { presenterInstanceId: INSTANCE })],
    ['SNAPSHOT', createPresenterProtocolMessage('SNAPSHOT', binding, { projection: projection() })],
    [
      'COMMAND',
      createPresenterProtocolMessage('COMMAND', binding, {
        commandId: 2,
        baseRevision: 2,
        baseModeStateRevision: 3,
        command: { kind: 'choose', outputId: 'out-1' },
      }),
    ],
    [
      'ACK',
      createPresenterProtocolMessage('ACK', binding, {
        commandId: 2,
        status: 'accepted',
        reason: null,
      }),
    ],
    [
      'HEARTBEAT',
      createPresenterProtocolMessage('HEARTBEAT', binding, { sequence: 4, sentAt: CREATED }),
    ],
    ['CLOSED', createPresenterProtocolMessage('CLOSED', binding, { reason: 'unload' })],
  ];
}

describe('exact bounded presenter v2 wire schemas', () => {
  it.each(messages())('accepts and canonical-serializes %s', (_type, message) => {
    expect(message.protocol).toBe(PRESENTER_PROTOCOL);
    expect(inspectPresenterProtocolMessage(message, binding)).toEqual({ status: 'ok', message });
    expect(JSON.parse(serializePresenterProtocolMessage(message))).toEqual(message);
  });

  it('refuses historical v1 traffic rather than widening it', () => {
    const ready = messages()[0][1];
    expect(inspectPresenterProtocolMessage({ ...ready, protocol: 'cynario-presenter/1' })).toEqual({
      status: 'corrupt',
    });
    expect(
      inspectPresenterProtocolMessage({
        ...messages()[3][1],
        protocol: 'cynario-presenter/1',
        body: {
          commandId: 2,
          baseRevision: 2,
          command: { kind: 'continue' },
        },
      })
    ).toEqual({ status: 'corrupt' });
  });

  it('rejects extra keys, unknown types, wrong binding/nonce, malformed bases, and whole-message overflow', () => {
    const ready = messages()[0][1];
    expect(inspectPresenterProtocolMessage({ ...ready, extra: true })).toEqual({
      status: 'corrupt',
    });
    expect(inspectPresenterProtocolMessage({ ...ready, type: 'PATCH' })).toEqual({
      status: 'corrupt',
    });
    expect(
      inspectPresenterProtocolMessage(
        { ...ready, sessionNonce: '44444444-4444-4444-8444-444444444444' },
        binding
      )
    ).toEqual({ status: 'binding-mismatch' });
    expect(
      inspectPresenterProtocolMessage({
        ...ready,
        body: { participantInstanceId: INSTANCE, extra: true },
      })
    ).toEqual({ status: 'corrupt' });

    const command = messages()[3][1];
    expect(
      inspectPresenterProtocolMessage({
        ...command,
        body: { commandId: 2, baseRevision: 2, command: { kind: 'continue' } },
      })
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectPresenterProtocolMessage({
        ...command,
        body: {
          commandId: 2,
          baseRevision: 2,
          baseModeStateRevision: -1,
          command: { kind: 'continue' },
        },
      })
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectPresenterProtocolMessage({
        ...ready,
        scenarioId: 'x'.repeat(PRESENTER_PROTOCOL_MAX_BYTES),
      })
    ).toEqual({ status: 'oversized' });
  });

  it('checks binding before exact origin and pinned source', () => {
    const source = {};
    const ready = messages()[0][1];
    expect(
      validatePresenterMessageEvent(
        { data: ready, origin: 'https://cynar.io', source },
        { binding, origin: 'https://cynar.io', source }
      )
    ).toEqual({ status: 'ok', message: ready });
    expect(
      validatePresenterMessageEvent(
        { data: ready, origin: 'https://evil.example', source },
        { binding, origin: 'https://cynar.io', source }
      )
    ).toEqual({ status: 'origin-mismatch' });
    expect(
      validatePresenterMessageEvent(
        { data: ready, origin: 'https://cynar.io', source: {} },
        { binding, origin: 'https://cynar.io', source }
      )
    ).toEqual({ status: 'source-mismatch' });
    expect(
      validatePresenterMessageEvent(
        {
          data: { ...ready, runId: '55555555-5555-4555-8555-555555555555' },
          origin: 'https://evil.example',
          source: {},
        },
        { binding, origin: 'https://cynar.io', source }
      )
    ).toEqual({ status: 'binding-mismatch' });
  });
});

describe('closed commands and exact Slides projection', () => {
  it('accepts only the exact generic and Slides command shapes', () => {
    expect(isPresenterCommand({ kind: 'choose', outputId: 'out-1' })).toBe(true);
    expect(isPresenterCommand({ kind: 'continue' })).toBe(true);
    expect(isPresenterCommand({ kind: 'back' })).toBe(true);
    expect(
      isPresenterCommand({
        kind: 'slides.navigate',
        sceneId: 'slides',
        target: { horizontal: 1, vertical: 0 },
      })
    ).toBe(true);
    expect(isPresenterCommand({ kind: 'slides.exit', sceneId: 'slides', outputId: 'exit' })).toBe(
      true
    );
    expect(isPresenterCommand({ kind: 'restart' })).toBe(false);
    expect(
      isPresenterCommand({ kind: 'slides.navigate', sceneId: 'slides', target: { h: 1 } })
    ).toBe(false);
    expect(
      isPresenterCommand({
        kind: 'slides.navigate',
        sceneId: 'slides',
        target: { horizontal: 1, vertical: 0 },
        relative: 'next',
      })
    ).toBe(false);
    expect(
      isPresenterCommand({ kind: 'slides.exit', sceneId: 'slides', outputId: 'exit', playLog: {} })
    ).toBe(false);
  });

  it('validates available and unavailable Slides adapters with exact cross-field invariants', () => {
    expect(isPlayerConfirmedProjection(projection())).toBe(true);
    expect(isPlayerConfirmedProjection(slidesProjection())).toBe(true);
    expect(
      isPlayerConfirmedProjection(
        slidesProjection({ mode: 'slides', status: 'unavailable', reason: 'empty-deck' })
      )
    ).toBe(true);
    expect(
      isPlayerConfirmedProjection(
        slidesProjection({
          mode: 'slides',
          status: 'unavailable',
          reason: 'empty-deck',
          position: { horizontal: 0, vertical: 0 },
        } as never)
      )
    ).toBe(false);
    expect(
      isPlayerConfirmedProjection(slidesProjection(slidesAdapter({ ordinal: 2, previous: null })))
    ).toBe(false);
    expect(
      isPlayerConfirmedProjection(
        slidesProjection(slidesAdapter({ next: { horizontal: 2, vertical: 0 } }))
      )
    ).toBe(false);
    expect(
      isPlayerConfirmedProjection(
        slidesProjection(
          slidesAdapter({
            position: { horizontal: 100, vertical: 0 },
            ordinal: 2,
            previous: { horizontal: 99, vertical: 0 },
            next: { horizontal: 100, vertical: 1 },
          })
        )
      )
    ).toBe(false);
    expect(
      isPlayerConfirmedProjection(
        slidesProjection(slidesAdapter({ next: null, nextPreviewHtml: '<p>Impossible next</p>' }))
      )
    ).toBe(false);
    expect(
      isPlayerConfirmedProjection(
        slidesProjection(
          slidesAdapter({ exit: { outputId: 'exit', label: 'Continue', enabled: true } })
        )
      )
    ).toBe(false);
    expect(
      isPlayerConfirmedProjection(
        slidesProjection(
          slidesAdapter({
            position: { horizontal: 1, vertical: 0 },
            ordinal: 3,
            total: 3,
            previous: { horizontal: 0, vertical: 1 },
            next: null,
            nextPreviewHtml: null,
            exit: { outputId: 'exit', label: 'Continue', enabled: true },
          })
        )
      )
    ).toBe(true);
    expect(
      isPlayerConfirmedProjection(slidesProjection(slidesAdapter(), { canContinue: true }))
    ).toBe(false);
    expect(
      isPlayerConfirmedProjection(
        slidesProjection(slidesAdapter(), {
          choices: [{ outputId: 'exit', label: 'Continue', enabled: true }],
        })
      )
    ).toBe(false);
    const finalAdapter = slidesAdapter({
      position: { horizontal: 1, vertical: 0 },
      ordinal: 3,
      total: 3,
      previous: { horizontal: 0, vertical: 1 },
      next: null,
      nextPreviewHtml: null,
    });
    const endChoices = [
      { outputId: 'contain', label: 'Contain', enabled: true },
      { outputId: 'escalate', label: 'Escalate', enabled: false },
    ];
    const endAffordances = endChoices.map((choice) => ({
      id: choice.outputId,
      kind: 'choice' as const,
      label: choice.label,
      enabled: choice.enabled,
    }));
    expect(
      isPlayerConfirmedProjection(
        slidesProjection(finalAdapter, { choices: endChoices, affordances: endAffordances })
      )
    ).toBe(true);
    for (const invalid of [
      slidesProjection(slidesAdapter(), { choices: endChoices, affordances: endAffordances }),
      slidesProjection(
        { ...finalAdapter, exit: { outputId: 'contain', label: 'Contain', enabled: true } },
        { choices: endChoices, affordances: endAffordances }
      ),
      slidesProjection(finalAdapter, {
        choices: endChoices.slice(0, 1),
        affordances: endAffordances.slice(0, 1),
      }),
      slidesProjection(finalAdapter, { choices: endChoices, affordances: [] }),
      slidesProjection(finalAdapter, { choices: [], affordances: endAffordances }),
    ]) {
      expect(isPlayerConfirmedProjection(invalid)).toBe(false);
    }
    expect(
      isPlayerConfirmedProjection(
        slidesProjection(slidesAdapter(), {
          affordances: [{ id: 'exit', kind: 'continue', label: 'Continue', enabled: true }],
        })
      )
    ).toBe(false);
    expect(
      isPlayerConfirmedProjection(
        slidesProjection(
          slidesAdapter({
            position: { horizontal: 0, vertical: 1 },
            ordinal: 2,
            previous: { horizontal: 0, vertical: 0 },
          }),
          {
            canBack: true,
            affordances: [{ id: '__back__', kind: 'back', label: 'Go back', enabled: true }],
          }
        )
      )
    ).toBe(false);
    expect(
      isPlayerConfirmedProjection(
        slidesProjection(slidesAdapter(), {
          canBack: false,
          affordances: [{ id: '__back__', kind: 'back', label: 'Go back', enabled: true }],
        })
      )
    ).toBe(false);
    expect(isPlayerConfirmedProjection(projection({ modeAdapter: slidesAdapter() }))).toBe(false);
  });

  it('rejects Slides ordinals that cannot be realized by their exact predecessor', () => {
    expect(
      isPlayerConfirmedProjection(
        slidesProjection(
          slidesAdapter({
            position: { horizontal: 1, vertical: 0 },
            ordinal: 3,
            total: 3,
            previous: { horizontal: 0, vertical: 0 },
            next: null,
            nextPreviewHtml: null,
          })
        )
      )
    ).toBe(false);
    expect(
      isPlayerConfirmedProjection(
        slidesProjection(
          slidesAdapter({
            position: { horizontal: 0, vertical: 1 },
            ordinal: 99,
            total: 99,
            previous: { horizontal: 0, vertical: 0 },
            next: null,
            nextPreviewHtml: null,
          })
        )
      )
    ).toBe(false);
  });

  it('enforces independent UTF-8 preview/note caps before the whole-message cap', () => {
    const previewAtCap = 'é'.repeat(PRESENTER_PROTOCOL_MAX_PREVIEW_HTML_BYTES / 2);
    const noteAtCap = 'é'.repeat(PRESENTER_PROTOCOL_MAX_NOTE_HTML_BYTES / 2);
    expect(
      isPlayerConfirmedProjection(
        slidesProjection(
          slidesAdapter({
            currentPreviewHtml: previewAtCap,
            nextPreviewHtml: previewAtCap,
            currentSpeakerNoteHtml: noteAtCap,
          })
        )
      )
    ).toBe(true);
    expect(
      isPlayerConfirmedProjection(
        slidesProjection(slidesAdapter({ currentPreviewHtml: `${previewAtCap}é` }))
      )
    ).toBe(false);
    expect(
      isPlayerConfirmedProjection(
        slidesProjection(slidesAdapter({ currentSpeakerNoteHtml: `${noteAtCap}é` }))
      )
    ).toBe(false);
  });

  it('rejects private/runtime/deck expansion at every strict projection boundary', () => {
    const forbidden = {
      deckSource: '# whole deck',
      nextSpeakerNoteHtml: '<p>next private note</p>',
      playLog: { steps: [] },
      variables: { secret: true },
      captures: { answer: 'private' },
      payloads: ['private'],
      rolls: [20],
      presenterNotes: 'private',
      perspectiveContext: 'private',
      aiGuidance: 'private',
      supportDocuments: ['private'],
    };
    for (const [key, value] of Object.entries(forbidden)) {
      expect(isPlayerConfirmedProjection({ ...slidesProjection(), [key]: value })).toBe(false);
      expect(
        isPlayerConfirmedProjection(
          slidesProjection({ ...slidesAdapter(), [key]: value } as SlidesModeAdapterProjection)
        )
      ).toBe(false);
    }
  });

  it('retains existing generic projection exactness and persistence pairings', () => {
    expect(isPlayerConfirmedProjection({ ...projection(), rawVariables: { secret: 1 } })).toBe(
      false
    );
    expect(isPlayerConfirmedProjection(projection({ renderedBodyHtml: 'x'.repeat(140_000) }))).toBe(
      false
    );
    expect(
      isPlayerConfirmedProjection(
        projection({ sceneMode: 'video', specializedMode: null, renderedBodyHtml: null })
      )
    ).toBe(false);
    expect(
      isPlayerConfirmedProjection(
        projection({
          choices: [
            { outputId: 'out-1', label: 'Escalate', enabled: true },
            { outputId: 'out-1', label: 'Escalate', enabled: true },
          ],
        })
      )
    ).toBe(false);
    expect(
      isPlayerConfirmedProjection(
        projection({ persistence: { status: 'failed', reason: 'write-failed' } })
      )
    ).toBe(true);
    expect(
      isPlayerConfirmedProjection(
        projection({ persistence: { status: 'durable', reason: 'should-be-null' as never } })
      )
    ).toBe(false);
  });

  it('requires closed ACK status/reason pairings including narrow Slides rejections', () => {
    const rejected = createPresenterProtocolMessage('ACK', binding, {
      commandId: 1,
      status: 'rejected',
      reason: 'slides-position-not-neighbor',
    });
    expect(inspectPresenterProtocolMessage(rejected).status).toBe('ok');
    expect(
      inspectPresenterProtocolMessage({
        ...rejected,
        body: { commandId: 1, status: 'accepted', reason: 'stale-mode-base' },
      })
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectPresenterProtocolMessage({
        ...rejected,
        body: { commandId: 1, status: 'rejected', reason: null },
      })
    ).toEqual({ status: 'corrupt' });
  });
});

describe('dual-revision command and reconnect ordering', () => {
  const state = {
    lastAppliedCommandId: 4,
    facilitatedRevision: 8,
    modeStateRevision: 3,
    commandInFlight: false,
  };

  it('accepts exactly the next command on both latest confirmed revisions', () => {
    expect(
      evaluateParticipantCommandOrder(
        {
          commandId: 5,
          baseRevision: 8,
          baseModeStateRevision: 3,
          command: { kind: 'continue' },
        },
        state
      )
    ).toEqual({ status: 'accept' });
    expect(nextPresenterCommandId(4)).toBe(5);
  });

  it('never reapplies duplicates and checks Play and Mode staleness independently', () => {
    expect(
      evaluateParticipantCommandOrder(
        {
          commandId: 4,
          baseRevision: 0,
          baseModeStateRevision: 0,
          command: { kind: 'back' },
        },
        state
      )
    ).toEqual({ status: 'duplicate', sendSnapshot: true });
    expect(
      evaluateParticipantCommandOrder(
        {
          commandId: 5,
          baseRevision: 7,
          baseModeStateRevision: 3,
          command: { kind: 'continue' },
        },
        state
      )
    ).toEqual({ status: 'reject', reason: 'stale-base' });
    expect(
      evaluateParticipantCommandOrder(
        {
          commandId: 5,
          baseRevision: 8,
          baseModeStateRevision: 2,
          command: { kind: 'continue' },
        },
        state
      )
    ).toEqual({ status: 'reject', reason: 'stale-mode-base' });
  });

  it('rejects skipped and concurrent commands', () => {
    expect(
      evaluateParticipantCommandOrder(
        {
          commandId: 6,
          baseRevision: 8,
          baseModeStateRevision: 3,
          command: { kind: 'continue' },
        },
        state
      )
    ).toEqual({ status: 'reject', reason: 'out-of-order' });
    expect(
      evaluateParticipantCommandOrder(
        {
          commandId: 5,
          baseRevision: 8,
          baseModeStateRevision: 3,
          command: { kind: 'continue' },
        },
        { ...state, commandInFlight: true }
      )
    ).toEqual({ status: 'reject', reason: 'busy' });
  });

  it('accepts snapshots only without command, Play, or Mode regression', () => {
    const confirmation = {
      facilitatedRevision: 8,
      modeStateRevision: 3,
      confirmedCommandId: 4,
    };
    expect(
      snapshotAdvancesConfirmation(
        projection({ facilitatedRevision: 8, modeStateRevision: 3, confirmedCommandId: 4 }),
        confirmation
      )
    ).toBe(true);
    expect(
      snapshotAdvancesConfirmation(
        projection({ facilitatedRevision: 8, modeStateRevision: 4, confirmedCommandId: 5 }),
        confirmation
      )
    ).toBe(true);
    expect(
      snapshotAdvancesConfirmation(
        projection({ facilitatedRevision: 7, modeStateRevision: 4, confirmedCommandId: 5 }),
        confirmation
      )
    ).toBe(false);
    expect(
      snapshotAdvancesConfirmation(
        projection({ facilitatedRevision: 9, modeStateRevision: 2, confirmedCommandId: 5 }),
        confirmation
      )
    ).toBe(false);
    expect(
      snapshotAdvancesConfirmation(
        projection({ facilitatedRevision: 9, modeStateRevision: 4, confirmedCommandId: 3 }),
        confirmation
      )
    ).toBe(false);
  });

  it('matches only the pending ACK and monotonic heartbeat sequence', () => {
    expect(ackMatchesPendingCommand({ commandId: 5, status: 'accepted', reason: null }, 5)).toBe(
      true
    );
    expect(ackMatchesPendingCommand({ commandId: 4, status: 'accepted', reason: null }, 5)).toBe(
      false
    );
    expect(
      ackMatchesPendingCommand({ commandId: 5, status: 'rejected', reason: 'stale-mode-base' }, 5)
    ).toBe(true);
    expect(heartbeatAdvances(5, 4)).toBe(true);
    expect(heartbeatAdvances(4, 4)).toBe(false);
  });
});
