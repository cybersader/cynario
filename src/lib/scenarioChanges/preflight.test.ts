import { scenarioContentFingerprint } from '@/lib/learning/contentFingerprint';
import { describe, expect, it } from 'vitest';
import { scenarioChangeTargetFingerprint } from '@/lib/scenarioChanges/targetFingerprint';
import { applyInverseOperation, applyOperation } from '@/lib/operationExecutor';
import { MAX_CONTENT_STRING_LENGTH } from '@/lib/validateScenario';
import {
  AI_GUIDANCE_MAX_LENGTH,
  PERSPECTIVE_CONTEXT_MAX_LENGTH,
  PRESENTER_NOTES_MAX_LENGTH,
  type Scenario,
} from '@/types/scenario';
import type {
  ParsedScenarioChangeBatch,
  ScenarioChangeOperation,
  ScenarioChangeSetV1,
} from '@/types/scenarioChange';
import { parseScenarioChangeBatch } from './parse';
import { preflightScenarioChanges } from './preflight';

const BATCH_ID = '00000000-0000-4000-8000-000000000001';
const CREATED = '2026-08-25T10:11:12.345Z';
const NEW_SCENE_ID = '00000000-0000-4000-8000-000000000101';
const NEW_OUTPUT_ID = '00000000-0000-4000-8000-000000000102';
const EXTRA_OUTPUT_ID = '00000000-0000-4000-8000-000000000103';

function uuid(value: number): string {
  return `10000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`;
}

function baseScenario(): Scenario {
  return {
    id: 'scenario-under-edit',
    version: '3.0',
    startNodeId: 'start',
    meta: {
      title: 'Focused preflight fixture',
      created: '2026-08-25T09:00:00.000Z',
      modified: '2026-08-25T09:00:00.000Z',
    },
    nodes: [
      {
        id: 'start',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Start',
          content: 'Choose a route.',
          outputs: [
            { id: 'direct', type: 'button', label: 'Finish', order: 0 },
            { id: 'branch', type: 'button', label: 'Investigate', order: 1 },
          ],
        },
      },
      {
        id: 'end',
        type: 'outcome',
        position: { x: 600, y: 0 },
        data: { title: 'End', content: 'Complete.', outputs: [] },
      },
    ],
    edges: [
      {
        id: 'direct-path',
        source: 'start',
        target: 'end',
        sourceHandle: 'direct',
      },
    ],
  };
}

function change(
  fingerprint: string,
  overrides: Partial<ScenarioChangeSetV1> & { operations?: ScenarioChangeOperation[] } = {}
): ScenarioChangeSetV1 {
  return {
    format: 'cynario-scenario-change/1',
    changeId: uuid(1),
    batchId: BATCH_ID,
    sequence: 1,
    dependsOn: [],
    created: CREATED,
    summary: 'Focused change',
    target: {
      scenarioId: 'scenario-under-edit',
      schemaVersion: '3.0',
      baseFingerprint: fingerprint,
    },
    operations: [
      {
        operationId: uuid(2),
        op: 'scene.update',
        sceneId: 'start',
        set: { title: 'Updated start' },
      },
    ],
    ...overrides,
  };
}

async function parsed(
  scenario: Scenario,
  changes: ScenarioChangeSetV1[]
): Promise<ParsedScenarioChangeBatch> {
  const fingerprint = await scenarioChangeTargetFingerprint(scenario);
  const normalized = changes.map((entry) => ({
    ...entry,
    target: { ...entry.target, baseFingerprint: fingerprint },
  }));
  const result = parseScenarioChangeBatch(
    normalized.map((entry, index) => ({
      name: `${index + 1}.cynario-change`,
      text: JSON.stringify(entry),
    }))
  );
  if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
  return result.batch;
}

async function defaultChange(scenario: Scenario): Promise<ScenarioChangeSetV1> {
  return change(await scenarioChangeTargetFingerprint(scenario));
}

