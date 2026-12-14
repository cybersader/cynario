/**
 * RENDER smoke tests for the airy Scene editor tree.
 *
 * Why this exists: the builder lazily imports `AiryEditor.svelte`; if that module
 * (or any child it mounts — SceneSource / PerspectivePanel / ActionsEditor /
 * FormulaField / the input + verb + formula code paths) throws at render time,
 * the node tab opens but the editor body stays BLANK and nothing is logged.
 * astro-check + the pure-logic unit tests never *render* these components, so a
 * render-time throw slips through. These tests mount the real tree against
 * representative scenario state and FAIL on any throw.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { settings, DEFAULT_DESKTOP_LAYOUT } from '@/stores/settingsStore';
import { mount, unmount, flushSync } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario } from '@/stores/scenarioStore';
import { inspectorPanel } from '@/stores/panelStore';
import type { Scenario, ScenarioNode, ScenarioEdge } from '@/types/scenario';
import AiryEditor from './AiryEditor.svelte';
import { requestedLens } from './sceneLenses';

// ── fixtures ────────────────────────────────────────────────────────────────

function baseScenario(nodes: ScenarioNode[], edges: ScenarioEdge[] = []): Scenario {
  return {
    id: 'scn-test',
    version: '2',
    meta: { title: 'Test', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes,
    edges,
    variables: [
      { id: 'score', label: 'Score', type: 'number', initial: 0 },
      { id: 'hp', label: 'HP', type: 'number', initial: 10 },
      { id: 'mood', label: 'Mood', type: 'enum', enumValues: ['calm', 'tense'] },
      { id: 'input1', label: 'Answer', type: 'string' },
      { id: 'input2', label: 'Count', type: 'number' },
    ],
  };
}

function node(over: Partial<ScenarioNode> = {}): ScenarioNode {
  return {
    id: over.id ?? 'n1',
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: 'Scene', content: 'Hello {{score}}', ...(over.data ?? {}) },
  };
}

/** Mount AiryEditor for a node id, capturing any render-time throw. */
function mountEditor(nodeId: string) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  // `as never`: in an Astro project the `.svelte` default export is typed with
  // Astro's PropsWithClientDirectives wrapper, which doesn't line up with Svelte's
  // `mount()` Component param (a type-only mismatch — the mount runs fine).
  const comp = mount(AiryEditor as never, {
    target,
    props: { nodeId, onclose: () => {} },
  });
  return {
    comp,
    target,
    cleanup: () => {
      unmount(comp);
      target.remove();
    },
  };
}

let mounted: ReturnType<typeof mountEditor> | null = null;

beforeEach(() => {
  // every test seeds currentScenario then mounts; reset after.
  //
  // These cases are about the LENS strip, not the workspace topology, so they
  // pin the docked 3-pane layout where the rail shows lenses at rest. Under the
  // shipped `preview-tab` default the rail opens on Preview and the lenses live
  // behind the Inspect tab — covered separately in
  // AiryEditor.prototypeLayouts.test.ts.
  settings.update((s) => ({ ...s, desktopLayout: 'panes' }));
});

afterEach(() => {
  mounted?.cleanup();
  mounted = null;
  currentScenario.set(null);
  settings.update((s) => ({ ...s, desktopLayout: DEFAULT_DESKTOP_LAYOUT }));
});

// ── the dynamic import the builder uses must actually resolve ────────────────

describe('AiryEditor dynamic import (the builder lazy-loads this exact path)', () => {
  it('resolves to a component default export', async () => {
    const m = await import('./AiryEditor.svelte');
    expect(m.default).toBeTruthy();
  });
});

// ── render smoke tests across representative Scene shapes ────────────────────

