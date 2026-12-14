import { describe, it, expect } from 'vitest';
import {
  validateScenario,
  parseSchemaMajor,
  CURRENT_SCHEMA_MAJOR,
  MAX_NODES_PER_SCENARIO,
} from './validateScenario';
import {
  AI_GUIDANCE_MAX_LENGTH,
  FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH,
  FACILITATION_SUPPORT_DOCUMENT_MAX_COUNT,
  PERSPECTIVE_CONTEXT_MAX_LENGTH,
  PRESENTER_NOTES_MAX_LENGTH,
  resolveFacilitationRuntimeSharingDefault,
} from '@/types/scenario';

describe('validateScenario — import gate', () => {
  it('accepts a clean scenario', () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: {
            logic: { onEnter: [{ type: 'inc', var: 'score', value: 10 }] },
            outputs: [{ id: 'o1', type: 'button', label: 'Go' }],
          },
        },
        { id: 'b', data: {} },
      ],
      edges: [
        {
          id: 'e',
          source: 'a',
          target: 'b',
          sourceHandle: 'o1',
          data: {
            logic: { visibility: { condition: { '<': [{ var: 'tries' }, 3] }, gate: 'show' } },
          },
        },
      ],
      computed: [{ id: 'g', expr: { if: [{ '>=': [{ var: 'score' }, 90] }, 'A', 'B'] } }],
    };
    expect(validateScenario(s).ok).toBe(true);
  });

  it('rejects a disallowed operator in node onEnter', () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: { logic: { onEnter: [{ type: 'set', var: 'x', value: { eval: ['hack'] } }] } },
        },
      ],
      edges: [],
    };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toContain('node[0].logic.onEnter');
  });

  it('rejects a disallowed operator in an edge visibility condition', () => {
    const s = {
      nodes: [],
      edges: [
        { id: 'e', data: { logic: { visibility: { condition: { map: [] }, gate: 'show' } } } },
      ],
    };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toContain('edge[0].logic.visibility.condition');
  });

  it('caps node count', () => {
    const s = { nodes: new Array(MAX_NODES_PER_SCENARIO + 1).fill({ id: 'n' }), edges: [] };
    expect(validateScenario(s).ok).toBe(false);
  });

  it('non-object input fails closed', () => {
    expect(validateScenario(null).ok).toBe(false);
    expect(validateScenario('x').ok).toBe(false);
  });

  it('a scenario with no logic is fine', () => {
    expect(validateScenario({ nodes: [{ id: 'a' }], edges: [] }).ok).toBe(true);
  });
});

describe('scenario cover metadata — strict additive validation', () => {
  const HASH = 'a'.repeat(64);
  const scenario = (cover?: unknown) => ({
    version: '2.0',
    meta: { title: 'Cover test', ...(cover === undefined ? {} : { cover }) },
    nodes: [{ id: 'a', data: {} }],
    edges: [],
  });

  it('keeps old cover-less scenarios valid and accepts a canonical cover', () => {
    expect(validateScenario(scenario()).ok).toBe(true);
    expect(
      validateScenario(scenario({ image: `asset:sha256-${HASH}`, focalPoint: { x: 0, y: 1 } })).ok
    ).toBe(true);
  });

  it.each([
    ['remote URL', 'https://example.com/cover.png'],
    ['data URL', 'data:image/png;base64,AAAA'],
    ['uppercase hash', `asset:sha256-${HASH.toUpperCase()}`],
    ['short hash', 'asset:sha256-abc'],
    ['non-string', { hash: HASH }],
  ])('rejects a malformed cover image ref (%s)', (_label, image) => {
    const result = validateScenario(scenario({ image }));
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toMatch(/meta\.cover\.image.*canonical/i);
  });

  it('rejects missing image and unknown cover/focal-point keys', () => {
    const result = validateScenario(
      scenario({ focalPoint: { x: 0.5, y: 0.5, z: 1 }, href: 'https://example.com' })
    );
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toMatch(/unknown key "href"/);
    expect(result.errors.join(' ')).toMatch(/unknown key "z"/);
    expect(result.errors.join(' ')).toMatch(/meta\.cover\.image/);
  });

  it.each([
    ['negative x', { x: -0.01, y: 0.5 }],
    ['x above one', { x: 1.01, y: 0.5 }],
    ['infinite y', { x: 0.5, y: Infinity }],
    ['NaN x', { x: NaN, y: 0.5 }],
    ['missing y', { x: 0.5 }],
    ['string x', { x: '0.5', y: 0.5 }],
  ])('rejects non-finite, incomplete, or out-of-range focal points (%s)', (_label, focalPoint) => {
    const result = validateScenario(scenario({ image: `asset:sha256-${HASH}`, focalPoint }));
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toMatch(/meta\.cover\.focalPoint\.[xy]/);
  });
});

