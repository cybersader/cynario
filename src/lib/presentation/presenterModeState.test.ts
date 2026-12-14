import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recordChoice, startSession, type PlayLog } from '@/lib/runtime/playLog';
import type { Scenario } from '@/types/scenario';
import { presentationRunBinding, type PresentationRunBinding } from './presentationEventLog';
import {
  PRESENTATION_MODE_STATE_FORMAT,
  PRESENTATION_MODE_STATE_MAX_BYTES,
  PRESENTATION_MODE_STATE_VERSION,
  inspectSerializedPresentationModeState,
  openPresentationModeStateController,
  presentationModeStateStorageKey,
  readPresentationModeState,
  serializePresentationModeState,
  type PresentationModeStateV1,
  type PresentationSlidesModeState,
} from './presenterModeState';

const CREATED = '2026-08-30T10:00:00.000Z';
const LATER = '2026-08-30T10:01:00.000Z';
const RUN_ID = '11111111-1111-4111-8111-111111111111';
const POSITION: PresentationSlidesModeState = {
  mode: 'slides',
  sceneId: 'slides',
  position: { horizontal: 0, vertical: 1 },
};

function scenario(): Scenario {
  return {
    id: 'scenario-mode-state',
    version: '3.0',
    startNodeId: 'slides',
    meta: { title: 'Slides state', created: CREATED, modified: CREATED },
    nodes: [
      {
        id: 'slides',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'Slides',
          content: '# First\n\n--\n\n## Second\n\n---\n\n# Third',
          contentType: 'slides',
          sceneMode: 'slides',
          outputs: [{ id: 'continue', type: 'button', label: 'Continue' }],
        },
      },
      {
        id: 'end',
        type: 'node',
        position: { x: 100, y: 0 },
        data: { title: 'End', content: '', sceneMode: 'decision', outputs: [] },
      },
    ],
    edges: [{ id: 'edge', source: 'slides', target: 'end', sourceHandle: 'continue' }],
  };
}

function envelope(
  binding: PresentationRunBinding,
  state: PresentationModeStateV1['state'] = null
): PresentationModeStateV1 {
  return {
    format: PRESENTATION_MODE_STATE_FORMAT,
    v: PRESENTATION_MODE_STATE_VERSION,
    binding,
    runId: RUN_ID,
    revision: 0,
    updatedAt: CREATED,
    state,
  };
}

function store(value: PresentationModeStateV1): string {
  const raw = serializePresentationModeState(value);
  localStorage.setItem(presentationModeStateStorageKey(value.binding.scenarioId, value.runId), raw);
  return raw;
}

function advancedPlay(value: Scenario): PlayLog {
  const session = startSession(value, { seed: 42 });
  const output = value.nodes[0].data.outputs?.[0];
  if (!output) throw new Error('missing output');
  return recordChoice(value, session, output).log;
}

beforeEach(() => localStorage.clear());