describe('AiryEditor renders without throwing', () => {
  it('(a) plain node', () => {
    currentScenario.set(baseScenario([node()]));
    expect(() => (mounted = mountEditor('n1'))).not.toThrow();
    // body actually rendered something (not the silent-blank failure mode)
    expect(mounted!.target.querySelector('section')).toBeTruthy();
  });

  it('(b) node with new input kinds (enum + boolean + number), new verbs (roll/clamp) + a formula value', () => {
    const n = node({
      id: 'n1',
      data: {
        title: 'Inputs',
        content: 'Answer me',
        sceneMode: 'custom',
        outputs: [
          { id: 'o-text', type: 'text', label: 'Name', input: { var: 'input1' } },
          {
            id: 'o-enum',
            type: 'enum',
            label: 'Pick',
            input: { var: 'mood', options: ['calm', 'tense'] },
          },
          {
            id: 'o-bool',
            type: 'boolean',
            label: 'Agree?',
            input: { var: 'input1', default: true },
          },
          {
            id: 'o-num',
            type: 'number',
            label: 'How many',
            input: { var: 'input2', min: 0, max: 9 },
          },
        ],
        // new verbs + a formula value in the scene lifecycle logic
        logic: {
          onEnter: [
            { type: 'roll', var: 'hp', min: 1, max: { var: 'score' } } as never,
            { type: 'clamp', var: 'hp', min: 0, max: { '+': [{ var: 'score' }, 10] } } as never,
            { type: 'set', var: 'score', value: { '*': [{ var: 'hp' }, 2] } },
          ],
        },
      },
    });
    currentScenario.set(baseScenario([n]));
    expect(() => (mounted = mountEditor('n1'))).not.toThrow();
    expect(mounted!.target.querySelector('section')).toBeTruthy();
  });

  it('(b2) choice with a guard formula + onChoice effects on its edge (exercises PerspectivePanel/ActionsEditor/FormulaField via the inspector path)', () => {
    const src = node({
      id: 'n1',
      data: {
        title: 'Branch',
        content: 'Choose',
        outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }],
      },
    });
    const dst = node({ id: 'n2', data: { title: 'Next', content: '' } });
    const edge: ScenarioEdge = {
      id: 'e1',
      source: 'n1',
      sourceHandle: 'c1',
      target: 'n2',
      data: {
        logic: {
          guard: { '>': [{ var: 'score' }, 5] },
          onChoice: [
            { type: 'inc', var: 'score', value: { '+': [{ var: 'hp' }, 1] } },
            { type: 'clamp', var: 'hp', min: 0, max: 10 } as never,
          ],
        },
      },
    } as ScenarioEdge;
    currentScenario.set(baseScenario([src, dst], [edge]));
    expect(() => (mounted = mountEditor('n1'))).not.toThrow();
    expect(mounted!.target.querySelector('section')).toBeTruthy();
  });

  for (const mode of ['decision', 'slides', 'quiz', 'video', 'custom'] as const) {
    it(`(c) sceneMode = ${mode}`, () => {
      const n = node({
        id: 'n1',
        data: {
          title: mode,
          content:
            mode === 'slides'
              ? '# Slide 1\n\n---\n\n# Slide 2'
              : mode === 'video'
                ? 'Body\n\n[Video](video:stage)'
                : 'Body {{score}}',
          sceneMode: mode,
          contentType: mode === 'slides' ? 'slides' : 'markdown',
          video: mode === 'video' ? { src: 'https://example.com/video.mp4' } : undefined,
          outputs: [{ id: 'c1', type: 'button', label: 'Choice', order: 0 }],
        },
      });
      currentScenario.set(baseScenario([n]));
      expect(() => (mounted = mountEditor('n1'))).not.toThrow();
      expect(get(currentScenario)?.nodes[0].data.sceneMode).toBe(mode);
      expect(mounted!.target.querySelector('section')).toBeTruthy();
      if (mode === 'video') {
        const scrollport = mounted!.target.querySelector<HTMLElement>(
          '[data-video-preview-scrollport]'
        );
        expect(scrollport).toBeTruthy();
        expect(scrollport!.classList.contains('overscroll-contain')).toBe(true);
        expect(mounted!.target.querySelector('[title*="Video Mode"]')).toBeTruthy();
      }
    });
  }

  it('(d) legacy sceneMode "basic" is coerced, not fatal', () => {
    const n = node({
      id: 'n1',
      data: { title: 'Legacy', content: 'x', sceneMode: 'basic' as never },
    });
    currentScenario.set(baseScenario([n]));
    expect(() => (mounted = mountEditor('n1'))).not.toThrow();
    expect(mounted!.target.querySelector('section')).toBeTruthy();
  });

  it('(e) picking a Mode writes sceneMode ONLY — contentType is derived, never dual-written', () => {
    const n = node({
      id: 'n1',
      data: {
        title: 'Single source',
        content: '# One\n\n---\n\n# Two',
        sceneMode: 'decision',
        contentType: 'markdown',
        outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }],
      },
    });
    currentScenario.set(baseScenario([n]));
    mounted = mountEditor('n1');
    flushSync();

    const slidesPill = [...mounted.target.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => (b.textContent ?? '').trim() === 'Slides'
    );
    expect(slidesPill).toBeTruthy();
    slidesPill!.click();
    flushSync();

    const data = get(currentScenario)!.nodes[0].data;
    expect(data.sceneMode).toBe('slides');
    // no dual-write: storage derives contentType from the Mode on load
    expect(data.contentType).toBe('markdown');
  });
});