describe('Image Scene contracts — strict additive validation', () => {
  const REF = `asset:sha256-${'b'.repeat(64)}`;
  const scenario = (image: unknown, output: Record<string, unknown>) => ({
    version: '2.1',
    nodes: [{ id: 'a', data: { image, outputs: [output] } }],
    edges: [],
  });
  const output = () => ({
    id: 'hotspot',
    type: 'button',
    presentations: {
      image: {
        v: 1,
        geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
      },
    },
  });

  it('accepts described/decorative local Image configs and normalized button regions', () => {
    expect(
      validateScenario(
        scenario(
          { v: 1, src: REF, accessibility: { kind: 'described', description: 'Server rack' } },
          output()
        )
      ).ok
    ).toBe(true);
    expect(
      validateScenario(
        scenario({ v: 1, src: REF, accessibility: { kind: 'decorative' } }, output())
      ).ok
    ).toBe(true);
    expect(
      validateScenario(
        scenario(
          {
            v: 1,
            src: REF,
            accessibility: {
              kind: 'described',
              description: 'First rack row\nSecond rack row',
            },
          },
          output()
        )
      ).ok
    ).toBe(true);
  });

  it.each([
    [
      'remote source',
      { v: 1, src: 'https://example.com/a.png', accessibility: { kind: 'decorative' } },
    ],
    ['relative source', { v: 1, src: '/images/a.png', accessibility: { kind: 'decorative' } }],
    [
      'data source',
      { v: 1, src: 'data:image/png;base64,AAAA', accessibility: { kind: 'decorative' } },
    ],
    [
      'persisted blob source',
      { v: 1, src: 'blob:https://example.com/a', accessibility: { kind: 'decorative' } },
    ],
    ['wrong version', { v: 2, src: REF, accessibility: { kind: 'decorative' } }],
    [
      'blank description',
      { v: 1, src: REF, accessibility: { kind: 'described', description: '   ' } },
    ],
    [
      'untrimmed description',
      { v: 1, src: REF, accessibility: { kind: 'described', description: ' Rack ' } },
    ],
    [
      'overlong description',
      { v: 1, src: REF, accessibility: { kind: 'described', description: 'a'.repeat(1001) } },
    ],
    [
      'decorative description',
      { v: 1, src: REF, accessibility: { kind: 'decorative', description: 'no' } },
    ],
    ['unknown config key', { v: 1, src: REF, accessibility: { kind: 'decorative' }, crop: true }],
  ])('rejects malformed Image config: %s', (_label, image) => {
    const result = validateScenario(scenario(image, output()));
    expect(result.ok).toBe(false);
  });

  it.each([
    ['non-button', { ...output(), type: 'area' }],
    ['player input', { ...output(), type: 'text' }],
    [
      'wrong presentation version',
      {
        ...output(),
        presentations: {
          image: { v: 2, geometry: { kind: 'rect', x: 0, y: 0, width: 1, height: 1 } },
        },
      },
    ],
    [
      'unknown presentation key',
      { ...output(), presentations: { image: output().presentations.image, video: {} } },
    ],
    [
      'polygon',
      {
        ...output(),
        presentations: {
          image: { v: 1, geometry: { kind: 'polygon', x: 0, y: 0, width: 1, height: 1 } },
        },
      },
    ],
    [
      'negative x',
      {
        ...output(),
        presentations: {
          image: { v: 1, geometry: { kind: 'rect', x: -0.1, y: 0, width: 1, height: 1 } },
        },
      },
    ],
    [
      'undersized width',
      {
        ...output(),
        presentations: {
          image: { v: 1, geometry: { kind: 'rect', x: 0, y: 0, width: 0.02, height: 1 } },
        },
      },
    ],
    [
      'overflow x',
      {
        ...output(),
        presentations: {
          image: { v: 1, geometry: { kind: 'rect', x: 0.8, y: 0, width: 0.3, height: 1 } },
        },
      },
    ],
    [
      'overflow y',
      {
        ...output(),
        presentations: {
          image: { v: 1, geometry: { kind: 'rect', x: 0, y: 0.8, width: 1, height: 0.3 } },
        },
      },
    ],
    [
      'non-finite y',
      {
        ...output(),
        presentations: {
          image: { v: 1, geometry: { kind: 'rect', x: 0, y: Infinity, width: 1, height: 1 } },
        },
      },
    ],
    [
      'unknown geometry key',
      {
        ...output(),
        presentations: {
          image: {
            v: 1,
            geometry: { kind: 'rect', x: 0, y: 0, width: 1, height: 1, reveal: true },
          },
        },
      },
    ],
  ])('rejects malformed Image presentation: %s', (_label, malformed) => {
    const result = validateScenario(
      scenario({ v: 1, src: REF, accessibility: { kind: 'decorative' } }, malformed)
    );
    expect(result.ok).toBe(false);
  });
});

