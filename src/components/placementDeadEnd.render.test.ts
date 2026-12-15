/**
 * NO DEAD ENDS — a Scene that PLACES its choices inline must still be playable
 * on every engine, and in every mode.
 *
 * The regression: suppression of the duplicate button was keyed on the placement
 * MARKER alone (`placedChoiceIds`), which is engine-blind. `n-contain` in the
 * bundled vendor-email sample places BOTH of its outputs, so on the shipped
 * `legacy` default — where the marker renders as inert prose — both buttons
 * disappeared and the Scene had no way forward. Measured in a real browser
 * before the fix: 0 buttons and 0 inline affordances on legacy AND remark.
 * (`n-b-computed` in the markup bake-off sample is the same shape.)
 *
 * These tests mount the REAL player on the REAL bundled sample and assert the
 * property that matters: at least one affordance the player can actually act on.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { currentScenario } from '@/stores/scenarioStore';
import { updateSetting } from '@/stores/settingsStore';
import { saveScenario } from '@/lib/storage';
import { createVendorEmailScenario } from '@/lib/sampleScenario';
import type { Scenario } from '@/types/scenario';
import ScenarioPlayer from './ScenarioPlayer.svelte';
import PreviewPane from './scene-editor/PreviewPane.svelte';

const ENGINES = ['legacy', 'markdoc', 'remark'] as const;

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
  updateSetting('markupParser', 'legacy'); // restore the shipped default
  window.history.replaceState(null, '', '/');
});

function mountPlayerFor(s: Scenario) {
  saveScenario(s);
  window.history.replaceState(null, '', `/player?id=${s.id}`);
  return mountComp(ScenarioPlayer);
}

/** Every affordance a player could actually act on, right now. */
function actionable(root: HTMLElement): string[] {
  const buttons = [...root.querySelectorAll<HTMLButtonElement>('button')]
    .filter((b) => !b.disabled)
    .map((b) => `button:${(b.textContent ?? '').trim().slice(0, 40)}`);
  const inline = [...root.querySelectorAll<HTMLAnchorElement>('a[data-choice-id].cy-choice')].map(
    (a) => `inline:${a.getAttribute('data-choice-id')}`
  );
  return [...buttons, ...inline];
}

/** The bundled sample, entered at the Scene that places BOTH of its choices. */
function containScene(): Scenario {
  const s = createVendorEmailScenario();
  s.startNodeId = 'n-contain';
  return s;
}

describe('sample scenario — n-contain places both choices and stays playable', () => {
  for (const engine of ENGINES) {
    it(`is playable on ${engine}`, () => {
      updateSetting('markupParser', engine);
      const { target } = mountPlayerFor(containScene());

      const acts = actionable(target);
      // The unguarded `o-scope` path must be reachable one way or the other:
      // inline on markdoc (which renders the marker), as a button elsewhere.
      expect(acts.length).toBeGreaterThan(0);
      expect(
        acts.some((a) => a === 'inline:o-scope' || a.startsWith('button:Scope the block'))
      ).toBe(true);
    });
  }

  it('legacy: the placed-but-GATED choice comes back as a locked button, with its reason', () => {
    // `o-block` is gated `disable` on `verified`. legacy renders its marker as
    // flat prose, so the strip is the only place the locked path can be seen.
    const { target } = mountPlayerFor(containScene());
    const locked = [...target.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes('Block the sender')
    );
    expect(locked).toBeTruthy();
    expect(locked!.disabled).toBe(true);
    expect(locked!.textContent).toContain('confirm the email is malicious');
  });

  it('markdoc: unchanged — the live choice is inline only, no duplicate button', () => {
    updateSetting('markupParser', 'markdoc');
    const { target } = mountPlayerFor(containScene());
    expect(target.querySelector('a[data-choice-id="o-scope"].cy-choice')).toBeTruthy();
    const buttons = [...target.querySelectorAll('button')].map((b) => b.textContent ?? '');
    expect(buttons.some((t) => t.includes('Scope the block'))).toBe(false);
  });

  it('the editor preview agrees with the player on the shipped default', () => {
    currentScenario.set(containScene());
    const { target } = mountComp(PreviewPane, { nodeId: 'n-contain' });
    const controls = [...target.querySelectorAll('button')].map((b) => b.textContent ?? '');
    expect(controls.some((t) => t.includes('Scope the block'))).toBe(true);
  });
});

// ── the same hole from the other side: a body that never renders the marker ──

/** A two-choice Scene placing `o-go` inline; `mode` picks the render pipeline. */
function placedScene(mode?: string, content?: string): Scenario {
  return {
    id: 'scn-dead-end',
    version: '2',
    startNodeId: 'n1',
    meta: { title: 'Placed', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes: [
      {
        id: 'n1',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'The Fork',
          ...(mode ? { sceneMode: mode as never } : {}),
          content: content ?? 'You could [go on](choice:o-go).',
          outputs: [{ id: 'o-go', type: 'button', label: 'Go on', order: 0 }],
        },
      },
      {
        id: 'n2',
        type: 'node',
        position: { x: 0, y: 200 },
        data: { title: 'Onward', content: 'You went on.', outputs: [] },
      },
    ],
    edges: [{ id: 'e-go', source: 'n1', target: 'n2', sourceHandle: 'o-go' }],
  };
}

describe('a marker the body never renders keeps its button', () => {
  it('Slides Mode: the deck is a sandboxed iframe, so the choice stays a button (markdoc)', () => {
    updateSetting('markupParser', 'markdoc');
    const { target } = mountPlayerFor(placedScene('slides'));
    // no inline affordance reaches the page from inside the deck…
    expect(target.querySelector('a[data-choice-id]')).toBeNull();
    // …so the only way forward must still be there
    expect(actionable(target).some((a) => a.startsWith('button:Go on'))).toBe(true);
  });

  it('markdoc: a marker inside a FALSE conditional keeps its button', () => {
    updateSetting('markupParser', 'markdoc');
    const { target } = mountPlayerFor(
      placedScene(undefined, '{% if $never %}You could [go on](choice:o-go).{% /if %}')
    );
    expect(target.querySelector('a[data-choice-id="o-go"]')).toBeNull();
    expect(actionable(target).some((a) => a.startsWith('button:Go on'))).toBe(true);
  });

  it('markdoc: when the affordance IS rendered, the button is still suppressed', () => {
    updateSetting('markupParser', 'markdoc');
    const { target } = mountPlayerFor(placedScene());
    expect(target.querySelector('a[data-choice-id="o-go"].cy-choice')).toBeTruthy();
    expect(actionable(target).some((a) => a.startsWith('button:Go on'))).toBe(false);
  });
});
