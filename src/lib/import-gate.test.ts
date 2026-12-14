/**
 * Import-gate hostile-input sweep.
 *
 * Scenarios arrive UNTRUSTED (P2P / opened file / pasted JSON). The gate is
 * fail-closed and layered:
 *   validateAst (logic/evaluate.ts)  — allow-list ops/fns + depth/size caps
 *   validateScenario (validateScenario.ts) — walks every embedded AST + struct caps
 *   inspectImport (storage.ts) — parse → unwrap → shape → validate, STOPPING at
 *     the first failure (no "load anyway"), never throwing, never saving.
 *
 * These assert the CURRENT fail-closed behavior. Any input that is NOT
 * neutralized is reported as a finding (and, if it were a real hole, skipped) —
 * never committed red.
 */
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import { validateAst } from './logic/evaluate';
import { MAX_DEPTH, MAX_NODES } from './logic/types';
import {
  validateScenario,
  MAX_EDGES_PER_SCENARIO,
  MAX_SCENARIO_BYTES,
  MAX_CONTENT_STRING_LENGTH,
} from './validateScenario';
import { exportScenario, inspectImport, MAX_IMPORT_TEXT_LENGTH } from './storage';
import {
  createSampleScenario,
  createLogicSampleScenario,
  createMarkupBakeoffScenario,
  createVendorEmailScenario,
} from './sampleScenario';
import type { LogicNode } from './logic/types';

// ── validateAst: the allow-list + caps at the leaf ──────────────────────────
describe('validateAst — allow-list + caps fail closed', () => {
  it('accepts an allow-listed expression', () => {
    expect(validateAst({ '==': [{ var: 'x' }, 1] }).ok).toBe(true);
    expect(validateAst({ fn: 'round', args: [{ var: 'score' }, 1] }).ok).toBe(true);
  });

  it('rejects a disallowed operator', () => {
    expect(validateAst({ map: [] } as unknown as LogicNode).ok).toBe(false);
    expect(validateAst({ while: [true] } as unknown as LogicNode).ok).toBe(false);
    expect(validateAst({ eval: ['1'] } as unknown as LogicNode).ok).toBe(false);
  });

  it('rejects a disallowed / dangerous function name', () => {
    expect(validateAst({ fn: 'eval', args: [] } as unknown as LogicNode).ok).toBe(false);
    expect(validateAst({ fn: 'constructor', args: [] } as unknown as LogicNode).ok).toBe(false);
    expect(validateAst({ fn: '__proto__', args: [] } as unknown as LogicNode).ok).toBe(false);
  });

  it('rejects a non-string fn name', () => {
    expect(validateAst({ fn: 123, args: [] } as unknown as LogicNode).ok).toBe(false);
  });

  it('rejects prototype-pollution keys used as an operator', () => {
    expect(validateAst({ __proto__: [1] } as unknown as LogicNode).ok).toBe(false);
    expect(validateAst({ constructor: [1] } as unknown as LogicNode).ok).toBe(false);
    expect(validateAst({ prototype: [1] } as unknown as LogicNode).ok).toBe(false);
  });

  it('rejects a multi-key (non single-op) node', () => {
    expect(validateAst({ '==': [1, 1], extra: 2 } as unknown as LogicNode).ok).toBe(false);
  });

  it('rejects over-deep nesting (> MAX_DEPTH)', () => {
    let node: LogicNode = 1;
    for (let i = 0; i < MAX_DEPTH + 5; i++) node = { not: [node] };
    const r = validateAst(node);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/too deep/i);
  });

  it('rejects an over-large AST (> MAX_NODES)', () => {
    const big = { and: new Array(MAX_NODES + 50).fill(true) };
    const r = validateAst(big as unknown as LogicNode);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/too large/i);
  });

  it('a var path with proto keys is allowed structurally but resolves to nothing at eval (safe)', () => {
    // {var:"__proto__.polluted"} is a legal var op; the DANGER is at resolution,
    // where resolveVar refuses forbidden segments. The gate need not reject it.
    expect(validateAst({ var: '__proto__.polluted' }).ok).toBe(true);
  });
});

