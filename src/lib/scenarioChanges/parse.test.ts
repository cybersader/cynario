/* eslint-disable @typescript-eslint/no-explicit-any -- adversarial wire mutations intentionally bypass static types */
import { describe, expect, it, vi } from 'vitest';
import { MAX_IMPORT_TEXT_LENGTH } from '@/lib/storage';
import {
  MAX_SCENARIO_CHANGE_FILES,
  parseScenarioChangeBatch,
  parseScenarioChangeFiles,
  parsePastedScenarioChanges,
} from './parse';
import {
  AI_GUIDANCE_MAX_LENGTH,
  PERSPECTIVE_CONTEXT_MAX_LENGTH,
  PRESENTER_NOTES_MAX_LENGTH,
} from '@/types/scenario';
import {
  SCENARIO_CHANGE_EXTENSION,
  SCENARIO_CHANGE_FORMAT,
  SUPPORTED_SCENARIO_CHANGE_OPERATIONS,
  type ScenarioChangeOperation,
  type ScenarioChangeParseFailureCode,
  type ScenarioChangeSetV1,
} from '@/types/scenarioChange';

const BATCH_ID = '00000000-0000-4000-8000-000000000001';
const CHANGE_ID = '00000000-0000-4000-8000-000000000002';
const FINGERPRINT = `sha256-${'a'.repeat(64)}`;
const NEW_SCENE_ID = '00000000-0000-4000-8000-000000000101';
const NEW_OUTPUT_ID = '00000000-0000-4000-8000-000000000102';
const ADDED_OUTPUT_ID = '00000000-0000-4000-8000-000000000103';
const PATH_ID = '00000000-0000-4000-8000-000000000104';

function uuid(value: number): string {
  return `10000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`;
}

function sceneAdd(
  operationId = uuid(1),
  sceneId = NEW_SCENE_ID,
  outputId = NEW_OUTPUT_ID
): ScenarioChangeOperation {
  return {
    operationId,
    op: 'scene.add',
    scene: {
      id: sceneId,
      type: 'decision',
      position: { x: 420, y: 180 },
      data: {
        title: 'Verify the request',
        content: 'Pause and verify through a trusted channel.',
        contentType: 'markdown',
        sceneMode: 'decision',
        outputs: [{ id: outputId, type: 'button', label: 'Continue', order: 0 }],
      },
    },
  };
}

function makeChange(
  overrides: Partial<ScenarioChangeSetV1> & { operations?: ScenarioChangeOperation[] } = {}
): ScenarioChangeSetV1 {
  return {
    format: 'cynario-scenario-change/1',
    changeId: CHANGE_ID,
    batchId: BATCH_ID,
    sequence: 1,
    dependsOn: [],
    created: '2026-08-25T10:11:12.345Z',
    summary: 'Apply focused Scenario changes',
    target: {
      scenarioId: 'legacy-scenario-id',
      schemaVersion: '3.0',
      baseFingerprint: FINGERPRINT,
    },
    operations: [
      {
        operationId: uuid(2),
        op: 'scene.update',
        sceneId: 'existing-scene',
        set: { title: 'Updated opening' },
      },
    ],
    ...overrides,
  };
}

function input(change: unknown, name = 'change.cynario-change') {
  return { name, text: JSON.stringify(change) };
}

function expectFailure(
  result: ReturnType<typeof parseScenarioChangeBatch>,
  code: ScenarioChangeParseFailureCode
) {
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.code).toBe(code);
}

function clone(value: unknown): any {
  return structuredClone(value);
}

