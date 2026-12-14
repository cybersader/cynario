/**
 * AiryModeBar render tests — P8 active-pill truth-repair (+ ARIA).
 *
 * The bug (P8): one "+ Ask for input" click in a Quiz Scene makes the active
 * Mode fail its fitCheck, and the bar used to render it as a DISABLED pill →
 * ZERO selected pills in a `role="tablist"` (an ARIA violation) while
 * `node.data.sceneMode` still says quiz.
 *
 * The contract these tests pin:
 *   • the PERSISTED (active) Mode is always the selected pill — even when its
 *     fitCheck fails — so exactly one pill is ever `aria-selected="true"`;
 *   • the stale-but-active pill is NOT disabled (it stays a real tab);
 *   • its no-longer-fits reason surfaces as a quiet tooltip on hover;
 *   • a genuinely non-fitting, NON-active Mode is still a disabled gated pill.
 *
 * These are the truth-repair only — `modeFit` is NOT relaxed (the gate posture
 * stays owner-gated on the Modes+lenses sitting).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import type { Scenario, ScenarioEdge, ScenarioNode } from '@/types/scenario';
import { activeConfirm } from '@/stores/confirmStore';
import ConfirmDialog from '@/lib/ui/ConfirmDialog.svelte';
import AiryModeBar from './AiryModeBar.svelte';
import type { SceneModeId } from './modes';

function scenarioWith(node: ScenarioNode, edges: ScenarioEdge[] = []): Scenario {
  return {
    id: 'scn',
    version: '2',
    meta: { title: 'T', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    startNodeId: node.id,
    nodes: [node],
    edges,
  };
}

/** A Quiz Scene that no longer fits Quiz: a choice now captures input. */
function staleQuizNode(): ScenarioNode {
  return {
    id: 'q1',
    type: 'node',
    position: { x: 0, y: 0 },
    data: {
      title: 'Quiz',
      content: '',
      sceneMode: 'quiz',
      outputs: [
        { id: 'a1', type: 'button', label: 'Right', order: 0, metadata: { mark: 'correct' } },
        { id: 'a2', type: 'text', label: 'Explain', order: 1, input: { var: 'v1' } },
      ],
    },
  };
}

/** A plain two-choice Decision that DOES fit its Mode. */
function fittingDecisionNode(): ScenarioNode {
  return {
    id: 'd1',
    type: 'node',
    position: { x: 0, y: 0 },
    data: {
      title: 'Decision',
      content: '',
      sceneMode: 'decision',
      outputs: [
        { id: 'c1', type: 'button', label: 'A', order: 0 },
        { id: 'c2', type: 'button', label: 'B', order: 1 },
      ],
    },
  };
}

let cleanup: (() => void) | null = null;

function mountBar(node: ScenarioNode, mode: SceneModeId, scenario = scenarioWith(node)) {
  const host = document.createElement('div');
  const dialogHost = document.createElement('div');
  document.body.append(host, dialogHost);
  const props = {
    node,
    scenario,
    mode,
    onModeChange: () => {},
  };
  const comp = mount(AiryModeBar as never, { target: host, props });
  const dialog = mount(ConfirmDialog, { target: dialogHost });
  flushSync();
  cleanup = () => {
    unmount(comp);
    unmount(dialog);
    host.remove();
    dialogHost.remove();
    activeConfirm.set(null);
    // Portaled tooltips escape the host — sweep any strays.
    document.querySelectorAll('body > [role="tooltip"]').forEach((n) => n.remove());
  };
  return { host, dialogHost };
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
});

const tabs = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('[role="tab"]')];
const selected = (host: HTMLElement) =>
  tabs(host).filter((t) => t.getAttribute('aria-selected') === 'true');
const pillNamed = (host: HTMLElement, label: string) =>
  tabs(host).find((t) => (t.textContent ?? '').trim() === label) ?? null;
const tooltip = () => document.querySelector<HTMLElement>('body > [role="tooltip"]');

