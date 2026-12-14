/**
 * B3 render tests — uniform WHEN/IF/DO for the Scene lifecycle rules.
 *
 *   • Declutter: a lifecycle rule renders only once it EXISTS (actions or an
 *     IF guard); a Scene with none shows the "+ add trigger" ghosts instead.
 *   • "+ add trigger" adds the missing rule (arrive/leave) in place — logic is
 *     addable without hunting.
 *   • The IF row is bare when absent; the "+ If" ghost opens the SAME
 *     ConditionBuilder vocabulary the choice rules use (computed included).
 *   • Mode-agnostic: the same affordances render through InspectPreview in
 *     CUSTOM mode (the logic block requirement — no per-mode translation).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario } from '@/stores/scenarioStore';
import { updateSetting } from '@/stores/settingsStore';
import { undo, clearHistory } from '@/stores/historyStore';
import type { Scenario, ScenarioNode } from '@/types/scenario';
import PerspectivePanel from './PerspectivePanel.svelte';
import InspectPreview from './InspectPreview.svelte';

// ── fixtures ────────────────────────────────────────────────────────────────

function baseScenario(nodes: ScenarioNode[]): Scenario {
  return {
    id: 'scn-b3',
    version: '2',
    meta: { title: 'B3', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes,
    edges: [],
    variables: [
      { id: 'score', label: 'Score', type: 'number', initial: 0 },
      { id: 'armed', label: 'Armed', type: 'boolean', initial: false },
    ],
    computed: [
      { id: 'high', label: 'High score', type: 'boolean', expr: { '>': [{ var: 'score' }, 10] } },
    ],
  };
}

function node(data: Partial<ScenarioNode['data']> = {}): ScenarioNode {
  return {
    id: 'n1',
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: 'Scene', content: 'Body', ...data },
  };
}

let cleanup: (() => void) | null = null;

function mountComp(Comp: unknown, props: Record<string, unknown>): HTMLElement {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const comp = mount(Comp as never, { target, props });
  cleanup = () => {
    unmount(comp);
    target.remove();
  };
  flushSync();
  return target;
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  currentScenario.set(null);
  updateSetting('markupParser', 'legacy'); // reset the engine between tests
});

const addTriggerGhosts = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLButtonElement>('button[aria-label^="Add trigger"]'),
];
const ifGhosts = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLButtonElement>('button[aria-label^="Add condition"]'),
];

// ── PerspectivePanel — the scene-rules surface itself ────────────────────────

describe('scene rules — declutter + "+ add trigger"', () => {
  it('a Scene with no lifecycle logic shows only the two add-trigger ghosts', () => {
    const n = node();
    currentScenario.set(baseScenario([n]));
    const target = mountComp(PerspectivePanel, { node: n, selection: { kind: 'scene' } });

    const ghosts = addTriggerGhosts(target);
    expect(ghosts.map((g) => g.getAttribute('aria-label'))).toEqual([
      'Add trigger, when you arrive',
      'Add trigger, when you leave',
    ]);
    // no rule card is rendered yet (no WHEN/DO rows) — bare by default
    expect(target.textContent).not.toContain('WHEN');
    expect(target.textContent).not.toContain('DO');
    expect(ghosts[0].textContent).toContain('when you arrive'); // the ghost itself carries it
    expect(target.textContent).toContain('Scene rules'); // the section is findable
  });

  it('clicking "+ add trigger" reveals the WHEN/DO card with a bare "+ If" ghost', () => {
    const n = node();
    currentScenario.set(baseScenario([n]));
    const target = mountComp(PerspectivePanel, { node: n, selection: { kind: 'scene' } });

    addTriggerGhosts(target)[0].click(); // + when you arrive
    flushSync();

    // the arrive card is up: WHEN + DO, IF bare (ghost only)
    expect(target.textContent).toContain('WHEN');
    expect(target.textContent).toContain('you arrive');
    expect(target.textContent).toContain('DO');
    expect(target.textContent).not.toContain('IF'); // bare when absent
    expect(ifGhosts(target).length).toBe(1);

    // the other trigger is still offered
    const remaining = addTriggerGhosts(target);
    expect(remaining.length).toBe(1);
    expect(remaining[0].getAttribute('aria-label')).toBe('Add trigger, when you leave');
  });

  it('the "+ If" ghost opens the ConditionBuilder IF row (choice-rule vocabulary)', () => {
    const n = node();
    currentScenario.set(baseScenario([n]));
    const target = mountComp(PerspectivePanel, { node: n, selection: { kind: 'scene' } });

    addTriggerGhosts(target)[0].click();
    flushSync();
    ifGhosts(target)[0].click();
    flushSync();

    expect(target.textContent).toContain('IF');
    expect(ifGhosts(target).length).toBe(0); // the ghost collapsed into the row
    // the SAME ConditionBuilder the choice rules use — its add-clause footer
    const addCondition = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => (b.textContent ?? '').trim() === 'Condition'
    );
    expect(addCondition).toBeTruthy();
  });

  it('an existing enterIf guard renders its IF row without any clicking, and only the missing trigger is offered', () => {
    const n = node({
      logic: {
        enterIf: { '>': [{ var: 'score' }, 5] },
        onEnter: [{ type: 'inc', var: 'score', value: 1 }],
      },
    });
    currentScenario.set(baseScenario([n]));
    const target = mountComp(PerspectivePanel, { node: n, selection: { kind: 'scene' } });

    expect(target.textContent).toContain('you arrive');
    expect(target.textContent).toContain('IF');
    // the guard round-tripped into the visual builder: score picker rendered
    expect(target.textContent).toContain('score');
    // arrive already exists → only "when you leave" is addable
    const ghosts = addTriggerGhosts(target);
    expect(ghosts.length).toBe(1);
    expect(ghosts[0].getAttribute('aria-label')).toBe('Add trigger, when you leave');
  });
});

// ── Choice rules PERSIST — the regression that used to be a silent no-op ─────
// Editing a choice's routing guard / effect rules went through addEdge, which
// dedups on source+target+handle → every edit was dropped on the floor. These
// tests pin the fixed path: the edit must LAND in the store (via updateEdge /
// edge:update) and undo must restore the previous edge data.
//
// COMPOSE (Phase 4b): the routing guard ("TAKE THIS IF") is its own row, above
// and separate from a STACK of effect rules (`edge.data.logic.rules[]` —
// supersedes the legacy single `onChoice`). Both are collapsed behind a ghost
// until opened — "+ condition" for the routing guard, "+ If" per effect rule.

function choiceScenario(): { scenario: Scenario; n: ScenarioNode } {
  const n: ScenarioNode = {
    id: 'n1',
    type: 'node',
    position: { x: 0, y: 0 },
    data: {
      title: 'Scene',
      content: 'Body',
      outputs: [{ id: 'o1', type: 'button', label: 'Go north', order: 0 }],
    },
  };
  const n2: ScenarioNode = {
    id: 'n2',
    type: 'node',
    position: { x: 300, y: 0 },
    data: { title: 'North', content: '' },
  };
  const scenario = baseScenario([n, n2]);
  scenario.edges = [{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'o1' }];
  return { scenario, n };
}

const edgeInStore = () => get(currentScenario)?.edges.find((e) => e.id === 'e1');
const buttonByText = (root: HTMLElement, text: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => (b.textContent ?? '').trim() === text
  );
const buttonsByText = (root: HTMLElement, text: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].filter(
    (b) => (b.textContent ?? '').trim() === text
  );
// The routing-guard ghost ("+ condition") — DISTINCT from an effect rule's
// "+ If" ghost (aria-label starts "Add condition …", see `ifGhosts` above) so
// the two never conflate in a selector.
const routingGuardGhost = (root: HTMLElement) =>
  root.querySelector<HTMLButtonElement>('button[aria-label^="Add routing condition"]');
const addEffectRuleBtn = (root: HTMLElement) =>
  root.querySelector<HTMLButtonElement>('button[aria-label^="Add rule: you click"]');
const removeEffectRuleButtons = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLButtonElement>('button[aria-label^="Remove rule"]'),
];
const effectIfGhosts = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLButtonElement>('button[aria-label^="Add condition: you click"]'),
];

describe('choice rules — guard/effect edits land in the store (and undo)', () => {
  it('adding a routing condition persists guard on the choice edge; undo removes it', () => {
    const { scenario, n } = choiceScenario();
    currentScenario.set(scenario);
    clearHistory();
    const target = mountComp(PerspectivePanel, {
      node: n,
      selection: { kind: 'choice', outputId: 'o1' },
    });

    expect(edgeInStore()?.data?.logic?.guard).toBeUndefined();

    // "+ Condition" opens the routing-guard row's ConditionBuilder, which now
    // seeds its first clause so the click does what the label says (owner call
    // 2026-08-16). One action, one guard, one undo — it used to take a second
    // click on a "Condition" footer button.
    routingGuardGhost(target)!.click();
    flushSync();
    flushSync();

    expect(edgeInStore()?.data?.logic?.guard).toBeDefined();

    // still ONE edge — the fix must update in place, never add/duplicate
    expect(get(currentScenario)?.edges.length).toBe(1);

    expect(undo()).toBe(true);
    expect(edgeInStore()?.data?.logic?.guard).toBeUndefined();
    expect(get(currentScenario)?.edges.length).toBe(1);
  });

  it('filling the first effect rule persists edge.data.logic.rules (new home for DO); undo removes it', () => {
    const { scenario, n } = choiceScenario();
    currentScenario.set(scenario);
    clearHistory();
    const target = mountComp(PerspectivePanel, {
      node: n,
      selection: { kind: 'choice', outputId: 'o1' },
    });

    expect(edgeInStore()?.data?.logic?.rules).toBeUndefined();

    // a fresh connected choice has 0 rules by default (declutter, mirrors the
    // Scene stack) — "+ Add rule" reveals the first empty rule card, then its
    // ActionsEditor's "+ Effect" fills it in.
    addEffectRuleBtn(target)!.click();
    flushSync();
    buttonByText(target, 'Effect')!.click();
    flushSync();

    const rules = edgeInStore()?.data?.logic?.rules;
    expect(rules?.length).toBe(1);
    expect(rules?.[0]?.do?.length).toBe(1);
    expect(edgeInStore()?.data?.logic?.onChoice).toBeUndefined(); // legacy field never written
    expect(get(currentScenario)?.edges.length).toBe(1);

    expect(undo()).toBe(true);
    expect(edgeInStore()?.data?.logic?.rules).toBeUndefined();
  });

  it('guard and effect edits stack: two edits, two undos back to pristine', () => {
    const { scenario, n } = choiceScenario();
    currentScenario.set(scenario);
    clearHistory();
    const target = mountComp(PerspectivePanel, {
      node: n,
      selection: { kind: 'choice', outputId: 'o1' },
    });

    // Opening the guard now seeds its clause in one action, so this is a single
    // history operation rather than open-then-add.
    routingGuardGhost(target)!.click();
    flushSync();
    flushSync();
    addEffectRuleBtn(target)!.click();
    flushSync();
    buttonByText(target, 'Effect')!.click();
    flushSync();

    expect(edgeInStore()?.data?.logic?.guard).toBeDefined();
    expect(edgeInStore()?.data?.logic?.rules?.length).toBe(1);

    expect(undo()).toBe(true); // effect rule off, guard stays
    expect(edgeInStore()?.data?.logic?.rules).toBeUndefined();
    expect(edgeInStore()?.data?.logic?.guard).toBeDefined();

    expect(undo()).toBe(true); // guard off — pristine edge
    expect(edgeInStore()?.data?.logic?.guard).toBeUndefined();
  });

  it('the routing guard and an effect rule IF are DISTINCT: setting one never touches the other', () => {
    const { scenario, n } = choiceScenario();
    scenario.edges[0].data = {
      logic: { rules: [{ id: 'r1', if: { '>': [{ var: 'score' }, 5] }, do: [] }] },
    };
    currentScenario.set(scenario);
    clearHistory();
    const target = mountComp(PerspectivePanel, {
      node: n,
      selection: { kind: 'choice', outputId: 'o1' },
    });

    // the effect rule's IF is already open (it's set) — the routing guard
    // is untouched and still collapsed behind its own ghost
    expect(edgeInStore()?.data?.logic?.guard).toBeUndefined();
    expect(edgeInStore()?.data?.logic?.rules?.[0]?.if).toBeDefined();
    expect(routingGuardGhost(target)).toBeTruthy();

    // opening + setting the routing guard must NOT touch rules[0].if
    routingGuardGhost(target)!.click();
    flushSync();
    buttonByText(target, 'Condition')!.click();
    flushSync();

    expect(edgeInStore()?.data?.logic?.guard).toBeDefined();
    expect(edgeInStore()?.data?.logic?.rules?.length).toBe(1);
    expect(edgeInStore()?.data?.logic?.rules?.[0]?.if).toEqual({ '>': [{ var: 'score' }, 5] });
  });

  it('a persisted 2-rule edge renders both effect DOs', () => {
    const { scenario, n } = choiceScenario();
    scenario.edges[0].data = {
      logic: {
        rules: [
          { id: 'r1', do: [{ type: 'inc', var: 'score', value: 1 }] },
          { id: 'r2', do: [{ type: 'inc', var: 'score', value: 3 }] },
        ],
      },
    };
    currentScenario.set(scenario);
    const target = mountComp(PerspectivePanel, {
      node: n,
      selection: { kind: 'choice', outputId: 'o1' },
    });

    expect(target.textContent).toContain('add 1 to score');
    expect(target.textContent).toContain('add 3 to score');
  });

  it('"+ Add rule" on a one-rule choice reveals a 2nd effect card (store still length 1 until filled)', () => {
    const { scenario, n } = choiceScenario();
    scenario.edges[0].data = {
      logic: { rules: [{ id: 'r1', do: [{ type: 'inc', var: 'score', value: 1 }] }] },
    };
    currentScenario.set(scenario);
    const target = mountComp(PerspectivePanel, {
      node: n,
      selection: { kind: 'choice', outputId: 'o1' },
    });

    expect(effectIfGhosts(target).length).toBe(1); // just rule 1, bare IF

    addEffectRuleBtn(target)!.click();
    flushSync();

    expect(target.textContent).toContain('rule 2');
    expect(effectIfGhosts(target).length).toBe(2); // both rules now offer a bare "+ If"
    expect(get(currentScenario)?.edges.find((e) => e.id === 'e1')?.data?.logic?.rules?.length).toBe(
      1
    ); // nothing persisted yet — the new rule is an empty session draft
  });

  it("filling the second rule's DO persists rules.length===2; undo removes it", () => {
    const { scenario, n } = choiceScenario();
    scenario.edges[0].data = {
      logic: { rules: [{ id: 'r1', do: [{ type: 'inc', var: 'score', value: 1 }] }] },
    };
    currentScenario.set(scenario);
    clearHistory();
    const target = mountComp(PerspectivePanel, {
      node: n,
      selection: { kind: 'choice', outputId: 'o1' },
    });

    addEffectRuleBtn(target)!.click();
    flushSync();

    const effectButtons = buttonsByText(target, 'Effect');
    expect(effectButtons.length).toBe(2); // one append button per rule's ActionsEditor
    effectButtons[1].click(); // fill the SECOND rule's DO
    flushSync();

    const rulesAfter = edgeInStore()?.data?.logic?.rules;
    expect(rulesAfter?.length).toBe(2);
    expect(rulesAfter?.[1]?.do?.length).toBe(1);

    expect(undo()).toBe(true);
    expect(edgeInStore()?.data?.logic?.rules?.length).toBe(1);
  });

  it('per-rule × drops one rule from the persisted list', () => {
    const { scenario, n } = choiceScenario();
    scenario.edges[0].data = {
      logic: {
        rules: [
          { id: 'r1', do: [{ type: 'inc', var: 'score', value: 1 }] },
          { id: 'r2', do: [{ type: 'inc', var: 'score', value: 3 }] },
        ],
      },
    };
    currentScenario.set(scenario);
    clearHistory();
    const target = mountComp(PerspectivePanel, {
      node: n,
      selection: { kind: 'choice', outputId: 'o1' },
    });

    const removeButtons = removeEffectRuleButtons(target);
    expect(removeButtons.length).toBe(2);
    removeButtons[0].click(); // drop rule 1
    flushSync();

    const rulesAfter = edgeInStore()?.data?.logic?.rules;
    expect(rulesAfter?.length).toBe(1);
    expect(rulesAfter?.[0]?.id).toBe('r2');

    expect(undo()).toBe(true);
    expect(edgeInStore()?.data?.logic?.rules?.length).toBe(2);
  });
});

// ── Reads lens (was Bindings) — engine-aware value-read detection ────────────
// The bug: detection was legacy-only (a private `{{ }}` regex), so under Markdoc
// a `{% $var %}` read never surfaced and the tab looked empty/useless.
// Detection now reuses the shared token scanner (scanTokens + classifyToken),
// so every engine's `value` reads show — with the right declared/undeclared flag.
// The lens is now labelled "Reads" (dd-2026-07-07, L1); it was "Bindings".

const bindingsTab = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
    (b.textContent ?? '').includes('Reads')
  );

describe('bindings perspective — engine-aware detection', () => {
  it('Markdoc `{% $var %}` reads surface as bindings with the right declared flag', () => {
    updateSetting('markupParser', 'markdoc');
    const n = node({ content: 'You have {% $score %} points, {% $ghost %}.' });
    currentScenario.set(baseScenario([n]));
    const target = mountComp(PerspectivePanel, { node: n, selection: { kind: 'scene' } });

    bindingsTab(target)!.click();
    flushSync();

    expect(target.textContent).not.toContain('Nothing read from state yet');
    // Displayed braces are engine-native: Markdoc reads back as `{% $name %}`.
    expect(target.textContent).toContain('{% $score %}');
    expect(target.textContent).not.toContain('{{score}}'); // never the legacy form under Markdoc
    expect(target.textContent).toContain('reads state'); // score is declared
    expect(target.textContent).toContain('{% $ghost %}');
    expect(target.textContent).toContain('undeclared variable'); // ghost is not
  });

  it('legacy `{{ }}` reads still detect (no regression), filter stripped off the name', () => {
    updateSetting('markupParser', 'legacy');
    const n = node({ content: 'Score {{ score | round }}, hero {{ ghost }}.' });
    currentScenario.set(baseScenario([n]));
    const target = mountComp(PerspectivePanel, { node: n, selection: { kind: 'scene' } });

    bindingsTab(target)!.click();
    flushSync();

    expect(target.textContent).toContain('{{ score }}'); // legacy engine-native form, filter stripped → name only
    expect(target.textContent).toContain('reads state');
    expect(target.textContent).toContain('{{ ghost }}');
    expect(target.textContent).toContain('undeclared variable');
  });

  it('under Markdoc a literal `{{ }}` is NOT a phantom binding (honest to the engine)', () => {
    updateSetting('markupParser', 'markdoc');
    const n = node({ content: 'Literal {{ score }} stays text under Markdoc.' });
    currentScenario.set(baseScenario([n]));
    const target = mountComp(PerspectivePanel, { node: n, selection: { kind: 'scene' } });

    bindingsTab(target)!.click();
    flushSync();

    // `{{ }}` renders as literal text under Markdoc → classifyToken → null → no read
    expect(target.textContent).toContain('Nothing read from state yet');
  });
});

// ── CUSTOM mode — the affordance must exist there too (mode-agnostic) ────────

describe('CUSTOM mode — add-trigger present through the Inspector', () => {
  // SUPERSEDED ASSERTION (owner merge, 2026-08-08): this test used to open a
  // scene-scoped TRANSIENT tab (`selection: {kind:'scene'}`) and pin its label
  // `'Logic — Scene rules'`. Both halves of that are retired vocabulary/behaviour
  // now — the scene scope no longer gets a transient tab of its own (it was the
  // Rules lens with the choice sections filtered out), and "Logic" is retired.
  // The behaviour under test (Custom mode still reaches the add-trigger ghosts
  // through the Inspector) is UNCHANGED and is now asserted through the route an
  // author actually has: Custom's landing lens IS 'rules', so the Scene-rules
  // section is on screen with no selection at all.
  it('InspectPreview in custom mode lands on the Rules lens and shows the add-trigger ghosts', () => {
    const n = node({ sceneMode: 'custom' });
    currentScenario.set(baseScenario([n]));
    const target = mountComp(InspectPreview, {
      node: n,
      mode: 'custom',
      view: 'inspect',
      onclear: () => {},
    });

    expect(target.textContent).toContain('Scene rules');
    expect(target.textContent).not.toContain('Logic');
    expect(addTriggerGhosts(target).length).toBe(2);
  });
});

// ── COMPOSE — the per-trigger rule STACK (Phase 4a) ──────────────────────────
// A trigger now carries an ORDERED LIST of independent WHEN/IF/DO rules
// (getEnterRules/getExitRules). "+ Add rule" appends another empty rule card
// (session-only draft — nothing persists until it's actually filled in); a
// per-rule × drops just that rule. Empty is never persisted.

const removeRuleButtons = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLButtonElement>('button[aria-label^="Remove rule"]'),
];

describe('COMPOSE — Scene-rule stack', () => {
  it('a persisted 2-rule enter list renders both rules’ DO effects', () => {
    const n = node({
      logic: {
        enter: [
          { id: 'r1', do: [{ type: 'inc', var: 'score', value: 1 }] },
          { id: 'r2', do: [{ type: 'inc', var: 'score', value: 3 }] },
        ],
      },
    });
    currentScenario.set(baseScenario([n]));
    const target = mountComp(PerspectivePanel, { node: n, selection: { kind: 'scene' } });

    expect(target.textContent).toContain('add 1 to score');
    expect(target.textContent).toContain('add 3 to score');
    // arrive already has rules — only "when you leave" remains addable
    const ghosts = addTriggerGhosts(target);
    expect(ghosts.length).toBe(1);
    expect(ghosts[0].getAttribute('aria-label')).toBe('Add trigger, when you leave');
  });

  it('clicking "+ Add rule" on a one-rule trigger reveals a second IF/DO card', () => {
    const n = node({
      logic: { enter: [{ id: 'r1', do: [{ type: 'inc', var: 'score', value: 1 }] }] },
    });
    currentScenario.set(baseScenario([n]));
    const target = mountComp(PerspectivePanel, { node: n, selection: { kind: 'scene' } });

    expect(ifGhosts(target).length).toBe(1); // just rule 1, bare IF

    const addRuleBtn = target.querySelector<HTMLButtonElement>(
      'button[aria-label="Add rule, when you arrive"]'
    );
    expect(addRuleBtn).toBeTruthy();
    addRuleBtn!.click();
    flushSync();

    // a second, empty rule card appears alongside the first
    expect(target.textContent).toContain('rule 2');
    expect(ifGhosts(target).length).toBe(2); // both rules now offer a bare "+ If"
    // nothing persisted yet — the new rule is an empty session draft
    expect(get(currentScenario)?.nodes[0]?.data.logic?.enter?.length).toBe(1);
  });

  it("filling the second rule's DO persists logic.enter (length 2); undo removes it", () => {
    const n = node({
      logic: { enter: [{ id: 'r1', do: [{ type: 'inc', var: 'score', value: 1 }] }] },
    });
    currentScenario.set(baseScenario([n]));
    clearHistory();
    const target = mountComp(PerspectivePanel, { node: n, selection: { kind: 'scene' } });

    target
      .querySelector<HTMLButtonElement>('button[aria-label="Add rule, when you arrive"]')!
      .click();
    flushSync();

    const effectButtons = buttonsByText(target, 'Effect');
    expect(effectButtons.length).toBe(2); // one append button per rule's ActionsEditor
    effectButtons[1].click(); // fill the SECOND rule's DO
    flushSync();

    const enterAfter = get(currentScenario)?.nodes[0]?.data.logic?.enter;
    expect(enterAfter?.length).toBe(2);
    expect(enterAfter?.[1]?.do?.length).toBe(1);

    expect(undo()).toBe(true);
    expect(get(currentScenario)?.nodes[0]?.data.logic?.enter?.length).toBe(1);
  });

  it('removing a rule drops it from the persisted list', () => {
    const n = node({
      logic: {
        enter: [
          { id: 'r1', do: [{ type: 'inc', var: 'score', value: 1 }] },
          { id: 'r2', do: [{ type: 'inc', var: 'score', value: 3 }] },
        ],
      },
    });
    currentScenario.set(baseScenario([n]));
    clearHistory();
    const target = mountComp(PerspectivePanel, { node: n, selection: { kind: 'scene' } });

    const removeButtons = removeRuleButtons(target);
    expect(removeButtons.length).toBe(2);
    removeButtons[0].click(); // drop rule 1
    flushSync();

    const enterAfter = get(currentScenario)?.nodes[0]?.data.logic?.enter;
    expect(enterAfter?.length).toBe(1);
    expect(enterAfter?.[0]?.id).toBe('r2');

    // Re-mount with the fresh node object (mirrors the app's own
    // `node = $derived(scenario?.nodes.find(...))` re-lookup after a store
    // change — the test harness passes a static `node` prop, so it doesn't
    // pick up the store's immutable update on its own) to confirm the DOM
    // reflects the surviving rule alone.
    cleanup?.();
    const n2 = get(currentScenario)!.nodes.find((x) => x.id === 'n1')!;
    const target2 = mountComp(PerspectivePanel, { node: n2, selection: { kind: 'scene' } });
    expect(target2.textContent).not.toContain('add 1 to score');
    expect(target2.textContent).toContain('add 3 to score');

    expect(undo()).toBe(true);
    expect(get(currentScenario)?.nodes[0]?.data.logic?.enter?.length).toBe(2);
  });
});
