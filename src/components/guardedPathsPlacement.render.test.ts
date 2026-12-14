/**
 * Guarded-paths slice 3c — RENDER pins for the inline PLACEMENT affordance in
 * the player and preview (Design C, dd-2026-07-03).
 *
 * A `[label](choice:id)` marker PLACES one of the node's choices inline. 3a's
 * markdoc renderer resolves a valid marker to `<a href="#" data-choice-id=ID>`;
 * 3c makes that live:
 *   • the player routes a click on the affordance through advanceVia (the SAME
 *     path a choice button takes — the runtime re-checks the gate at choose-time);
 *   • the duplicate button for a PLACED choice is suppressed in BOTH surfaces
 *     (a placed choice shows only inline, an unplaced one only as a button);
 *   • suppression is derived LIVE from the content, so deleting the marker
 *     demotes the choice back to a button for free (no persisted source.kind).
 *
 * The affordance only exists under the markdoc engine (3a lives there), so these
 * tests select markdoc. The button-suppression half is NOT parser-independent —
 * that was the dead-end bug: an engine that renders no affordance keeps the
 * button (see the legacy case below and scenePlacements.ts).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { currentScenario } from '@/stores/scenarioStore';
import { updateSetting } from '@/stores/settingsStore';
import { saveScenario } from '@/lib/storage';
import type { Scenario } from '@/types/scenario';
import ScenarioPlayer from './ScenarioPlayer.svelte';
import PreviewPane from './scene-editor/PreviewPane.svelte';

// ── harness ─────────────────────────────────────────────────────────────────

let mounted: { target: HTMLElement; cleanup: () => void } | null = null;

function mountComp(Comp: unknown, props: Record<string, unknown> = {}) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  // `as never`: Astro's client-directive default-export wrapper is a type-only
  // mismatch with Svelte's mount() (the mount runs fine).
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
  updateSetting('markupParser', 'legacy'); // restore the default
  window.history.replaceState(null, '', '/');
});

/**
 * A two-choice start scene. `withMarker` places `o-back` inline via a marker;
 * without it, both choices are only buttons. `o-back` → n2, `o-stay` → n3.
 */
function scenario(withMarker: boolean): Scenario {
  const content = withMarker
    ? 'The corridor forks. You could [slip out the back](choice:o-back) — or keep going.'
    : 'The corridor forks. You could slip out the back — or keep going.';
  return {
    id: 'scn-3c',
    version: '2',
    startNodeId: 'n1',
    meta: {
      title: 'Guarded 3c',
      created: '2026-01-01T00:00:00Z',
      modified: '2026-01-01T00:00:00Z',
    },
    nodes: [
      {
        id: 'n1',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'The Fork',
          content,
          outputs: [
            { id: 'o-back', type: 'button', label: 'Slip out the back', order: 0 },
            { id: 'o-stay', type: 'button', label: 'Keep going', order: 1 },
          ],
        },
      },
      {
        id: 'n2',
        type: 'node',
        position: { x: 0, y: 200 },
        data: { title: 'The Back Alley', content: 'You slipped out.', outputs: [] },
      },
      {
        id: 'n3',
        type: 'node',
        position: { x: 200, y: 200 },
        data: { title: 'Onward', content: 'You kept going.', outputs: [] },
      },
    ],
    edges: [
      { id: 'e-back', source: 'n1', target: 'n2', sourceHandle: 'o-back' },
      { id: 'e-stay', source: 'n1', target: 'n3', sourceHandle: 'o-stay' },
    ],
  };
}

function mountPlayerFor(s: Scenario) {
  saveScenario(s);
  window.history.replaceState(null, '', `/player?id=${s.id}`);
  return mountComp(ScenarioPlayer);
}

function choiceButton(root: HTMLElement, text: string): HTMLButtonElement | null {
  return (
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      (b.textContent ?? '').includes(text)
    ) ?? null
  );
}

// ── player ──────────────────────────────────────────────────────────────────

