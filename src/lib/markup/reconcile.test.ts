/**
 * Paste-adoption reconciler tests (S1) — dd-2026-07-09-paste-adoption-design §5.
 *
 * The pure scan: dangling choice/input markers, undeclared vars + usage-based
 * type inference, report-only unknown constructs, and the trust posture
 * (charset-capped ids, implicit state skipped, hostile input never throws /
 * never adopts junk).
 */
import { describe, it, expect } from 'vitest';
import type { Scenario, ScenarioNode, Output } from '@/types/scenario';
import {
  reconcileScene,
  hasFindings,
  adoptableCount,
  initialForType,
  type SceneReconcileReport,
} from './reconcile';

// ── fixtures ────────────────────────────────────────────────────────────────

function node(id: string, over: Partial<ScenarioNode['data']> = {}): ScenarioNode {
  return {
    id,
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: `Scene ${id}`, content: '', outputs: [], ...over },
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

/** Reconcile a candidate content string against a node with the given outputs. */
function run(
  content: string,
  outputs: Output[] = [],
  scn: Partial<Scenario> = {}
): SceneReconcileReport {
  const n = node('n1', { content, outputs });
  return reconcileScene(content, n, scenario({ nodes: [n], ...scn }));
}

// ── dangling choices ──────────────────────────────────────────────────────

describe('reconcileScene, dangling choices', () => {
  it('flags a choice marker with no matching output, carrying its label', () => {
    const r = run('You could [Slip out back](choice:out-back) now.');
    expect(r.danglingChoices).toEqual([{ id: 'out-back', label: 'Slip out back', count: 1 }]);
  });

  it('does NOT flag a marker whose id already names an output (any type)', () => {
    const r = run('[Go](choice:c1)', [{ id: 'c1', type: 'button', label: 'Go' }]);
    expect(r.danglingChoices).toEqual([]);
  });

  it('first-wins dedups a repeated dangling id, carrying the placement COUNT', () => {
    const r = run('[here](choice:x) and again [there](choice:x)');
    // First label wins; count reflects BOTH placements (S4 dup-marker copy).
    expect(r.danglingChoices).toEqual([{ id: 'x', label: 'here', count: 2 }]);
  });

  it('ignores ordinary markdown links (not choice: markers)', () => {
    const r = run('[docs](https://example.com) and [rel](./page.md)');
    expect(r.danglingChoices).toEqual([]);
  });
});

// ── dangling inputs ────────────────────────────────────────────────────────

describe('reconcileScene, dangling inputs', () => {
  it('flags an input marker with no matching INPUT output', () => {
    const r = run('Enter it: [your name](input:name)');
    expect(r.danglingInputs).toEqual([{ id: 'name', label: 'your name', count: 1 }]);
  });

  it('does NOT flag when a matching INPUT output exists', () => {
    const r = run('[name](input:i1)', [
      { id: 'i1', type: 'text', label: 'Name', input: { var: 'v' } },
    ]);
    expect(r.danglingInputs).toEqual([]);
  });

  it('STILL flags when the id names a non-input (button) output', () => {
    // resolveInput requires an input-kind output; a button by that id is dangling.
    const r = run('[x](input:c1)', [{ id: 'c1', type: 'button', label: 'Go' }]);
    expect(r.danglingInputs).toEqual([{ id: 'c1', label: 'x', count: 1 }]);
  });
});

// ── undeclared vars + type inference ────────────────────────────────────────

describe('reconcileScene, undeclared vars', () => {
  it('flags a bare binding as string (no signal)', () => {
    const r = run('Hello {{ playerName }}');
    expect(r.undeclaredVars).toEqual([{ name: 'playerName', type: 'string' }]);
  });

  it('infers boolean from a conditional use', () => {
    const r = run('{% if dangerHigh %}RUN{% endif %}');
    expect(r.undeclaredVars).toEqual([{ name: 'dangerHigh', type: 'boolean' }]);
  });

  it('infers number from a numeric filter', () => {
    const r = run('Score: {{ score | round }}');
    expect(r.undeclaredVars).toEqual([{ name: 'score', type: 'number' }]);
  });

  it('boolean wins over number when a var is used both ways', () => {
    const r = run('{% if score %}x{% endif %} {{ score | round }}');
    expect(r.undeclaredVars).toEqual([{ name: 'score', type: 'boolean' }]);
  });

  it('handles the Markdoc $ sigil forms', () => {
    const r = run('{% $playerName %} and {% if $dangerHigh %}x{% /if %}');
    const names = r.undeclaredVars.map((v) => `${v.name}:${v.type}`).sort();
    expect(names).toEqual(['dangerHigh:boolean', 'playerName:string']);
  });

  it('does NOT flag an already-declared variable', () => {
    const r = run('{{ score }}', [], {
      variables: [{ id: 'score', label: 'Score', type: 'number' }],
    });
    expect(r.undeclaredVars).toEqual([]);
  });

  it('does NOT flag a declared computed value', () => {
    const r = run('{{ total }}', [], {
      computed: [{ id: 'total', label: 'Total', type: 'number', expr: { var: 'score' } }],
    });
    expect(r.undeclaredVars.find((v) => v.name === 'total')).toBeUndefined();
  });

  it('SKIPS engine-maintained implicit state (reserved _ prefix)', () => {
    const r = run('{% if _visits %}back again{% endif %} {{ _path }}');
    expect(r.undeclaredVars).toEqual([]);
  });

  it('dedups a var referenced many times', () => {
    const r = run('{{ x }} {{ x }} {% if x %}y{% endif %}');
    expect(r.undeclaredVars).toHaveLength(1);
    expect(r.undeclaredVars[0].name).toBe('x');
  });
});

// ── unknown constructs (report-only) ────────────────────────────────────────

describe('reconcileScene, unknown constructs', () => {
  it('flags an unregistered construct tag', () => {
    const r = run('{% infobox %}hi{% /infobox %}');
    expect(r.unknownConstructs).toEqual([{ tag: 'infobox' }]);
  });

  it('does NOT flag registered constructs (callout / card)', () => {
    const r = run('{% callout type="note" %}x{% /callout %} {% card %}y{% /card %}');
    expect(r.unknownConstructs).toEqual([]);
  });

  it('does NOT flag conditional keywords or closers', () => {
    const r = run('{% if x %}a{% else %}b{% endif %} {% unless y %}c{% endunless %}');
    expect(r.unknownConstructs).toEqual([]);
  });

  it('does NOT flag interpolations or annotations', () => {
    const r = run('{% $x %} {% #anchor .lead %}');
    expect(r.unknownConstructs).toEqual([]);
  });

  it('dedups a repeated unknown tag', () => {
    const r = run('{% infobox %}a{% /infobox %} {% infobox %}b{% /infobox %}');
    expect(r.unknownConstructs).toEqual([{ tag: 'infobox' }]);
  });
});

// ── trust / hostile input ───────────────────────────────────────────────────

describe('reconcileScene, trust posture (fail closed, never throws)', () => {
  it('never adopts a bad-charset choice id (over-long / illegal chars)', () => {
    const tooLong = 'a'.repeat(65);
    const r = run(`[a](choice:has space) [b](choice:${tooLong}) [c](choice:ok_1)`);
    expect(r.danglingChoices).toEqual([{ id: 'ok_1', label: 'c', count: 1 }]);
  });

  it('never adopts a malformed var token', () => {
    const r = run('{{ 1bad }} {{ has space }} {{ good }}');
    expect(r.undeclaredVars).toEqual([{ name: 'good', type: 'string' }]);
  });

  it('returns an empty report on undefined content / node / scenario', () => {
    const empty: SceneReconcileReport = {
      danglingChoices: [],
      danglingInputs: [],
      undeclaredVars: [],
      unknownConstructs: [],
      malformedTags: [],
    };
    expect(reconcileScene(undefined, node('n1'), scenario())).toEqual(empty);
    expect(reconcileScene('x', undefined, scenario())).toEqual(empty);
    expect(reconcileScene('x', node('n1'), undefined)).toEqual(empty);
  });

  it('fails closed (empty report) on a pathologically huge doc', () => {
    const huge = '{{ x }}'.repeat(40_000); // > 200KB
    const r = run(huge);
    expect(hasFindings(r)).toBe(false);
  });

  it('does not throw on half-typed markup', () => {
    for (const junk of [
      '[unclosed(choice:x',
      '{% if %}',
      '{{ }}',
      '{% ',
      '[x](choice:)',
      '{{ x | ',
      '{% callout',
    ]) {
      expect(() => run(junk)).not.toThrow();
    }
  });

  it('scans a realistic AI-pasted scene end-to-end', () => {
    const content = [
      '# The Breach',
      'Alert level {{ severity | round }}.',
      '{% if isCritical %}Escalate now.{% endif %}',
      'You could [Isolate the host](choice:isolate) or [Wait](choice:wait).',
      'First, [tell us your team](input:team).',
      '{% infobox %}side note{% /infobox %}',
    ].join('\n');
    const r = run(content);
    expect(r.danglingChoices.map((c) => c.id).sort()).toEqual(['isolate', 'wait']);
    expect(r.danglingInputs).toEqual([{ id: 'team', label: 'tell us your team', count: 1 }]);
    expect(r.undeclaredVars.sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { name: 'isCritical', type: 'boolean' },
      { name: 'severity', type: 'number' },
    ]);
    expect(r.unknownConstructs).toEqual([{ tag: 'infobox' }]);
    expect(adoptableCount(r)).toBe(5);
    expect(hasFindings(r)).toBe(true);
  });
});

