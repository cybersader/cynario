/**
 * M4 render tests — the Explorer ABSORBS VariablesPanel (one state-editing
 * model). The Variables tab now owns full variable editing, in the R1.5
 * design vocabulary (LogicPicker — never a bare <select>; expand-in-place
 * editing consistent with the computed entries):
 *   • create — the "+ New variable" row beside the computed one, expanding the
 *     new entry for editing right away,
 *   • edit — type via LogicPicker (type-aware initial reset), initial via
 *     FormulaField (number — a formula fits), the boolean switch, the enum
 *     options editor (SceneSource's inline add/rename/remove/reorder pattern),
 *   • rename — through the store's reference-rewriting path, with the
 *     "updates N references" notice while the draft differs,
 *   • delete — two-step, warning on live references like computed.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync, tick } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario, selectedNodeId } from '@/stores/scenarioStore';
import { revealStateEntry } from '@/stores/lensNavStore';
import type { Scenario, ScenarioNode, ScenarioEdge } from '@/types/scenario';
import AiryExplorer from './AiryExplorer.svelte';

// ── fixtures ────────────────────────────────────────────────────────────────

function node(id: string, over: Partial<ScenarioNode['data']> = {}): ScenarioNode {
  return {
    id,
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: `Scene ${id}`, content: 'Hello', ...over },
  };
}

/** `score` is referenced from markup AND an edge guard (2 references). */
function referencedScenario(): Scenario {
  const n1 = node('n1', {
    content: 'You have {{ score }} points.',
    outputs: [{ id: 'c1', type: 'button', label: 'Go' }],
  });
  const n2 = node('n2');
  const e1: ScenarioEdge = {
    id: 'e1',
    source: 'n1',
    sourceHandle: 'c1',
    target: 'n2',
    data: { logic: { guard: { '>': [{ var: 'score' }, 10] } } },
  };
  return {
    id: 'scn-test',
    version: '2',
    meta: { title: 'Test', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes: [n1, n2],
    edges: [e1],
    variables: [
      { id: 'score', label: 'Score', type: 'number', initial: 0 },
      { id: 'hp', label: 'HP', type: 'number', initial: 10 },
    ],
  };
}

// ── mount helpers ───────────────────────────────────────────────────────────

type Mounted = { target: HTMLElement; cleanup: () => void };
let mounted: Mounted | null = null;

function mountExplorer(props: Record<string, unknown> = {}): Mounted {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const comp = mount(AiryExplorer as never, {
    target,
    props: { onSelectNode: () => {}, ...props },
  });
  mounted = {
    target,
    cleanup: () => {
      unmount(comp);
      target.remove();
    },
  };
  flushSync();
  return mounted;
}

afterEach(() => {
  mounted?.cleanup();
  mounted = null;
  currentScenario.set(null);
  selectedNodeId.set(null);
});

function btnWith(root: HTMLElement, text: string): HTMLButtonElement | null {
  return (
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      (b.textContent ?? '').includes(text)
    ) ?? null
  );
}

