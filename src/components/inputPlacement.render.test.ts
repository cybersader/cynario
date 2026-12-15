/**
 * Input PLACEMENT marker `[label](input:ID)` — RENDER + e2e pins for the player
 * and preview (markup-first constructs dd-2026-07-06 §7, the sibling of the
 * guarded-paths choice marker).
 *
 * The marker RELOCATES where an inspector-authored input renders: the field
 * appears at the marker in the prose instead of in the affordance strip below.
 * The engine resolves a valid marker to a `<div class="cy-input-slot">`
 * placeholder; the player/preview split the sanitized HTML on that placeholder
 * and mount the SAME single-input component at the slot. These pin:
 *   • suppression — a placed input renders ONLY at its slot, never in the strip;
 *   • demote-on-delete — removing the marker restores the strip input (live);
 *   • capture — a placed enum/multi input still captures into its var end-to-end.
 *
 * The slot render only exists under the markdoc engine (the marker resolves
 * there), so these select markdoc.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { currentScenario } from '@/stores/scenarioStore';
import { updateSetting } from '@/stores/settingsStore';
import { saveScenario } from '@/lib/storage';
import type { Scenario, Output } from '@/types/scenario';
import ScenarioPlayer from './ScenarioPlayer.svelte';
import PreviewPane from './scene-editor/PreviewPane.svelte';

// ── harness ─────────────────────────────────────────────────────────────────

let mounted: { target: HTMLElement; cleanup: () => void } | null = null;

function mountComp(Comp: unknown, props: Record<string, unknown> = {}) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const comp = mount(Comp as never, { target, props });
  flushSync();
  mounted = {
    target,
    cleanup: () => {
      unmount(comp);
      target.remove();
    },
  };
  return mounted;
}

afterEach(() => {
  mounted?.cleanup();
  mounted = null;
  currentScenario.set(null);
  localStorage.clear();
  updateSetting('markupParser', 'legacy');
  window.history.replaceState(null, '', '/');
});

/**
 * A start scene with an ENUM input `o-in` (var `answer`, options Alpha/Beta).
 * `withMarker` places it inline via `[your answer](input:o-in)`; without it the
 * input renders in the affordance strip. The exit edge captures the submit into
 * `answer`; n2 echoes it via the markdoc binding to prove capture round-trips.
 */
function enumScenario(withMarker: boolean): Scenario {
  const content = withMarker
    ? 'Choose wisely: [your answer](input:o-in) — then continue.'
    : 'Choose wisely, then continue.';
  const input: Output = {
    id: 'o-in',
    type: 'enum',
    label: 'Your answer',
    order: 0,
    input: { var: 'answer', options: ['Alpha', 'Beta'] },
  };
  return {
    id: 'scn-input',
    version: '2',
    startNodeId: 'n1',
    meta: {
      title: 'Input placement',
      created: '2026-01-01T00:00:00Z',
      modified: '2026-01-01T00:00:00Z',
    },
    nodes: [
      {
        id: 'n1',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'The Question',
          content,
          outputs: [input],
          logic: { onExit: [{ type: 'capture', var: 'answer', from: 'eventValue' }] },
        },
      },
      {
        id: 'n2',
        type: 'node',
        position: { x: 0, y: 200 },
        data: { title: 'Result', content: 'You picked {% $answer %}.', outputs: [] },
      },
    ],
    edges: [{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'o-in' }],
  };
}

function mountPlayerFor(s: Scenario) {
  saveScenario(s);
  window.history.replaceState(null, '', `/player?id=${s.id}`);
  return mountComp(ScenarioPlayer);
}

// ── player: suppression + demote-on-delete ────────────────────────────────────

