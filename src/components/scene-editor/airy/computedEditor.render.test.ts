/**
 * R3 render tests — computed variables end-to-end:
 *   • the "+ New computed variable" action row inside the LogicPicker (the
 *     R1.5 dead-end) opens the in-panel definition editor,
 *   • create → save → AUTO-PICK back into the originating picker,
 *   • the definition editor for an existing entry shows its References
 *     (find-usages) grouped by Scene,
 *   • the Explorer's Variables tab lists variables AND computed with counts,
 *     scope framing, expandable references, and the create row.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario, selectedNodeId } from '@/stores/scenarioStore';
import type { Scenario, ScenarioNode, ScenarioEdge } from '@/types/scenario';
import AiryEditor from './AiryEditor.svelte';
import InspectPreview from './InspectPreview.svelte';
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

function baseScenario(over: Partial<Scenario> = {}): Scenario {
  return {
    id: 'scn-test',
    version: '2',
    meta: { title: 'Test', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes: [node('n1')],
    edges: [],
    variables: [
      { id: 'score', label: 'Score', type: 'number', initial: 0 },
      { id: 'hp', label: 'HP', type: 'number', initial: 10 },
    ],
    ...over,
  };
}

/** A scenario where `dangerHigh` is referenced from markup AND an edge guard. */
function referencedScenario(): Scenario {
  const n1 = node('n1', {
    content: '{% if dangerHigh %}RUN{% endif %}',
    outputs: [{ id: 'c1', type: 'button', label: 'Go' }],
  });
  const n2 = node('n2');
  const e1: ScenarioEdge = {
    id: 'e1',
    source: 'n1',
    sourceHandle: 'c1',
    target: 'n2',
    data: { logic: { guard: { '==': [{ var: 'dangerHigh' }, true] } } },
  };
  return baseScenario({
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

// ── mount helpers ───────────────────────────────────────────────────────────

type Mounted = { target: HTMLElement; cleanup: () => void };
let mounted: Mounted | null = null;

function mountComp(Comp: unknown, props: Record<string, unknown>): Mounted {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const comp = mount(Comp as never, { target, props });
  return {
    target,
    cleanup: () => {
      unmount(comp);
      target.remove();
    },
  };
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

/** Open the logic-block builder on the "Show text when…" preset. The preset
 *  menu is PORTALED to document.body (popover-portal sweep), so the card is
 *  found in the portaled panel, not inside the mounted target. */
function openWhenBuilder(target: HTMLElement) {
  flushSync();
  btnWith(target, 'Insert block')!.click();
  flushSync();
  const menu = document.querySelector<HTMLElement>('body > [role="menu"]');
  expect(menu).toBeTruthy();
  btnWith(menu!, 'Show text when')!.click();
  flushSync();
}

function openVarPicker(target: HTMLElement): HTMLButtonElement {
  const trigger = target.querySelector<HTMLButtonElement>(
    'aside button[aria-label="Variable or computed"]'
  )!;
  expect(trigger).toBeTruthy();
  trigger.click();
  flushSync();
  return trigger;
}

/** The LogicPicker panel is PORTALED to document.body — locate it there. */
function openListbox(): HTMLElement {
  const listbox = document.querySelector<HTMLElement>('body > [role="listbox"]')!;
  expect(listbox).toBeTruthy();
  return listbox;
}

const md = (el: Element) =>
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));

// ── the create → save → auto-pick flow ──────────────────────────────────────

describe('R3 — "+ New computed variable" from the when-picker', () => {
  it('the picker carries a designed action row that opens the in-panel definition editor', () => {
    currentScenario.set(baseScenario());
    mounted = mountComp(AiryEditor, { nodeId: 'n1', onclose: () => {} });
    openWhenBuilder(mounted.target);
    openVarPicker(mounted.target);

    const listbox = openListbox();
    const action = [...listbox.querySelectorAll<HTMLElement>('[role="option"]')].find((o) =>
      (o.textContent ?? '').includes('New computed variable')
    );
    expect(action).toBeTruthy();
    // choosing the action row must NOT pick a value — it opens the editor panel
    md(action!);
    flushSync();
    expect(mounted.target.textContent).toContain('New computed variable');
    expect(
      mounted.target.querySelector('aside input[aria-label="Computed variable name"]')
    ).toBeTruthy();
    // designed surface: still no bare <select> anywhere in the panel
    expect(mounted.target.querySelector('aside select')).toBeNull();
  });

  it('create → save → the new computed is AUTO-PICKED in the originating picker', () => {
    currentScenario.set(baseScenario());
    mounted = mountComp(AiryEditor, { nodeId: 'n1', onclose: () => {} });
    const { target } = mounted;
    openWhenBuilder(target);
    openVarPicker(target);
    const listbox = openListbox();
    md(
      [...listbox.querySelectorAll<HTMLElement>('[role="option"]')].find((o) =>
        (o.textContent ?? '').includes('New computed variable')
      )!
    );
    flushSync();

    // name it (sanitized to a reference-safe token)
    const nameInput = target.querySelector<HTMLInputElement>(
      'aside input[aria-label="Computed variable name"]'
    )!;
    nameInput.value = 'dangerHigh';
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();

    // build the condition in the ALL/ANY group-box builder (one clause)
    const saveBtn = btnWith(target, 'Create computed variable')!;
    expect(saveBtn.disabled).toBe(true); // no definition yet — fail closed
    btnWith(target, 'Condition')!.click();
    flushSync();
    expect(saveBtn.disabled).toBe(false);
    saveBtn.click();
    flushSync();

    // the store holds the ONE definition…
    const computed = get(currentScenario)?.computed ?? [];
    expect(computed.map((c) => c.id)).toContain('dangerHigh');
    // …the builder is back…
    const header = [...target.querySelectorAll<HTMLElement>('p')].find((p) =>
      (p.textContent ?? '').trim().startsWith('Logic block:')
    );
    expect(header).toBeTruthy();
    // …and the picker auto-picked the new name (∑-marked).
    const trigger = target.querySelector<HTMLButtonElement>(
      'aside button[aria-label="Variable or computed"]'
    )!;
    expect(trigger.textContent).toContain('dangerHigh');
    expect(trigger.textContent).toContain('∑');
  });

  it('a picked computed offers "Edit definition" (edit-once-use-everywhere)', () => {
    currentScenario.set(referencedScenario());
    mounted = mountComp(AiryEditor, { nodeId: 'n1', onclose: () => {} });
    const { target } = mounted;
    openWhenBuilder(target);
    openVarPicker(target);
    const listbox = openListbox();
    md(
      [...listbox.querySelectorAll<HTMLElement>('[role="option"]')].find((o) =>
        (o.textContent ?? '').includes('dangerHigh')
      )!
    );
    flushSync();

    const edit = btnWith(target, 'Edit definition');
    expect(edit).toBeTruthy();
    edit!.click();
    flushSync();
    // the ONE definition opens, pre-loaded with the existing name
    const nameInput = target.querySelector<HTMLInputElement>(
      'aside input[aria-label="Computed variable name"]'
    );
    expect(nameInput?.value).toBe('dangerHigh');
  });

  it('References navigate from the in-panel builder host too (closes the editor intentionally)', () => {
    const navigated: string[] = [];
    currentScenario.set(referencedScenario());
    mounted = mountComp(AiryEditor, {
      nodeId: 'n1',
      onclose: () => {},
      onnavigate: (id: string) => navigated.push(id),
    });
    const { target } = mounted;
    openWhenBuilder(target);
    openVarPicker(target);
    const listbox = openListbox();
    md(
      [...listbox.querySelectorAll<HTMLElement>('[role="option"]')].find((o) =>
        (o.textContent ?? '').includes('dangerHigh')
      )!
    );
    flushSync();
    btnWith(target, 'Edit definition')!.click();
    flushSync();

    const row = [...target.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      (b.getAttribute('title') ?? '').startsWith('Open')
    )!;
    expect(row).toBeTruthy();
    expect(row.disabled).toBe(false);
    row.click();
    flushSync();
    expect(navigated).toEqual(['n1']);
    // the definition editor closed intentionally — no half-open draft left behind
    expect(target.querySelector('aside input[aria-label="Computed variable name"]')).toBeNull();
  });
});

// ── the exported openComputed hook (builder → editor context routing) ────────

describe('AiryEditor.openComputed — the builder routes Explorer computed actions here', () => {
  /** Mount AiryEditor keeping the instance so the exported function is callable. */
  function mountEditorWithRef() {
    const target = document.createElement('div');
    document.body.appendChild(target);
    const comp = mount(AiryEditor as never, {
      target,
      props: { nodeId: 'n1', onclose: () => {} },
    }) as { openComputed: (_id: string | null) => void };
    mounted = {
      target,
      cleanup: () => {
        unmount(comp as never);
        target.remove();
      },
    };
    flushSync();
    return { comp, target };
  }

  const nameInput = (root: ParentNode) =>
    root.querySelector<HTMLInputElement>('aside input[aria-label="Computed variable name"]');

  it('openComputed(null) opens a CREATE definition in the right inspector + flips the mobile tab to Inspect', () => {
    currentScenario.set(baseScenario());
    const { comp, target } = mountEditorWithRef();

    expect(nameInput(target)).toBeNull();
    comp.openComputed(null);
    flushSync();

    const input = nameInput(target);
    expect(input).toBeTruthy();
    expect(input!.value).toBe(''); // create-new starts blank
    // mobile view flipped to the Inspect tab, like any other selection
    const inspectTab = btnWith(target, 'Inspect');
    expect(inspectTab).toBeTruthy();
    expect(inspectTab!.getAttribute('aria-pressed')).toBe('true');
  });

  it('openComputed(id) opens that entry for editing', () => {
    currentScenario.set(referencedScenario());
    const { comp, target } = mountEditorWithRef();

    comp.openComputed('dangerHigh');
    flushSync();
    expect(nameInput(target)?.value).toBe('dangerHigh');
  });

  it('cancel after a create-from-Explorer clears the selection (back to Preview, no dangle)', () => {
    currentScenario.set(baseScenario());
    const { comp, target } = mountEditorWithRef();

    comp.openComputed(null);
    flushSync();
    expect(nameInput(target)).toBeTruthy();

    target
      .querySelector<HTMLButtonElement>('button[aria-label="Close computed variable editor"]')!
      .click();
    flushSync();
    expect(nameInput(target)).toBeNull();
    // the computed-editor takeover is gone; the Inspect tab now persists as the
    // always-available rest-mode lens surface (dd L2 — lenses are the rest strip)
    expect(btnWith(target, 'Inspect')).toBeTruthy();
  });

  it('save after a create-from-Explorer stores the definition AND clears the selection', () => {
    currentScenario.set(baseScenario());
    const { comp, target } = mountEditorWithRef();

    comp.openComputed(null);
    flushSync();
    const input = nameInput(target)!;
    input.value = 'fromExplorer';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    btnWith(target, 'Condition')!.click();
    flushSync();
    btnWith(target, 'Create computed variable')!.click();
    flushSync();

    expect((get(currentScenario)?.computed ?? []).map((c) => c.id)).toContain('fromExplorer');
    // no originating picker here (Explorer-initiated) — the selection just clears
    expect(nameInput(target)).toBeNull();
  });
});

// ── the definition editor panel (SceneSelection kind:'computed') ─────────────

/** Pick an option (by label) from a designed LogicPicker (by trigger aria-label). */
function pickOption(root: HTMLElement, triggerLabel: string, optionText: string) {
  const trigger = root.querySelector<HTMLButtonElement>(`button[aria-label="${triggerLabel}"]`)!;
  expect(trigger).toBeTruthy();
  trigger.click();
  flushSync();
  // options live in the PORTALED panel at document.body, not under the root
  const option = [...openListbox().querySelectorAll<HTMLElement>('[role="option"]')].find((o) =>
    (o.textContent ?? '').includes(optionText)
  )!;
  expect(option).toBeTruthy();
  md(option);
  flushSync();
}

describe('R3 — computed definition editor panel', () => {
  it('renders for an existing entry with grouped, kind-chipped references', () => {
    currentScenario.set(referencedScenario());
    mounted = mountComp(InspectPreview, {
      node: get(currentScenario)!.nodes[0],
      selection: { kind: 'computed', id: 'dangerHigh' },
      view: 'inspect',
    });
    flushSync();
    const text = mounted.target.textContent ?? '';
    expect(text).toContain('Computed variable');
    expect(text).toContain('References');
    // both reference sites, grouped under the referencing Scene
    expect(text).toContain('Scene n1');
    expect(text).toContain('{% if dangerHigh %}');
    expect(text).toContain('dangerHigh == true'); // the guard, as a formula snippet
    // usage-framed scope line
    expect(text).toContain('Applies to one scene');
    // no bare <select> in the designed panel
    expect(mounted.target.querySelector('select')).toBeNull();
  });

  it('reference rows navigate when the host passes onnavigate', () => {
    const navigated: string[] = [];
    currentScenario.set(referencedScenario());
    mounted = mountComp(InspectPreview, {
      node: get(currentScenario)!.nodes[0],
      selection: { kind: 'computed', id: 'dangerHigh' },
      view: 'inspect',
      onnavigate: (id: string) => navigated.push(id),
    });
    flushSync();
    const rows = [...mounted.target.querySelectorAll<HTMLButtonElement>('button')].filter((b) =>
      (b.getAttribute('title') ?? '').startsWith('Open')
    );
    expect(rows.length).toBe(2); // markup + guard, both enabled
    expect(rows.every((r) => !r.disabled)).toBe(true);
    rows[0].click();
    expect(navigated).toEqual(['n1']);
  });

  it('switching the type across definition KINDS resets the definition and disables Save; number↔text is lossless', () => {
    const seed = referencedScenario();
    seed.computed = [
      ...(seed.computed ?? []),
      { id: 'scoreX2', label: 'scoreX2', type: 'number', expr: { '*': [{ var: 'score' }, 2] } },
    ];
    currentScenario.set(seed);
    const scenario = get(currentScenario)!;

    // on/off (condition) → number (formula): the stale condition AST must not stay savable
    mounted = mountComp(InspectPreview, {
      node: scenario.nodes[0],
      selection: { kind: 'computed', id: 'dangerHigh' },
      view: 'inspect',
    });
    flushSync();
    const save = () => btnWith(mounted!.target, 'Save computed variable')!;
    expect(save().disabled).toBe(false); // loaded definition is savable
    pickOption(mounted.target, 'Computed variable type', 'number');
    expect(save().disabled).toBe(true); // definition reset — rebuild before saving
    mounted.cleanup();

    // number → text: same definition kind (formula), lossless — still savable
    mounted = mountComp(InspectPreview, {
      node: scenario.nodes[0],
      selection: { kind: 'computed', id: 'scoreX2' },
      view: 'inspect',
    });
    flushSync();
    expect(save().disabled).toBe(false);
    pickOption(mounted.target, 'Computed variable type', 'text');
    expect(save().disabled).toBe(false); // formula kept
    pickOption(mounted.target, 'Computed variable type', 'on / off');
    expect(save().disabled).toBe(true); // kind changed — reset again
  });
});

// ── the Explorer Variables view ──────────────────────────────────────────────

describe('R3 — Explorer lists variables AND computed with counts + references', () => {
  function mountExplorer(props: Record<string, unknown> = {}) {
    return mountComp(AiryExplorer, { onSelectNode: () => {}, ...props });
  }

  it('shows ∑-marked computed entries with live expr summary, type + reference count', () => {
    currentScenario.set(referencedScenario());
    mounted = mountExplorer();
    const { target } = mounted;
    flushSync();
    btnWith(target, 'Variables')!.click();
    flushSync();

    const row = btnWith(target, 'dangerHigh')!;
    expect(row).toBeTruthy();
    expect(row.textContent).toContain('∑');
    expect(row.textContent).toContain('= score > 10'); // live expr summary
    expect(row.textContent).toContain('flag'); // boolean type label
    expect(row.textContent).toContain('2×'); // markup + guard references
  });

  it('expanding an entry unfolds its references; clicking one navigates to the Scene', () => {
    const selected: string[] = [];
    currentScenario.set(referencedScenario());
    mounted = mountExplorer({ onSelectNode: (id: string) => selected.push(id) });
    const { target } = mounted;
    flushSync();
    btnWith(target, 'Variables')!.click();
    flushSync();
    btnWith(target, 'dangerHigh')!.click();
    flushSync();

    // both reference rows unfolded (markup + if), attributed to Scene n1
    const refRows = [...target.querySelectorAll<HTMLButtonElement>('button')].filter((b) =>
      (b.getAttribute('title') ?? '').startsWith('Open')
    );
    expect(refRows.length).toBe(2);
    expect(refRows.map((r) => r.textContent ?? '').join(' ')).toContain('markup');
    refRows[0].click();
    expect(selected).toEqual(['n1']);
  });

  it('frames usage scope: a single-Scene entry groups under "Only used here" while that Scene is selected', () => {
    currentScenario.set(referencedScenario());
    selectedNodeId.set('n1');
    mounted = mountExplorer();
    const { target } = mounted;
    flushSync();
    btnWith(target, 'Variables')!.click();
    flushSync();
    const text = target.textContent ?? '';
    // Statistical wording, not scope — the group is emergent from usage.
    expect(text).toContain('Only used here');
    expect(text).toContain('This scenario');
  });

  it('with NO Scene selected the flat list still carries the "This scenario" header', () => {
    currentScenario.set(referencedScenario());
    mounted = mountExplorer();
    const { target } = mounted;
    flushSync();
    btnWith(target, 'Variables')!.click();
    flushSync();
    const text = target.textContent ?? '';
    expect(text).toContain('This scenario');
    expect(text).not.toContain('Only used here');
  });

  it('an entry used by exactly one OTHER Scene names that Scene on its row', () => {
    // n2 is selected, but dangerHigh's references all live in Scene n1 — the
    // row under "This scenario" carries a bare, muted scene-name hint.
    currentScenario.set(referencedScenario());
    selectedNodeId.set('n2');
    mounted = mountExplorer();
    const { target } = mounted;
    flushSync();
    btnWith(target, 'Variables')!.click();
    flushSync();

    expect(btnWith(target, 'dangerHigh')!.textContent).toContain('Scene n1');
    // scenario-wide / unused entries carry no scene hint
    expect(btnWith(target, 'HP')!.textContent).not.toContain('Scene n1');
  });

  it('the scene hint drops once that Scene IS the selected one (header frames it)', () => {
    currentScenario.set(referencedScenario());
    selectedNodeId.set('n1');
    mounted = mountExplorer();
    const { target } = mounted;
    flushSync();
    btnWith(target, 'Variables')!.click();
    flushSync();

    expect(btnWith(target, 'dangerHigh')!.textContent).not.toContain('Scene n1');
  });

  it('carries the create row + edit-definition redirect', () => {
    const edits: (string | null)[] = [];
    currentScenario.set(referencedScenario());
    mounted = mountExplorer({ onEditComputed: (id: string | null) => edits.push(id) });
    const { target } = mounted;
    flushSync();
    btnWith(target, 'Variables')!.click();
    flushSync();

    btnWith(target, 'New computed variable')!.click();
    expect(edits).toEqual([null]);

    btnWith(target, 'dangerHigh')!.click();
    flushSync();
    btnWith(target, 'Edit definition')!.click();
    expect(edits).toEqual([null, 'dangerHigh']);
  });
});