describe('Scenario 3 spatial presentations — one strict canonical model', () => {
  const scenario = (outputs: unknown[]) => ({
    version: '3.0',
    nodes: [{ id: 'a', data: { outputs } }],
    edges: [],
  });
  const imagePolygon = () => ({
    id: 'image',
    type: 'button',
    presentations: {
      image: {
        v: 2,
        geometry: {
          kind: 'polygon',
          points: [
            { x: 0.1, y: 0.1 },
            { x: 0.8, y: 0.1 },
            { x: 0.4, y: 0.8 },
          ],
        },
      },
    },
  });
  const videoPolygon = () => ({
    id: 'video',
    type: 'area',
    presentations: {
      video: {
        v: 1,
        geometry: {
          kind: 'polygon',
          points: [
            { x: 0.2, y: 0.2 },
            { x: 0.7, y: 0.2 },
            { x: 0.7, y: 0.7 },
            { x: 0.2, y: 0.7 },
          ],
        },
        start: 2,
        end: 8,
        pause: true,
        color: 3,
        reveal: 'hover',
        showLabel: false,
      },
    },
  });

  it('accepts Image and Video polygons with object vertices under mode-keyed presentations', () => {
    expect(validateScenario(scenario([imagePolygon(), videoPolygon()])).ok).toBe(true);
  });

  it.each([
    [
      'legacy Image wrapper',
      {
        ...imagePolygon(),
        presentations: {
          image: {
            v: 1,
            geometry: { kind: 'rect', x: 0.1, y: 0.1, width: 0.3, height: 0.3 },
          },
        },
      },
    ],
    [
      'tuple vertices',
      {
        ...imagePolygon(),
        presentations: {
          image: {
            v: 2,
            geometry: {
              kind: 'polygon',
              points: [
                [0, 0],
                [1, 0],
                [0, 1],
              ],
            },
          },
        },
      },
    ],
    [
      'too few vertices',
      {
        ...imagePolygon(),
        presentations: {
          image: {
            v: 2,
            geometry: {
              kind: 'polygon',
              points: [
                { x: 0, y: 0 },
                { x: 1, y: 1 },
              ],
            },
          },
        },
      },
    ],
    [
      'out-of-range vertex',
      {
        ...imagePolygon(),
        presentations: {
          image: {
            v: 2,
            geometry: {
              kind: 'polygon',
              points: [
                { x: -0.1, y: 0 },
                { x: 1, y: 0 },
                { x: 0, y: 1 },
              ],
            },
          },
        },
      },
    ],
    ['Image geometry on area Output', { ...imagePolygon(), type: 'area' }],
    ['Video geometry on button Output', { ...videoPolygon(), type: 'button' }],
    [
      'invalid Video window',
      {
        ...videoPolygon(),
        presentations: {
          video: { ...videoPolygon().presentations.video, start: 8, end: 2 },
        },
      },
    ],
  ])('rejects malformed current geometry: %s', (_label, output) => {
    const result = validateScenario(scenario([output]));
    expect(result.ok).toBe(false);
  });

  it('rejects a legacy metadata.region shadow in Scenario 3 but keeps unrelated metadata', () => {
    const valid = videoPolygon();
    expect(validateScenario(scenario([{ ...valid, metadata: { source: 'extension' } }])).ok).toBe(
      true
    );
    const result = validateScenario(
      scenario([
        {
          ...valid,
          metadata: { source: 'extension', region: { x: 10, y: 10, w: 20, h: 20, start: 0 } },
        },
      ])
    );
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toContain('metadata.region is legacy');
  });
});

describe('graph wiring — the Output⋈Edge join is validated 1:1 at the gate', () => {
  it('rejects duplicate Output ids on one Scene', () => {
    const result = validateScenario({
      nodes: [
        {
          id: 'a',
          data: {
            outputs: [
              { id: 'dup', type: 'button', label: 'One' },
              { id: 'dup', type: 'button', label: 'Two' },
            ],
          },
        },
      ],
      edges: [],
    });
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toContain('duplicate output id "dup"');
  });
  // Minimal well-wired baseline: one choice-bearing node, one handle-bound edge.
  const wired = () => ({
    nodes: [
      {
        id: 'a',
        data: {
          outputs: [
            { id: 'o1', type: 'button', label: 'Go' },
            { id: 'o2', type: 'button', label: 'Stay' },
          ],
        },
      },
      { id: 'b', data: {} },
    ],
    edges: [{ id: 'e1', source: 'a', target: 'b', sourceHandle: 'o1' }],
  });

  it('accepts the wired baseline', () => {
    expect(validateScenario(wired()).ok).toBe(true);
  });

  it('rejects an edge whose source names a missing node', () => {
    const s = wired();
    s.edges.push({ id: 'e2', source: 'ghost', target: 'b', sourceHandle: 'o1' });
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/edge\[1\] references a missing source node/);
  });

  it('rejects an edge whose target names a missing node', () => {
    const s = wired();
    s.edges[0].target = 'ghost';
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/edge\[0\] references a missing target node/);
  });

  it('rejects a sourceHandle naming a choice the source node does not have', () => {
    const s = wired();
    s.edges[0].sourceHandle = 'o-ghost';
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/names no choice on its source node/);
  });

  it('rejects two edges claiming the same choice handle', () => {
    const s = wired();
    s.edges.push({ id: 'e2', source: 'a', target: 'b', sourceHandle: 'o1' });
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/edge\[1\] claims choice "o1" already claimed/);
  });

  it('accepts a handle-less edge on a choice-bearing node (the eventless/auto fallback is legal)', () => {
    const s = wired();
    s.edges.push({ id: 'e2', source: 'a', target: 'b' } as (typeof s.edges)[number]);
    expect(validateScenario(s).ok).toBe(true);
  });

  it('accepts a dangling Output (a choice not yet connected — legal mid-authoring)', () => {
    // `o2` above has no edge; the baseline already passes with it dangling.
    expect(validateScenario(wired()).ok).toBe(true);
  });

  it('accepts a handle that names a LEGACY `choices` id', () => {
    const s = {
      nodes: [
        { id: 'a', data: { choices: [{ id: 'c1', label: 'Old' }] } },
        { id: 'b', data: {} },
      ],
      edges: [{ id: 'e1', source: 'a', target: 'b', sourceHandle: 'c1' }],
    };
    expect(validateScenario(s).ok).toBe(true);
  });

  it('treats an empty-string sourceHandle as handle-less (mirrors the runtime join)', () => {
    const s = wired();
    s.edges[0].sourceHandle = '';
    expect(validateScenario(s).ok).toBe(true);
  });

  it('rejects a non-string sourceHandle (hostile shape)', () => {
    const s = wired();
    (s.edges[0] as Record<string, unknown>).sourceHandle = { hostile: true };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/sourceHandle is not a string/);
  });

  it('rejects two nodes sharing an id (the last duplicate keeps handles the first-resolved node lacks)', () => {
    const s = wired();
    // A second `a` whose outputs the runtime would never see (it resolves the
    // FIRST `a`), while the wiring check would trust its handle set.
    s.nodes.push({ id: 'a', data: { outputs: [{ id: 'oX', type: 'button', label: 'Smuggled' }] } });
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/duplicate node id "a"/);
  });
});