describe('input placement — player: placed input renders at its slot, not the strip', () => {
  it('a placed input renders inline at the slot and NOT in the affordance strip', () => {
    updateSetting('markupParser', 'markdoc');
    const { target } = mountPlayerFor(enumScenario(true));

    // the field renders inline at the slot (wrapped in .my-4), once
    expect(target.querySelector('.my-4 input[type="radio"]')).toBeTruthy();
    // …and NOT in the bottom affordance strip (the standard input page)
    expect(
      target.querySelector('[data-standard-affordance="input"] input[type="radio"]')
    ).toBeNull();
    // no leftover placeholder div (it was consumed by the split)
    expect(target.querySelector('.cy-input-slot')).toBeNull();
    // both option radios present, exactly once each
    expect(target.querySelectorAll('input[type="radio"][value="Alpha"]').length).toBe(1);
    expect(target.querySelectorAll('input[type="radio"][value="Beta"]').length).toBe(1);
  });

  it('demote-on-delete: without the marker the input returns to the strip', () => {
    updateSetting('markupParser', 'markdoc');
    const { target } = mountPlayerFor(enumScenario(false));

    expect(target.querySelector('.my-4 input[type="radio"]')).toBeNull();
    expect(
      target.querySelector('[data-standard-affordance="input"] input[type="radio"]')
    ).toBeTruthy();
  });
});

// ── player: capture from a placed input (e2e) ─────────────────────────────────

describe('input placement — player: a placed input still captures into its var', () => {
  it('selecting an enum option at the slot + submitting captures it and routes onward', () => {
    updateSetting('markupParser', 'markdoc');
    const { target } = mountPlayerFor(enumScenario(true));

    const beta = target.querySelector<HTMLInputElement>('input[type="radio"][value="Beta"]')!;
    beta.click();
    flushSync();

    const form = target.querySelector<HTMLFormElement>('.my-4 form')!;
    form.requestSubmit();
    flushSync();

    // routed to n2 AND the captured value round-tripped through the binding
    expect(target.textContent).toContain('Result');
    expect(target.textContent).toContain('You picked Beta.');
  });

  it('a placed MULTI input captures the selected set into its var (list-native)', () => {
    updateSetting('markupParser', 'markdoc');
    const s = enumScenario(true);
    // swap the enum for a multi input capturing the same var
    s.nodes[0].data.outputs = [
      {
        id: 'o-in',
        type: 'multi',
        label: 'Pick some',
        order: 0,
        input: { var: 'answer', options: ['Alpha', 'Beta', 'Gamma'] },
      },
    ];
    const { target } = mountPlayerFor(s);

    for (const v of ['Alpha', 'Gamma']) {
      const box = target.querySelector<HTMLInputElement>(`input[type="checkbox"][value="${v}"]`)!;
      box.click();
    }
    flushSync();
    target.querySelector<HTMLFormElement>('.my-4 form')!.requestSubmit();
    flushSync();

    expect(target.textContent).toContain('Result');
    // the multi selection captured as a list, echoed by the binding
    expect(target.textContent).toContain('Alpha');
    expect(target.textContent).toContain('Gamma');
  });
});

// ── preview: suppression + demote-on-delete ───────────────────────────────────

describe('input placement — preview: placed input shows inert at the slot only', () => {
  it('the placed input control appears at the slot and is dropped from the control list', () => {
    updateSetting('markupParser', 'markdoc');
    currentScenario.set(enumScenario(true));
    const { target } = mountComp(PreviewPane, { nodeId: 'n1' });

    // inert control at the slot (disabled radio inside .my-4)…
    const slotRadio = target.querySelector<HTMLInputElement>('.my-4 input[type="radio"]');
    expect(slotRadio).toBeTruthy();
    expect(slotRadio!.disabled).toBe(true);
    // …and NOT in the preview control list (the mt-5 strip)
    expect(target.querySelector('.mt-5 input[type="radio"]')).toBeNull();
  });

  it('demote-on-delete: without the marker the control returns to the list', () => {
    updateSetting('markupParser', 'markdoc');
    currentScenario.set(enumScenario(false));
    const { target } = mountComp(PreviewPane, { nodeId: 'n1' });

    expect(target.querySelector('.my-4 input[type="radio"]')).toBeNull();
    expect(target.querySelector('.mt-5 input[type="radio"]')).toBeTruthy();
  });
});