describe('change input transports', () => {
  const first = makeChange();
  const second = makeChange({
    changeId: uuid(99),
    sequence: 2,
    dependsOn: [first.changeId],
    operations: [sceneAdd()],
  });
  const fence = (object: unknown) => '```json\r\n' + JSON.stringify(object) + '\r\n```';

  it('uses the contents regardless of file name, and never trusts the extension', async () => {
    for (const name of [
      'change.cynario-change',
      'reply.txt',
      'no-extension',
      'change.cynario_change',
    ]) {
      const text = JSON.stringify(first);
      const parsed = await parseScenarioChangeFiles([
        { name, size: text.length, text: async () => text },
      ]);
      expect(parsed).toEqual(parseScenarioChangeBatch([input(first, name)]));
      expect(parsed.ok && parsed.batch.files[0].change).toEqual(first);
      expectFailure(
        await parseScenarioChangeFiles([{ name, size: 2, text: async () => '{}' }]),
        'invalid-contract'
      );
    }
  });

  it('accepts a bare change, a BOM, a fenced file and several fenced pasted objects', () => {
    expect(parsePastedScenarioChanges(JSON.stringify(first)).ok).toBe(true);
    expect(parseScenarioChangeBatch([{ name: 'reply', text: '\uFEFF' + fence(first) }]).ok).toBe(
      true
    );
    const parsed = parsePastedScenarioChanges('\uFEFF' + fence(second) + '\n\n' + fence(first));
    expect(parsed.ok && parsed.batch.files.map((file) => file.change)).toEqual([first, second]);
    expectFailure(
      parsePastedScenarioChanges(fence(first) + '\n' + fence(first)),
      'duplicate-change-id'
    );
  });

  it('rejects prose, ambiguous batches, invalid contents, excess objects and excess raw bytes', () => {
    for (const text of [
      'Here: ' + fence(first),
      fence(first) + '\nDone',
      JSON.stringify(first).repeat(2),
      JSON.stringify([first, second]),
    ]) {
      expectFailure(parsePastedScenarioChanges(text), 'invalid-json');
    }
    expectFailure(parsePastedScenarioChanges(fence({})), 'invalid-contract');
    expectFailure(
      parsePastedScenarioChanges((fence(first) + '\n').repeat(MAX_SCENARIO_CHANGE_FILES + 1)),
      'too-many-files'
    );
    expectFailure(
      parsePastedScenarioChanges('é'.repeat(MAX_IMPORT_TEXT_LENGTH / 2 + 1)),
      'batch-too-large'
    );
  });
});

