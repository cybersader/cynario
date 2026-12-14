import type { Action } from '@/lib/logic/types';
import type { Output, Scenario, ScenarioEdge, ScenarioNode } from '@/types/scenario';

export const SCORM12_CONFORMANCE_SCENARIO_ID = '6d38a65d-cc9c-4a55-a810-10852938a86b';
export const SCORM12_CONFORMANCE_MODIFIED = '2026-08-12T00:00:00.000Z';

export interface Scorm12ConformanceAssetRefs {
  image: `asset:sha256-${string}`;
  video: `asset:sha256-${string}`;
  poster: `asset:sha256-${string}`;
}

const positions = new Map<string, { x: number; y: number }>();
let positionIndex = 0;

function node(
  id: string,
  type: ScenarioNode['type'],
  title: string,
  content: string,
  outputs: Output[] = [],
  extra: Partial<ScenarioNode['data']> = {}
): ScenarioNode {
  const position = positions.get(id) ?? {
    x: (positionIndex % 4) * 320,
    y: Math.floor(positionIndex / 4) * 260,
  };
  positions.set(id, position);
  positionIndex += 1;
  return { id, type, position, data: { title, content, outputs, ...extra } };
}

function edge(
  id: string,
  source: string,
  target: string,
  sourceHandle?: string,
  actions?: Action[],
  once = false
): ScenarioEdge {
  return {
    id,
    source,
    target,
    ...(sourceHandle ? { sourceHandle } : {}),
    ...(actions || once
      ? {
          data: {
            logic: {
              ...(actions ? { rules: [{ id: `${id}-effects`, do: actions }] } : {}),
              ...(once ? { once: true } : {}),
            },
          },
        }
      : {}),
  };
}

/** Representative package fixture used by unit and browser conformance proof. */
export function createScorm12ConformanceScenario(assets: Scorm12ConformanceAssetRefs): Scenario {
  positionIndex = 0;
  positions.clear();
  const output = (id: string, label: string): Output => ({ id, type: 'button', label });

  return {
    id: SCORM12_CONFORMANCE_SCENARIO_ID,
    version: '2.1',
    startNodeId: 'start',
    meta: {
      title: 'SCORM 1.2 Conformance Journey',
      description:
        'Deterministic local fixture for package, runtime, media, resume, and lifecycle proof.',
      created: '2026-08-12T00:00:00.000Z',
      modified: SCORM12_CONFORMANCE_MODIFIED,
    },
    variables: [
      { id: 'alias', label: 'Alias', type: 'string', initial: '' },
      { id: 'score', label: 'Score', type: 'number', initial: 0 },
      { id: 'ordered', label: 'Ordered effects', type: 'string', initial: '' },
      { id: 'looped', label: 'Loop taken', type: 'boolean', initial: false },
    ],
    settings: { allowReplay: true, allowBackNavigation: true, undoModel: 'linear' },
    nodes: [
      node('start', 'start', 'Choose a branch', 'Both branches converge on the same input Scene.', [
        output('branch-a', 'Branch A'),
        output('branch-b', 'Branch B'),
      ]),
      node('branch-a', 'decision', 'Branch A', 'This route awards ten points.', [
        output('a-converge', 'Continue to convergence'),
      ]),
      node('branch-b', 'decision', 'Branch B', 'This route awards twenty points.', [
        output('b-converge', 'Continue to convergence'),
      ]),
      node('converge', 'info', 'Convergence', 'Both branches meet here.', [
        output('to-input', 'Enter an alias'),
      ]),
      node(
        'input',
        'decision',
        'Captured input',
        'Provide an alias. It is recorded once for exact replay.',
        [
          {
            id: 'alias-input',
            type: 'text',
            label: 'Alias',
            input: { var: 'alias', required: true, placeholder: 'Type an alias' },
          },
        ]
      ),
      node(
        'loop',
        'decision',
        'Loop and ordered effects',
        'Take the once-only loop, then continue.',
        [output('once-loop', 'Take once-only loop'), output('to-slides', 'Continue to slides')]
      ),
      node(
        'slides',
        'info',
        'Slides package proof',
        '# Packaged first slide\n\n<svg viewBox="0 0 100 30" role="img" aria-label="Survey route"><g data-build="draw"><g><path d="M4 24h80" stroke="currentColor"/><text x="4" y="20">Lookout</text></g></g></svg>\n\n--\n\n## Packaged vertical slide\n\n---\n\n# Packaged final slide',
        [output('to-image', 'Continue to image')],
        { sceneMode: 'slides' }
      ),
      node(
        'image',
        'info',
        'Image asset',
        'The raster below is fetched from the package asset manifest.',
        [output('to-video', 'Continue to video')],
        {
          sceneMode: 'image',
          image: {
            v: 1,
            src: assets.image,
            accessibility: { kind: 'described', description: 'A small blue verification square.' },
          },
        }
      ),
      node(
        'video',
        'info',
        'Video and poster assets',
        'The video and poster are package-local and integrity checked.',
        [output('finish', 'Complete activity')],
        { sceneMode: 'video', video: { src: assets.video, poster: assets.poster } }
      ),
      node(
        'done',
        'outcome',
        'Activity complete',
        'The representative run reached a terminal Scene.',
        [],
        {
          outcome: { type: 'success' },
        }
      ),
    ],
    edges: [
      edge('start-a', 'start', 'branch-a', 'branch-a', [
        { type: 'set', var: 'ordered', value: 'A' },
        { type: 'inc', var: 'score', value: 10 },
      ]),
      edge('start-b', 'start', 'branch-b', 'branch-b', [
        { type: 'set', var: 'ordered', value: 'B' },
        { type: 'inc', var: 'score', value: 20 },
      ]),
      edge('a-converge', 'branch-a', 'converge', 'a-converge'),
      edge('b-converge', 'branch-b', 'converge', 'b-converge'),
      edge('converge-input', 'converge', 'input', 'to-input'),
      edge('input-loop', 'input', 'loop', 'alias-input', [
        { type: 'capture', var: 'alias', from: 'eventValue' },
        {
          type: 'set',
          var: 'ordered',
          value: { fn: 'join', args: [[{ var: 'ordered' }, 'input'], '>'] },
        },
      ]),
      edge(
        'loop-once',
        'loop',
        'loop',
        'once-loop',
        [
          { type: 'setFlag', var: 'looped' },
          {
            type: 'set',
            var: 'ordered',
            value: { fn: 'join', args: [[{ var: 'ordered' }, 'loop'], '>'] },
          },
          { type: 'inc', var: 'score', value: 30 },
        ],
        true
      ),
      edge('loop-slides', 'loop', 'slides', 'to-slides'),
      edge('slides-image', 'slides', 'image', 'to-image'),
      edge('image-video', 'image', 'video', 'to-video'),
      edge('video-done', 'video', 'done', 'finish'),
    ],
  };
}
