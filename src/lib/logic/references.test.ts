/**
 * Reference scanner tests — every reference kind the scanner claims to cover,
 * a miss case, the Markdoc `$`-sigil forms, counts/scope helpers, and the
 * rename round-trip that backs the undoable computed:rename operation.
 */
import { describe, it, expect } from 'vitest';
import type { Scenario, ScenarioNode, ScenarioEdge } from '@/types/scenario';
import {
  findReferences,
  referenceCounts,
  usageScope,
  tokenReferences,
  renameToken,
  renameAstVars,
  renameStateReferences,
} from './references';

// ── fixtures ────────────────────────────────────────────────────────────────

function node(id: string, over: Partial<ScenarioNode['data']> = {}): ScenarioNode {
  return {
    id,
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: `Scene ${id}`, content: '', ...over },
  };
}

function scenario(over: Partial<Scenario> = {}): Scenario {
  return {
    id: 'scn',
    version: '2',
    meta: { title: 'T', created: '2026-01-01', modified: '2026-01-01' },
    nodes: [],
    edges: [],
    ...over,
  };
}

/** The kitchen-sink scenario: `dangerHigh` referenced from every surface. */
function kitchenSink(): Scenario {
  const n1 = node('n1', {
    content: 'Alert! {% if dangerHigh %}RUN{% endif %} — score {{ score }}',
    outputs: [
      { id: 'c1', type: 'button', label: 'Go' },
      { id: 'c2', type: 'number', label: 'How many', input: { var: 'dangerHigh' } },
    ],
    logic: {
      onEnter: [{ type: 'set', var: 'score', value: { var: 'dangerHigh' } }],
      onExit: [{ type: 'inc', var: 'dangerHigh' }],
      display: { warn: { '==': [{ var: 'dangerHigh' }, true] } },
    },
  });
  const n2 = node('n2', {
    content: 'Markdoc: {% $dangerHigh %} and {% if $dangerHigh %}x{% /if %}',
  });
  const e1: ScenarioEdge = {
    id: 'e1',
    source: 'n1',
    sourceHandle: 'c1',
    target: 'n2',
    data: {
      logic: {
        guard: { '>': [{ var: 'dangerHigh' }, 10] },
        visibility: { condition: { var: 'dangerHigh' }, gate: 'show' },
        onChoice: [{ type: 'set', var: 'hp', value: { '+': [{ var: 'dangerHigh' }, 1] } }],
      },
    },
  };
  return scenario({
    nodes: [n1, n2],
    edges: [e1],
    variables: [
      { id: 'score', label: 'score', type: 'number', initial: 0 },
      { id: 'hp', label: 'hp', type: 'number', initial: { var: 'dangerHigh' } },
    ],
    computed: [
      {
        id: 'dangerHigh',
        label: 'dangerHigh',
        type: 'boolean',
        expr: { '>': [{ var: 'score' }, 10] },
      },
      {
        id: 'chained',
        label: 'chained',
        type: 'boolean',
        expr: { and: [{ var: 'dangerHigh' }, true] },
      },
    ],
    segments: [{ id: 'seg1', label: 'seg', ast: { '==': [{ var: 'dangerHigh' }, true] } }],
    outcomeRules: [{ id: 'r1', when: { var: ['dangerHigh', false] }, ending: 'bad' }],
  });
}

// ── token extraction (markup forms, engine-aware) ───────────────────────────