describe('3c player — placed choice: only inline, never a duplicate button', () => {
  it('a placed choice renders the inline affordance and NO duplicate button', () => {
    updateSetting('markupParser', 'markdoc');
    const { target } = mountPlayerFor(scenario(true));

    // the inline affordance is live (3a's data-choice-id), inside the content
    const affordance = target.querySelector<HTMLAnchorElement>('[data-choice-id="o-back"]');
    expect(affordance).toBeTruthy();
    // the affordance face is the marker's LINK TEXT (lower-case here), not the
    // output.label — label mirroring is a later slice (3d), deliberately.
    expect(affordance!.textContent).toContain('slip out the back');

    // …and its duplicate button is suppressed
    const buttons = [...target.querySelectorAll('button')].map((b) => b.textContent ?? '');
    expect(buttons.some((t) => t.includes('Slip out the back'))).toBe(false);
    // the UNPLACED choice still renders as a button
    expect(choiceButton(target, 'Keep going')).toBeTruthy();
  });

  it('clicking the inline affordance advances via that output (routed through advanceVia)', () => {
    updateSetting('markupParser', 'markdoc');
    const { target } = mountPlayerFor(scenario(true));

    const affordance = target.querySelector<HTMLAnchorElement>('[data-choice-id="o-back"]');
    affordance!.click();
    flushSync();

    // advanceVia(o-back) routed to n2 exactly like the button would have
    expect(target.textContent).toContain('The Back Alley');
  });

  it('demote-on-delete: removing the marker makes the button reappear (live derivation)', () => {
    updateSetting('markupParser', 'markdoc');
    const { target } = mountPlayerFor(scenario(false));

    // no marker → no inline affordance, and the choice is a normal button again
    expect(target.querySelector('[data-choice-id="o-back"]')).toBeNull();
    expect(choiceButton(target, 'Slip out the back')).toBeTruthy();
    expect(choiceButton(target, 'Keep going')).toBeTruthy();
  });

  it('under the legacy engine the button STAYS — the marker renders no affordance there', () => {
    // SUPERSEDED ASSERTION, inverted deliberately. This test used to require the
    // button to vanish on legacy too ("parser-independent button list"). That
    // engine-blind rule IS the dead end: legacy renders `[…](choice:id)` as inert
    // prose, so suppressing the button left the placed choice with no affordance
    // at all — and a Scene that places ALL of its choices (the bundled sample's
    // `n-contain`) became unplayable on the shipped default. Suppression now
    // requires the engine to have really emitted the live element
    // (src/lib/markup/scenePlacements.ts); on legacy it has not, so the button
    // is the only way forward and must be there.
    const { target } = mountPlayerFor(scenario(true));
    expect(target.querySelector('[data-choice-id="o-back"]')).toBeNull();
    expect(choiceButton(target, 'Slip out the back')).toBeTruthy();
    expect(choiceButton(target, 'Keep going')).toBeTruthy();
  });
});

// ── preview ─────────────────────────────────────────────────────────────────

describe('3c preview — placed choice control is suppressed', () => {
  it('placed choice shows inline only; its preview control is dropped, unplaced stays', () => {
    updateSetting('markupParser', 'markdoc');
    currentScenario.set(scenario(true));
    const { target } = mountComp(PreviewPane, { nodeId: 'n1' });

    // inline affordance present in the rendered body
    expect(target.querySelector('[data-choice-id="o-back"]')).toBeTruthy();
    // placed control suppressed; unplaced control kept
    const controls = [...target.querySelectorAll('button')].map((b) => b.textContent ?? '');
    expect(controls.some((t) => t.includes('Slip out the back'))).toBe(false);
    expect(controls.some((t) => t.includes('Keep going'))).toBe(true);
  });

  it('demote-on-delete: without the marker the control reappears', () => {
    updateSetting('markupParser', 'markdoc');
    currentScenario.set(scenario(false));
    const { target } = mountComp(PreviewPane, { nodeId: 'n1' });

    expect(target.querySelector('[data-choice-id="o-back"]')).toBeNull();
    const controls = [...target.querySelectorAll('button')].map((b) => b.textContent ?? '');
    expect(controls.some((t) => t.includes('Slip out the back'))).toBe(true);
  });
});