describe('strict Presentation Mode state envelope', () => {
  it('uses exact keys and canonical serialization', async () => {
    const binding = await presentationRunBinding(scenario());
    const value = envelope(binding, POSITION);
    const raw = serializePresentationModeState(value);

    expect(raw).toBe(
      `{"binding":{"contentFingerprint":"${binding.contentFingerprint}","scenarioId":"scenario-mode-state","scenarioModified":"${CREATED}","schemaVersion":"3.0"},"format":"cynario-presentation-mode-state/1","revision":0,"runId":"${RUN_ID}","state":{"mode":"slides","position":{"horizontal":0,"vertical":1},"sceneId":"slides"},"updatedAt":"${CREATED}","v":1}`
    );
    expect(inspectSerializedPresentationModeState(raw)).toEqual({ status: 'ok', value });
    expect(
      inspectSerializedPresentationModeState(JSON.stringify({ ...JSON.parse(raw), extra: true }))
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectSerializedPresentationModeState(
        JSON.stringify({ ...JSON.parse(raw), state: { ...POSITION, extra: true } })
      )
    ).toEqual({ status: 'corrupt' });
  });

  it('enforces UUID, canonical date, nonnegative-safe revision, and the UTF-8 cap', async () => {
    const binding = await presentationRunBinding(scenario());
    const base = envelope(binding);
    expect(
      inspectSerializedPresentationModeState(JSON.stringify({ ...base, runId: 'not-a-uuid' }))
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectSerializedPresentationModeState(
        JSON.stringify({ ...base, updatedAt: CREATED.slice(0, -1) })
      )
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectSerializedPresentationModeState(JSON.stringify({ ...base, revision: -1 }))
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectSerializedPresentationModeState(
        JSON.stringify({ ...base, revision: Number.MAX_SAFE_INTEGER + 1 })
      )
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectSerializedPresentationModeState('é'.repeat(PRESENTATION_MODE_STATE_MAX_BYTES))
    ).toEqual({ status: 'corrupt' });
  });

  it('preserves and distinguishes missing, corrupt, future, binding-mismatched, and unavailable bytes', async () => {
    const value = scenario();
    const binding = await presentationRunBinding(value);
    const key = presentationModeStateStorageKey(value.id, RUN_ID);

    expect(readPresentationModeState(value, binding, RUN_ID, null)).toEqual({ status: 'none' });

    const corrupt = '{preserve-corrupt';
    localStorage.setItem(key, corrupt);
    expect(readPresentationModeState(value, binding, RUN_ID, null)).toEqual({ status: 'corrupt' });
    expect(localStorage.getItem(key)).toBe(corrupt);

    const future = JSON.stringify({ format: 'cynario-presentation-mode-state/2', v: 2 });
    localStorage.setItem(key, future);
    expect(readPresentationModeState(value, binding, RUN_ID, null)).toEqual({
      status: 'refused-version',
    });
    expect(localStorage.getItem(key)).toBe(future);

    const mismatch = serializePresentationModeState({
      ...envelope(binding),
      binding: { ...binding, scenarioModified: LATER },
    });
    localStorage.setItem(key, mismatch);
    expect(readPresentationModeState(value, binding, RUN_ID, null)).toEqual({
      status: 'binding-mismatch',
    });
    expect(localStorage.getItem(key)).toBe(mismatch);

    const unavailable = {
      length: 0,
      getItem() {
        throw new DOMException('blocked', 'SecurityError');
      },
      setItem() {},
      removeItem() {},
      key() {
        return null;
      },
    };
    expect(readPresentationModeState(value, binding, RUN_ID, null, unavailable)).toEqual({
      status: 'unavailable',
    });
  });

  it('validates stored coordinates against authored topology regardless of separator-like runtime values', async () => {
    const value = scenario();
    value.nodes[0].data.content = '# First {{separatorValue}}\n\n--\n\n## Second\n\n---\n\n# Last';
    value.variables = [
      {
        id: 'separatorValue',
        label: 'Separator value',
        type: 'string',
        initial: 'resolved\n---\nphantom\n--\ncontent',
      },
    ];
    const binding = await presentationRunBinding(value);
    const slidesPlay = startSession(value, { seed: 42 }).log;

    store(
      envelope(binding, {
        mode: 'slides',
        sceneId: 'slides',
        position: { horizontal: 1, vertical: 0 },
      })
    );
    expect(readPresentationModeState(value, binding, RUN_ID, slidesPlay)).toMatchObject({
      status: 'ok',
      value: { state: { position: { horizontal: 1, vertical: 0 } } },
    });

    store(
      envelope(binding, {
        mode: 'slides',
        sceneId: 'slides',
        position: { horizontal: 2, vertical: 0 },
      })
    );
    expect(readPresentationModeState(value, binding, RUN_ID, slidesPlay)).toEqual({
      status: 'corrupt',
    });
  });

  it('cross-validates exact Slides Scene and parsed position against the facilitated PlayLog', async () => {
    const value = scenario();
    const binding = await presentationRunBinding(value);
    const slidesPlay = startSession(value, { seed: 42 }).log;

    store(envelope(binding, POSITION));
    expect(readPresentationModeState(value, binding, RUN_ID, slidesPlay)).toMatchObject({
      status: 'ok',
      value: { state: POSITION },
    });

    store(envelope(binding, { ...POSITION, sceneId: 'end' }));
    expect(readPresentationModeState(value, binding, RUN_ID, slidesPlay)).toEqual({
      status: 'corrupt',
    });

    store(envelope(binding, { ...POSITION, position: { horizontal: 9, vertical: 0 } }));
    expect(readPresentationModeState(value, binding, RUN_ID, slidesPlay)).toEqual({
      status: 'corrupt',
    });

    store(envelope(binding, null));
    expect(readPresentationModeState(value, binding, RUN_ID, slidesPlay)).toEqual({
      status: 'corrupt',
    });

    store(envelope(binding, POSITION));
    expect(readPresentationModeState(value, binding, RUN_ID, null)).toEqual({ status: 'corrupt' });

    store(envelope(binding, null));
    expect(readPresentationModeState(value, binding, RUN_ID, advancedPlay(value))).toMatchObject({
      status: 'ok',
      value: { state: null },
    });
  });
});