// ── R1: the logic-block builder lives in the RIGHT panel, not an inline toolbar
//        tray. Clicking a preset SELECTS the builder; it must render inside the
//        right-rail Inspector aside — never below the markup toolbar. ───────────

/** Find a BUTTON whose visible text includes a substring. */
function btnWith(root: HTMLElement, text: string): HTMLButtonElement | null {
  return (
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      (b.textContent ?? '').includes(text)
    ) ?? null
  );
}
/** Does any element under `root` show the builder header ("Logic block: …")? */
function builderHeader(root: HTMLElement): HTMLElement | null {
  return (
    [...root.querySelectorAll<HTMLElement>('p')].find((p) =>
      (p.textContent ?? '').trim().startsWith('Logic block:')
    ) ?? null
  );
}

describe('R1 — the toolbar "Insert block" control opens the builder in the RIGHT panel', () => {
  function openInsertThenPreset(target: HTMLElement) {
    // Flush first so MarkupToolbar's mount `$effect` (openMenu = null) lands
    // BEFORE our click — otherwise that deferred reset clobbers the toggle.
    flushSync();
    const insertBtn = btnWith(target, 'Insert block');
    expect(insertBtn).toBeTruthy();
    insertBtn!.click();
    flushSync();
    // The preset menu is PORTALED to document.body (popover-portal sweep) —
    // the card lives in the portaled panel, not inside the mounted target.
    const menu = document.querySelector<HTMLElement>('body > [role="menu"]');
    expect(menu).toBeTruthy();
    const preset = btnWith(menu!, 'Show a value');
    expect(preset).toBeTruthy();
    preset!.click();
    flushSync();
  }

  it('selecting a preset renders the builder in the inspector aside (not under the toolbar)', () => {
    currentScenario.set(baseScenario([node()]));
    mounted = mountEditor('n1');
    const { target } = mounted;

    // before: no builder anywhere
    expect(builderHeader(target)).toBeNull();

    openInsertThenPreset(target);

    // after: the builder header shows, and it lives inside the right <aside>
    const header = builderHeader(target);
    expect(header).toBeTruthy();
    expect(header!.closest('aside')).toBeTruthy();
    // it is NOT inside the center markup column (<main>) — no editor-shifting tray
    expect(header!.closest('main')).toBeNull();

    // R1.5 hard rule: the builder hosts NO bare <select> — the variable picker is
    // the designed LogicPicker (a listbox trigger button).
    expect(target.querySelector('aside select')).toBeNull();
    expect(
      target.querySelector(
        'aside button[aria-label="Variable or computed"][aria-haspopup="listbox"]'
      )
    ).toBeTruthy();
  });

  it('the LogicPicker opens a designed listbox with type-badged variable + computed options', () => {
    const scn = baseScenario([node()]);
    scn.computed = [
      {
        id: 'dangerHigh',
        label: 'Danger high',
        type: 'boolean',
        expr: { '>': [{ var: 'score' }, 10] },
      },
    ];
    currentScenario.set(scn);
    mounted = mountEditor('n1');
    const { target } = mounted;
    openInsertThenPreset(target);

    const trigger = target.querySelector<HTMLButtonElement>(
      'aside button[aria-label="Variable or computed"]'
    );
    expect(trigger).toBeTruthy();
    expect(trigger!.getAttribute('aria-expanded')).toBe('false');
    trigger!.click();
    flushSync();
    expect(trigger!.getAttribute('aria-expanded')).toBe('true');

    // The open panel is PORTALED to document.body (out of the scrollable aside)
    // — query the document, and assert it really escaped the aside.
    const listbox = document.querySelector<HTMLElement>('body > [role="listbox"]');
    expect(listbox).toBeTruthy();
    expect(listbox!.closest('aside')).toBeNull();
    const options = [...listbox!.querySelectorAll<HTMLElement>('[role="option"]')];
    const texts = options.map((o) => o.textContent ?? '');
    // declared variables with their type badges
    expect(texts.some((t) => t.includes('score') && t.includes('number'))).toBe(true);
    expect(texts.some((t) => t.includes('mood') && t.includes('choice'))).toBe(true);
    // the ∑-marked computed value is pickable alongside plain variables
    expect(texts.some((t) => t.includes('dangerHigh') && t.includes('∑'))).toBe(true);

    // picking an option updates the trigger + closes the (portaled) listbox
    const score = options.find((o) => (o.textContent ?? '').includes('score'))!;
    score.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    flushSync();
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(trigger!.textContent).toContain('score');
  });

  it('the builder cancel (X) clears the selection back to Preview-only', () => {
    currentScenario.set(baseScenario([node()]));
    mounted = mountEditor('n1');
    const { target } = mounted;
    openInsertThenPreset(target);
    expect(builderHeader(target)).toBeTruthy();

    const cancel = target.querySelector<HTMLElement>('[aria-label="Close logic block builder"]');
    expect(cancel).toBeTruthy();
    cancel!.click();
    flushSync();
    expect(builderHeader(target)).toBeNull();
  });

  it('every choice row carries a visible Logic entry that opens the WHEN/IF/DO inspector', () => {
    const src = node({
      id: 'n1',
      data: {
        title: 'Branch',
        content: 'Choose',
        outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }],
      },
    });
    const dst = node({ id: 'n2', data: { title: 'Next', content: '' } });
    const edge: ScenarioEdge = {
      id: 'e1',
      source: 'n1',
      sourceHandle: 'c1',
      target: 'n2',
      data: { logic: { onChoice: [{ type: 'inc', var: 'score', value: 1 }] } },
    } as ScenarioEdge;
    currentScenario.set(baseScenario([src, dst], [edge]));
    mounted = mountEditor('n1');
    const { target } = mounted;
    flushSync();

    // the per-choice Rules affordance now lives in the rail's Paths lens (dd L2 —
    // the choices section retired from the center); clicking it opens the takeover
    const logicBtn = [...target.querySelectorAll<HTMLButtonElement>('aside button')].find(
      (b) => (b.textContent ?? '').trim() === 'Rules'
    );
    expect(logicBtn).toBeTruthy();
    logicBtn!.click();
    flushSync();

    // the inspector names what's open and shows the WHEN/IF/DO rule for the choice
    const aside = target.querySelector<HTMLElement>('aside')!;
    expect(aside.textContent).toContain('Rules: “Go”');
    expect(aside.textContent).toContain('WHEN');
    expect(aside.textContent).toContain('DO');
    // the effect rule's IF is collapsed by default (no guard on this fixture's
    // legacy onChoice) — the "+ If" ghost opens the same WHEN/IF/DO rule row
    const ifGhost = [...aside.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      (b.getAttribute('aria-label') ?? '').startsWith('Add condition')
    );
    expect(ifGhost).toBeTruthy();
    ifGhost!.click();
    flushSync();
    expect(aside.textContent).toContain('IF');
  });
});