describe('Scenario change-set exact wire contract', () => {
  it('freezes the extension, version, operation vector, and scene.add presentation rejection', () => {
    expect(SCENARIO_CHANGE_EXTENSION).toBe('.cynario-change');
    expect(SCENARIO_CHANGE_FORMAT).toBe('cynario-scenario-change/1');
    expect([...SUPPORTED_SCENARIO_CHANGE_OPERATIONS]).toEqual([
      'scene.add',
      'scene.update',
      'output.add',
      'path.connect',
    ]);

    const widened = clone(makeChange({ operations: [sceneAdd()] }));
    widened.operations[0].scene.data.presentation = {
      decision: { v: 1, width: 'wide' },
    };
    expectFailure(
      parseScenarioChangeBatch([input(widened, `widened${SCENARIO_CHANGE_EXTENSION}`)]),
      'invalid-contract'
    );
  });

  it.each([
    [
      'a Back denial',
      (change: any) => {
        change.operations[0].scene.data.backPolicy = 'deny';
      },
    ],
    [
      'a watch completion gate',
      (change: any) => {
        change.operations[0].scene.data.video = {
          src: 'https://example.invalid/clip.mp4',
          requireWatch: { v: 1 },
        };
      },
    ],
  ])('rejects scene.add carrying %s', (_label, mutate) => {
    const change = clone(makeChange({ operations: [sceneAdd()] }));
    mutate(change);
    expectFailure(parseScenarioChangeBatch([input(change)]), 'invalid-contract');
  });

  it('still accepts scene.add describing video source and trim window', () => {
    const change = clone(makeChange({ operations: [sceneAdd()] }));
    change.operations[0].scene.data.sceneMode = 'video';
    change.operations[0].scene.data.video = {
      src: 'https://example.invalid/clip.mp4',
      startAt: 5,
      endAt: 30,
    };
    const result = parseScenarioChangeBatch([input(change)]);
    expect(result.ok).toBe(true);
  });

  it('accepts all four supported operations without exposing internal operation shapes', () => {
    const change = makeChange({
      operations: [
        sceneAdd(uuid(10)),
        {
          operationId: uuid(11),
          op: 'scene.update',
          sceneId: 'existing-scene',
          set: {
            type: 'info',
            position: { x: 20, y: 30 },
            title: 'Revised title',
            content: 'Revised content',
            contentType: 'markdown',
            sceneMode: 'slides',
            visualPreset: 'passthrough',
          },
        },
        {
          operationId: uuid(12),
          op: 'output.add',
          sceneId: 'existing-scene',
          output: {
            id: ADDED_OUTPUT_ID,
            type: 'button',
            label: 'Escalate',
            order: 2,
          },
        },
        {
          operationId: uuid(13),
          op: 'path.connect',
          path: {
            id: PATH_ID,
            fromSceneId: NEW_SCENE_ID,
            outputId: NEW_OUTPUT_ID,
            toSceneId: 'existing-ending',
            data: { label: 'Verified route', style: { animated: true } },
          },
        },
      ],
    });

    const result = parseScenarioChangeBatch([input(change)]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.batch.operationCount).toBe(4);
      expect(result.batch.target.scenarioId).toBe('legacy-scenario-id');
      expect(result.batch.files[0].change.operations.map((operation) => operation.op)).toEqual([
        'scene.add',
        'scene.update',
        'output.add',
        'path.connect',
      ]);
    }
  });

  it.each([
    'scenario.meta.update',
    'scenario.start.set',
    'output.update',
    'path.update',
    'variable.add',
    'variable.update',
    'computed.add',
    'computed.update',
    'status.add',
    'status.update',
    'scene.remove',
    'output.remove',
    'path.remove',
  ])('rejects unsupported operation %s explicitly', (op) => {
    const change = makeChange({
      operations: [{ operationId: uuid(20), op } as unknown as ScenarioChangeOperation],
    });
    expectFailure(parseScenarioChangeBatch([input(change)]), 'unsupported-operation');
  });

  it.each([
    ['root', (change: any) => (change.extra = true)],
    ['target', (change: any) => (change.target.extra = true)],
    ['operation', (change: any) => (change.operations[0].extra = true)],
    ['agent inverse', (change: any) => (change.operations[0].inverse = { type: 'node:remove' })],
    ['scene', (change: any) => (change.operations[0].scene.extra = true)],
    ['Scene data', (change: any) => (change.operations[0].scene.data.extra = true)],
    [
      'Scene presentation',
      (change: any) =>
        (change.operations[0].scene.data.presentation = {
          decision: { v: 1, width: 'wide' },
        }),
    ],
    ['Scene position', (change: any) => (change.operations[0].scene.position.z = 3)],
    ['Output', (change: any) => (change.operations[0].scene.data.outputs[0].extra = true)],
    [
      'nested Output presentation',
      (change: any) => {
        change.operations[0].scene.data.outputs[0].presentations = {
          image: {
            v: 2,
            geometry: { kind: 'rect', x: 0, y: 0, width: 0.5, height: 0.5, extra: true },
          },
        };
      },
    ],
    ['Path', (change: any) => (change.operations[0].path.extra = true)],
    ['nested Path data', (change: any) => (change.operations[0].path.data = { extra: true })],
    ['scene.update set', (change: any) => (change.operations[0].set.extra = true)],
  ])('rejects unknown %s keys', (_label, mutate) => {
    let change: any;
    if (
      [
        'scene',
        'Scene data',
        'Scene presentation',
        'Scene position',
        'Output',
        'nested Output presentation',
      ].includes(_label)
    ) {
      change = makeChange({ operations: [sceneAdd()] });
    } else if (['Path', 'nested Path data'].includes(_label)) {
      change = makeChange({
        operations: [
          {
            operationId: uuid(30),
            op: 'path.connect',
            path: {
              id: PATH_ID,
              fromSceneId: 'existing-scene',
              outputId: 'existing-output',
              toSceneId: 'existing-ending',
            },
          },
        ],
      });
    } else {
      change = makeChange();
    }
    mutate(change);
    expectFailure(parseScenarioChangeBatch([input(change)]), 'invalid-contract');
  });

  it.each([
    ['perspectiveContext', PERSPECTIVE_CONTEXT_MAX_LENGTH],
    ['presenterNotes', PRESENTER_NOTES_MAX_LENGTH],
    ['aiGuidance', AI_GUIDANCE_MAX_LENGTH],
  ] as const)('bounds scene.update %s strings and permits null clearing', (field, maximum) => {
    const accepted = makeChange();
    (accepted.operations[0] as Extract<ScenarioChangeOperation, { op: 'scene.update' }>).set = {
      [field]: 'x'.repeat(maximum),
    };
    expect(parseScenarioChangeBatch([input(accepted)]).ok).toBe(true);

    const cleared = makeChange();
    (cleared.operations[0] as Extract<ScenarioChangeOperation, { op: 'scene.update' }>).set = {
      [field]: null,
    };
    expect(parseScenarioChangeBatch([input(cleared)]).ok).toBe(true);

    const oversized = makeChange();
    (oversized.operations[0] as Extract<ScenarioChangeOperation, { op: 'scene.update' }>).set = {
      [field]: 'x'.repeat(maximum + 1),
    };
    expectFailure(parseScenarioChangeBatch([input(oversized)]), 'invalid-contract');
  });

  it('requires scene.add to carry canonical outputs and rejects legacy choices', () => {
    const missingOutputs = clone(makeChange({ operations: [sceneAdd()] }));
    delete missingOutputs.operations[0].scene.data.outputs;
    expectFailure(parseScenarioChangeBatch([input(missingOutputs)]), 'invalid-contract');

    const choices = clone(makeChange({ operations: [sceneAdd()] }));
    choices.operations[0].scene.data.choices = [{ id: 'legacy', label: 'Legacy' }];
    expectFailure(parseScenarioChangeBatch([input(choices)]), 'invalid-contract');
  });

  it.each([
    'id',
    'outputs',
    'choices',
    'logic',
    'style',
    'outcome',
    'image',
    'video',
    'presentation',
  ])('forbids destructive or wholesale scene.update field %s', (field) => {
    const change: any = makeChange();
    change.operations[0].set = { [field]: field === 'outputs' || field === 'choices' ? [] : {} };
    expectFailure(parseScenarioChangeBatch([input(change)]), 'invalid-contract');
  });

  it('requires a non-empty scene.update set', () => {
    const change: any = makeChange();
    change.operations[0].set = {};
    expectFailure(parseScenarioChangeBatch([input(change)]), 'invalid-contract');
  });

  it.each([
    ['changeId', (change: any) => (change.changeId = 'not-a-uuid')],
    ['batchId', (change: any) => (change.batchId = '00000000-0000-3000-8000-000000000001')],
    ['operationId', (change: any) => (change.operations[0].operationId = 'bad')],
    ['new Scene ID', (change: any) => (change.operations[0].scene.id = 'legacy-new-scene')],
    [
      'new nested Output ID',
      (change: any) => (change.operations[0].scene.data.outputs[0].id = 'legacy-new-output'),
    ],
    ['new Output ID', (change: any) => (change.operations[0].output.id = 'legacy-new-output')],
    ['new Path ID', (change: any) => (change.operations[0].path.id = 'legacy-new-path')],
  ])('rejects malformed %s', (label, mutate) => {
    let change: any;
    if (label === 'new Scene ID' || label === 'new nested Output ID') {
      change = makeChange({ operations: [sceneAdd()] });
    } else if (label === 'new Output ID') {
      change = makeChange({
        operations: [
          {
            operationId: uuid(40),
            op: 'output.add',
            sceneId: 'existing-scene',
            output: { id: ADDED_OUTPUT_ID, label: 'Add' },
          },
        ],
      });
    } else if (label === 'new Path ID') {
      change = makeChange({
        operations: [
          {
            operationId: uuid(41),
            op: 'path.connect',
            path: {
              id: PATH_ID,
              fromSceneId: 'existing-scene',
              outputId: 'existing-output',
              toSceneId: 'existing-ending',
            },
          },
        ],
      });
    } else {
      change = makeChange();
    }
    mutate(change);
    expectFailure(parseScenarioChangeBatch([input(change)]), 'invalid-contract');
  });

  it('allows legacy target IDs but pins exact target schema and fingerprint metadata', () => {
    expect(parseScenarioChangeBatch([input(makeChange())]).ok).toBe(true);

    const emptyId = clone(makeChange());
    emptyId.target.scenarioId = '';
    expectFailure(parseScenarioChangeBatch([input(emptyId)]), 'invalid-contract');

    const wrongVersion = clone(makeChange());
    wrongVersion.target.schemaVersion = '2.1';
    expectFailure(parseScenarioChangeBatch([input(wrongVersion)]), 'invalid-contract');

    for (const fingerprint of [
      `sha256-${'a'.repeat(63)}`,
      `sha256-${'A'.repeat(64)}`,
      `${'a'.repeat(64)}`,
    ]) {
      const change = clone(makeChange());
      change.target.baseFingerprint = fingerprint;
      expectFailure(parseScenarioChangeBatch([input(change)]), 'invalid-contract');
    }
  });

  it('requires a real canonical Date.toISOString timestamp', () => {
    const impossible = clone(makeChange());
    impossible.created = '2026-02-31T10:11:12.345Z';
    expectFailure(parseScenarioChangeBatch([input(impossible)]), 'invalid-timestamp');

    const offset = clone(makeChange());
    offset.created = '2026-08-25T10:11:12+00:00';
    expectFailure(parseScenarioChangeBatch([input(offset)]), 'invalid-contract');
  });
});