describe('AiryModeBar — active pill stays selected when the Scene stops fitting (P8)', () => {
  it('a Quiz Scene with an input keeps EXACTLY ONE selected pill — the active Quiz pill', () => {
    const { host } = mountBar(staleQuizNode(), 'quiz');
    const sel = selected(host);
    expect(sel).toHaveLength(1);
    expect((sel[0].textContent ?? '').trim()).toBe('Quiz');
  });

  it('the stale-but-active pill is a real tab, not a disabled control', () => {
    const { host } = mountBar(staleQuizNode(), 'quiz');
    const quiz = pillNamed(host, 'Quiz')!;
    expect(quiz.hasAttribute('disabled')).toBe(false);
    expect(quiz.getAttribute('aria-disabled')).not.toBe('true');
    expect(quiz.getAttribute('aria-selected')).toBe('true');
  });

  it('hovering the stale-but-active pill surfaces its no-longer-fits reason as a tooltip', () => {
    const { host } = mountBar(staleQuizNode(), 'quiz');
    expect(tooltip()).toBeNull(); // quiet until hover
    const quiz = pillNamed(host, 'Quiz')!;
    // The pointer handlers live on the wrapper span around the button.
    const wrapper = quiz.parentElement!;
    wrapper.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }));
    flushSync();
    const tip = tooltip();
    expect(tip).not.toBeNull();
    expect(tip!.textContent ?? '').toMatch(/input/i);
  });

  it('a NON-active Mode that does not fit is still a disabled gated pill', () => {
    // Active Mode is Quiz (stale); Decision does not fit (an input element) and
    // is not active → it must remain disabled.
    const { host } = mountBar(staleQuizNode(), 'quiz');
    const decision = pillNamed(host, 'Decision')!;
    expect(decision.hasAttribute('disabled')).toBe(true);
    expect(decision.getAttribute('aria-selected')).toBe('false');
  });
});

describe('AiryModeBar — a fitting Scene still has exactly one selected pill', () => {
  it('a plain Decision Scene selects exactly the Decision pill, no active tooltip', () => {
    const { host } = mountBar(fittingDecisionNode(), 'decision');
    const sel = selected(host);
    expect(sel).toHaveLength(1);
    expect((sel[0].textContent ?? '').trim()).toBe('Decision');
    const decision = pillNamed(host, 'Decision')!;
    decision.parentElement!.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }));
    flushSync();
    expect(tooltip()).toBeNull(); // fits → no stale-reason tooltip
  });
});

describe('AiryModeBar — conversion notice is an explicit engine-derived diff', () => {
  it('renders Keeps and Hides lists and omits an empty Removes section', () => {
    const node = fittingDecisionNode();
    const scenario = scenarioWith(node, [
      {
        id: 'guarded',
        source: node.id,
        target: 'next',
        data: { logic: { guard: { type: 'lit', value: true } as never } },
      },
    ]);
    const { host, dialogHost } = mountBar(node, 'decision', scenario);
    const slides = tabs(host).find((tab) => (tab.textContent ?? '').trim().startsWith('Slides'))!;
    slides.click();
    flushSync();

    expect(dialogHost.textContent).toContain('Keeps:');
    expect(dialogHost.textContent).toContain('Hides:');
    expect(dialogHost.textContent).toContain('restored if you switch back');
    expect(dialogHost.textContent).not.toContain('Loses:');
    expect(dialogHost.textContent).not.toContain('Removes:');
    expect(dialogHost.textContent).toMatch(/filter condition/i);
    expect(dialogHost.querySelector('[data-confirm-icon="keeps"]')).toBeTruthy();
    expect(dialogHost.querySelector('[data-confirm-icon="hides"]')).toBeTruthy();
    expect(dialogHost.querySelector('[data-confirm-icon="removes"]')).toBeNull();

    const stay = [...dialogHost.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Stay'
    );
    stay?.click();
  });
});