// ── the TRANSIENT editor tab (dd-2026-07-07 §4, revised, thrice-confirmed) ────
//    A selection opens ONE transient tab at the right of the base lenses instead
//    of hijacking the panel. The base lenses stay visible + clickable; × returns
//    to the prior lens. ─────────────────────────────────────────────────────────

describe('transient editor tab — the takeover rides beside the base lenses', () => {
  /** A scene with one connected choice carrying an onChoice effect. */
  function connectedChoice() {
    const src = node({
      id: 'n1',
      data: {
        title: 'Branch',
        content: 'Choose',
        outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }],
      },
    });
    const dst = node({ id: 'n2', data: { title: 'Next', content: '' } });
    const edge: ScenarioEdge = {
      id: 'e1',
      source: 'n1',
      sourceHandle: 'c1',
      target: 'n2',
      data: { logic: { onChoice: [{ type: 'inc', var: 'score', value: 1 }] } },
    } as ScenarioEdge;
    currentScenario.set(baseScenario([src, dst], [edge]));
  }
  const aside = (t: HTMLElement) => t.querySelector<HTMLElement>('aside')!;
  // base lens tabs carry a live count badge ("Rules1"), so match on the prefix
  const baseTab = (a: HTMLElement, label: string) =>
    [...a.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) =>
        (b.textContent ?? '').trim().startsWith(label) &&
        !(b.getAttribute('title') ?? '').startsWith('Editing:')
    );
  const transientTab = (a: HTMLElement) =>
    [...a.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      (b.getAttribute('title') ?? '').startsWith('Editing:')
    );
  const closeTab = (a: HTMLElement) =>
    [...a.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      (b.getAttribute('aria-label') ?? '').startsWith('Close Rules')
    );
  function openChoiceLogic(t: HTMLElement) {
    const logicBtn = [...t.querySelectorAll<HTMLButtonElement>('aside button')].find(
      (b) => (b.textContent ?? '').trim() === 'Rules'
    );
    expect(logicBtn).toBeTruthy();
    logicBtn!.click();
    flushSync();
  }

  it('opening a choice logic appends ONE transient tab; base lenses remain visible', () => {
    connectedChoice();
    mounted = mountEditor('n1');
    const { target } = mounted;
    flushSync();

    // nothing transient before the selection
    expect(transientTab(aside(target))).toBeUndefined();

    openChoiceLogic(target);
    const a = aside(target);

    // the transient tab appeared, naming the choice, and is visually subordinate
    // (italic — not a base lens) with its own × close affordance
    const tab = transientTab(a);
    expect(tab).toBeTruthy();
    expect(tab!.textContent).toContain('Rules: “Go”');
    expect(tab!.className).toContain('italic');
    expect(closeTab(a)).toBeTruthy();

    // the base lenses are STILL present + clickable during the takeover
    expect(baseTab(a, 'Paths')).toBeTruthy();
    expect(baseTab(a, 'Rules')).toBeTruthy();
    expect(baseTab(a, 'Reads')).toBeTruthy();

    // the scoped editor body shows this choice's WHEN/DO
    expect(a.textContent).toContain('WHEN');
    expect(a.textContent).toContain('DO');
  });

  it('clicking a base lens switches the body but KEEPS the transient tab; clicking it back resumes', () => {
    connectedChoice();
    mounted = mountEditor('n1');
    const { target } = mounted;
    flushSync();
    openChoiceLogic(target);
    const a = aside(target);

    // switch to the Reads base lens mid-edit
    baseTab(a, 'Reads')!.click();
    flushSync();
    // the reads body shows; the scoped WHEN editor is no longer on screen
    expect(a.textContent).toContain('Nothing read from state yet');
    expect(a.textContent).not.toContain('WHEN');
    // …but the transient tab PERSISTS (its editor state is not lost)
    expect(transientTab(a)).toBeTruthy();

    // clicking the transient tab resumes the editor
    transientTab(a)!.click();
    flushSync();
    expect(a.textContent).toContain('WHEN');
  });

  it('× closes the transient tab and returns to the previously-active lens', () => {
    connectedChoice();
    mounted = mountEditor('n1');
    const { target } = mounted;
    flushSync();

    // make Rules the active base lens BEFORE opening the editor…
    openChoiceLogic(target);
    let a = aside(target);
    baseTab(a, 'Rules')!.click(); // active base lens is now Rules
    flushSync();
    // reopen the editor via the transient tab, then × it
    transientTab(a)!.click();
    flushSync();
    closeTab(a)!.click();
    flushSync();

    a = aside(target);
    // the transient tab is gone…
    expect(transientTab(a)).toBeUndefined();
    // …and we're back on Rules (the prior active lens) — unscoped, so the Scene
    // rules section is on screen (Paths would show the choice rows instead)
    expect(a.textContent).toContain('Scene rules');
  });
});