// ── validateScenario: walks every embedded AST + structural caps ─────────────
describe('validateScenario — hostile scenario shapes', () => {
  it('non-object input fails closed', () => {
    expect(validateScenario(null).ok).toBe(false);
    expect(validateScenario('x').ok).toBe(false);
    expect(validateScenario(42).ok).toBe(false);
    expect(validateScenario([]).ok).toBe(true); // arrays have no nodes/edges → trivially clean
  });

  it('caps edge count', () => {
    const s = { nodes: [], edges: new Array(MAX_EDGES_PER_SCENARIO + 1).fill({ id: 'e' }) };
    expect(validateScenario(s).ok).toBe(false);
  });

  it('caps total serialized content byte-size', () => {
    // Few nodes, but one carries a content string that blows past the total cap.
    const big = 'x'.repeat(MAX_SCENARIO_BYTES + 1000);
    const s = { nodes: [{ id: 'a', data: { content: big } }], edges: [] };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/too large/i);
  });

  it('caps per-content-string length (single oversized field)', () => {
    const big = 'y'.repeat(MAX_CONTENT_STRING_LENGTH + 1);
    const s = { nodes: [{ id: 'a', data: { content: big } }], edges: [] };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/node\[0\]\.data\.content too large/i);
  });

  it('a normal-sized scenario passes the byte caps', () => {
    const s = {
      nodes: [{ id: 'a', data: { title: 'Intro', content: 'A short scene.' } }],
      edges: [],
    };
    expect(validateScenario(s).ok).toBe(true);
  });

  it('rejects hostile ending-status colours and overlong names', () => {
    const hostile = {
      nodes: [],
      edges: [],
      statuses: [
        {
          id: 'owned',
          name: 'Owned',
          semanticType: 'failure',
          colour: 'javascript:alert(1)',
        },
      ],
    };
    const hostileResult = validateScenario(hostile);
    expect(hostileResult.ok).toBe(false);
    expect(hostileResult.errors.join(' ')).toMatch(/statuses\[0\]\.colour.*hex/i);

    const overlong = {
      ...hostile,
      statuses: [
        {
          id: 'long',
          name: 'x'.repeat(81),
          semanticType: 'neutral',
          colour: '#4f46e5',
        },
      ],
    };
    const overlongResult = validateScenario(overlong);
    expect(overlongResult.ok).toBe(false);
    expect(overlongResult.errors.join(' ')).toMatch(/statuses\[0\]\.name.*80/i);
  });

  it('allows a dangling statusId so renderers can fail closed to outcome.type', () => {
    const scenario = {
      nodes: [
        {
          id: 'end',
          data: { outcome: { type: 'failure', statusId: 'missing' } },
        },
      ],
      edges: [],
      statuses: [{ id: 'other', name: 'Other', semanticType: 'success' }],
    };
    expect(validateScenario(scenario).ok).toBe(true);
  });

  it('rejects a disallowed fn in a computed expression', () => {
    const s = { nodes: [], edges: [], computed: [{ id: 'g', expr: { fn: 'eval', args: [] } }] };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toContain('computed[0].expr');
  });

  it('rejects a disallowed op buried in an edge guard', () => {
    const s = {
      nodes: [],
      edges: [{ id: 'e', data: { logic: { guard: { map: [{ var: 'x' }] } } } }],
    };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toContain('edge[0].logic.guard');
  });

  it('rejects a prototype-pollution op in a node action value', () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: { logic: { onEnter: [{ type: 'set', var: 'x', value: { constructor: [1] } }] } },
        },
      ],
      edges: [],
    };
    expect(validateScenario(s).ok).toBe(false);
  });

  it('rejects over-deep AST in a node display binding', () => {
    let node: LogicNode = 1;
    for (let i = 0; i < MAX_DEPTH + 5; i++) node = { not: [node] };
    const s = { nodes: [{ id: 'a', data: { logic: { display: { label: node } } } }], edges: [] };
    const r = validateScenario(s);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/too deep/i);
  });

  it('rejects disallowed op in segments/outcomeRules/variables ASTs', () => {
    expect(validateScenario({ nodes: [], edges: [], segments: [{ ast: { map: [] } }] }).ok).toBe(
      false
    );
    expect(
      validateScenario({ nodes: [], edges: [], outcomeRules: [{ when: { map: [] } }] }).ok
    ).toBe(false);
    expect(
      validateScenario({ nodes: [], edges: [], variables: [{ initial: { map: [] } }] }).ok
    ).toBe(false);
  });

  it('does NOT pollute Object.prototype when a scenario carries a __proto__ key', () => {
    const evil = JSON.parse('{"nodes":[],"edges":[],"__proto__":{"polluted":true}}');
    validateScenario(evil);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

// ── inspectImport: the user-facing gate (stop at first failure, no load-anyway) ──
describe('inspectImport — fail-closed, never loads on failure', () => {
  it('rejects non-JSON input as a shape failure', () => {
    const r = inspectImport('not json at all {');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.checks[0]).toMatchObject({ key: 'shape', status: 'fail' });
  });

  it('rejects an object missing nodes/edges (shape)', () => {
    const r = inspectImport(JSON.stringify({ meta: { title: 'x' } }));
    expect(r.ok).toBe(false);
  });

  it('rejects a bare non-scenario value', () => {
    expect(inspectImport('42').ok).toBe(false);
    expect(inspectImport('"hello"').ok).toBe(false);
    expect(inspectImport('null').ok).toBe(false);
  });

  it('rejects oversize with an honest ledger (fail rows from actual errors, nothing loaded)', () => {
    // Unique ids so ONLY the size check fails — duplicate ids are their own
    // (shape) failure now, which would otherwise muddy this size-isolation test.
    const s = {
      nodes: Array.from({ length: 99999 }, (_, i) => ({ id: `n${i}`, data: {} })),
      edges: [],
    };
    const r = inspectImport(JSON.stringify(s));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      // ledger derives from the ACCUMULATED errors: size fails; the other
      // layers really did run (the validator doesn't stop early) and pass.
      const size = r.checks.find((c) => c.key === 'size');
      expect(size?.status).toBe('fail');
      const others = r.checks.filter((c) => c.key !== 'size');
      expect(others.every((c) => c.status === 'pass')).toBe(true);
      // and crucially: no scenario is handed back
      expect((r as Record<string, unknown>).scenario).toBeUndefined();
    }
  });

  it('refuses an over-long raw payload BEFORE ever calling JSON.parse (pre-parse cap)', () => {
    const parse = vi.spyOn(JSON, 'parse');
    const r = inspectImport('x'.repeat(MAX_IMPORT_TEXT_LENGTH + 1));
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.checks.find((c) => c.key === 'size')?.status).toBe('fail');
      // nothing else ran — the rest of the ledger honestly reads "not run"
      const others = r.checks.filter((c) => c.key !== 'size');
      expect(others.every((c) => c.status === 'skip')).toBe(true);
    }
  });

  it('a ledger fail marks EVERY failing layer, not an assumed order (size + allowlist together)', () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: {
            content: 'z'.repeat(MAX_CONTENT_STRING_LENGTH + 1),
            logic: { onEnter: [{ type: 'set', var: 'x', value: { eval: ['hack'] } }] },
          },
        },
      ],
      edges: [],
    };
    const r = inspectImport(JSON.stringify(s));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.checks.find((c) => c.key === 'size')?.status).toBe('fail');
      expect(r.checks.find((c) => c.key === 'allowlist')?.status).toBe('fail');
      expect(r.checks.find((c) => c.key === 'depth')?.status).toBe('pass');
    }
  });

  it('a reserved computed id lands on the "reserved" ledger row', () => {
    const s = { nodes: [], edges: [], computed: [{ id: '_secret', expr: 1 }] };
    const r = inspectImport(JSON.stringify(s));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.checks.find((c) => c.key === 'reserved')?.status).toBe('fail');
  });

  it('rejects an oversized-content payload as a size failure', () => {
    const big = 'z'.repeat(MAX_CONTENT_STRING_LENGTH + 1);
    const s = { nodes: [{ id: 'a', data: { content: big } }], edges: [] };
    const r = inspectImport(JSON.stringify(s));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.checks.find((c) => c.key === 'size')?.status).toBe('fail');
  });

  it('rejects a disallowed operator (allowlist check fails)', () => {
    const s = {
      nodes: [
        {
          id: 'a',
          data: { logic: { onEnter: [{ type: 'set', var: 'x', value: { eval: ['hack'] } }] } },
        },
      ],
      edges: [],
    };
    const r = inspectImport(JSON.stringify(s));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.checks.find((c) => c.key === 'allowlist')?.status).toBe('fail');
  });

  it('rejects an over-deep AST (depth check fails)', () => {
    let node: unknown = 1;
    for (let i = 0; i < MAX_DEPTH + 5; i++) node = { not: [node] };
    const s = { nodes: [], edges: [], computed: [{ id: 'g', expr: node }] };
    const r = inspectImport(JSON.stringify(s));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.checks.find((c) => c.key === 'depth')?.status).toBe('fail');
  });

  it('does NOT pollute Object.prototype from a hostile __proto__ payload', () => {
    inspectImport('{"nodes":[],"edges":[],"__proto__":{"pwned":true}}');
    expect(({} as Record<string, unknown>).pwned).toBeUndefined();
  });

  it('accepts a clean scenario and returns a ready-to-save (sanitized) result', () => {
    const s = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      meta: { title: 'Clean' },
      nodes: [{ id: 'a', data: { logic: { onEnter: [{ type: 'inc', var: 'score', value: 1 }] } } }],
      edges: [],
    };
    const r = inspectImport(JSON.stringify(s));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.scenario).toBeTruthy();
      expect(r.checks.every((c) => c.status === 'pass')).toBe(true);
      // Gate mints a fresh id — the imported one is never trusted verbatim.
      expect(r.scenario.id).toBeTruthy();
      expect(r.scenario.id).not.toBe(s.id);
    }
  });

  it('allows only an explicit UUID-v4 app-owned target id and still rejects hostile input', () => {
    const targetId = 'c1a0f4d0-7a8f-4c0d-9e7b-3f7b11a6c001';
    const clean = {
      id: 'untrusted-source-id',
      meta: { title: 'Built in' },
      nodes: [{ id: 'a', data: { title: 'Start', outputs: [] } }],
      edges: [],
    };
    const accepted = inspectImport(JSON.stringify(clean), 'built-in fixture', {
      appOwnedScenarioId: targetId,
    });
    expect(accepted.ok).toBe(true);
    if (accepted.ok) expect(accepted.scenario.id).toBe(targetId);

    expect(
      inspectImport(JSON.stringify(clean), 'built-in fixture', {
        appOwnedScenarioId: 'not-a-uuid',
      }).ok
    ).toBe(false);
    expect(
      inspectImport('{"nodes":[null],"edges":[]}', 'built-in fixture', {
        appOwnedScenarioId: targetId,
      }).ok
    ).toBe(false);
  });

  it('accepts a wrapped .cynario { scenario } envelope', () => {
    const s = { scenario: { meta: { title: 'W' }, nodes: [{ id: 'a', data: {} }], edges: [] } };
    expect(inspectImport(JSON.stringify(s)).ok).toBe(true);
  });

  it('refuses (never throws) a node with no data — validator passes it, migration cannot', () => {
    const r = inspectImport('{"nodes":[{"id":"n"}],"edges":[]}');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toMatch(/could not be upgraded/);
  });

  it('refuses (never throws) a null node entry', () => {
    expect(inspectImport('{"nodes":[null],"edges":[]}').ok).toBe(false);
  });
});

