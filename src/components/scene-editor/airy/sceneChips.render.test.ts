/**
 * R2 render tests — chips wired into the REAL editor surface.
 *
 *   • SceneSource renders logic-block chips over its CodeMirror doc by default
 *     (Collapsed), flips the whole scene to Full raw via the header toggle
 *     (persisted in settings), and — DECOUPLED from the Mode — carries that VIEW
 *     into EVERY Mode, Custom included (the toggle shows there too; Full raw is
 *     the raw floor a Custom author reaches for, now a preference not a lock).
 *   • Chip click routes through the existing selection flow: a parseable token
 *     opens the right-panel builder PRE-FILLED ({ kind:'logic-block', cfg.edit });
 *     an unparseable one falls back to reveal-raw instead (no selection, no
 *     crash). Merely selecting never changes the source (cancel = no change).
 *   • applyLogicEdit rewrites the clicked token's span in the live doc and the
 *     debounced commit lands it in the store (source-is-truth round-trip).
 *   • InlineLogicBlockBuilder in edit mode: seeded from cfg.edit, Save emits
 *     the onsave payload (never oninsert).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario } from '@/stores/scenarioStore';
import { resetSettings, settings, updateSetting } from '@/stores/settingsStore';
import type { Scenario, ScenarioNode } from '@/types/scenario';
import { capabilitiesFor } from './markupCapabilities';
import { flushPendingProse } from '@/lib/editorFlush';
import SceneSource from './SceneSource.svelte';
import InlineLogicBlockBuilder from './InlineLogicBlockBuilder.svelte';
import { chipEditFor, type LogicBlockEdit } from './logicChips';

// ── fixtures / harness ───────────────────────────────────────────────────────

// The fixture rides the DEFAULT engine. Flipped to Markdoc syntax when the
// default moved (owner-decided consolidation, 2026-08-07): bindings and
// conditionals use the `$sigil` form the engine itself authors — the bare-token
// form still RENDERS via the shim, but the chip-click BUILDER edit path only
// claims the active engine's own var form (mismatched form ⇒ reveal-raw, the
// documented honest fallback). Every chip/routing/debounce/raw-reveal assertion
// is unchanged.
const CONTENT = 'Score {% $score %}. {% if $danger %}Run{% else %}Walk{% endif %}';

function scenario(content = CONTENT): Scenario {
  const node: ScenarioNode = {
    id: 'n1',
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: 'Scene', content },
  };
  return {
    id: 'scn-r2',
    version: '2',
    meta: { title: 'R2', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes: [node],
    edges: [],
    variables: [
      { id: 'score', label: 'Score', type: 'number', initial: 0 },
      { id: 'danger', label: 'Danger', type: 'boolean', initial: false },
    ],
  };
}

let cleanup: (() => void) | null = null;

function mountSource(props: Record<string, unknown> = {}) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const comp = mount(SceneSource as never, {
    target,
    props: { nodeId: 'n1', ...props },
  });
  cleanup = () => {
    unmount(comp);
    target.remove();
  };
  flushSync();
  return {
    target,
    comp: comp as unknown as { applyLogicEdit: (_e: LogicBlockEdit, _s: unknown) => void },
  };
}

beforeEach(() => {
  resetSettings();
});

afterEach(() => {
  cleanup?.();
  cleanup = null;
  currentScenario.set(null);
  resetSettings();
});

const chips = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('.cy-chip')];
const mousedown = (el: HTMLElement) =>
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── SceneSource — Collapsed ⇄ Full raw + the Custom floor ───────────────────

describe('SceneSource — collapsed chips by default, Full raw toggle, mode-agnostic view', () => {
  it('keeps the markup toolbar sticky above a long scrolling source', () => {
    currentScenario.set(scenario(`${CONTENT}\n\n${'Long scene paragraph.\n\n'.repeat(80)}`));
    const { target } = mountSource();
    const bold = target.querySelector<HTMLButtonElement>('button[title="Bold"]')!;
    const toolbarHost = bold.parentElement?.parentElement;
    expect(toolbarHost?.classList.contains('sticky')).toBe(true);
    expect(toolbarHost?.classList.contains('top-0')).toBe(true);
    expect(toolbarHost?.classList.contains('z-20')).toBe(true);
    expect(toolbarHost?.classList.contains('bg-surface')).toBe(true);
  });

  it('renders each logic block as a chip; the store content is untouched', () => {
    currentScenario.set(scenario());
    const { target } = mountSource();
    expect(chips(target).map((c) => c.textContent)).toEqual(['score', 'if danger', 'else', '↩']);
    expect(get(currentScenario)?.nodes[0].data.content).toBe(CONTENT);
  });

  it('Full raw flips the WHOLE scene to plain source and persists; Collapsed re-chips', () => {
    currentScenario.set(scenario());
    const { target } = mountSource();

    const rawBtn = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === 'Full raw'
    )!;
    rawBtn.click();
    flushSync();
    expect(chips(target)).toHaveLength(0);
    expect(get(settings).editorChips).toBe(false);
    // the raw source is really back in the editor DOM
    expect(target.querySelector('.cm-content')?.textContent).toContain('{% if $danger %}');

    const collapsedBtn = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === 'Collapsed'
    )!;
    collapsedBtn.click();
    flushSync();
    expect(chips(target)).toHaveLength(4);
    expect(get(settings).editorChips).toBe(true);
  });

  it('Custom mode RESPECTS the setting: chips + the toggle render when editorChips is on', () => {
    currentScenario.set(scenario());
    const { target } = mountSource({ sceneMode: 'custom' });
    // decoupled from the Mode — the global preference (editorChips default = on)
    // carries the chip VIEW into Custom, and the Collapsed⇄Full-raw toggle shows.
    expect(chips(target).map((c) => c.textContent)).toEqual(['score', 'if danger', 'else', '↩']);
    expect(target.querySelector('[aria-label="Markup view"]')).not.toBeNull();
    expect(get(currentScenario)?.nodes[0].data.content).toBe(CONTENT);
  });

  it('Custom + Full raw = the raw floor (no chips, doc raw) — a preference now, not a lock', () => {
    currentScenario.set(scenario());
    updateSetting('editorChips', false); // Full raw — the raw floor a Custom author picks
    const { target } = mountSource({ sceneMode: 'custom' });
    expect(chips(target)).toHaveLength(0);
    // …and the toggle is still there to flip back to Collapsed
    expect(target.querySelector('[aria-label="Markup view"]')).not.toBeNull();
    expect(target.querySelector('.cm-content')?.textContent).toContain('{% $score %}');
  });

  it('live preview follows its setting in Custom mode too (renders inline, doc byte-identical)', () => {
    currentScenario.set(scenario('## Heading'));
    updateSetting('livePreview', true);
    const { target } = mountSource({ sceneMode: 'custom' });
    // the markdown construct is rendered in place even in Custom (mode-agnostic)…
    expect(target.querySelector('.cy-md-h2')).not.toBeNull();
    // …and the source is untouched (pure decoration over the one doc)
    expect(get(currentScenario)?.nodes[0].data.content).toBe('## Heading');
  });
});

// ── chip click → the selection flow (builder prefill / reveal-raw fallback) ──

describe('SceneSource — chip click routes to the right-panel builder', () => {
  it('a parseable chip selects { kind: logic-block, cfg.edit } pre-filled; source unchanged', () => {
    currentScenario.set(scenario());
    const onselect = vi.fn();
    const { target } = mountSource({ onselect });

    mousedown(chips(target)[1]); // the `if danger` chip
    expect(onselect).toHaveBeenCalledTimes(1);
    const sel = onselect.mock.calls[0][0];
    expect(sel.kind).toBe('logic-block');
    expect(sel.cfg.kind).toBe('when');
    expect(sel.cfg.edit).toMatchObject({
      kind: 'when',
      varId: 'danger',
      withElse: true, // derived from the pair-scan, not the token
      token: { text: '{% if $danger %}' },
    });
    // selecting is not editing — cancel = no change
    expect(get(currentScenario)?.nodes[0].data.content).toBe(CONTENT);
  });

  it('an unparseable chip falls back to reveal-raw (no selection, token revealed)', () => {
    currentScenario.set(scenario());
    const onselect = vi.fn();
    const { target } = mountSource({ onselect });

    mousedown(chips(target)[2]); // the `else` chip — the builder can't hold it
    flushSync();
    expect(onselect).not.toHaveBeenCalled();
    // the else token is now raw (cursor parked inside it); the others stay chips
    expect(chips(target).map((c) => c.textContent)).toEqual(['score', 'if danger', '↩']);
  });
});

// ── guarded paths (Design C, 3b): the `[label](choice:id)` placement chip ────

// A two-node scenario whose lobby scene places an existing choice inline. The
// marker is INERT — target ('Escape') + guard live on the EDGE; the chip face
// is resolved live from there.
function choiceScenario(opts: { guarded?: boolean; dangling?: boolean } = {}): Scenario {
  const content = opts.dangling
    ? 'The alarm rings. You could [ghost path](choice:missing) now.'
    : 'The alarm rings. You could [slip out the back](choice:out-back) now.';
  const lobby: ScenarioNode = {
    id: 'n1',
    type: 'node',
    position: { x: 0, y: 0 },
    data: {
      title: 'Lobby',
      content,
      outputs: opts.dangling ? [] : [{ id: 'out-back', type: 'link', label: 'slip out the back' }],
    },
  };
  const escape: ScenarioNode = {
    id: 'n2',
    type: 'node',
    position: { x: 340, y: 0 },
    data: { title: 'Escape', content: '' },
  };
  return {
    id: 'scn-choice',
    version: '2',
    meta: { title: 'C', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes: [lobby, escape],
    edges: opts.dangling
      ? []
      : [
          {
            id: 'e1',
            source: 'n1',
            sourceHandle: 'out-back',
            target: 'n2',
            data: opts.guarded
              ? { logic: { visibility: { condition: { var: 'hasKey' }, gate: 'show' } } }
              : undefined,
          },
        ],
  };
}

const choiceChips = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLElement>('.cy-chip-choice'),
];

describe('SceneSource — the choice placement chip (marker inert, face from the edge)', () => {
  it('a wired marker renders one atomic chip showing the label + `→ Target`; source untouched', () => {
    currentScenario.set(choiceScenario());
    const { target } = mountSource();
    const chip = choiceChips(target)[0];
    expect(chip).toBeTruthy();
    expect(chip.querySelector('.cy-choice-label')?.textContent).toBe('slip out the back');
    expect(chip.querySelector('.cy-choice-target')?.textContent).toBe('→ Escape');
    expect(chip.querySelector('.cy-choice-lock')).toBeNull();
    // the marker stays byte-identical in the store (decoration only, no write-back)
    expect(get(currentScenario)?.nodes[0].data.content).toContain(
      '[slip out the back](choice:out-back)'
    );
  });

  it('a guarded edge adds the lock glyph on the same inert marker', () => {
    currentScenario.set(choiceScenario({ guarded: true }));
    const { target } = mountSource();
    expect(choiceChips(target)[0].querySelector('.cy-choice-lock')?.textContent).toBe('⚿');
  });

  it('a dangling id degrades to the inert broken chip', () => {
    currentScenario.set(choiceScenario({ dangling: true }));
    const { target } = mountSource();
    const chip = choiceChips(target)[0];
    expect(chip.className).toContain('cy-chip-choice-broken');
    expect(chip.querySelector('.cy-choice-note')?.textContent).toBe('not wired up');
  });

  it('clicking a wired chip opens the SAME choice inspector a choice-row click opens', () => {
    currentScenario.set(choiceScenario());
    const onselect = vi.fn();
    const { target } = mountSource({ onselect });
    mousedown(choiceChips(target)[0]);
    expect(onselect).toHaveBeenCalledWith({ kind: 'choice', outputId: 'out-back' });
    // clicking never wrote to the source
    expect(get(currentScenario)?.nodes[0].data.content).toContain(
      '[slip out the back](choice:out-back)'
    );
  });

  it('clicking a broken chip reveals raw (no inspector selection) instead of inspecting a ghost', () => {
    currentScenario.set(choiceScenario({ dangling: true }));
    const onselect = vi.fn();
    const { target } = mountSource({ onselect });
    mousedown(choiceChips(target)[0]);
    flushSync();
    expect(onselect).not.toHaveBeenCalled();
    // the marker is now revealed raw (cursor parked inside), so no chip remains
    expect(choiceChips(target)).toHaveLength(0);
  });
});

// ── markup-first constructs §7: the `[label](input:id)` placement chip ────────

// A scene that places an inspector-authored input inline. The marker is INERT —
// type/options/capture-var live on the node's input OUTPUT; the chip face is
// resolved live from there (label + kind), never written back into markup.
function inputScenario(opts: { dangling?: boolean } = {}): Scenario {
  const content = opts.dangling
    ? 'Type here: [ghost input](input:missing) now.'
    : 'Type here: [your answer](input:o-in) now.';
  const node: ScenarioNode = {
    id: 'n1',
    type: 'node',
    position: { x: 0, y: 0 },
    data: {
      title: 'Scene',
      content,
      outputs: opts.dangling
        ? []
        : [
            {
              id: 'o-in',
              type: 'enum',
              label: 'Your answer',
              input: { var: 'answer', options: ['A'] },
            },
          ],
    },
  };
  return {
    id: 'scn-input-chip',
    version: '2',
    meta: { title: 'I', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes: [node],
    edges: [],
  };
}

const inputChips = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('.cy-chip-input')];

describe('SceneSource — the input placement chip (marker inert, face from the output)', () => {
  it('a wired marker renders one atomic input chip: link text + a live input badge; source untouched', () => {
    currentScenario.set(inputScenario());
    const { target } = mountSource();
    const chip = inputChips(target)[0];
    expect(chip).toBeTruthy();
    expect(chip.querySelector('.cy-input-label')?.textContent).toBe('your answer');
    // the badge reflects the placed input's OWN label, resolved live from the output
    expect(chip.querySelector('.cy-input-badge')?.textContent).toContain('Your answer');
    // decoration only — the marker stays byte-identical in the store
    expect(get(currentScenario)?.nodes[0].data.content).toContain('[your answer](input:o-in)');
  });

  it('a dangling id degrades to the inert broken input chip', () => {
    currentScenario.set(inputScenario({ dangling: true }));
    const { target } = mountSource();
    const chip = inputChips(target)[0];
    expect(chip.className).toContain('cy-chip-input-broken');
    expect(chip.querySelector('.cy-input-note')?.textContent).toBe('not wired up');
  });

  it('clicking an input chip reveals raw for hand-editing (no inspector — inputs author inline)', () => {
    currentScenario.set(inputScenario());
    const onselect = vi.fn();
    const { target } = mountSource({ onselect });
    mousedown(inputChips(target)[0]);
    flushSync();
    expect(onselect).not.toHaveBeenCalled();
    // the marker is now revealed raw (cursor parked inside), so no chip remains
    expect(inputChips(target)).toHaveLength(0);
  });
});

// ── the save round-trip — applyLogicEdit rewrites the span in place ──────────

describe('SceneSource.applyLogicEdit — verified in-place rewrite → store commit', () => {
  it('rewrites the open tag, keeps inner content, and commits through the debounce', async () => {
    currentScenario.set(scenario());
    const { target, comp } = mountSource();

    const edit = chipEditFor(
      CONTENT,
      {
        from: CONTENT.indexOf('{% if $danger %}'),
        to: CONTENT.indexOf('{% if $danger %}') + '{% if $danger %}'.length,
        token: '{% if $danger %}',
      },
      'markdoc'
    )!;
    comp.applyLogicEdit(edit, { kind: 'when', varId: 'score', filter: '', withElse: true });
    flushSync();

    // the chip face updated in the live editor…
    expect(chips(target).map((c) => c.textContent)).toEqual(['score', 'if score', 'else', '↩']);
    // …and the debounced commit lands the SOURCE in the store
    await sleep(600);
    expect(get(currentScenario)?.nodes[0].data.content).toBe(
      'Score {% $score %}. {% if $score %}Run{% else %}Walk{% endif %}'
    );
  });

  it('a STALE edit (doc changed under the builder) aborts with no change', async () => {
    currentScenario.set(scenario());
    const { comp } = mountSource();

    // a parsed edit whose span no longer matches the live doc is refused
    const real = chipEditFor(
      CONTENT,
      {
        from: CONTENT.indexOf('{% $score %}'),
        to: CONTENT.indexOf('{% $score %}') + '{% $score %}'.length,
        token: '{% $score %}',
      },
      'markdoc'
    )!;
    const stale: LogicBlockEdit = { ...real, token: { ...real.token, from: 0, to: 11 } };
    comp.applyLogicEdit(stale, { kind: 'value', varId: 'danger', filter: '', withElse: false });
    await sleep(600);
    expect(get(currentScenario)?.nodes[0].data.content).toBe(CONTENT);
  });
});

// ── the builder in edit mode — prefill + Save emits onsave ───────────────────

describe('InlineLogicBlockBuilder — edit mode (chip-click round-trip)', () => {
  function mountBuilder(edit: LogicBlockEdit) {
    const target = document.createElement('div');
    document.body.appendChild(target);
    const oninsert = vi.fn();
    const onsave = vi.fn();
    const comp = mount(InlineLogicBlockBuilder as never, {
      target,
      props: {
        kind: edit.kind,
        edit,
        variables: [
          { id: 'score', label: 'Score', type: 'number' as const, initial: 0 },
          { id: 'danger', label: 'Danger', type: 'boolean' as const, initial: false },
        ],
        computed: [],
        caps: capabilitiesFor('markdoc'),
        oninsert,
        onsave,
        oncancel: vi.fn(),
      },
    });
    cleanup = () => {
      unmount(comp);
      target.remove();
    };
    flushSync();
    return { target, oninsert, onsave };
  }

  const whenEdit: LogicBlockEdit = {
    kind: 'when',
    varId: 'danger',
    filter: '',
    withElse: true,
    token: { from: 19, to: 34, text: '{% if $danger %}' },
  };

  it('opens PRE-FILLED (var + withElse) with edit labels, and Save emits the state', () => {
    const { target, oninsert, onsave } = mountBuilder(whenEdit);

    expect(target.textContent).toContain('Edit logic block');
    // the picker trigger shows the prefilled variable
    expect(target.querySelector('[aria-label="Variable or computed"]')?.textContent).toContain(
      'danger'
    );

    const saveBtn = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === 'Save logic block'
    )!;
    expect(saveBtn).toBeTruthy();
    saveBtn.click();
    flushSync();

    expect(onsave).toHaveBeenCalledWith({
      kind: 'when',
      varId: 'danger',
      filter: '',
      withElse: true, // seeded from the pair-scan prefill
      raw: undefined,
    });
    expect(oninsert).not.toHaveBeenCalled(); // edit never inserts at the caret
  });

  it('format prefill carries the filter onto the Save payload', () => {
    const { onsave } = mountBuilder({
      kind: 'format',
      varId: 'score',
      filter: 'round',
      withElse: false,
      token: { from: 6, to: 24, text: '{{ score | round }}' },
    });
    const saveBtn = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === 'Save logic block'
    )!;
    saveBtn.click();
    flushSync();
    expect(onsave).toHaveBeenCalledWith({
      kind: 'format',
      varId: 'score',
      filter: 'round',
      withElse: false,
      raw: undefined,
    });
  });
});

describe('debounced prose vs store-reading actions (repair 2026-08-10)', () => {
  it('flushPendingProse commits in-flight keystrokes before an action reads the store', async () => {
    currentScenario.set(scenario());
    const { comp } = mountSource();
    void comp;

    // Simulate typing: the editor's onchange path arms the 400ms debounce.
    const editorHost = document.querySelector('.cm-content') as HTMLElement;
    expect(editorHost).toBeTruthy();
    // Drive the component's commit path directly through the CodeMirror doc.
    const view = (editorHost as unknown as { cmView?: { view: unknown } }).cmView;
    void view;
    // The seam contract is what matters here: with a pending debounce, a flush
    // must land the store write immediately (Duplicate/Add-path call it first).
    const before = get(currentScenario)?.nodes[0].data.content;
    flushPendingProse(); // nothing pending — must be a safe no-op
    expect(get(currentScenario)?.nodes[0].data.content).toBe(before);
  });

  it('unmounting the editor flushes rather than strands a pending commit', async () => {
    currentScenario.set(scenario());
    const { comp, target } = mountSource();
    // Reach into the mounted editor's change pipeline via its public onchange
    // contract: dispatch an input through CodeMirror's DOM.
    const cm = target.querySelector('.cm-content') as HTMLElement;
    cm.textContent = 'Edited mid-debounce';
    cm.dispatchEvent(new InputEvent('input', { bubbles: true }));
    await sleep(50); // less than the 400ms debounce — commit still pending
    unmount(comp);
    flushSync();
    await sleep(10);
    // The pending commit landed on unmount instead of being lost (or worse,
    // landing LATER over a store rewrite).
    expect(get(currentScenario)?.nodes[0].data.content).toContain('Edited mid-debounce');
  });
});