// ── the ⚡ "Scene rules" shortcut — the MERGE (owner-decided 2026-08-08) ───────
//    It used to dispatch onselect({kind:'scene'}), opening a TRANSIENT tab whose
//    body was the Rules lens with the choice sections filtered out — on a Scene
//    with no choices, pixel-identical to the Rules lens itself. It now ACTIVATES
//    the Rules lens through the EXISTING `requestedLens` bridge and lands focus
//    on the Scene-rules heading, so it still behaves like a shortcut. The CHOICE
//    scope keeps its transient tab (covered by the describe above) — it adds the
//    "Goes to" retarget affordance the lens rows do not carry.

describe('⚡ Scene rules — activates the Rules lens, no transient tab', () => {
  const aside = (t: HTMLElement) => t.querySelector<HTMLElement>('aside')!;
  const isTransient = (b: HTMLButtonElement) =>
    (b.getAttribute('title') ?? '').startsWith('Editing:');
  const transientTab = (a: HTMLElement) =>
    [...a.querySelectorAll<HTMLButtonElement>('button')].find(isTransient);
  /** The ⚡ button in the MARKUP column (not the rail). */
  const sceneRulesShortcut = (t: HTMLElement) =>
    [...t.querySelectorAll<HTMLButtonElement>('main button')].find(
      (b) => (b.textContent ?? '').trim() === 'Scene rules'
    );
  const sceneRulesHeading = (t: HTMLElement) =>
    [...t.querySelectorAll<HTMLElement>('aside h3')].find(
      (h) => (h.textContent ?? '').trim() === 'Scene rules'
    );
  /** The base lens tab whose accent underline marks it active. */
  const activeBaseTab = (a: HTMLElement) =>
    [...a.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.getAttribute('aria-current') === 'true' && !isTransient(b)
    );

  afterEach(() => {
    requestedLens.set(null);
    inspectorPanel.setCollapsed(false);
  });

  it('a bare Scene: ⚡ switches the rail from Paths to Rules with NO transient tab', () => {
    currentScenario.set(baseScenario([node()]));
    mounted = mountEditor('n1');
    const { target } = mounted;
    flushSync();

    // a bare Scene lands on Paths (Decision's default lens); nothing transient yet
    let a = aside(target);
    expect(activeBaseTab(a)!.textContent).toContain('Paths');
    expect(transientTab(a)).toBeUndefined();

    sceneRulesShortcut(target)!.click();
    flushSync();

    a = aside(target);
    expect(activeBaseTab(a)!.textContent).toContain('Rules');
    // the merge: NO scene-scoped transient tab is opened
    expect(transientTab(a)).toBeUndefined();
    // …and the Scene-rules section is on screen
    expect(sceneRulesHeading(target)).toBeTruthy();
  });

  it('focus lands on the Scene-rules heading — announced, not a silent scroll', () => {
    currentScenario.set(baseScenario([node()]));
    mounted = mountEditor('n1');
    const { target } = mounted;
    flushSync();

    sceneRulesShortcut(target)!.click();
    flushSync();

    const heading = sceneRulesHeading(target)!;
    expect(heading.tagName).toBe('H3');
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(heading);
    // the section is NAMED by that heading, so AT announces the region too
    const section = heading.closest('section')!;
    expect(section.getAttribute('aria-labelledby')).toBe(heading.id);
  });

  it('a COLLAPSED rail is un-collapsed — the shortcut is never a dead click', () => {
    currentScenario.set(baseScenario([node()]));
    inspectorPanel.setCollapsed(true);
    mounted = mountEditor('n1');
    const { target } = mounted;
    flushSync();
    expect(get(inspectorPanel).collapsed).toBe(true);

    sceneRulesShortcut(target)!.click();
    flushSync();

    expect(get(inspectorPanel).collapsed).toBe(false);
    expect(sceneRulesHeading(target)).toBeTruthy();
  });

  it('a Paths-lens selection also un-collapses the rail (the same dead click)', () => {
    const src = node({
      id: 'n1',
      data: {
        title: 'Branch',
        content: 'Choose',
        outputs: [{ id: 'c1', type: 'button', label: 'Go', order: 0 }],
      },
    });
    const dst = node({ id: 'n2', data: { title: 'Next', content: '' } });
    const edge = { id: 'e1', source: 'n1', sourceHandle: 'c1', target: 'n2' } as ScenarioEdge;
    currentScenario.set(baseScenario([src, dst], [edge]));
    inspectorPanel.setCollapsed(true);
    mounted = mountEditor('n1');
    const { target } = mounted;
    flushSync();
    expect(get(inspectorPanel).collapsed).toBe(true);

    // the per-choice ⚡ entry on the Paths row opens the choice's transient tab
    const rulesEntry = [...target.querySelectorAll<HTMLButtonElement>('aside button')].find((b) =>
      (b.getAttribute('title') ?? '').startsWith('WHEN / IF / DO')
    );
    expect(rulesEntry).toBeTruthy();
    rulesEntry!.click();
    flushSync();

    expect(get(inspectorPanel).collapsed).toBe(false);
  });

  // Owner, 2026-08-17: "there's nothing that says inspector that you can click
  // to collapse or expand". The collapse already worked and the collapsed slim
  // rail could expand again — what was missing was the way IN, so the panel
  // could only be collapsed from the resize handle, which is not where anyone
  // looks. This is the symmetric twin of the Explorer's clickable word.
  describe('INSPECTOR handle — symmetry with the Explorer', () => {
    const handle = (t: HTMLElement) =>
      t.querySelector<HTMLButtonElement>('[data-inspector-handle]');

    it('labels the rail with a real button, like the Explorer does', () => {
      currentScenario.set(baseScenario([node()]));
      inspectorPanel.setCollapsed(false);
      mounted = mountEditor('n1');
      const b = handle(mounted.target)!;
      expect(b).toBeTruthy();
      expect(b.tagName).toBe('BUTTON');
      expect(b.textContent?.trim()).toBe('Inspector');
    });

    it('collapses the rail on click — the affordance that did not exist', () => {
      currentScenario.set(baseScenario([node()]));
      inspectorPanel.setCollapsed(false);
      mounted = mountEditor('n1');
      flushSync();
      expect(get(inspectorPanel).collapsed).toBe(false);
      handle(mounted.target)!.click();
      flushSync();
      expect(get(inspectorPanel).collapsed).toBe(true);
    });

    it('toggles back, so the one control does both directions', () => {
      currentScenario.set(baseScenario([node()]));
      inspectorPanel.setCollapsed(false);
      mounted = mountEditor('n1');
      flushSync();
      handle(mounted.target)!.click();
      flushSync();
      handle(mounted.target)!.click();
      flushSync();
      expect(get(inspectorPanel).collapsed).toBe(false);
    });

    it('reports its state to assistive tech and names the action it will do', () => {
      currentScenario.set(baseScenario([node()]));
      inspectorPanel.setCollapsed(false);
      mounted = mountEditor('n1');
      flushSync();
      const b = handle(mounted.target)!;
      expect(b.getAttribute('aria-expanded')).toBe('true');
      expect(b.getAttribute('aria-label')).toBe('Collapse the Inspector');
      b.click();
      flushSync();
      const after = handle(mounted.target)!;
      expect(after.getAttribute('aria-expanded')).toBe('false');
      expect(after.getAttribute('aria-label')).toBe('Expand the Inspector');
    });
  });

  it('"Logic" is retired from the rail — the Rules vocabulary names itself', () => {
    currentScenario.set(baseScenario([node()]));
    mounted = mountEditor('n1');
    const { target } = mounted;
    flushSync();
    sceneRulesShortcut(target)!.click();
    flushSync();

    const a = aside(target);
    expect(a.textContent).not.toContain('Logic');
    expect(a.textContent).not.toContain('logic');
    for (const el of a.querySelectorAll('*')) {
      expect(el.getAttribute('title') ?? '').not.toContain('ogic');
      expect(el.getAttribute('aria-label') ?? '').not.toContain('ogic');
    }
    // …and the shortcut that got us here says nothing about "Logic" either
    const btn = sceneRulesShortcut(target)!;
    expect(btn.textContent).not.toContain('ogic');
    expect(btn.getAttribute('title') ?? '').not.toContain('ogic');
  });
});