// ── wiring: the Output⋈Edge join must arrive 1:1 (hostile files fail closed) ──
describe('inspectImport — mis-wired choice edges fail closed', () => {
  const wired = () => ({
    meta: { title: 'Wiring' },
    nodes: [
      { id: 'a', data: { outputs: [{ id: 'o1', type: 'button', label: 'Go' }] } },
      { id: 'b', data: {} },
    ],
    edges: [{ id: 'e1', source: 'a', target: 'b', sourceHandle: 'o1' }],
  });

  it('rejects an edge pointing at a node that does not exist (shape failure)', () => {
    const s = wired();
    s.edges.push({ id: 'e2', source: 'a', target: 'ghost', sourceHandle: 'o1' });
    const r = inspectImport(JSON.stringify(s));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.checks.find((c) => c.key === 'shape')?.status).toBe('fail');
  });

  it('rejects a sourceHandle naming a choice the source node does not have', () => {
    const s = wired();
    s.edges[0].sourceHandle = 'o-ghost';
    const r = inspectImport(JSON.stringify(s));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toMatch(/names no choice/);
  });

  it('rejects two edges claiming the same choice (ambiguous — first-match would silently win)', () => {
    const s = wired();
    s.edges.push({ id: 'e2', source: 'a', target: 'b', sourceHandle: 'o1' });
    const r = inspectImport(JSON.stringify(s));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detail).toMatch(/already claimed/);
  });

  it('still accepts a handle-less edge alongside choices (the eventless fallback route)', () => {
    const s = wired();
    s.edges.push({ id: 'e2', source: 'a', target: 'b' } as (typeof s.edges)[number]);
    expect(inspectImport(JSON.stringify(s)).ok).toBe(true);
  });
});