describe('schema-version gate — fail closed on newer majors', () => {
  const clean = (version?: unknown) => ({
    ...(version !== undefined ? { version } : {}),
    nodes: [{ id: 'a', data: {} }],
    edges: [],
  });

  it("parseSchemaMajor: '2' and '2.0' both parse to major 2", () => {
    expect(parseSchemaMajor('2')).toBe(2);
    expect(parseSchemaMajor('2.0')).toBe(2);
    expect(parseSchemaMajor('2.1.3')).toBe(2);
    expect(parseSchemaMajor('10.0')).toBe(10);
  });

  it('parseSchemaMajor: absent/garbage versions parse to null (legacy)', () => {
    expect(parseSchemaMajor(undefined)).toBe(null);
    expect(parseSchemaMajor(null)).toBe(null);
    expect(parseSchemaMajor(3)).toBe(null); // non-string — untrusted input
    expect(parseSchemaMajor('banana')).toBe(null);
    expect(parseSchemaMajor('')).toBe(null);
  });

  it('accepts current-major versions in both spellings', () => {
    expect(validateScenario(clean('3')).ok).toBe(true);
    expect(validateScenario(clean('3.0')).ok).toBe(true);
  });

  it('accepts old and absent versions (today’s behavior — the ladder migrates them)', () => {
    expect(validateScenario(clean('1.0')).ok).toBe(true);
    expect(validateScenario(clean()).ok).toBe(true);
    expect(validateScenario(clean('not-a-version')).ok).toBe(true);
  });

  it(`refuses a major newer than ${CURRENT_SCHEMA_MAJOR}, naming both versions`, () => {
    for (const v of ['4', '4.0', '4.1.4', '99.0']) {
      const r = validateScenario(clean(v));
      expect(r.ok).toBe(false);
      expect(r.errors[0]).toContain(`"${v}"`);
      expect(r.errors[0]).toContain(`major ${CURRENT_SCHEMA_MAJOR}`);
      expect(r.errors[0]).toContain('refusing to load');
    }
  });

  it('the gate is fail-closed: a newer major short-circuits before content checks', () => {
    // even an otherwise-clean scenario is refused outright
    const r = validateScenario(clean('4.0'));
    expect(r.ok).toBe(false);
    expect(r.errors).toHaveLength(1);
  });
});

describe('scene-lifecycle IF guards (enterIf/exitIf) — WHEN/IF/DO schema', () => {
  it('accepts lifecycle guards and they survive a JSON round-trip through the gate', () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: {
            logic: {
              enterIf: { '>=': [{ var: 'score' }, 10] },
              onEnter: [{ type: 'inc', var: 'score', value: 1 }],
              exitIf: { var: 'armed' },
              onExit: [{ type: 'setFlag', var: 'left' }],
            },
          },
        },
      ],
      edges: [],
    };
    expect(validateScenario(s).ok).toBe(true);
    // round-trip: serialize → parse → still passes, guards intact
    const rt = JSON.parse(JSON.stringify(s));
    expect(validateScenario(rt).ok).toBe(true);
    expect(rt.nodes[0].data.logic.enterIf).toEqual({ '>=': [{ var: 'score' }, 10] });
    expect(rt.nodes[0].data.logic.exitIf).toEqual({ var: 'armed' });
  });

  it('old scenarios (bare action lists, no guards) stay valid', () => {
    const s = {
      nodes: [{ id: 'a', data: { logic: { onEnter: [{ type: 'inc', var: 'x', value: 1 }] } } }],
      edges: [],
    };
    expect(validateScenario(s).ok).toBe(true);
  });

  it('rejects a disallowed operator in enterIf', () => {
    const s = {
      nodes: [{ id: 'a', data: { logic: { enterIf: { eval: ['hack'] } } } }],
      edges: [],
    };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toContain('node[0].logic.enterIf');
  });

  it('rejects a disallowed operator in exitIf', () => {
    const s = {
      nodes: [{ id: 'a', data: { logic: { exitIf: { while: [true] } } } }],
      edges: [],
    };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toContain('node[0].logic.exitIf');
  });
});