describe('Scenario change-set batch caps and dependencies', () => {
  it('checks the aggregate raw-text cap before calling JSON.parse', () => {
    const parse = vi.spyOn(JSON, 'parse');
    const result = parseScenarioChangeBatch([
      { name: 'too-large.cynario-change', text: 'x'.repeat(MAX_IMPORT_TEXT_LENGTH + 1) },
    ]);
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
    expectFailure(result, 'batch-too-large');
  });

  it('accepts a valid document exactly at the aggregate raw-text cap', () => {
    const text = JSON.stringify(makeChange());
    const result = parseScenarioChangeBatch([
      { name: 'at-cap.cynario-change', text: text.padEnd(MAX_IMPORT_TEXT_LENGTH, ' ') },
    ]);
    expect(result.ok).toBe(true);
  });

  it('enforces the file-count boundary before reading browser files', async () => {
    const files = Array.from({ length: MAX_SCENARIO_CHANGE_FILES + 1 }, (_, index) => ({
      name: `${index}.cynario-change`,
      size: 1,
      text: vi.fn(async () => '{}'),
    }));
    const result = await parseScenarioChangeFiles(files);
    expectFailure(result, 'too-many-files');
    expect(files.every((file) => file.text.mock.calls.length === 0)).toBe(true);
  });

  it('stops reading browser files as soon as their actual aggregate text exceeds the cap', async () => {
    const first = {
      name: 'lying-size.cynario-change',
      size: 1,
      text: vi.fn(async () => 'x'.repeat(MAX_IMPORT_TEXT_LENGTH + 1)),
    };
    const second = {
      name: 'must-not-read.cynario-change',
      size: 1,
      text: vi.fn(async () => JSON.stringify(makeChange())),
    };

    const result = await parseScenarioChangeFiles([first, second]);

    expectFailure(result, 'batch-too-large');
    expect(first.text).toHaveBeenCalledOnce();
    expect(second.text).not.toHaveBeenCalled();
  });

  it('accepts exactly the maximum file count', () => {
    const files = Array.from({ length: MAX_SCENARIO_CHANGE_FILES }, (_, index) =>
      makeChange({
        changeId: uuid(800 + index),
        sequence: index + 1,
        operations: [
          {
            operationId: uuid(900 + index),
            op: 'scene.update',
            sceneId: `existing-${index}`,
            set: { title: `Title ${index}` },
          },
        ],
      })
    );
    const result = parseScenarioChangeBatch(
      files.map((change, index) => input(change, `${index}`))
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.batch.files).toHaveLength(MAX_SCENARIO_CHANGE_FILES);
  });

  it('accepts one file', () => {
    const result = parseScenarioChangeBatch([input(makeChange())]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.batch.files).toHaveLength(1);
  });

  it('orders a dependent two-file batch and permits dependency-created references', () => {
    const firstId = uuid(100);
    const secondId = uuid(101);
    const first = makeChange({
      changeId: firstId,
      sequence: 1,
      operations: [sceneAdd(uuid(102))],
    });
    const second = makeChange({
      changeId: secondId,
      sequence: 2,
      dependsOn: [firstId],
      operations: [
        {
          operationId: uuid(103),
          op: 'path.connect',
          path: {
            id: uuid(104),
            fromSceneId: NEW_SCENE_ID,
            outputId: NEW_OUTPUT_ID,
            toSceneId: 'existing-ending',
          },
        },
      ],
    });

    const result = parseScenarioChangeBatch([input(second, 'second'), input(first, 'first')]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.batch.files.map((file) => file.change.changeId)).toEqual([firstId, secondId]);
      expect(result.batch.files[1].transitiveDependencies).toEqual([firstId]);
    }
  });

  it('permits references introduced by a transitive dependency', () => {
    const producerId = uuid(110);
    const middleId = uuid(111);
    const consumerId = uuid(112);
    const producer = makeChange({
      changeId: producerId,
      sequence: 1,
      operations: [sceneAdd(uuid(113))],
    });
    const middle = makeChange({
      changeId: middleId,
      sequence: 2,
      dependsOn: [producerId],
      operations: [
        {
          operationId: uuid(114),
          op: 'scene.update',
          sceneId: 'existing-middle',
          set: { title: 'Middle change' },
        },
      ],
    });
    const consumer = makeChange({
      changeId: consumerId,
      sequence: 3,
      dependsOn: [middleId],
      operations: [
        {
          operationId: uuid(115),
          op: 'scene.update',
          sceneId: NEW_SCENE_ID,
          set: { title: 'Transitively authorized edit' },
        },
      ],
    });

    const result = parseScenarioChangeBatch([
      input(consumer, 'consumer'),
      input(producer, 'producer'),
      input(middle, 'middle'),
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.batch.files[2].transitiveDependencies).toEqual([middleId, producerId].sort());
    }
  });

  it('rejects missing, self, cyclic, and sequence-conflicting dependencies', () => {
    const missing = makeChange({ dependsOn: [uuid(200)] });
    expectFailure(parseScenarioChangeBatch([input(missing)]), 'missing-dependency');

    const self = makeChange({ dependsOn: [CHANGE_ID] });
    expectFailure(parseScenarioChangeBatch([input(self)]), 'self-dependency');

    const firstId = uuid(201);
    const secondId = uuid(202);
    const cyclicA = makeChange({ changeId: firstId, sequence: 1, dependsOn: [secondId] });
    const cyclicB = makeChange({
      changeId: secondId,
      sequence: 2,
      dependsOn: [firstId],
      operations: [
        {
          operationId: uuid(203),
          op: 'scene.update',
          sceneId: 'other',
          set: { title: 'Other' },
        },
      ],
    });
    expectFailure(
      parseScenarioChangeBatch([input(cyclicA, 'a'), input(cyclicB, 'b')]),
      'cyclic-dependency'
    );

    const laterId = uuid(204);
    const earlierId = uuid(205);
    const laterDependency = makeChange({ changeId: laterId, sequence: 2 });
    const earlierDependent = makeChange({
      changeId: earlierId,
      sequence: 1,
      dependsOn: [laterId],
      operations: [
        {
          operationId: uuid(206),
          op: 'scene.update',
          sceneId: 'other',
          set: { title: 'Other' },
        },
      ],
    });
    expectFailure(
      parseScenarioChangeBatch([
        input(laterDependency, 'later'),
        input(earlierDependent, 'earlier'),
      ]),
      'dependency-order-conflict'
    );
  });

  it('rejects duplicate change IDs, sequences, operation IDs, and new entity IDs', () => {
    const second = makeChange({
      sequence: 2,
      operations: [
        {
          operationId: uuid(301),
          op: 'scene.update',
          sceneId: 'other',
          set: { title: 'Other' },
        },
      ],
    });
    expectFailure(
      parseScenarioChangeBatch([input(makeChange(), 'a'), input(second, 'b')]),
      'duplicate-change-id'
    );

    second.changeId = uuid(302);
    second.sequence = 1;
    expectFailure(
      parseScenarioChangeBatch([input(makeChange(), 'a'), input(second, 'b')]),
      'duplicate-sequence'
    );

    second.sequence = 2;
    second.operations[0].operationId = makeChange().operations[0].operationId;
    expectFailure(
      parseScenarioChangeBatch([input(makeChange(), 'a'), input(second, 'b')]),
      'duplicate-operation-id'
    );

    const duplicateEntities = makeChange({
      operations: [
        sceneAdd(uuid(303)),
        {
          operationId: uuid(304),
          op: 'output.add',
          sceneId: 'existing',
          output: { id: NEW_OUTPUT_ID, label: 'Duplicate' },
        },
      ],
    });
    expectFailure(parseScenarioChangeBatch([input(duplicateEntities)]), 'duplicate-entity-id');
  });

  it('rejects a cross-file reference that merely sorts after an independent producer', () => {
    const producerId = uuid(400);
    const consumerId = uuid(401);
    const producer = makeChange({
      changeId: producerId,
      sequence: 1,
      operations: [sceneAdd(uuid(402))],
    });
    const consumer = makeChange({
      changeId: consumerId,
      sequence: 2,
      operations: [
        {
          operationId: uuid(403),
          op: 'scene.update',
          sceneId: NEW_SCENE_ID,
          set: { title: 'Unauthorized cross-file edit' },
        },
      ],
    });
    expectFailure(
      parseScenarioChangeBatch([input(producer, 'producer'), input(consumer, 'consumer')]),
      'undeclared-cross-file-reference'
    );
  });

  it('orders independent files deterministically by ascending unique sequence', () => {
    const files = [3, 1, 2].map((sequence) =>
      makeChange({
        changeId: uuid(500 + sequence),
        sequence,
        operations: [
          {
            operationId: uuid(600 + sequence),
            op: 'scene.update',
            sceneId: `existing-${sequence}`,
            set: { title: `Title ${sequence}` },
          },
        ],
      })
    );
    const result = parseScenarioChangeBatch(files.map((change) => input(change)));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.batch.files.map((file) => file.change.sequence)).toEqual([1, 2, 3]);
    }
  });

  it('requires identical batch and target metadata in every file', () => {
    const second = makeChange({
      changeId: uuid(700),
      sequence: 2,
      target: {
        scenarioId: 'another-scenario',
        schemaVersion: '3.0',
        baseFingerprint: FINGERPRINT,
      },
      operations: [
        {
          operationId: uuid(701),
          op: 'scene.update',
          sceneId: 'other',
          set: { title: 'Other' },
        },
      ],
    });
    expectFailure(
      parseScenarioChangeBatch([input(makeChange()), input(second)]),
      'batch-metadata-mismatch'
    );
  });
});