// Owner, 2026-08-17: "the whole word inspector on hover needs to be like
// explorer where it actually expands out." The word was an inert aria-hidden
// span, so clicking the obvious target did nothing.
describe('collapsed Inspector rail — the word expands it', () => {
  const railButton = (t: HTMLElement) =>
    [...t.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.getAttribute('aria-label') === 'Expand the Inspector'
    );

  it('puts the vertical word INSIDE the expand button, like the Explorer', () => {
    currentScenario.set(baseScenario([node()]));
    inspectorPanel.setCollapsed(true);
    mounted = mountEditor('n1');
    flushSync();
    const b = railButton(mounted.target)!;
    expect(b).toBeTruthy();
    expect(b.textContent?.trim()).toBe('Inspector');
    // and nothing inert is left carrying the word
    const inert = [...mounted.target.querySelectorAll('[aria-hidden="true"]')].filter(
      (n) => n.textContent?.trim() === 'Inspector'
    );
    expect(inert).toHaveLength(0);
  });

  it('expands when the word is clicked', () => {
    currentScenario.set(baseScenario([node()]));
    inspectorPanel.setCollapsed(true);
    mounted = mountEditor('n1');
    flushSync();
    expect(get(inspectorPanel).collapsed).toBe(true);
    railButton(mounted.target)!.click();
    flushSync();
    expect(get(inspectorPanel).collapsed).toBe(false);
  });
});