describe('participant-owned Presentation Mode state controller', () => {
  it('compare-and-sets semantic state, dedupes repeats, and increments only on set and clear', async () => {
    const value = scenario();
    const binding = await presentationRunBinding(value);
    store(envelope(binding));
    const writes = vi.fn((key: string, raw: string) => {
      localStorage.setItem(key, raw);
      return true;
    });
    const opened = openPresentationModeStateController(value, binding, RUN_ID, null, {
      write: writes,
    });
    if (opened.status !== 'ok') throw new Error(opened.status);
    const slidesPlay = startSession(value, { seed: 42 }).log;

    expect(opened.controller.set(POSITION, slidesPlay, LATER)).toBe(true);
    expect(opened.controller.snapshot()).toMatchObject({
      status: 'durable',
      reason: null,
      value: { revision: 1, state: POSITION, updatedAt: LATER },
    });
    expect(
      opened.controller.set({ ...POSITION, position: { ...POSITION.position } }, slidesPlay)
    ).toBe(true);
    expect(writes).toHaveBeenCalledTimes(1);
    expect(opened.controller.snapshot().value.revision).toBe(1);

    const endPlay = advancedPlay(value);
    expect(opened.controller.clear(endPlay, '2026-08-30T10:02:00.000Z')).toBe(true);
    expect(opened.controller.clear(endPlay)).toBe(true);
    expect(writes).toHaveBeenCalledTimes(2);
    expect(opened.controller.snapshot()).toMatchObject({
      status: 'durable',
      value: { revision: 2, state: null },
    });
  });

  it('latches compare-and-set revision conflicts without changing stored bytes', async () => {
    const value = scenario();
    const binding = await presentationRunBinding(value);
    const initial = envelope(binding);
    store(initial);
    const opened = openPresentationModeStateController(value, binding, RUN_ID, null);
    if (opened.status !== 'ok') throw new Error(opened.status);

    const conflicting = serializePresentationModeState({
      ...initial,
      revision: 1,
      updatedAt: LATER,
    });
    localStorage.setItem(presentationModeStateStorageKey(value.id, RUN_ID), conflicting);
    expect(opened.controller.set(POSITION, startSession(value, { seed: 42 }).log)).toBe(false);
    expect(opened.controller.snapshot()).toMatchObject({
      status: 'failed',
      reason: 'revision-mismatch',
      value: { revision: 0 },
    });
    expect(localStorage.getItem(presentationModeStateStorageKey(value.id, RUN_ID))).toBe(
      conflicting
    );
    expect(opened.controller.clear(null)).toBe(false);
  });

  it('latches write and size failures while preserving the prior bytes', async () => {
    const value = scenario();
    const binding = await presentationRunBinding(value);
    const before = store(envelope(binding));
    const writeFailed = openPresentationModeStateController(value, binding, RUN_ID, null, {
      write: () => false,
    });
    if (writeFailed.status !== 'ok') throw new Error(writeFailed.status);
    expect(writeFailed.controller.set(POSITION, startSession(value, { seed: 42 }).log)).toBe(false);
    expect(writeFailed.controller.snapshot()).toMatchObject({
      status: 'failed',
      reason: 'write-failed',
    });
    expect(localStorage.getItem(presentationModeStateStorageKey(value.id, RUN_ID))).toBe(before);

    localStorage.clear();
    const initial = store(envelope(binding));
    const capped = openPresentationModeStateController(value, binding, RUN_ID, null, {
      maxBytes: new TextEncoder().encode(initial).byteLength,
    });
    if (capped.status !== 'ok') throw new Error(capped.status);
    expect(capped.controller.set(POSITION, startSession(value, { seed: 42 }).log)).toBe(false);
    expect(capped.controller.snapshot()).toMatchObject({ status: 'failed', reason: 'size-cap' });
    expect(localStorage.getItem(presentationModeStateStorageKey(value.id, RUN_ID))).toBe(initial);
  });

  it('latches widened private state as invalid without throwing or overwriting bytes', async () => {
    const value = scenario();
    const binding = await presentationRunBinding(value);
    const before = store(envelope(binding));
    const opened = openPresentationModeStateController(value, binding, RUN_ID, null);
    if (opened.status !== 'ok') throw new Error(opened.status);
    const widened = {
      ...POSITION,
      content: 'SECRET CONTENT',
      notes: 'SECRET NOTES',
      media: { source: 'SECRET MEDIA' },
      runtime: { variables: 'SECRET RUNTIME' },
      aiGuidance: 'SECRET AI',
      supportDocuments: ['SECRET SUPPORT'],
    } as never;
    let result: boolean | undefined;

    expect(() => {
      result = opened.controller.set(widened, startSession(value, { seed: 42 }).log, LATER);
    }).not.toThrow();
    expect(result).toBe(false);
    expect(opened.controller.snapshot()).toMatchObject({
      status: 'failed',
      reason: 'invalid-state',
      value: { revision: 0, state: null },
    });
    expect(localStorage.getItem(presentationModeStateStorageKey(value.id, RUN_ID))).toBe(before);
  });

  it('latches invalid state and later storage-read failures without overwriting bytes', async () => {
    const value = scenario();
    const binding = await presentationRunBinding(value);
    const before = store(envelope(binding));
    const invalid = openPresentationModeStateController(value, binding, RUN_ID, null);
    if (invalid.status !== 'ok') throw new Error(invalid.status);
    expect(invalid.controller.set(POSITION, advancedPlay(value))).toBe(false);
    expect(invalid.controller.snapshot()).toMatchObject({
      status: 'failed',
      reason: 'invalid-state',
    });
    expect(localStorage.getItem(presentationModeStateStorageKey(value.id, RUN_ID))).toBe(before);

    let unavailable = false;
    const target = {
      get length() {
        return localStorage.length;
      },
      getItem(key: string) {
        if (unavailable) throw new DOMException('blocked', 'SecurityError');
        return localStorage.getItem(key);
      },
      setItem(key: string, raw: string) {
        localStorage.setItem(key, raw);
      },
      removeItem(key: string) {
        localStorage.removeItem(key);
      },
      key(index: number) {
        return localStorage.key(index);
      },
    };
    localStorage.setItem(presentationModeStateStorageKey(value.id, RUN_ID), before);
    const readFailed = openPresentationModeStateController(value, binding, RUN_ID, null, {
      target,
    });
    if (readFailed.status !== 'ok') throw new Error(readFailed.status);
    unavailable = true;
    expect(readFailed.controller.set(POSITION, startSession(value, { seed: 42 }).log)).toBe(false);
    expect(readFailed.controller.snapshot()).toMatchObject({
      status: 'failed',
      reason: 'unavailable',
    });
    expect(localStorage.getItem(presentationModeStateStorageKey(value.id, RUN_ID))).toBe(before);
  });
});