// ── regression: every bundled/legit scenario still clears the tightened gate ──
describe('inspectImport — bundled scenarios pass the gate', () => {
  it('every sample creator passes (the ScenarioList "Load sample" path)', () => {
    const makers = [
      createSampleScenario,
      createLogicSampleScenario,
      createMarkupBakeoffScenario,
      createVendorEmailScenario,
    ];
    for (const make of makers) {
      const r = inspectImport(JSON.stringify({ scenario: make() }), 'bundled sample');
      expect(r.ok, make.name).toBe(true);
    }
  });

  it('test-scenarios/markup-bakeoff.cynario passes verbatim', () => {
    // vitest cwd = repo root (vitest.config.ts lives there)
    const raw = readFileSync('test-scenarios/markup-bakeoff.cynario', 'utf8');
    expect(inspectImport(raw).ok).toBe(true);
  });
});

// ── the Builder Test Harness covers every builder surface + stays wired ──
describe('Builder Test Harness — coverage + gate', () => {
  it('clears the strict import gate (the ScenarioList "Load test harness" path)', () => {
    const r = inspectImport(JSON.stringify({ scenario: createMarkupBakeoffScenario() }), 'harness');
    expect(r.ok).toBe(true);
  });

  it('has all four sections routed from the hub index', () => {
    const s = createMarkupBakeoffScenario();
    // The start/index Scene links straight to the first Scene of each section.
    const index = s.nodes.find((n) => n.id === s.startNodeId)!;
    expect(index.data.outputs?.length).toBe(4);
    // 17 Scenes: index + 8 (A) + 2 (B) + 2 (C) + 3 (D) + Done.
    expect(s.nodes).toHaveLength(17);
    // Section-lead titles are present and obvious.
    const titles = s.nodes.map((n) => n.data.title);
    for (const lead of [
      'A1',
      'A2',
      'A3',
      'A4',
      'A5',
      'A6',
      'A7',
      'A8',
      'B1',
      'B2',
      'C1',
      'C2',
      'D1',
      'D2',
      'D3',
    ]) {
      expect(
        titles.some((t) => t.startsWith(lead)),
        `Scene ${lead}`
      ).toBe(true);
    }
  });

  it('covers every authoring Mode plus the three Decision presentation variants', () => {
    const s = createMarkupBakeoffScenario();
    const modeCounts = Object.groupBy(
      s.nodes.map((node) => node.data.sceneMode).filter((mode) => mode !== undefined),
      (mode) => mode
    );
    expect(
      Object.fromEntries(Object.entries(modeCounts).map(([mode, scenes]) => [mode, scenes.length]))
    ).toEqual({ custom: 1, decision: 3, image: 1, quiz: 1, slides: 1, video: 1 });
  });

  it('has a deterministic local Video Mode scene with a timed hotspot route to Image', () => {
    const s = createMarkupBakeoffScenario();
    const video = s.nodes.find((n) => n.data.sceneMode === 'video');
    const image = s.nodes.find((n) => n.data.sceneMode === 'image');
    expect(video?.data.title).toBe('A6: Video Mode: Local clip');
    expect(video?.data.video).toEqual({
      src: '/test-assets/video-mode-smoke.webm',
      startAt: 0,
    });
    expect(video?.data.content).toContain('[Video](video:stage)');

    const hotspot = video?.data.outputs?.find((o) => o.type === 'area');
    expect(hotspot).toMatchObject({ id: 'o-a-video-hotspot', label: 'Continue to Image' });
    // Owner, 2026-08-17: a Video Scene no longer demonstrates a button path
    // alongside the stage — mixing the two "is not a thing yet". The region is
    // therefore the ONLY route, so its window is open-ended: a closed one would
    // strand the reader once it passed.
    expect(hotspot?.metadata?.region).toMatchObject({ start: 1, end: null });
    expect(video?.data.outputs?.some((o) => o.type === 'button')).toBe(false);

    for (const output of [hotspot]) {
      const edge = s.edges.find(
        (candidate) => candidate.source === video?.id && candidate.sourceHandle === output?.id
      );
      expect(edge?.target).toBe(image?.id);
    }
  });

  it('declares a non-empty computed[] used by a guarded path', () => {
    const s = createMarkupBakeoffScenario();
    expect(s.computed?.length).toBeGreaterThan(0);
    const computedIds = new Set((s.computed ?? []).map((c) => c.id));
    // At least one guarded edge references a declared computed value.
    const guardRefsComputed = s.edges.some((e) => {
      const cond = e.data?.logic?.guard ?? e.data?.logic?.visibility?.condition;
      const v = (cond as { var?: string } | undefined)?.var;
      return !!v && computedIds.has(v);
    });
    expect(guardRefsComputed).toBe(true);
  });

  it('has at least one Scene rule (NodeLogic) and at least one guarded edge', () => {
    const s = createMarkupBakeoffScenario();
    const hasSceneRule = s.nodes.some(
      (n) =>
        !!(n.data.logic?.onEnter?.length || n.data.logic?.onExit?.length) &&
        !!(
          n.data.logic?.enterIf ||
          n.data.logic?.exitIf ||
          n.data.logic?.onEnter ||
          n.data.logic?.onExit
        )
    );
    expect(hasSceneRule).toBe(true);
    const hasGuard = s.edges.some((e) => e.data?.logic?.guard || e.data?.logic?.visibility);
    expect(hasGuard).toBe(true);
  });

  it('has at least one ask-for-input Output wired to a capture', () => {
    const s = createMarkupBakeoffScenario();
    const inputNode = s.nodes.find((n) => (n.data.outputs ?? []).some((o) => o.input));
    expect(inputNode, 'a Scene with an input Output').toBeTruthy();
    const captured = inputNode!.data.logic?.onExit?.some((a) => a.type === 'capture');
    expect(captured).toBe(true);
  });

  it('represents every variable type (number/boolean/string/enum/list)', () => {
    const s = createMarkupBakeoffScenario();
    const types = new Set((s.variables ?? []).map((v) => v.type));
    for (const t of ['number', 'boolean', 'string', 'enum', 'list'] as const) {
      expect(types.has(t), `var type ${t}`).toBe(true);
    }
  });

  it('every edge.sourceHandle still names a real output after id remapping', () => {
    // The fresh-id remap must not orphan any handle — the gate would refuse it.
    const s = createMarkupBakeoffScenario();
    const outputsByNode = new Map(
      s.nodes.map((n) => [n.id, new Set((n.data.outputs ?? []).map((o) => o.id))])
    );
    for (const e of s.edges) {
      if (!e.sourceHandle) continue; // eventless edge is legal
      expect(outputsByNode.get(e.source)?.has(e.sourceHandle), `${e.id} → ${e.sourceHandle}`).toBe(
        true
      );
    }
  });
});