// ── slice 3d: guard-aware placed choice ───────────────────────────────────────

/**
 * A placed `[slip out the back](choice:o-back)`, but now `o-back`'s EDGE carries a
 * guard. `gate` picks the visibility mode and `pass` whether the guard is
 * satisfied at the CURRENT (initial) state:
 *   • show + fail   → gated OUT → renders as plain prose (no affordance, no button)
 *   • show + pass    → live affordance (data-choice-id)
 *   • disable + fail → shown-but-inert (cy-choice-disabled span, not clickable)
 */
function guarded(gate: 'show' | 'disable', pass: boolean): Scenario {
  const s = scenario(true);
  const condition = pass ? ({ '==': ['a', 'a'] } as unknown) : ({ '==': ['a', 'b'] } as unknown);
  const back = s.edges.find((e) => e.id === 'e-back')!;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (back as any).data = { logic: { visibility: { condition, gate, reason: 'Locked for now' } } };
  return s;
}

describe('3d player — placed choice reflects its EDGE GUARD inline', () => {
  it('guard FAILS (show) → renders as plain prose: no affordance, not clickable, no button', () => {
    updateSetting('markupParser', 'markdoc');
    const { target } = mountPlayerFor(guarded('show', false));

    // the label text survives mid-sentence…
    expect(target.textContent).toContain('slip out the back');
    // …but there is NO live affordance and NO disabled affordance
    expect(target.querySelector('[data-choice-id="o-back"]')).toBeNull();
    expect(target.querySelector('.cy-choice')).toBeNull();
    // and no button either (a hidden placed choice shows only as prose)
    expect(choiceButton(target, 'Slip out the back')).toBeNull();
    // the unguarded sibling is unaffected
    expect(choiceButton(target, 'Keep going')).toBeTruthy();
  });

  it('guard PASSES (show) → the live affordance is back (data-choice-id, clickable)', () => {
    updateSetting('markupParser', 'markdoc');
    const { target } = mountPlayerFor(guarded('show', true));

    const affordance = target.querySelector<HTMLAnchorElement>('[data-choice-id="o-back"]');
    expect(affordance).toBeTruthy();
    affordance!.click();
    flushSync();
    expect(target.textContent).toContain('The Back Alley');
  });

  it('guard FAILS (disable) → shown-but-inert cy-choice-disabled span, no data-choice-id', () => {
    updateSetting('markupParser', 'markdoc');
    const { target } = mountPlayerFor(guarded('disable', false));

    const disabled = target.querySelector('.cy-choice-disabled');
    expect(disabled).toBeTruthy();
    expect(disabled!.textContent).toContain('slip out the back');
    // not a routable affordance
    expect(target.querySelector('[data-choice-id="o-back"]')).toBeNull();
    // still not a duplicate button (placed)
    expect(choiceButton(target, 'Slip out the back')).toBeNull();
  });
});

describe('3d preview — guard evaluated at edit-time (initState)', () => {
  it('hidden-at-start guarded placed choice previews as plain prose', () => {
    updateSetting('markupParser', 'markdoc');
    currentScenario.set(guarded('show', false));
    const { target } = mountComp(PreviewPane, { nodeId: 'n1' });

    expect(target.textContent).toContain('slip out the back');
    expect(target.querySelector('[data-choice-id="o-back"]')).toBeNull();
    expect(target.querySelector('.cy-choice')).toBeNull();
  });

  it('passing guard previews as the live affordance', () => {
    updateSetting('markupParser', 'markdoc');
    currentScenario.set(guarded('show', true));
    const { target } = mountComp(PreviewPane, { nodeId: 'n1' });

    expect(target.querySelector('[data-choice-id="o-back"]')).toBeTruthy();
  });
});