describe('action envelope — malformed var/type fail closed (P4)', () => {
  it('rejects a non-string var (the uncaught-crash vector at applyActions:291)', () => {
    // `{type:'inc', var:{evil:true}}` used to pass the gate (only value ASTs were
    // checked) then throw a TypeError at `a.var.startsWith` — uncaught through
    // startSession/rebuildStateFromLog, white-screening the player.
    const s = {
      nodes: [{ id: 'a', data: { logic: { onEnter: [{ type: 'inc', var: { evil: true } }] } } }],
      edges: [],
    };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(
      /node\[0\]\.logic\.onEnter\[0\]\.var must be a non-empty string/
    );
  });
  it('rejects a missing or empty var', () => {
    expect(
      validateScenario({
        nodes: [{ id: 'a', data: { logic: { onExit: [{ type: 'setFlag' }] } } }],
        edges: [],
      }).ok
    ).toBe(false);
    expect(
      validateScenario({
        nodes: [{ id: 'a', data: { logic: { onEnter: [{ type: 'set', var: '', value: 1 }] } } }],
        edges: [],
      }).ok
    ).toBe(false);
  });
  it('rejects an unknown action type', () => {
    const s = {
      nodes: [{ id: 'a', data: { logic: { onEnter: [{ type: 'launch', var: 'x' }] } } }],
      edges: [],
    };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/is not a known action/);
  });
  it('rejects a non-object action entry (null / primitive)', () => {
    expect(
      validateScenario({
        nodes: [{ id: 'a', data: { logic: { onEnter: [null] } } }],
        edges: [],
      }).ok
    ).toBe(false);
  });
  it('accepts a well-formed envelope across value / capture / roll verbs', () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: {
            logic: {
              onEnter: [
                { type: 'inc', var: 'score', value: 1 },
                { type: 'capture', var: 'answer', from: 'eventValue' },
                { type: 'roll', var: 'dmg', min: 1, max: 6, id: 'rec-1' },
              ],
            },
          },
        },
      ],
      edges: [],
    };
    expect(validateScenario(s).ok).toBe(true);
  });
});

describe('reserved output id "continue" — fail closed (P15)', () => {
  it('rejects a node declaring an output with id "continue"', () => {
    const s = {
      nodes: [{ id: 'a', data: { outputs: [{ id: 'continue', type: 'button', label: 'Go' }] } }],
      edges: [],
    };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/reserved id "continue"/);
  });
  it('rejects a legacy `choices` entry claiming "continue" too', () => {
    const s = {
      nodes: [{ id: 'a', data: { choices: [{ id: 'continue', label: 'Old' }] } }],
      edges: [],
    };
    expect(validateScenario(s).ok).toBe(false);
  });
  it('a normal output id is unaffected (only the literal id "continue" is reserved)', () => {
    const s = {
      nodes: [
        { id: 'a', data: { outputs: [{ id: 'go-on', type: 'button', label: 'Continue →' }] } },
      ],
      edges: [],
    };
    expect(validateScenario(s).ok).toBe(true);
  });
});

describe('variable + segment id guard wired to the untrusted gate (P17)', () => {
  it('rejects a variable id that is not a reference-safe token (dot → path traversal)', () => {
    const s = { nodes: [], edges: [], variables: [{ id: 'score.evil', type: 'number' }] };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/variables\[0\]\.id/);
  });
  it('rejects a variable id claiming the reserved `_` implicit-state prefix', () => {
    expect(
      validateScenario({ nodes: [], edges: [], variables: [{ id: '_visits', type: 'number' }] }).ok
    ).toBe(false);
  });
  it('rejects a proto-pollution variable id', () => {
    expect(
      validateScenario({ nodes: [], edges: [], variables: [{ id: '__proto__', type: 'number' }] })
        .ok
    ).toBe(false);
  });
  it('rejects a segment id with a space (multi-word token resolves to nothing)', () => {
    expect(
      validateScenario({ nodes: [], edges: [], segments: [{ id: 'bad id', ast: 1 }] }).ok
    ).toBe(false);
  });
  it('rejects a non-string variable id', () => {
    expect(
      validateScenario({
        nodes: [],
        edges: [],
        variables: [{ id: { evil: true }, type: 'number' }],
      }).ok
    ).toBe(false);
  });
  it('rejects a duplicate variable id (a silent shadow in the flat namespace)', () => {
    const s = {
      nodes: [],
      edges: [],
      variables: [
        { id: 'x', type: 'number' },
        { id: 'x', type: 'string' },
      ],
    };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/duplicates another declared/);
  });
  it('rejects a variable that shadows a segment id', () => {
    const s = {
      nodes: [],
      edges: [],
      variables: [{ id: 'dup', type: 'number' }],
      segments: [{ id: 'dup', ast: 1 }],
    };
    expect(validateScenario(s).ok).toBe(false);
  });
  it('accepts clean variable + segment ids', () => {
    const s = {
      nodes: [],
      edges: [],
      variables: [{ id: 'score', type: 'number' }],
      segments: [{ id: 'dangerHigh', ast: { '>': [{ var: 'score' }, 5] } }],
    };
    expect(validateScenario(s).ok).toBe(true);
  });
});