describe('tokenReferences', () => {
  it('reads {{ name }} and {{ name | filter }} bindings', () => {
    expect(tokenReferences('{{ score }}')).toEqual(['score']);
    expect(tokenReferences('{{ score | round }}')).toEqual(['score']);
    expect(tokenReferences('{{ user.name | upper }}')).toEqual(['user']);
  });

  it('reads {% if %} / {% unless %} / {% elsif %} whole-token conditions', () => {
    expect(tokenReferences('{% if dangerHigh %}')).toEqual(['dangerHigh']);
    expect(tokenReferences('{% unless alarm %}')).toEqual(['alarm']);
    expect(tokenReferences('{% elsif passed %}')).toEqual(['passed']);
    // dotted implicit-state path → head segment
    expect(tokenReferences('{% if _visits.soc_floor %}')).toEqual(['_visits']);
  });

  it('reads the Markdoc $-sigil forms ({% $x %} and {% if $x %})', () => {
    expect(tokenReferences('{% $score %}')).toEqual(['score']);
    expect(tokenReferences('{% if $dangerHigh %}')).toEqual(['dangerHigh']);
  });

  it('ignores non-referencing tags and multi-word tokens', () => {
    expect(tokenReferences('{% endif %}')).toEqual([]);
    expect(tokenReferences('{% else %}')).toEqual([]);
    expect(tokenReferences('{% if a > b %}')).toEqual([]); // impossible inline
    expect(tokenReferences('{% callout type="note" %}')).toEqual([]);
  });
});

// ── find-usages coverage: every kind ─────────────────────────────────────────

describe('findReferences', () => {
  const s = kitchenSink();
  const refs = findReferences(s, 'dangerHigh');
  const kinds = refs.map((r) => r.kind);

  it('finds markup references (legacy + Markdoc forms) with scene ids', () => {
    const markup = refs.filter((r) => r.kind === 'markup');
    expect(
      markup.some((r) => r.sceneId === 'n1' && r.snippet.includes('{% if dangerHigh %}'))
    ).toBe(true);
    expect(markup.some((r) => r.sceneId === 'n2' && r.snippet.includes('{% $dangerHigh %}'))).toBe(
      true
    );
    expect(
      markup.some((r) => r.sceneId === 'n2' && r.snippet.includes('{% if $dangerHigh %}'))
    ).toBe(true);
  });

  it('finds edge guard + visibility + onChoice (source-scene attributed)', () => {
    for (const kind of ['guard', 'visibility', 'onChoice'] as const) {
      const r = refs.find((x) => x.kind === kind);
      expect(r, kind).toBeTruthy();
      expect(r!.sceneId).toBe('n1');
      expect(r!.edgeId).toBe('e1');
    }
  });

  it('finds node lifecycle actions (value expr AND write target) + display', () => {
    expect(kinds).toContain('onEnter'); // value expression reads it
    expect(kinds).toContain('onExit'); // write target IS it
    expect(kinds).toContain('display');
  });

  it('finds the input capture target', () => {
    const r = refs.find((x) => x.kind === 'input');
    expect(r).toBeTruthy();
    expect(r!.outputId).toBe('c2');
  });

  it('finds computed-referencing-computed, segments, outcome rules ({var:[x,default]} form), variable initials', () => {
    expect(refs.find((r) => r.kind === 'computed')?.ownerId).toBe('chained');
    expect(refs.find((r) => r.kind === 'segment')?.ownerId).toBe('seg1');
    expect(refs.find((r) => r.kind === 'outcomeRule')?.ownerId).toBe('r1');
    expect(refs.find((r) => r.kind === 'variableInitial')?.ownerId).toBe('hp');
  });

  it('does NOT report the entry’s own definition as a reference of itself', () => {
    // dangerHigh's own expr reads `score`, not dangerHigh — no self entry.
    expect(refs.filter((r) => r.kind === 'computed' && r.ownerId === 'dangerHigh')).toEqual([]);
  });

  it('miss case: an unreferenced name returns nothing', () => {
    expect(findReferences(s, 'nope')).toEqual([]);
    // substring of a referenced name must not match (danger vs dangerHigh)
    expect(findReferences(s, 'danger')).toEqual([]);
  });
});

// ── counts + scope framing ───────────────────────────────────────────────────