describe('initialForType', () => {
  it('maps each var type to its zero value', () => {
    expect(initialForType('number')).toBe(0);
    expect(initialForType('boolean')).toBe(false);
    expect(initialForType('string')).toBe('');
    expect(initialForType('enum')).toBe('');
    expect(initialForType('list')).toEqual([]);
  });
});

describe('malformed Markdoc tags (author warning for the withheld Scene)', () => {
  const sc = () => scenario({ variables: [] } as Partial<Scenario>);
  const withNode = (content: string) => node('n1', { content });

  it('names the bad tag, its offsets, and its line on the Markdoc engine', () => {
    const content = 'Intro\n\n{% if $a and $b %}Secret{% endif %}';
    const r = reconcileScene(content, withNode(content), sc(), 'markdoc');
    expect(r.malformedTags.length).toBeGreaterThan(0);
    const [t] = r.malformedTags;
    expect(t.token).toBe('{% if $a and $b %}');
    expect(t.line).toBe(3);
    expect(content.slice(t.from, t.to)).toBe(t.token);
    expect(hasFindings(r)).toBe(true);
    expect(adoptableCount(r)).toBe(adoptableCount({ ...r, malformedTags: [] }));
  });

  it('flags a hidden character in the opener', () => {
    const content = '{% i\u200Bf $off %}Secret{% endif %}';
    const r = reconcileScene(content, withNode(content), sc(), 'markdoc');
    expect(r.malformedTags.length).toBeGreaterThan(0);
    expect(r.malformedTags[0].line).toBe(1);
  });

  it('reports nothing for a well-formed Markdoc Scene or a code span', () => {
    for (const content of [
      '{% if $flag %}ok{% endif %}',
      'Use `{% if $a and $b %}` in docs.',
      '```\n{% If x %}\n```',
    ]) {
      expect(reconcileScene(content, withNode(content), sc(), 'markdoc').malformedTags).toEqual([]);
    }
  });

  it('flags a blank-looking character splitting the opener (review finding)', () => {
    for (const ch of [' ', '⠀', '　', ' ']) {
      const content = `{${ch}% if off %}Secret{${ch}% /if %}`;
      const r = reconcileScene(content, withNode(content), sc(), 'markdoc');
      expect(r.malformedTags.length, JSON.stringify(ch)).toBeGreaterThan(0);
      expect(r.malformedTags[0].from).toBe(0);
    }
  });

  it('a Slides Scene warns with the text-surface rule, and spares code', () => {
    const content = '# Syntax\n\nUse `{% if $a %}` to gate.\n\n---\n\n{% if $off %}Secret{% /if %}';
    const slides = node('n1', { content, sceneMode: 'slides' });
    const r = reconcileScene(content, slides, sc(), 'markdoc');
    expect(r.malformedTags.map((t) => t.token)).toEqual(['{% if $off %}']);
    expect(r.malformedTags.every((t) => t.line === 7)).toBe(true);
    const codeOnly = '# Syntax\n\nUse `{% if $a %}` to gate.';
    const codeSlides = node('n1', { content: codeOnly, sceneMode: 'slides' });
    expect(reconcileScene(codeOnly, codeSlides, sc(), 'markdoc').malformedTags).toEqual([]);
    // The same well-formed conditional in a prose Scene runs, so no warning.
    expect(reconcileScene(content, withNode(content), sc(), 'markdoc').malformedTags).toEqual([]);
  });

  it('is Markdoc-only: other engines (and no engine) never run the scan', () => {
    const content = '{% if $a and $b %}Secret{% endif %}';
    expect(reconcileScene(content, withNode(content), sc()).malformedTags).toEqual([]);
    expect(reconcileScene(content, withNode(content), sc(), 'legacy').malformedTags).toEqual([]);
    expect(reconcileScene(content, withNode(content), sc(), 'remark').malformedTags).toEqual([]);
  });
});