describe('record-once key collisions — fail closed at the gate (P3)', () => {
  it('rejects two same-var rolls with no id in one node (they share a step record map)', () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: {
            logic: {
              onEnter: [
                { type: 'roll', var: 'dmg', min: 1, max: 6 },
                { type: 'roll', var: 'dmg', min: 1, max: 6 },
              ],
            },
          },
        },
      ],
      edges: [],
    };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/reuses record-once key "dmg"/);
  });
  it('rejects a roll (enter) colliding with a capture (exit) on the same key', () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: {
            logic: {
              onEnter: [{ type: 'roll', var: 'x', min: 1, max: 6 }],
              onExit: [{ type: 'capture', var: 'x', from: 'eventValue' }],
            },
          },
        },
      ],
      edges: [],
    };
    expect(validateScenario(s).ok).toBe(false);
  });
  it('accepts two rolls with DISTINCT ids in one node (the authoring fix)', () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: {
            logic: {
              onEnter: [
                { type: 'roll', var: 'dmg', min: 1, max: 6, id: 'rec-a' },
                { type: 'roll', var: 'dmg', min: 1, max: 6, id: 'rec-b' },
              ],
            },
          },
        },
      ],
      edges: [],
    };
    expect(validateScenario(s).ok).toBe(true);
  });
  it('rejects an edge onChoice roll colliding with its source node exit roll (same step)', () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: {
            outputs: [{ id: 'o1', type: 'button', label: 'Go' }],
            logic: { onExit: [{ type: 'roll', var: 'r', min: 1, max: 6 }] },
          },
        },
        { id: 'b', data: {} },
      ],
      edges: [
        {
          id: 'e1',
          source: 'a',
          target: 'b',
          sourceHandle: 'o1',
          data: { logic: { onChoice: [{ type: 'roll', var: 'r', min: 1, max: 6 }] } },
        },
      ],
    };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/edge\[0\] onChoice reuses record-once key "r"/);
  });
  it('accepts an edge onChoice roll whose key differs from the source node', () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: {
            outputs: [{ id: 'o1', type: 'button', label: 'Go' }],
            logic: { onExit: [{ type: 'roll', var: 'r', min: 1, max: 6, id: 'rec-node' }] },
          },
        },
        { id: 'b', data: {} },
      ],
      edges: [
        {
          id: 'e1',
          source: 'a',
          target: 'b',
          sourceHandle: 'o1',
          data: {
            logic: { onChoice: [{ type: 'roll', var: 'r', min: 1, max: 6, id: 'rec-edge' }] },
          },
        },
      ],
    };
    expect(validateScenario(s).ok).toBe(true);
  });
});