describe('referenceCounts / usageScope', () => {
  it('counts every name in one pass', () => {
    const counts = referenceCounts(kitchenSink());
    expect(counts.get('dangerHigh')).toBe(findReferences(kitchenSink(), 'dangerHigh').length);
    expect(counts.get('score')).toBeGreaterThanOrEqual(2); // markup + computed expr
    expect(counts.get('nope')).toBeUndefined();
  });

  it('frames usage: unused / one scene / scenario-wide', () => {
    expect(usageScope([])).toEqual({ kind: 'unused' });
    const oneScene = scenario({
      nodes: [node('n1', { content: '{% if flag %}x{% endif %} and {{ flag }}' })],
      variables: [{ id: 'flag', label: 'flag', type: 'boolean' }],
    });
    expect(usageScope(findReferences(oneScene, 'flag'))).toEqual({ kind: 'scene', sceneId: 'n1' });
    // any scenario-level reference widens the scope
    const wide = kitchenSink();
    expect(usageScope(findReferences(wide, 'dangerHigh'))).toEqual({ kind: 'scenario' });
  });
});

// ── rename (the edit-once contract) ──────────────────────────────────────────

describe('renameToken / renameAstVars', () => {
  it('rewrites every markup form, preserving surrounding syntax', () => {
    expect(renameToken('{{ old }}', 'old', 'neo')).toBe('{{ neo }}');
    expect(renameToken('{{ old | round }}', 'old', 'neo')).toBe('{{ neo | round }}');
    expect(renameToken('{{ old.sub }}', 'old', 'neo')).toBe('{{ neo.sub }}');
    expect(renameToken('{% if old %}', 'old', 'neo')).toBe('{% if neo %}');
    expect(renameToken('{% unless old %}', 'old', 'neo')).toBe('{% unless neo %}');
    expect(renameToken('{% if $old %}', 'old', 'neo')).toBe('{% if $neo %}');
    expect(renameToken('{% $old %}', 'old', 'neo')).toBe('{% $neo %}');
  });

  it('leaves non-matching and non-referencing tokens alone', () => {
    expect(renameToken('{{ older }}', 'old', 'neo')).toBe('{{ older }}'); // no substring hit
    expect(renameToken('{% endif %}', 'old', 'neo')).toBe('{% endif %}');
    expect(renameToken('{% if other %}', 'old', 'neo')).toBe('{% if other %}');
  });

  it('rewrites {var} heads incl. dotted paths + [path, default] defaults', () => {
    expect(renameAstVars({ var: 'old' }, 'old', 'neo')).toEqual({ var: 'neo' });
    expect(renameAstVars({ var: 'old.deep' }, 'old', 'neo')).toEqual({ var: 'neo.deep' });
    expect(renameAstVars({ var: 'older' }, 'old', 'neo')).toEqual({ var: 'older' });
    expect(renameAstVars({ var: ['old', { var: 'old' }] }, 'old', 'neo')).toEqual({
      var: ['neo', { var: 'neo' }],
    });
    expect(
      renameAstVars({ and: [{ var: 'old' }, { '>': [{ var: 'x' }, 1] }] }, 'old', 'neo')
    ).toEqual({ and: [{ var: 'neo' }, { '>': [{ var: 'x' }, 1] }] });
  });
});

describe('renameStateReferences', () => {
  it('rewrites every reference the scanner reports, and nothing else', () => {
    const before = kitchenSink();
    const after = renameStateReferences(before, 'dangerHigh', 'riskHigh');

    // old name gone from every REFERENCE surface…
    expect(findReferences(after, 'dangerHigh')).toEqual([]);
    // …new name found at exactly the same number of sites
    expect(findReferences(after, 'riskHigh').length).toBe(
      findReferences(before, 'dangerHigh').length
    );
    // declarations themselves are untouched (the operation renames the entry)
    expect(after.computed?.find((c) => c.id === 'dangerHigh')).toBeTruthy();
    // unrelated references untouched
    expect(findReferences(after, 'score').length).toBe(findReferences(before, 'score').length);
    // plain prose body text is never rewritten
    expect(after.nodes[0].data.content).toContain('Alert!');
  });

  it('round-trips: rename A→B then B→A restores the original scenario', () => {
    const before = kitchenSink();
    const there = renameStateReferences(before, 'dangerHigh', 'riskHigh');
    const back = renameStateReferences(there, 'riskHigh', 'dangerHigh');
    expect(back).toEqual(before);
  });
});

