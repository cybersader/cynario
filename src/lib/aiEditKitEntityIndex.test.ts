import { describe, expect, it } from 'vitest';
import { createAiContextExample } from './aiContextPack';
import { createAiEditKitEntityIndex } from './aiEditKitEntityIndex';
import type { CurrentScenario } from '@/types/scenario';

const fingerprint = `sha256-${'a'.repeat(64)}` as const;

function scenarioFixture(): CurrentScenario {
  const scenario = structuredClone(createAiContextExample().scenario);
  scenario.variables = [
    { id: 'var-answer', label: 'Learner answer', type: 'string', scope: 'scenario' },
  ];
  scenario.computed = [
    {
      id: 'computed-ready',
      label: 'Ready state',
      type: 'boolean',
      expr: { op: 'literal', value: true },
    },
  ];
  scenario.segments = [
    { id: 'segment-legacy', label: 'Legacy audience', ast: { op: 'literal', value: true } },
  ];
  scenario.outcomeRules = [{ id: 'outcome-rule', ending: 'complete', scoreBand: 'high' }];
  scenario.statuses = [
    { id: 'complete', name: 'Complete', semanticType: 'success', colour: '#00AA00' },
  ];
  scenario.facilitation = {
    v: 1,
    runtimeSharingDefault: 'full',
    supportDocuments: [
      {
        id: '70000000-0000-4000-8000-000000000001',
        title: 'Facilitator timeline',
        content: 'PRIVATE-DOCUMENT-CONTENT-MARKER',
      },
    ],
  };
  scenario.nodes[0].data.outputs?.push(
    {
      id: 'output-unconnected',
      type: 'text',
      label: 'Explain your choice',
      input: { var: 'var-answer', required: true },
    },
    { id: 'output-defaults' }
  );
  scenario.nodes[0].data.logic = {
    enter: [
      {
        id: 'stored-enter-rule',
        branches: [{ id: 'stored-enter-branch', do: [] }],
      },
    ],
    onEnter: [],
    enterIf: { op: 'literal', value: true },
  };
  scenario.nodes[1].data.logic = {
    onEnter: [],
    enterIf: { op: 'literal', value: true },
  };
  scenario.edges[0].data = {
    label: 'Verified route',
    logic: {
      rules: [
        {
          id: 'stored-path-rule',
          branches: [{ id: 'stored-path-branch', do: [] }],
        },
      ],
      onChoice: [],
    },
  };
  scenario.edges.push({
    id: 'handle-less-path',
    source: scenario.nodes[1].id,
    target: scenario.nodes[2].id,
    data: { label: 'Automatic route' },
  });
  return scenario;
}

describe('AI edit-kit entity index', () => {
  it('preserves Scenario order and projects structural coordinates', () => {
    const scenario = scenarioFixture();
    const index = createAiEditKitEntityIndex(scenario, {
      scenarioId: scenario.id,
      schemaVersion: '3.0',
      baseFingerprint: fingerprint,
    });

    expect(index.format).toBe('cynario-ai-edit-entity-index/1');
    expect(index.target).toEqual({
      scenarioId: scenario.id,
      schemaVersion: '3.0',
      baseFingerprint: fingerprint,
    });
    expect(index.entrySceneId).toBe(scenario.startNodeId);
    expect(index.scenes.map((scene) => scene.id)).toEqual(scenario.nodes.map((scene) => scene.id));
    expect(index.paths.map((path) => path.id)).toEqual(scenario.edges.map((path) => path.id));
    expect(index.scenes[0]).toMatchObject({
      isEntry: true,
      outputIds: [
        '30000000-0000-4000-8000-000000000001',
        '30000000-0000-4000-8000-000000000002',
        'output-unconnected',
        'output-defaults',
      ],
      outgoingPathIds: [
        '40000000-0000-4000-8000-000000000001',
        '40000000-0000-4000-8000-000000000002',
      ],
    });
    expect(index.scenes[2].incomingPathIds).toEqual([
      '40000000-0000-4000-8000-000000000002',
      'handle-less-path',
    ]);
  });

  it('indexes connected, unconnected, defaulted, input, and handle-less coordinates', () => {
    const scenario = scenarioFixture();
    const index = createAiEditKitEntityIndex(scenario, {
      scenarioId: scenario.id,
      schemaVersion: '3.0',
      baseFingerprint: fingerprint,
    });

    expect(index.outputs[0]).toMatchObject({
      type: 'button',
      order: 0,
      connectedPathIds: ['40000000-0000-4000-8000-000000000001'],
      targetSceneIds: ['20000000-0000-4000-8000-000000000002'],
      capturesVariableId: null,
    });
    expect(index.outputs.find((output) => output.id === 'output-unconnected')).toMatchObject({
      type: 'text',
      order: 2,
      connectedPathIds: [],
      targetSceneIds: [],
      capturesVariableId: 'var-answer',
    });
    expect(index.outputs.find((output) => output.id === 'output-defaults')).toMatchObject({
      type: 'button',
      label: null,
      order: 3,
    });
    expect(index.paths.at(-1)).toEqual({
      id: 'handle-less-path',
      fromSceneId: '20000000-0000-4000-8000-000000000002',
      outputId: null,
      toSceneId: '20000000-0000-4000-8000-000000000003',
      label: 'Automatic route',
    });
  });

  it('labels comprehension-only entities unsupported and indexes stored rule IDs only', () => {
    const scenario = scenarioFixture();
    const index = createAiEditKitEntityIndex(scenario, {
      scenarioId: scenario.id,
      schemaVersion: '3.0',
      baseFingerprint: fingerprint,
    });
    const readOnly = index.readOnlyEntities;

    expect(readOnly.operationSupport).toBe('read-only-unsupported');
    expect(readOnly.variables[0]).toMatchObject({
      id: 'var-answer',
      label: 'Learner answer',
      ownerScenarioId: scenario.id,
      operationSupport: 'read-only-unsupported',
    });
    expect(readOnly.computedValues[0].id).toBe('computed-ready');
    expect(readOnly.legacySegments[0].id).toBe('segment-legacy');
    expect(readOnly.outcomeRules[0]).toMatchObject({ id: 'outcome-rule', ending: 'complete' });
    expect(readOnly.endingStatuses[0]).toMatchObject({ id: 'complete', label: 'Complete' });
    expect(readOnly.supportDocuments).toEqual([
      {
        id: '70000000-0000-4000-8000-000000000001',
        title: 'Facilitator timeline',
        ownerScenarioId: scenario.id,
        operationSupport: 'read-only-unsupported',
      },
    ]);
    expect(readOnly.facilitation).toEqual({
      ownerScenarioId: scenario.id,
      runtimeSharingDefault: 'full',
      operationSupport: 'read-only-unsupported',
    });
    expect(JSON.stringify(readOnly)).not.toContain('PRIVATE-DOCUMENT-CONTENT-MARKER');
    expect(readOnly.logicRules.map((rule) => rule.id)).toEqual([
      'stored-enter-rule',
      'stored-path-rule',
    ]);
    expect(readOnly.logicRules.map((rule) => rule.id)).not.toContain('enter-legacy');
    expect(readOnly.logicRules.map((rule) => rule.id)).not.toContain('choice-legacy');
    expect(readOnly.branches.map((branch) => branch.id)).toEqual([
      'stored-enter-branch',
      'stored-path-branch',
    ]);
  });
});