describe('support document import and export', () => {
  it('preserves full body bytes across export and re-import', () => {
    const scenario = createSampleScenario();
    const body = '0123456789'.repeat(100_000) + '\r\n🌐\u0000final line\n';
    scenario.facilitation = {
      v: 1,
      supportDocuments: [
        { id: '00000000-0000-4000-8000-000000000001', title: 'Guide', content: body },
      ],
    };
    const file = exportScenario(scenario);
    const imported = inspectImport(file);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    const roundTrip = imported.scenario.facilitation?.supportDocuments?.[0].content;
    expect(Buffer.from(roundTrip ?? '').equals(Buffer.from(body))).toBe(true);
  });

  it('refuses an over-budget import in full and explains which limit it exceeded', () => {
    const scenario = createSampleScenario();
    const body = 'x'.repeat(1_048_577);
    scenario.facilitation = {
      v: 1,
      supportDocuments: [
        { id: '00000000-0000-4000-8000-000000000001', title: 'Guide', content: body },
      ],
    };
    const result = inspectImport(JSON.stringify({ cynario: '3.0', scenario }));
    expect(result).toMatchObject({
      ok: false,
      verdictTitle: 'Support documents exceed their shared limit',
      detail: 'facilitation support document content too large (1048577 > 1048576 chars)',
    });
    expect(result).not.toHaveProperty('scenario');
    expect(scenario.facilitation.supportDocuments?.[0].content).toBe(body);
  });
});
