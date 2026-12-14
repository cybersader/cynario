/**
 * Choice appearance preview (owner, 2026-08-16) — the WYSIWYM treatment reaching
 * a Scene's choices.
 *
 *   • splitPlacedChoices: a `[label](choice:id)` marker pins a choice into the
 *     prose (PLACED); a choice with no marker previews below the markup
 *     (UNPLACED). Captures are not choices and appear in neither bucket.
 *   • showsChoiceButtons: spatial Modes draw regions on a stage, not buttons, so
 *     a button preview there would show the author something the reader never
 *     sees.
 *   • SceneSource renders the unplaced ones as INERT reader-material buttons
 *     below the markup, and a click opens that choice's Inspector rather than
 *     navigating.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario } from '@/stores/scenarioStore';
import { resetSettings } from '@/stores/settingsStore';
import type { Scenario, ScenarioNode, Output } from '@/types/scenario';
import SceneSource from './SceneSource.svelte';
import { splitPlacedChoices, showsChoiceButtons } from './choicePreview';

// An Output is a CAPTURE when its `type` is one of INPUT_TYPES; anything else
// (including no type at all) is an activate-to-route choice.
function choice(id: string, label: string): Output {
  return { id, label } as unknown as Output;
}
function capture(id: string, label: string): Output {
  return { id, label, type: 'text' } as unknown as Output;
}

function node(content: string, outputs: Output[]): ScenarioNode {
  return {
    id: 'n1',
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: 'Scene', content, outputs },
  } as ScenarioNode;
}

// ── the pure split ───────────────────────────────────────────────────────────

describe('splitPlacedChoices — a marker pins a choice, everything else falls below', () => {
  it('splits placed from unplaced and keeps the node output order in both', () => {
    const n = node('Go [out the back](choice:back) now.', [
      choice('back', 'Out the back'),
      choice('front', 'Out the front'),
      choice('stay', 'Stay put'),
    ]);
    const { placed, unplaced } = splitPlacedChoices(n.data.content!, n);
    expect(placed.map((o) => o.id)).toEqual(['back']);
    expect(unplaced.map((o) => o.id)).toEqual(['front', 'stay']);
  });

  it('treats every choice as unplaced when the markup places none', () => {
    const n = node('Just prose.', [choice('a', 'A'), choice('b', 'B')]);
    const { placed, unplaced } = splitPlacedChoices(n.data.content!, n);
    expect(placed).toEqual([]);
    expect(unplaced.map((o) => o.id)).toEqual(['a', 'b']);
  });

  it('excludes captures — an input is not a choice and has its own marker', () => {
    const n = node('Name: [name](input:nm)', [choice('a', 'A'), capture('nm', 'Name')]);
    const { placed, unplaced } = splitPlacedChoices(n.data.content!, n);
    expect(placed).toEqual([]);
    expect(unplaced.map((o) => o.id)).toEqual(['a']);
  });

  it('is empty for a Scene with no node', () => {
    expect(splitPlacedChoices('anything', null)).toEqual({ placed: [], unplaced: [] });
  });

  it('does not treat a same-named INPUT marker as placing a choice', () => {
    const n = node('[Pick](input:a)', [choice('a', 'A')]);
    expect(splitPlacedChoices(n.data.content!, n).unplaced.map((o) => o.id)).toEqual(['a']);
  });
});

describe('showsChoiceButtons — only Modes that reach the reader as buttons', () => {
  it('is true for the Modes whose choices ARE buttons', () => {
    expect(showsChoiceButtons('decision')).toBe(true);
    expect(showsChoiceButtons('slides')).toBe(true);
    expect(showsChoiceButtons('quiz')).toBe(true);
    expect(showsChoiceButtons('custom')).toBe(true);
  });

  it('is false for spatial Modes, whose choices are drawn regions on a stage', () => {
    expect(showsChoiceButtons('video')).toBe(false);
    expect(showsChoiceButtons('image')).toBe(false);
  });
});

// ── the rendered preview ─────────────────────────────────────────────────────

function scenario(content: string, outputs: Output[]): Scenario {
  return {
    id: 'scn-choice-preview',
    version: '2',
    meta: { title: 'CP', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes: [
      node(content, outputs),
      {
        id: 'n2',
        type: 'node',
        position: { x: 200, y: 0 },
        data: { title: 'Alley' },
      } as ScenarioNode,
    ],
    edges: [{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'front' } as never],
  } as unknown as Scenario;
}

let cleanup: (() => void) | null = null;

function mountSource(props: Record<string, unknown> = {}) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const comp = mount(SceneSource as never, { target, props: { nodeId: 'n1', ...props } });
  cleanup = () => {
    unmount(comp);
    target.remove();
  };
  flushSync();
  return target;
}

const previewButtons = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLButtonElement>('[data-testid="unplaced-choice-preview"] button'),
];

beforeEach(() => resetSettings());
afterEach(() => {
  cleanup?.();
  cleanup = null;
  currentScenario.set(null);
  resetSettings();
});

describe('SceneSource — the unplaced-choice preview below the markup', () => {
  it('previews only the UNPLACED choices; a placed one stays at its marker', () => {
    currentScenario.set(
      scenario('Go [out the back](choice:back) now.', [
        choice('back', 'Out the back'),
        choice('front', 'Out the front'),
      ])
    );
    const target = mountSource();
    expect(previewButtons(target).map((b) => b.querySelector('span')?.textContent?.trim())).toEqual(
      ['Out the front']
    );
  });

  it('renders no section at all when every choice is placed', () => {
    currentScenario.set(
      scenario('[A](choice:a) and [B](choice:b)', [choice('a', 'A'), choice('b', 'B')])
    );
    const target = mountSource();
    expect(target.querySelector('[data-testid="unplaced-choice-preview"]')).toBeNull();
  });

  it('renders no section in a spatial Mode, where choices are stage regions', () => {
    currentScenario.set(scenario('Prose.', [choice('a', 'A')]));
    const target = mountSource({ sceneMode: 'video' });
    expect(target.querySelector('[data-testid="unplaced-choice-preview"]')).toBeNull();
  });

  it('wears the reader button material so the author sees what it will look like', () => {
    currentScenario.set(scenario('Prose.', [choice('a', 'Out the front')]));
    const target = mountSource();
    const cls = previewButtons(target)[0].className;
    for (const token of ['rounded-lg', 'border-border-strong', 'bg-surface', 'min-h-[44px]']) {
      expect(cls).toContain(token);
    }
  });

  it('is INERT as a choice — a click opens that choice’s Inspector, never navigates', () => {
    currentScenario.set(scenario('Prose.', [choice('a', 'Out the front')]));
    const seen: unknown[] = [];
    const target = mountSource({ onselect: (sel: unknown) => seen.push(sel) });
    previewButtons(target)[0].click();
    flushSync();
    expect(seen).toEqual([{ kind: 'choice', outputId: 'a' }]);
  });

  it('shows the live edge target, and says so when a choice is not connected', () => {
    currentScenario.set(
      scenario('Prose.', [choice('front', 'Out the front'), choice('stay', 'Stay put')])
    );
    const target = mountSource();
    const text = previewButtons(target).map((b) => b.textContent?.replace(/\s+/g, ' ').trim());
    expect(text[0]).toContain('Alley');
    expect(text[1]).toContain('not connected');
  });

  it('leaves the markup source untouched — the preview is a projection, not an edit', () => {
    currentScenario.set(scenario('Prose.', [choice('a', 'A')]));
    const target = mountSource();
    previewButtons(target)[0].click();
    flushSync();
    expect(get(currentScenario)?.nodes[0].data.content).toBe('Prose.');
  });
});