// ── COMPOSE rule stacks (enter[]/exit[]/rules[]) — Phase 3 ──────────────────

/** A scenario whose scene/edge logic use the COMPOSE list fields instead of
 * the legacy single-rule fields, with `dangerHigh` referenced inside a
 * stacked rule's `if` AND a stacked rule's `do`. */
function composeStackScenario(): Scenario {
  const n1 = node('n1', {
    logic: {
      enter: [
        { id: 'r0', do: [{ type: 'set', var: 'x', value: 1 }] },
        { id: 'r1', if: { var: 'dangerHigh' }, do: [{ type: 'inc', var: 'score' }] },
      ],
      exit: [{ id: 'r0', do: [{ type: 'set', var: 'y', value: { var: 'dangerHigh' } }] }],
    },
  });
  const n2 = node('n2');
  const e1: ScenarioEdge = {
    id: 'e1',
    source: 'n1',
    sourceHandle: 'c1',
    target: 'n2',
    data: {
      logic: {
        rules: [
          { id: 'edge-r0', if: { var: 'dangerHigh' }, do: [{ type: 'set', var: 'z', value: 1 }] },
        ],
      },
    },
  };
  return scenario({
    nodes: [n1, n2],
    edges: [e1],
    computed: [
      {
        id: 'dangerHigh',
        label: 'dangerHigh',
        type: 'boolean',
        expr: { '>': [{ var: 'score' }, 10] },
      },
    ],
  });
}

describe('COMPOSE rule stacks (enter[]/exit[]/rules[]) — walked for references + rename', () => {
  it("finds a reference inside a stacked rule's `if` (enter[1].if) and `do` (exit[0].do)", () => {
    const refs = findReferences(composeStackScenario(), 'dangerHigh');
    expect(refs.some((r) => r.kind === 'onEnter' && r.ownerId === 'r1')).toBe(true);
    expect(refs.some((r) => r.kind === 'onExit' && r.ownerId === 'r0')).toBe(true);
  });

  it('finds a reference inside an edge rule stack (rules[0].if)', () => {
    const refs = findReferences(composeStackScenario(), 'dangerHigh');
    expect(
      refs.some((r) => r.kind === 'onChoice' && r.ownerId === 'edge-r0' && r.edgeId === 'e1')
    ).toBe(true);
  });

  it('rename rewrites references inside enter[]/exit[]/rules[] rule stacks', () => {
    const before = composeStackScenario();
    const after = renameStateReferences(before, 'dangerHigh', 'riskHigh');

    expect(findReferences(after, 'dangerHigh')).toEqual([]);
    expect(findReferences(after, 'riskHigh').length).toBe(
      findReferences(before, 'dangerHigh').length
    );

    const nodeLogic = after.nodes[0].data.logic;
    expect(nodeLogic?.enter?.[1].if).toEqual({ var: 'riskHigh' });
    expect(nodeLogic?.exit?.[0].do?.[0]).toMatchObject({ value: { var: 'riskHigh' } });
    expect(after.edges[0].data?.logic?.rules?.[0].if).toEqual({ var: 'riskHigh' });

    // unrelated fields (rule ids, other do entries) are untouched
    expect(nodeLogic?.enter?.[0].id).toBe('r0');
    expect(nodeLogic?.enter?.[0].do?.[0]).toEqual({ type: 'set', var: 'x', value: 1 });
  });

  it('round-trips: rename A→B then B→A restores the original scenario (rule stacks included)', () => {
    const before = composeStackScenario();
    const there = renameStateReferences(before, 'dangerHigh', 'riskHigh');
    const back = renameStateReferences(there, 'riskHigh', 'dangerHigh');
    expect(back).toEqual(before);
  });
});