function sceneAdd(): ScenarioChangeOperation {
  return {
    operationId: uuid(10),
    op: 'scene.add',
    scene: {
      id: NEW_SCENE_ID,
      type: 'decision',
      position: { x: 300, y: 180 },
      data: {
        title: 'Investigate',
        content: 'Inspect the evidence.',
        contentType: 'markdown',
        sceneMode: 'decision',
        outputs: [{ id: NEW_OUTPUT_ID, type: 'button', label: 'Resolve', order: 0 }],
      },
    },
  };
}

describe('Scenario change preflight', () => {
  it('compiles one file into one reversible transaction and a semantic preview', async () => {
    const base = baseScenario();
    const batch = await parsed(base, [await defaultChange(base)]);

    const result = await preflightScenarioChanges(base, batch);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.orderedChanges.map((entry) => entry.sequence)).toEqual([1]);
    expect(result.transaction.type).toBe('transaction');
    expect(result.transaction.operations).toHaveLength(1);
    expect(result.resultScenario.nodes[0].data.title).toBe('Updated start');
    expect(result.preview).toMatchObject({
      addedScenes: 0,
      updatedScenes: 1,
      addedOutputs: 0,
      connectedPaths: 0,
      reachableScenes: 2,
      totalScenes: 2,
      reachableEndings: 1,
    });
    expect(await scenarioChangeTargetFingerprint(result.resultScenario)).toBe(
      result.resultFingerprint
    );
    expect(applyInverseOperation(result.resultScenario, result.transaction)).toEqual(base);
    expect(applyOperation(base, result.transaction)).toEqual(result.resultScenario);
  });

  it('orders and compiles a dependent two-file batch with all four supported operations', async () => {
    const base = baseScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const firstId = uuid(20);
    const secondId = uuid(21);
    const first = change(fingerprint, {
      changeId: firstId,
      sequence: 1,
      summary: 'Add the investigation Scene',
      operations: [
        sceneAdd(),
        {
          operationId: uuid(22),
          op: 'scene.update',
          sceneId: NEW_SCENE_ID,
          set: { title: 'Investigate the alert' },
        },
      ],
    });
    const second = change(fingerprint, {
      changeId: secondId,
      sequence: 2,
      dependsOn: [firstId],
      summary: 'Complete the investigation paths',
      operations: [
        {
          operationId: uuid(23),
          op: 'output.add',
          sceneId: NEW_SCENE_ID,
          output: { id: EXTRA_OUTPUT_ID, type: 'button', label: 'Escalate', order: 1 },
        },
        {
          operationId: uuid(24),
          op: 'path.connect',
          path: {
            id: uuid(25),
            fromSceneId: 'start',
            outputId: 'branch',
            toSceneId: NEW_SCENE_ID,
          },
        },
        {
          operationId: uuid(26),
          op: 'path.connect',
          path: {
            id: uuid(27),
            fromSceneId: NEW_SCENE_ID,
            outputId: NEW_OUTPUT_ID,
            toSceneId: 'end',
          },
        },
        {
          operationId: uuid(28),
          op: 'path.connect',
          path: {
            id: uuid(29),
            fromSceneId: NEW_SCENE_ID,
            outputId: EXTRA_OUTPUT_ID,
            toSceneId: 'end',
          },
        },
      ],
    });
    const batch = await parsed(base, [second, first]);

    const result = await preflightScenarioChanges(base, batch);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.orderedChanges.map((entry) => entry.changeId)).toEqual([firstId, secondId]);
    expect(result.transaction.operations.map((operation) => operation.type)).toEqual([
      'node:add',
      'node:update',
      'output:add',
      'edge:add',
      'edge:add',
      'edge:add',
    ]);
    expect(result.preview).toMatchObject({
      addedScenes: 1,
      updatedScenes: 1,
      addedOutputs: 2,
      connectedPaths: 3,
      reachableScenes: 3,
      totalScenes: 3,
      reachableEndings: 1,
      unconnectedOutputs: 0,
    });
  });

  it('accepts an exact legacy kit without a stale warning or target rewrite and rejects it after a content edit', async () => {
    const base = baseScenario();
    const old = await scenarioContentFingerprint(base);
    const input = parseScenarioChangeBatch([
      { name: 'legacy.txt', text: JSON.stringify(change(old)) },
    ]);
    if (!input.ok) throw new Error(input.message);
    const result = await preflightScenarioChanges(base, input.batch);
    expect(result).toMatchObject({
      ok: true,
      reviewedStaleTarget: false,
      target: { baseFingerprint: old },
      batch: { target: { baseFingerprint: old } },
    });
    base.nodes[0].data.content = 'Changed since export.';
    expect(await preflightScenarioChanges(base, input.batch)).toMatchObject({
      ok: false,
      code: 'stale-base-fingerprint',
    });
  });

  it('rejects an exact stale base fingerprint', async () => {
    const base = baseScenario();
    const stale = change(`sha256-${'0'.repeat(64)}`);
    const result = parseScenarioChangeBatch([
      { name: 'stale.cynario-change', text: JSON.stringify(stale) },
    ]);
    if (!result.ok) throw new Error(result.message);

    const preflight = await preflightScenarioChanges(base, result.batch);

    expect(preflight).toMatchObject({ ok: false, code: 'stale-base-fingerprint' });
  });

  it('rejects missing dependencies and dependency cycles even when parsed-file objects are supplied directly', async () => {
    const base = baseScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const first = change(fingerprint, { changeId: uuid(30), sequence: 1 });
    const second = change(fingerprint, {
      changeId: uuid(31),
      sequence: 2,
      operations: [
        {
          operationId: uuid(32),
          op: 'scene.update',
          sceneId: 'end',
          set: { title: 'Revised end' },
        },
      ],
    });
    const valid = await parsed(base, [first, second]);

    const missing = structuredClone(valid.files);
    missing[0].change.dependsOn = [uuid(999)];
    await expect(preflightScenarioChanges(base, missing)).resolves.toMatchObject({
      ok: false,
      code: 'missing-dependency',
    });

    const cyclic = structuredClone(valid.files);
    cyclic[0].change.dependsOn = [cyclic[1].change.changeId];
    cyclic[1].change.dependsOn = [cyclic[0].change.changeId];
    await expect(preflightScenarioChanges(base, cyclic)).resolves.toMatchObject({
      ok: false,
      code: 'cyclic-dependency',
    });
  });

  it('rejects an unresolved Scene or Output reference before the executor can ignore it', async () => {
    const base = baseScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const invalid = change(fingerprint, {
      operations: [
        {
          operationId: uuid(40),
          op: 'path.connect',
          path: {
            id: uuid(41),
            fromSceneId: 'start',
            outputId: 'branch',
            toSceneId: 'missing-scene',
          },
        },
      ],
    });
    const batch = await parsed(base, [invalid]);

    const result = await preflightScenarioChanges(base, batch);

    expect(result).toMatchObject({ ok: false, code: 'missing-scene' });
  });

  it('warns about a newly unreachable Scene instead of rejecting an otherwise valid result', async () => {
    const base = baseScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const disconnected = change(fingerprint, {
      operations: [
        {
          ...sceneAdd(),
          scene: {
            ...(sceneAdd() as Extract<ScenarioChangeOperation, { op: 'scene.add' }>).scene,
            data: {
              ...(sceneAdd() as Extract<ScenarioChangeOperation, { op: 'scene.add' }>).scene.data,
              outputs: [],
            },
          },
        } as ScenarioChangeOperation,
      ],
    });
    const batch = await parsed(base, [disconnected]);

    const result = await preflightScenarioChanges(base, batch);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.preview.unreachableScenes).toBe(1);
    expect(result.preview.warnings).toContainEqual(
      expect.objectContaining({ code: 'unreachable-scene', sceneId: NEW_SCENE_ID })
    );
  });

  it('reports newly unconnected Outputs as warnings without treating them as graph corruption', async () => {
    const base = baseScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const addOutput = change(fingerprint, {
      operations: [
        {
          operationId: uuid(50),
          op: 'output.add',
          sceneId: 'start',
          output: { id: EXTRA_OUTPUT_ID, type: 'button', label: 'Later', order: 2 },
        },
      ],
    });
    const batch = await parsed(base, [addOutput]);

    const result = await preflightScenarioChanges(base, batch);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.preview.unconnectedOutputs).toBe(1);
    expect(result.preview.warnings).toEqual([
      expect.objectContaining({
        code: 'unconnected-output',
        sceneId: 'start',
        outputId: EXTRA_OUTPUT_ID,
      }),
    ]);
  });

  it('warns when an additive Output removes a previously reachable ending', async () => {
    const base = baseScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const addOutput = change(fingerprint, {
      operations: [
        {
          operationId: uuid(51),
          op: 'output.add',
          sceneId: 'end',
          output: { id: EXTRA_OUTPUT_ID, type: 'button', label: 'Continue', order: 0 },
        },
      ],
    });
    const batch = await parsed(base, [addOutput]);

    const result = await preflightScenarioChanges(base, batch);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.preview.reachableEndings).toBe(0);
    expect(result.preview.lostReachableEndings).toBe(1);
    expect(result.preview.warnings).toContainEqual(
      expect.objectContaining({ code: 'reachable-ending-lost', sceneId: 'end' })
    );
  });

  it('runs the exact current JSON Schema and runtime validation seams on the final clone', async () => {
    const unknownRoot = Object.assign(baseScenario(), { unexpected: true }) as Scenario;
    const schemaBatch = await parsed(unknownRoot, [await defaultChange(unknownRoot)]);
    await expect(preflightScenarioChanges(unknownRoot, schemaBatch)).resolves.toMatchObject({
      ok: false,
      code: 'current-schema-invalid',
    });

    const oversized = baseScenario();
    oversized.nodes[0].data.content = 'x'.repeat(MAX_CONTENT_STRING_LENGTH + 1);
    const validationBatch = await parsed(oversized, [await defaultChange(oversized)]);
    await expect(preflightScenarioChanges(oversized, validationBatch)).resolves.toMatchObject({
      ok: false,
      code: 'scenario-validation-failed',
    });
  });

  it('rejects schema-valid values that the canonical writer would silently rewrite', async () => {
    const base = baseScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const deprecatedMode = change(fingerprint, {
      operations: [
        {
          operationId: uuid(57),
          op: 'scene.update',
          sceneId: 'start',
          set: { contentType: 'mdx' },
        },
      ],
    });
    const batch = await parsed(base, [deprecatedMode]);

    const result = await preflightScenarioChanges(base, batch);

    expect(result).toMatchObject({ ok: false, code: 'current-schema-invalid' });
  });

  it('rejects duplicate Path IDs that the general runtime validator does not cover', async () => {
    const base = baseScenario();
    base.edges.push({
      id: 'direct-path',
      source: 'start',
      target: 'end',
      sourceHandle: 'branch',
    });
    const batch = await parsed(base, [await defaultChange(base)]);

    const result = await preflightScenarioChanges(base, batch);

    expect(result).toMatchObject({ ok: false, code: 'structural-id-collision' });
  });

  it('round-trips optional Scene fields that were absent before scene.update', async () => {
    const base = baseScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const update = change(fingerprint, {
      operations: [
        {
          operationId: uuid(58),
          op: 'scene.update',
          sceneId: 'start',
          set: { contentType: 'markdown', sceneMode: 'decision', visualPreset: 'start' },
        },
      ],
    });
    const batch = await parsed(base, [update]);

    const result = await preflightScenarioChanges(base, batch);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const undone = applyInverseOperation(result.resultScenario, result.transaction);
    expect(undone).toStrictEqual(base);
    expect(Object.hasOwn(undone.nodes[0].data, 'contentType')).toBe(false);
    expect(Object.hasOwn(undone.nodes[0].data, 'sceneMode')).toBe(false);
    expect(Object.hasOwn(undone.nodes[0].data, 'visualPreset')).toBe(false);
  });

  it('sets, clears, and exactly undoes the three Scene facilitation fields', async () => {
    const base = baseScenario();
    base.nodes[0].data.presenterNotes = 'Existing presenter note';
    base.nodes[0].data.aiGuidance = 'Existing AI guidance';
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const update = change(fingerprint, {
      operations: [
        {
          operationId: uuid(60),
          op: 'scene.update',
          sceneId: 'start',
          set: {
            perspectiveContext: 'Evidence view for the response team',
            presenterNotes: null,
            aiGuidance: 'Revised AI guidance',
          },
        },
      ],
    });
    const batch = await parsed(base, [update]);

    const result = await preflightScenarioChanges(base, batch);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.transaction.operations).toHaveLength(1);
    expect(result.transaction.operations[0].type).toBe('node:update');
    expect(result.resultScenario.nodes[0].data).toMatchObject({
      perspectiveContext: 'Evidence view for the response team',
      aiGuidance: 'Revised AI guidance',
    });
    expect(result.resultScenario.nodes[0].data).not.toHaveProperty('presenterNotes');
    expect(applyInverseOperation(result.resultScenario, result.transaction)).toStrictEqual(base);
  });

  it('accepts the exact Scene facilitation string limits and rejects a no-op update', async () => {
    const base = baseScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const maximums = change(fingerprint, {
      operations: [
        {
          operationId: uuid(61),
          op: 'scene.update',
          sceneId: 'start',
          set: {
            perspectiveContext: 'p'.repeat(PERSPECTIVE_CONTEXT_MAX_LENGTH),
            presenterNotes: 'n'.repeat(PRESENTER_NOTES_MAX_LENGTH),
            aiGuidance: 'a'.repeat(AI_GUIDANCE_MAX_LENGTH),
          },
        },
      ],
    });
    const accepted = await preflightScenarioChanges(base, await parsed(base, [maximums]));
    expect(accepted.ok).toBe(true);

    const unchangedBase = baseScenario();
    unchangedBase.nodes[0].data.perspectiveContext = 'Already current';
    const noOp = change(await scenarioChangeTargetFingerprint(unchangedBase), {
      operations: [
        {
          operationId: uuid(62),
          op: 'scene.update',
          sceneId: 'start',
          set: { perspectiveContext: 'Already current' },
        },
      ],
    });
    await expect(
      preflightScenarioChanges(unchangedBase, await parsed(unchangedBase, [noOp]))
    ).resolves.toMatchObject({
      ok: false,
      code: 'nothing-to-change',
      message: 'Nothing to change. These changes may already be applied.',
      details: ['No change needed for Scene “Start”: it already matches.'],
    });
  });

  it('skips a Scene that already matches and still applies the rest of the batch', async () => {
    const base = baseScenario();
    base.nodes[1].data.title = 'Environment';
    base.nodes[1].data.visualPreset = 'terminal';
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const first = change(fingerprint, {
      changeId: uuid(70),
      sequence: 1,
      operations: [
        {
          operationId: uuid(71),
          op: 'scene.update',
          sceneId: 'end',
          set: { title: 'Environment', visualPreset: 'terminal' },
        },
      ],
    });
    // The real change depends on the skipped one; the skip must not break it.
    const second = change(fingerprint, {
      changeId: uuid(72),
      sequence: 2,
      dependsOn: [uuid(70)],
      operations: [
        {
          operationId: uuid(73),
          op: 'scene.update',
          sceneId: 'start',
          set: { visualPreset: 'neutral', title: 'Updated start' },
        },
      ],
    });

    const result = await preflightScenarioChanges(base, await parsed(base, [first, second]));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.preview.skipped).toEqual([
      {
        changeId: uuid(70),
        operationId: uuid(71),
        sceneId: 'end',
        message: 'No change needed for Scene “Environment”: it already matches.',
      },
    ]);
    expect(result.preview.updatedScenes).toBe(1);
    expect(result.preview.summaries).toEqual(['Update Scene “Start”']);
    expect(result.transaction.operations).toHaveLength(1);
    expect(result.resultScenario.nodes[0].data).toMatchObject({
      title: 'Updated start',
      visualPreset: 'neutral',
    });
    expect(result.resultScenario.nodes[1]).toEqual(base.nodes[1]);
    expect(result.orderedChanges.map((entry) => entry.changeId)).toEqual([uuid(70), uuid(72)]);
    expect(applyInverseOperation(result.resultScenario, result.transaction)).toStrictEqual(base);
  });

  it('skips an update made redundant by an earlier operation in the same batch', async () => {
    const base = baseScenario();
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const batch = change(fingerprint, {
      operations: [
        {
          operationId: uuid(80),
          op: 'scene.update',
          sceneId: 'start',
          set: { title: 'Updated start' },
        },
        {
          operationId: uuid(81),
          op: 'scene.update',
          sceneId: 'start',
          set: { title: 'Updated start' },
        },
      ],
    });

    const result = await preflightScenarioChanges(base, await parsed(base, [batch]));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.transaction.operations).toHaveLength(1);
    expect(result.preview.skipped.map((skip) => skip.message)).toEqual([
      'No change needed for Scene “Updated start”: it already matches.',
    ]);
    expect(applyInverseOperation(result.resultScenario, result.transaction)).toStrictEqual(base);
  });

  it('preserves legacy effective choices and restores an absent outputs field on undo', async () => {
    const base = baseScenario();
    const start = base.nodes[0];
    start.data.choices = [
      { id: 'direct', label: 'Finish' },
      { id: 'branch', label: 'Investigate' },
    ];
    delete start.data.outputs;
    const fingerprint = await scenarioChangeTargetFingerprint(base);
    const addOutput = change(fingerprint, {
      operations: [
        {
          operationId: uuid(59),
          op: 'output.add',
          sceneId: 'start',
          output: { id: EXTRA_OUTPUT_ID, type: 'button', label: 'Later', order: 2 },
        },
      ],
    });
    const batch = await parsed(base, [addOutput]);

    const result = await preflightScenarioChanges(base, batch);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.resultScenario.nodes[0].data.outputs?.map((output) => output.id)).toEqual([
      'direct',
      'branch',
      EXTRA_OUTPUT_ID,
    ]);
    const undone = applyInverseOperation(result.resultScenario, result.transaction);
    expect(undone).toStrictEqual(base);
    expect(Object.hasOwn(undone.nodes[0].data, 'outputs')).toBe(false);
  });

  it('snapshots the caller base before the first asynchronous fingerprint boundary', async () => {
    const base = baseScenario();
    const batch = await parsed(base, [await defaultChange(base)]);

    const pending = preflightScenarioChanges(base, batch);
    base.nodes[1].data.content = 'Caller raced the preflight in place.';
    const result = await pending;

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.resultScenario.nodes[1].data.content).toBe('Complete.');
    expect(base.nodes[1].data.content).toBe('Caller raced the preflight in place.');
  });

  it('never mutates the caller base on success or failure', async () => {
    const base = baseScenario();
    const snapshot = structuredClone(base);
    const successful = await parsed(base, [await defaultChange(base)]);

    const success = await preflightScenarioChanges(base, successful);
    expect(success.ok).toBe(true);
    expect(base).toEqual(snapshot);

    const invalid = structuredClone(successful);
    invalid.files[0].change.operations = [
      {
        operationId: uuid(60),
        op: 'scene.update',
        sceneId: 'missing',
        set: { title: 'Ignored' },
      },
    ];
    const failure = await preflightScenarioChanges(base, invalid);
    expect(failure.ok).toBe(false);
    expect(base).toEqual(snapshot);
  });
});