function openVariablesTab(target: HTMLElement) {
  const tab = [...target.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find((b) =>
    (b.textContent ?? '').includes('Variables')
  )!;
  expect(tab).toBeTruthy();
  tab.click();
  flushSync();
}

function expandEntry(target: HTMLElement, label: string) {
  btnWith(target, label)!.click();
  flushSync();
}

const nameField = (target: HTMLElement) =>
  target.querySelector<HTMLInputElement>('input[aria-label="Variable name"]');

function setInput(el: HTMLInputElement, value: string, events: string[] = ['input', 'change']) {
  el.value = value;
  for (const ev of events) el.dispatchEvent(new Event(ev, { bubbles: true }));
  flushSync();
}

/** Pick an option from the PORTALED LogicPicker (by trigger aria-label). */
function pickOption(target: HTMLElement, triggerLabel: string, optionText: string) {
  const trigger = target.querySelector<HTMLButtonElement>(`button[aria-label="${triggerLabel}"]`)!;
  expect(trigger).toBeTruthy();
  trigger.click();
  flushSync();
  const listbox = document.querySelector<HTMLElement>('body > [role="listbox"]')!;
  expect(listbox).toBeTruthy();
  const option = [...listbox.querySelectorAll<HTMLElement>('[role="option"]')].find((o) =>
    (o.textContent ?? '').includes(optionText)
  )!;
  expect(option).toBeTruthy();
  option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  flushSync();
}

const vars = () => get(currentScenario)?.variables ?? [];

// ── create ──────────────────────────────────────────────────────────────────

describe('M4 — "+ New variable" creates and opens the in-place editor', () => {
  it('adds a variable to the store and expands it for editing', () => {
    currentScenario.set(referencedScenario());
    const { target } = mountExplorer();
    openVariablesTab(target);

    expect(vars().length).toBe(2);
    btnWith(target, 'New variable')!.click();
    flushSync();

    expect(vars().length).toBe(3);
    const created = vars()[2];
    expect(created.type).toBe('number'); // the store default
    // the new entry is expanded with the in-place editor open
    const name = nameField(target);
    expect(name).toBeTruthy();
    expect(name!.value).toBe(created.id);
    expect(target.textContent).toContain('Starts as');
  });

  it('the create row sits beside the computed one', () => {
    currentScenario.set(referencedScenario());
    const { target } = mountExplorer({ onEditComputed: () => {} });
    openVariablesTab(target);
    expect(btnWith(target, 'New variable')).toBeTruthy();
    expect(btnWith(target, 'New computed variable')).toBeTruthy();
  });
});

// ── edit (type / initial) — designed vocabulary, no bare selects ─────────────

describe('M4 — in-place editing (LogicPicker type, type-aware initial)', () => {
  it('never renders a bare <select> anywhere in the Variables tab', () => {
    currentScenario.set(referencedScenario());
    const { target } = mountExplorer();
    openVariablesTab(target);
    expandEntry(target, 'HP');
    expect(target.querySelector('select')).toBeNull();
    expect(document.querySelector('select')).toBeNull();
  });

  it('the type badge carries a plain-language hover-tip (title)', () => {
    currentScenario.set(referencedScenario());
    const { target } = mountExplorer();
    openVariablesTab(target);
    const badge = [...target.querySelectorAll<HTMLElement>('span.uppercase')].find(
      (s) => (s.textContent ?? '').trim() === 'number'
    )!;
    expect(badge).toBeTruthy();
    expect(badge.title).toContain('number');
  });

  it('type changes via LogicPicker and resets the initial per type', () => {
    currentScenario.set(referencedScenario());
    const { target } = mountExplorer();
    openVariablesTab(target);
    expandEntry(target, 'HP');

    pickOption(target, 'Variable type', 'on / off');
    let hp = vars().find((v) => v.id === 'hp')!;
    expect(hp.type).toBe('boolean');
    expect(hp.initial).toBe(false);

    // the boolean initial is the designed switch — flip it on
    const sw = target.querySelector<HTMLButtonElement>(
      '[role="switch"][aria-label="Initial value"]'
    )!;
    expect(sw).toBeTruthy();
    sw.click();
    flushSync();
    hp = vars().find((v) => v.id === 'hp')!;
    expect(hp.initial).toBe(true);
  });

  it('a number initial goes through FormulaField — a formula fits', () => {
    currentScenario.set(referencedScenario());
    const { target } = mountExplorer();
    openVariablesTab(target);
    expandEntry(target, 'HP');

    const field = target.querySelector<HTMLInputElement>('input[aria-label="Initial value"]')!;
    expect(field).toBeTruthy();
    setInput(field, 'score + 5', ['input']); // FormulaField commits on input
    const hp = vars().find((v) => v.id === 'hp')!;
    expect(hp.initial).toEqual({ '+': [{ var: 'score' }, 5] });
  });

  it('enum gets the inline options editor + an initial picked from the options', () => {
    currentScenario.set(referencedScenario());
    const { target } = mountExplorer();
    openVariablesTab(target);
    expandEntry(target, 'HP');

    pickOption(target, 'Variable type', 'one of a list');
    let hp = vars().find((v) => v.id === 'hp')!;
    expect(hp.type).toBe('enum');

    // add an option, name it — the empty initial follows the rename
    const addOption = () =>
      [...target.querySelectorAll<HTMLButtonElement>('button')].find(
        (b) => (b.textContent ?? '').trim() === 'option'
      )!;
    addOption().click();
    flushSync();
    const opt = target.querySelector<HTMLInputElement>('input[aria-label="Option 1"]')!;
    expect(opt).toBeTruthy();
    setInput(opt, 'Low', ['change']);
    hp = vars().find((v) => v.id === 'hp')!;
    expect(hp.enumValues).toEqual(['Low']);
    expect(hp.initial).toBe('Low');

    // a second option is pickable as the initial via the designed picker
    addOption().click();
    flushSync();
    setInput(target.querySelector<HTMLInputElement>('input[aria-label="Option 2"]')!, 'High', [
      'change',
    ]);
    pickOption(target, 'Initial value', 'High');
    hp = vars().find((v) => v.id === 'hp')!;
    expect(hp.enumValues).toEqual(['Low', 'High']);
    expect(hp.initial).toBe('High');
  });
});

// ── rename — the reference-rewriting store path ──────────────────────────────

describe('M4 — rename rewrites references (with the notice)', () => {
  it('shows "updates N references" while the draft differs, then rewrites on commit', () => {
    currentScenario.set(referencedScenario());
    const { target } = mountExplorer();
    openVariablesTab(target);
    expandEntry(target, 'Score');

    const name = nameField(target)!;
    setInput(name, 'points', ['input']); // draft only — the notice appears
    expect(target.textContent).toContain('Renaming updates 2 references');
    expect(vars().some((v) => v.id === 'score')).toBe(true); // not committed yet

    name.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();

    const s = get(currentScenario)!;
    expect(s.variables!.some((v) => v.id === 'points')).toBe(true);
    expect(s.variables!.some((v) => v.id === 'score')).toBe(false);
    // references rewritten: markup token + the edge-guard AST
    expect(s.nodes[0].data.content).toContain('{{ points }}');
    expect(JSON.stringify(s.edges[0].data?.logic?.guard)).toContain('"points"');
  });

  it('fails closed on a taken name (error shown, nothing rewritten)', () => {
    currentScenario.set(referencedScenario());
    const { target } = mountExplorer();
    openVariablesTab(target);
    expandEntry(target, 'Score');

    const name = nameField(target)!;
    setInput(name, 'hp'); // input + change — taken by the other variable
    expect(target.textContent).toContain('That name is already taken.');
    expect(vars().some((v) => v.id === 'score')).toBe(true);
    expect(vars().filter((v) => v.id === 'hp').length).toBe(1);
  });
});

// ── delete — two-step, reference warning ─────────────────────────────────────

describe('M4 — two-step delete', () => {
  it('warns about live references first, deletes on the second click', () => {
    currentScenario.set(referencedScenario());
    const { target } = mountExplorer();
    openVariablesTab(target);
    expandEntry(target, 'Score');

    const del = btnWith(target, 'Delete variable')!;
    expect(del).toBeTruthy();
    del.click();
    flushSync();
    expect(vars().some((v) => v.id === 'score')).toBe(true); // still there
    expect(target.textContent).toContain('Really delete? 2 references will stop matching.');

    btnWith(target, 'Really delete?')!.click();
    flushSync();
    expect(vars().some((v) => v.id === 'score')).toBe(false);
  });

  it('an unreferenced variable gets the bare confirm (no reference warning)', () => {
    currentScenario.set(referencedScenario());
    const { target } = mountExplorer();
    openVariablesTab(target);
    expandEntry(target, 'HP');

    btnWith(target, 'Delete variable')!.click();
    flushSync();
    expect(target.textContent).toContain('Really delete?');
    expect(target.textContent).not.toContain('will stop matching');
    btnWith(target, 'Really delete?')!.click();
    flushSync();
    expect(vars().some((v) => v.id === 'hp')).toBe(false);
  });
});

// ── R4 hybrid — the `revealStateEntry` deep-link reaction ────────────────────

describe('R4 hybrid — revealStateEntry (Lens → Explorer deep-link)', () => {
  it('switches to Variables and opens the in-place editor for a real variable id', async () => {
    currentScenario.set(referencedScenario());
    const { target } = mountExplorer();
    // starts on the default 'scenes' tab
    expect(target.querySelector('input[aria-label="Variable name"]')).toBeNull();

    revealStateEntry('hp');
    flushSync();
    await tick();
    flushSync();

    expect(target.querySelector('button[role="tab"][aria-selected="true"]')?.textContent).toContain(
      'Variables'
    );
    const name = nameField(target);
    expect(name).toBeTruthy();
    expect(name!.value).toBe('hp');
  });

  it('a repeat reveal on the SAME id still reopens it after a different selection', async () => {
    currentScenario.set(referencedScenario());
    const { target } = mountExplorer();
    openVariablesTab(target);

    revealStateEntry('hp');
    flushSync();
    await tick();
    flushSync();
    expect(nameField(target)!.value).toBe('hp');

    // collapse it, select something else, then re-reveal the same id
    btnWith(target, 'HP')!.click();
    flushSync();
    expect(nameField(target)).toBeNull();

    revealStateEntry('hp');
    flushSync();
    await tick();
    flushSync();
    expect(nameField(target)!.value).toBe('hp');
  });

  it('ignores a reveal request for an id that is not a real variable (e.g. a computed name)', async () => {
    currentScenario.set(referencedScenario());
    const { target } = mountExplorer();
    openVariablesTab(target);

    revealStateEntry('not_a_real_variable');
    flushSync();
    await tick();
    flushSync();

    expect(nameField(target)).toBeNull();
  });
});

// ── single-other-Scene usage hint ────────────────────────────────────────────

describe('Explorer — single-other-Scene usage hint', () => {
  function usageScenario(computed = false): Scenario {
    const scenario = referencedScenario();
    scenario.nodes = [
      node('n1', {
        content: '{{ single }} {{ single }} {{ shared }} {{ many }}',
      }),
      node('n2'),
      node('n3', { content: '{{ shared }} {{ many }}' }),
      node('n4', { content: '{{ many }}' }),
    ];
    scenario.edges = [];
    const ids = ['unused', 'single', 'shared', 'many'];
    scenario.variables = computed
      ? []
      : ids.map((id) => ({ id, label: id, type: 'number', initial: 0 }));
    scenario.computed = computed
      ? ids.map((id) => ({ id, label: id, type: 'number', expr: 1 }))
      : [];
    return scenario;
  }

  const row = (target: HTMLElement, id: string) =>
    target.querySelector<HTMLButtonElement>(`[data-var-row="${id}"]`)!;
  const hint = (target: HTMLElement, id: string) =>
    [...row(target, id).querySelectorAll<HTMLSpanElement>('span')].find((span) =>
      span.textContent?.trim().startsWith('used in:')
    );

  for (const computed of [false, true]) {
    for (const selection of ['n2', null]) {
      it(`hints only single-Scene ${computed ? 'computed entries' : 'variables'} ${selection ? 'with another Scene selected' : 'without a selected Scene'}`, () => {
        currentScenario.set(usageScenario(computed));
        selectedNodeId.set(selection);
        const { target } = mountExplorer({ tab: 'variables' });

        expect(hint(target, 'single')?.textContent?.trim()).toBe('used in: Scene n1');
        expect(hint(target, 'unused')).toBeUndefined();
        expect(hint(target, 'shared')).toBeUndefined();
        expect(hint(target, 'many')).toBeUndefined();
        // Multiple references within one Scene still count as single-Scene usage.
        expect(row(target, 'single').textContent).toContain('2×');
        expect(target.textContent).toContain('This scenario');
        expect(target.textContent).not.toContain('Only used here');
        expect(
          [...target.querySelectorAll('[data-var-row]')].map((el) =>
            el.getAttribute('data-var-row')
          )
        ).toEqual(['unused', 'single', 'shared', 'many']);
      });
    }
  }

  it('keeps the selected-Scene entry under Only used here without a hint', () => {
    currentScenario.set(usageScenario());
    selectedNodeId.set('n1');
    const { target } = mountExplorer({ tab: 'variables' });

    expect(hint(target, 'single')).toBeUndefined();
    expect(row(target, 'single').previousElementSibling?.textContent?.trim()).toBe(
      'Only used here'
    );
    expect(row(target, 'unused').previousElementSibling?.textContent?.trim()).toBe('This scenario');
  });

  it('updates the hint as selection and Scene usage change', () => {
    const scenario = usageScenario();
    currentScenario.set(scenario);
    selectedNodeId.set('n1');
    const { target } = mountExplorer({ tab: 'variables' });
    expect(hint(target, 'single')).toBeUndefined();

    selectedNodeId.set(null);
    flushSync();
    expect(hint(target, 'single')?.textContent?.trim()).toBe('used in: Scene n1');

    currentScenario.set({
      ...scenario,
      nodes: scenario.nodes.map((n) =>
        n.id === 'n2' ? node('n2', { content: '{{ single }}' }) : n
      ),
    });
    flushSync();
    expect(hint(target, 'single')).toBeUndefined();
  });

  it('truncates long Scene titles visually while preserving the full title on hover', () => {
    const scenario = usageScenario();
    const title = 'An incident-response briefing with a deliberately long Scene title';
    scenario.nodes[0].data.title = title;
    currentScenario.set(scenario);
    const { target } = mountExplorer({ tab: 'variables' });

    const sceneHint = hint(target, 'single');
    expect(sceneHint?.textContent?.trim()).toBe(`used in: ${title}`);
    expect(sceneHint?.title).toBe(title);
    expect(sceneHint?.className).toContain('truncate');
    expect(sceneHint?.className).toContain('max-w-');
    expect(sceneHint?.className).toContain('text-[10px]');
    expect(sceneHint?.className).toContain('text-fg-faint');
  });
});

// ── narrow-rail containment ──────────────────────────────────────────────────
describe('Explorer narrow-rail containment', () => {
  it('lets tabs truncate with ellipses and keeps the search well inside the rail', () => {
    currentScenario.set(referencedScenario());
    const { target } = mountExplorer();

    const explorer = target.firstElementChild as HTMLElement;
    expect(explorer.className).toContain('min-w-0');
    expect(explorer.className).toContain('overflow-hidden');

    const tablist = target.querySelector<HTMLElement>('[role="tablist"]');
    expect(tablist?.className).toContain('min-w-0');
    expect(tablist?.className).toContain('overflow-hidden');
    for (const tab of target.querySelectorAll<HTMLButtonElement>('button[role="tab"]')) {
      expect(tab.className).toContain('min-w-0');
      expect(tab.querySelector<HTMLElement>('span')?.className).toContain('truncate');
    }

    const search = target.querySelector<HTMLInputElement>(
      'input[aria-label="Filter the Explorer"]'
    );
    expect(search?.className).toContain('min-w-0');
    expect(search?.parentElement?.className).toContain('min-w-0');
    expect(search?.parentElement?.className).toContain('overflow-hidden');
    expect(search?.parentElement?.parentElement?.className).toContain('min-w-0');
  });
});

// ── clickable "Explorer" title → host collapse toggle ────────────────────────
describe('Explorer title — click to toggle the rail collapse', () => {
  const titleBtn = (root: HTMLElement) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => (b.textContent ?? '').trim() === 'Explorer'
    ) ?? null;

  it('renders the title as a real button that fires onToggleCollapse when a handler is supplied', () => {
    currentScenario.set(referencedScenario());
    let toggles = 0;
    const { target } = mountExplorer({ onToggleCollapse: () => (toggles += 1) });

    const btn = titleBtn(target);
    expect(btn).toBeTruthy();
    expect(btn!.getAttribute('type')).toBe('button');
    // expanded (collapsed=false default) ⇒ aria-expanded true + "Collapse" label
    expect(btn!.getAttribute('aria-expanded')).toBe('true');
    expect(btn!.getAttribute('aria-label')).toBe('Collapse the Explorer');

    btn!.click();
    flushSync();
    expect(toggles).toBe(1);
  });

  it('reflects the collapsed state in aria (expand affordance) so there is no dead-end', () => {
    currentScenario.set(referencedScenario());
    const { target } = mountExplorer({ collapsed: true, onToggleCollapse: () => {} });

    const btn = titleBtn(target);
    expect(btn).toBeTruthy();
    expect(btn!.getAttribute('aria-expanded')).toBe('false');
    expect(btn!.getAttribute('aria-label')).toBe('Expand the Explorer');
  });

  it('stays a plain non-interactive label when no toggle handler is supplied', () => {
    currentScenario.set(referencedScenario());
    const { target } = mountExplorer();
    expect(titleBtn(target)).toBeNull();
  });
});