describe('COMPOSE rule stacks (logic.enter[]/exit[] + edge logic.rules[]) — Phase 3', () => {
  it('accepts a valid 2-rule stack on enter, exit, and edge rules', () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: {
            outputs: [{ id: 'o1', type: 'button', label: 'Go' }],
            logic: {
              enter: [
                { id: 'r0', do: [{ type: 'set', var: 'x', value: 1 }] },
                {
                  id: 'r1',
                  if: { '>=': [{ var: 'score' }, 10] },
                  do: [{ type: 'inc', var: 'score' }],
                },
              ],
              exit: [
                { id: 'r0', do: [{ type: 'setFlag', var: 'left' }] },
                { id: 'r1', if: { var: 'armed' }, do: [{ type: 'clearFlag', var: 'armed' }] },
              ],
            },
          },
        },
        { id: 'b', data: {} },
      ],
      edges: [
        {
          id: 'e1',
          source: 'a',
          target: 'b',
          sourceHandle: 'o1',
          data: {
            logic: {
              rules: [
                { id: 'r0', do: [{ type: 'inc', var: 'visits' }] },
                { id: 'r1', if: { var: 'armed' }, do: [{ type: 'set', var: 'y', value: 1 }] },
              ],
            },
          },
        },
      ],
    };
    expect(validateScenario(s).ok).toBe(true);
  });

  it("rejects a disallowed operator in a stacked rule's `if` (enter[1].if)", () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: {
            logic: {
              enter: [
                { id: 'r0', do: [{ type: 'inc', var: 'x' }] },
                { id: 'r1', if: { eval: ['hack'] }, do: [] },
              ],
            },
          },
        },
      ],
      edges: [],
    };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toContain('node[0].logic.enter[1].if');
  });

  it("rejects a malformed action in a stacked rule's `do` (exit[0].do)", () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: {
            logic: {
              exit: [{ id: 'r0', do: [{ type: 'inc', var: { evil: true } }] }],
            },
          },
        },
      ],
      edges: [],
    };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(
      /node\[0\]\.logic\.exit\[0\]\.do\[0\]\.var must be a non-empty string/
    );
  });

  it("rejects a disallowed operator in an edge rule's `if` (logic.rules[0].if)", () => {
    const s = {
      nodes: [
        { id: 'a', data: { outputs: [{ id: 'o1', type: 'button', label: 'Go' }] } },
        { id: 'b', data: {} },
      ],
      edges: [
        {
          id: 'e1',
          source: 'a',
          target: 'b',
          sourceHandle: 'o1',
          data: { logic: { rules: [{ id: 'r0', if: { while: [true] }, do: [] }] } },
        },
      ],
    };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toContain('edge[0].logic.rules[0].if');
  });

  it("rejects a duplicate record/roll id across two rules in the same node's enter[]", () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: {
            logic: {
              enter: [
                { id: 'r0', do: [{ type: 'roll', var: 'dmg', min: 1, max: 6, id: 'rec-1' }] },
                { id: 'r1', do: [{ type: 'roll', var: 'dmg', min: 1, max: 6, id: 'rec-1' }] },
              ],
            },
          },
        },
      ],
      edges: [],
    };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/reuses record-once key "rec-1"/);
  });

  it('rejects a duplicate record key spanning enter[] and exit[] in the same node', () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: {
            logic: {
              enter: [{ id: 'r0', do: [{ type: 'roll', var: 'r', min: 1, max: 6 }] }],
              exit: [{ id: 'r0', do: [{ type: 'capture', var: 'r', from: 'eventValue' }] }],
            },
          },
        },
      ],
      edges: [],
    };
    expect(validateScenario(s).ok).toBe(false);
  });

  it('rejects a non-string / empty rule `id`', () => {
    const noId = {
      nodes: [{ id: 'a', data: { logic: { enter: [{ do: [{ type: 'inc', var: 'x' }] }] } } }],
      edges: [],
    };
    const r1 = validateScenario(noId);
    expect(r1.ok).toBe(false);
    expect(r1.errors.join(' ')).toContain('node[0].logic.enter[0].id must be a non-empty string');

    const emptyId = {
      nodes: [
        { id: 'a', data: { logic: { enter: [{ id: '', do: [{ type: 'inc', var: 'x' }] }] } } },
      ],
      edges: [],
    };
    expect(validateScenario(emptyId).ok).toBe(false);
  });

  it('rejects a rule with both `do` and `branches` non-empty (mutually exclusive)', () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: {
            logic: {
              enter: [
                {
                  id: 'r0',
                  do: [{ type: 'inc', var: 'x' }],
                  branches: [{ id: 'b0', do: [{ type: 'inc', var: 'y' }] }],
                },
              ],
            },
          },
        },
      ],
      edges: [],
    };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toContain('node[0].logic.enter[0]');
    expect(r.errors.join(' ')).toMatch(/mutually exclusive/);
  });

  it("validates a Phase-2 `branches` group's if/do (not an unvalidated hole)", () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: {
            logic: {
              enter: [
                {
                  id: 'r0',
                  branches: [
                    { id: 'b0', if: { eval: ['hack'] }, do: [{ type: 'inc', var: 'x' }] },
                    { id: 'b1', do: [{ type: 'launch', var: 'x' }] },
                  ],
                },
              ],
            },
          },
        },
      ],
      edges: [],
    };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toContain('node[0].logic.enter[0].branches[0].if');
    expect(r.errors.join(' ')).toMatch(/branches\[1\]\.do\[0\]/);
  });

  it('legacy single-rule scenarios (enterIf+onEnter / onChoice) still pass unchanged alongside COMPOSE', () => {
    // A scenario carrying BOTH legacy fields and a COMPOSE stack must have
    // every present field validated — not just the normalized/effective set.
    const s = {
      nodes: [
        {
          id: 'a',
          data: {
            outputs: [{ id: 'o1', type: 'button', label: 'Go' }],
            logic: {
              enterIf: { '>=': [{ var: 'score' }, 10] },
              onEnter: [{ type: 'inc', var: 'score', value: 1 }],
              enter: [{ id: 'r0', do: [{ type: 'inc', var: 'x' }] }],
            },
          },
        },
        { id: 'b', data: {} },
      ],
      edges: [
        {
          id: 'e1',
          source: 'a',
          target: 'b',
          sourceHandle: 'o1',
          data: { logic: { onChoice: [{ type: 'inc', var: 'y' }] } },
        },
      ],
    };
    expect(validateScenario(s).ok).toBe(true);
  });

  it('rejects a hostile legacy field shadowed alongside a clean COMPOSE stack', () => {
    // Both legacy `enterIf` (malformed) AND `enter` (clean) are present — the
    // gate must validate BOTH fields, not just the normalized effective one
    // (`getEnterRules` would only ever look at `enter` here and miss the hole).
    const s = {
      nodes: [
        {
          id: 'a',
          data: {
            logic: {
              enterIf: { eval: ['hack'] },
              enter: [{ id: 'r0', do: [{ type: 'inc', var: 'x' }] }],
            },
          },
        },
      ],
      edges: [],
    };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toContain('node[0].logic.enterIf');
  });
});

