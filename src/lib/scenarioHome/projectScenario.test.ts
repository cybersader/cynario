import { describe, expect, it } from 'vitest';
import type { Scenario, ScenarioNode } from '@/types/scenario';
import { projectScenario } from './projectScenario';

function node(
  id: string,
  options: Partial<ScenarioNode['data']> = {},
  type: ScenarioNode['type'] = 'node'
): ScenarioNode {
  return {
    id,
    type,
    position: { x: 0, y: 0 },
    data: { title: id, content: '', ...options },
  };
}

function fixture(): Scenario {
  return {
    id: 'home-projection',
    version: '2.1',
    startNodeId: 'start',
    meta: {
      title: 'Scenario Home projection',
      created: '2026-08-24T00:00:00.000Z',
      modified: '2026-08-24T00:00:00.000Z',
    },
    nodes: [
      node('start', {
        sceneMode: 'decision',
        perspectiveContext: 'PRIVATE-PERSPECTIVE-MARKER',
        outputs: [
          { id: 'left', type: 'button' },
          { id: 'right', type: 'button' },
          { id: 'dangling', type: 'button' },
        ],
      }),
      node('left', { sceneMode: 'slides', contentType: 'slides', outputs: [] }),
      node('right', {
        sceneMode: 'video',
        video: { src: 'https://media.example/video.mp4' },
        outputs: [],
      }),
      node('bridge', { outputs: [], outcome: { type: 'success' } }, 'outcome'),
      node('end', { outputs: [], outcome: { type: 'failure', score: 0 } }, 'outcome'),
    ],
    edges: [
      { id: 'left', source: 'start', target: 'left', sourceHandle: 'left' },
      { id: 'right', source: 'start', target: 'right', sourceHandle: 'right' },
      { id: 'bridge', source: 'bridge', target: 'end', data: { logic: { once: true } } },
    ],
    variables: [{ id: 'score', label: 'Score', type: 'number' }],
    computed: [{ id: 'grade', label: 'Grade', type: 'string', expr: 'ok' }],
    outcomeRules: [{ id: 'ranked', ending: 'Contained' }],
    statuses: [{ id: 'contained', name: 'Contained', semanticType: 'success' }],
    facilitation: {
      v: 1,
      supportDocuments: [
        {
          id: '7ce5cc1b-e462-4f3a-8e9a-c4c4bd456103',
          title: 'PRIVATE-DOCUMENT-TITLE',
          content: 'PRIVATE-DOCUMENT-CONTENT',
        },
      ],
    },
    settings: { markup: { v: 1, engine: 'markdoc' }, undoModel: 'linear' },
  };
}

describe('Scenario Home projection', () => {
  it('derives honest graph and runtime facts without calling paths decisions', () => {
    const projection = projectScenario(fixture());

    expect(projection.facts).toMatchObject({
      scenes: 5,
      paths: 3,
      branchScenes: 1,
      endings: 3,
    });
    expect(projection.facts).not.toHaveProperty('decisions');
    expect(projection.endings.runtimeEndings.map((ending) => ending.sceneId)).toEqual([
      'left',
      'right',
      'end',
    ]);
    expect(
      projection.endings.runtimeEndings.find((ending) => ending.sceneId === 'end')?.score
    ).toBe(0);
  });

  it('reports Scene Mode mix and collapsed disclosure summaries', () => {
    const projection = projectScenario(fixture());

    expect(projection.facts.sceneModes.kind).toBe('mixed');
    expect(projection.content.sceneModes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'decision', count: 3 }),
        expect.objectContaining({ id: 'slides', count: 1 }),
        expect.objectContaining({ id: 'video', count: 1 }),
      ])
    );
    expect(projection.state).toMatchObject({ variables: 1, computedValues: 1 });
    expect(projection.endings).toMatchObject({ rankedOutcomeRules: 1, reusableStatuses: 1 });
    expect(projection.facilitation).toEqual({
      scenesWithContext: 1,
      supportDocuments: 1,
      runtimeSharingDefault: 'participant-visible',
    });
    expect(JSON.stringify(projection)).not.toContain('PRIVATE-PERSPECTIVE-MARKER');
    expect(JSON.stringify(projection)).not.toContain('PRIVATE-DOCUMENT-TITLE');
    expect(JSON.stringify(projection)).not.toContain('PRIVATE-DOCUMENT-CONTENT');
    expect(projection.technical).toMatchObject({
      scenarioId: 'home-projection',
      schemaVersion: '2.1',
      entrySceneId: 'start',
      markup: 'markdoc',
    });
  });

  it('resolves an undeclared markup engine the way the Player does, never as Legacy by default', () => {
    // Owner report 2026-11-30: an AI-made Scenario (no settings.markup) showed
    // "legacy markup" on the Scenario page while it rendered with Markdoc.
    const undeclared = fixture();
    delete undeclared.settings!.markup;

    expect(projectScenario(undeclared).technical).toMatchObject({
      markup: 'markdoc',
      markupDeclared: false,
    });
    expect(projectScenario(undeclared, 'remark').technical).toMatchObject({
      markup: 'remark',
      markupDeclared: false,
    });
    expect(projectScenario(fixture(), 'legacy').technical).toMatchObject({
      markup: 'markdoc',
      markupDeclared: true,
    });
  });
});
