/**
 * Paste-adoption store path (dd-2026-07-09 §2/§4) — `adoptFindings` creates the
 * trusted-side homes for referenced-but-missing entities as ONE undoable op.
 *
 * Exercises the REAL store path (build report → adoptFindings → recordOperation
 * → undo/redo → executor): accept-all, per-item, the single-Ctrl+Z reversal of a
 * whole adoption, idempotency, and the input capture wiring.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import type { ScenarioNode } from '@/types/scenario';
import {
  currentScenario,
  newScenario,
  addNode,
  updateNodeData,
  adoptFindings,
} from './scenarioStore';
import { undo, redo } from './historyStore';
import { reconcileScene } from '@/lib/markup/reconcile';

const makeNode = (id: string): ScenarioNode => ({
  id,
  type: 'node',
  position: { x: 0, y: 0 },
  data: { title: id, content: '', outputs: [] },
});

const node = () => get(currentScenario)!.nodes.find((n) => n.id === 'n1')!;
const outputs = () => node().data.outputs ?? [];
const vars = () => get(currentScenario)!.variables ?? [];
const onExit = () => node().data.logic?.onExit ?? [];

/** Seed a scene whose markup references entities that don't exist yet. */
function seed(content: string) {
  addNode(makeNode('n1'));
  updateNodeData('n1', { content });
}
function report(content: string) {
  return reconcileScene(content, node(), get(currentScenario)!);
}
function acceptAll(content: string) {
  const r = report(content);
  adoptFindings('n1', {
    choices: r.danglingChoices,
    inputs: r.danglingInputs,
    vars: r.undeclaredVars,
  });
}

const CONTENT =
  '[Isolate](choice:isolate) [team](input:team) {% if crit %}x{% endif %} {{ score | round }}';

beforeEach(() => newScenario('adopt-test'));

describe('adoptFindings, accept-all', () => {
  it('creates the choice output, input output + capture, and declares the vars', () => {
    seed(CONTENT);
    acceptAll(CONTENT);

    // choice → button output (id + label from the marker), no edge
    const choice = outputs().find((o) => o.id === 'isolate');
    expect(choice).toMatchObject({ id: 'isolate', type: 'button', label: 'Isolate' });
    expect(get(currentScenario)!.edges).toEqual([]); // graph-as-truth: NO stub edge

    // input → input output honoring the marker id + auto-minted capture var
    const input = outputs().find((o) => o.id === 'team');
    expect(input).toMatchObject({ id: 'team', type: 'text', label: 'team' });
    expect(input?.input?.var).toBe('input1');
    expect(onExit()).toEqual([{ type: 'capture', var: 'input1', from: 'eventValue' }]);

    // vars → declared with inferred types + zero initials
    expect(vars().find((v) => v.id === 'crit')).toMatchObject({ type: 'boolean', initial: false });
    expect(vars().find((v) => v.id === 'score')).toMatchObject({ type: 'number', initial: 0 });

    // the markup is never rewritten
    expect(node().data.content).toBe(CONTENT);
  });

  it('reverses the WHOLE adoption with ONE undo, and redo restores it', () => {
    seed(CONTENT);
    acceptAll(CONTENT);
    expect(outputs()).toHaveLength(2);
    expect(vars()).toHaveLength(2);

    undo(); // ONE op reverses every child creation
    expect(outputs()).toEqual([]);
    expect(vars()).toEqual([]);
    expect(onExit()).toEqual([]);

    redo();
    expect(outputs()).toHaveLength(2);
    expect(
      vars()
        .map((v) => v.id)
        .sort()
    ).toEqual(['crit', 'score']);
    expect(onExit()).toHaveLength(1);
  });

  it('leaves a clean scene with no findings (nothing to do)', () => {
    seed('Just prose, no references.');
    const before = structuredClone(get(currentScenario));
    acceptAll('Just prose, no references.');
    expect(get(currentScenario)).toEqual(before); // no-op, no spurious op
  });
});

describe('adoptFindings, per-item', () => {
  it('adopts a single choice without touching the others', () => {
    seed(CONTENT);
    const r = report(CONTENT);
    adoptFindings('n1', { choices: [r.danglingChoices[0]] });
    expect(outputs().map((o) => o.id)).toEqual(['isolate']);
    expect(vars()).toEqual([]); // vars untouched
    undo();
    expect(outputs()).toEqual([]);
  });

  it('adopts a single input with its capture as one undoable unit', () => {
    seed(CONTENT);
    const r = report(CONTENT);
    adoptFindings('n1', { inputs: [r.danglingInputs[0]] });
    expect(outputs().map((o) => o.id)).toEqual(['team']);
    expect(onExit()).toHaveLength(1);
    undo();
    expect(outputs()).toEqual([]);
    expect(onExit()).toEqual([]); // output AND capture reversed together
  });
});

describe('adoptFindings, fail-closed / idempotent', () => {
  it('skips an id that already exists (no duplicate output)', () => {
    seed(CONTENT);
    const r = report(CONTENT);
    adoptFindings('n1', { choices: r.danglingChoices });
    // adopt the same finding again — must not double-create
    adoptFindings('n1', { choices: r.danglingChoices });
    expect(outputs().filter((o) => o.id === 'isolate')).toHaveLength(1);
  });

  it('skips a var name already declared', () => {
    seed('{% if crit %}x{% endif %}');
    const r = report('{% if crit %}x{% endif %}');
    adoptFindings('n1', { vars: r.undeclaredVars });
    adoptFindings('n1', { vars: r.undeclaredVars });
    expect(vars().filter((v) => v.id === 'crit')).toHaveLength(1);
  });

  it('mints distinct capture vars for multiple adopted inputs', () => {
    const c = '[a](input:a) [b](input:b)';
    seed(c);
    const r = report(c);
    adoptFindings('n1', { inputs: r.danglingInputs });
    const captureVars = outputs()
      .filter((o) => o.input)
      .map((o) => o.input!.var)
      .sort();
    expect(captureVars).toEqual(['input1', 'input2']);
  });
});