describe('Presenter Slice 1 semantic import checks', () => {
  const documentId = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
  const scenario = (overrides: Record<string, unknown> = {}) => ({
    version: '3.0',
    nodes: [{ id: 'a', data: {} }],
    edges: [],
    ...overrides,
  });

  it('keeps absent facilitation virtual and resolves its participant-visible default', () => {
    const value = scenario();
    expect(validateScenario(value).ok).toBe(true);
    expect(resolveFacilitationRuntimeSharingDefault(undefined)).toBe('participant-visible');
    expect(value).not.toHaveProperty('facilitation');
  });

  it('accepts presenter fields and strict versioned support documents at their limits', () => {
    const value = scenario({
      nodes: [
        {
          id: 'a',
          data: {
            perspectiveContext: 'p'.repeat(PERSPECTIVE_CONTEXT_MAX_LENGTH),
            presenterNotes: 'n'.repeat(PRESENTER_NOTES_MAX_LENGTH),
            aiGuidance: 'a'.repeat(AI_GUIDANCE_MAX_LENGTH),
          },
        },
      ],
      facilitation: {
        v: 1,
        runtimeSharingDefault: 'full',
        supportDocuments: [
          {
            id: documentId(1),
            title: 'Reference',
            content: 'x'.repeat(FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH),
          },
        ],
      },
    });
    expect(validateScenario(value).ok).toBe(true);
  });

  it.each([
    ['perspectiveContext', PERSPECTIVE_CONTEXT_MAX_LENGTH],
    ['presenterNotes', PRESENTER_NOTES_MAX_LENGTH],
    ['aiGuidance', AI_GUIDANCE_MAX_LENGTH],
  ])(
    'rejects null and oversized node.data.%s without tightening legacy shape checks',
    (key, limit) => {
      const nullResult = validateScenario(
        scenario({ nodes: [{ id: 'a', data: { [key]: null } }] })
      );
      expect(nullResult.ok).toBe(false);
      expect(nullResult.errors.join(' ')).toContain(`data.${key} must be a string`);

      const largeResult = validateScenario(
        scenario({ nodes: [{ id: 'a', data: { [key]: 'x'.repeat(limit + 1) } }] })
      );
      expect(largeResult.ok).toBe(false);
      expect(largeResult.errors.join(' ')).toContain(`data.${key} too large`);
    }
  );

  it('rejects unknown facilitation/document keys, bad enums, non-v4 ids, and duplicate ids', () => {
    const document = { id: documentId(1), title: 'Runbook', content: '' };
    const result = validateScenario(
      scenario({
        facilitation: {
          v: 1,
          runtimeSharingDefault: 'audience',
          unexpected: true,
          supportDocuments: [
            document,
            { ...document },
            { ...document, id: documentId(2), href: '/' },
            { ...document, id: 'not-a-uuid' },
          ],
        },
      })
    );
    expect(result.ok).toBe(false);
    const errors = result.errors.join(' ');
    expect(errors).toContain('facilitation has unknown key "unexpected"');
    expect(errors).toContain('runtimeSharingDefault');
    expect(errors).toContain('duplicates another document id');
    expect(errors).toContain('canonical UUIDv4');
    expect(errors).toContain('unknown key "href"');
  });

  it('enforces document count, nonblank title, and the shared body budget', () => {
    const tooMany = Array.from({ length: FACILITATION_SUPPORT_DOCUMENT_MAX_COUNT + 1 }, (_, i) => ({
      id: documentId(i),
      title: 'Doc',
      content: '',
    }));
    expect(
      validateScenario(scenario({ facilitation: { v: 1, supportDocuments: tooMany } })).errors.join(
        ' '
      )
    ).toContain('too many facilitation support documents');

    const malformed = validateScenario(
      scenario({
        facilitation: {
          v: 1,
          supportDocuments: [
            { id: documentId(1), title: '   ', content: '' },
            {
              id: documentId(2),
              title: 'Large',
              content: 'x'.repeat(FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH + 1),
            },
          ],
        },
      })
    );
    expect(malformed.ok).toBe(false);
    expect(malformed.errors.join(' ')).toContain('title must be nonblank');
    expect(malformed.errors.join(' ')).toContain('facilitation support document content too large');

    const aggregate = [
      { id: documentId(1), title: 'Long', content: 'x'.repeat(1_000_000) },
      { id: documentId(2), title: 'Unicode', content: '🌐'.repeat(48_576) },
    ];
    const combined = scenario({ facilitation: { v: 1, supportDocuments: aggregate } });
    expect(validateScenario(combined).ok).toBe(true);
    aggregate[1].content += '🌐';
    const aggregateResult = validateScenario(combined);
    expect(aggregateResult.ok).toBe(false);
    expect(aggregateResult.errors.join(' ')).toContain(
      'facilitation support document content too large'
    );
  });
});

describe('validateScenario — the watch gate must have something to satisfy it', () => {
  const videoScene = (video: Record<string, unknown>, sceneMode: unknown = 'video') => ({
    nodes: [{ id: 'a', data: { sceneMode, video } }],
    edges: [],
  });

  it('accepts a gate on a video Scene with a playable src', () => {
    expect(
      validateScenario(
        videoScene({ src: 'https://example.invalid/clip.mp4', requireWatch: { v: 1 } })
      ).ok
    ).toBe(true);
  });

  it('rejects a gate with no playable src, rather than stranding the learner', () => {
    // REGRESSION (review F4): a requirement with nothing to play is unsatisfiable,
    // and the runtime has no authoring escape from it once imported.
    const missing = validateScenario(videoScene({ requireWatch: { v: 1 } }));
    expect(missing.ok).toBe(false);
    expect(missing.errors.join(' ')).toContain('requireWatch needs a playable');

    const unplayable = validateScenario(
      videoScene({ src: 'javascript:alert(1)', requireWatch: { v: 1 } })
    );
    expect(unplayable.ok).toBe(false);
    expect(unplayable.errors.join(' ')).toContain('requireWatch needs a playable');
  });

  it('rejects a gate authored on a non-video Scene, which nothing can ever satisfy', () => {
    // REGRESSION (review F4): outside video Mode no video is rendered at all, so the
    // field is refused at the gate instead of being carried into a permanent block.
    for (const mode of ['decision', 'slides', 'quiz', 'image', 'custom']) {
      const result = validateScenario(
        videoScene({ src: 'https://example.invalid/clip.mp4', requireWatch: { v: 1 } }, mode)
      );
      expect(result.ok).toBe(false);
      expect(result.errors.join(' ')).toContain('only valid on a video Scene');
    }
  });

  it('leaves a Scene with no gate alone, whatever its Mode and src', () => {
    expect(validateScenario(videoScene({ src: '/media/clip.mp4' }, 'slides')).ok).toBe(true);
    expect(validateScenario(videoScene({}, undefined)).ok).toBe(true);
  });
});
