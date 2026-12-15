import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { saveScenario } from '@/lib/storage';
import type { Scenario } from '@/types/scenario';
import ScenarioPlayer from './ScenarioPlayer.svelte';

let cleanup: (() => void) | null = null;

function scenario(nodes: Scenario['nodes'], edges: Scenario['edges'] = []): Scenario {
  return {
    id: 'outcome-player-scenario',
    version: '2',
    startNodeId: 'start',
    meta: {
      title: 'Outcome player fixture',
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-01T00:00:00.000Z',
    },
    variables: [{ id: 'score', label: 'Score', type: 'number', initial: 0 }],
    nodes,
    edges,
  };
}

function render(value: Scenario): HTMLElement {
  saveScenario(value);
  window.history.replaceState(null, '', `/player?id=${encodeURIComponent(value.id)}`);
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ScenarioPlayer as never, { target });
  flushSync();
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  return target;
}

function button(target: HTMLElement, text: string): HTMLButtonElement {
  const match = [...target.querySelectorAll<HTMLButtonElement>('button')].find((candidate) =>
    candidate.textContent?.includes(text)
  );
  expect(match).toBeTruthy();
  return match!;
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  document.body.replaceChildren();
});

describe('ScenarioPlayer terminal outcome presentation', () => {
  it('renders semantics only after runtime completion, announces politely, and focuses the heading', async () => {
    const value = scenario(
      [
        {
          id: 'start',
          type: 'node',
          position: { x: 0, y: 0 },
          data: {
            title: 'Choose',
            content: 'Not complete yet',
            outcome: { type: 'success', feedback: 'Metadata must not imply completion here.' },
            outputs: [{ id: 'finish', label: 'Finish' }],
          },
        },
        {
          id: 'end',
          type: 'outcome',
          position: { x: 100, y: 0 },
          data: {
            title: 'Terminal Scene',
            content: 'Done',
            outputs: [],
            outcome: { type: 'failure', feedback: 'Terminal fallback.' },
          },
        },
      ],
      [{ id: 'edge', source: 'start', sourceHandle: 'finish', target: 'end' }]
    );
    value.outcomeRules = [
      {
        id: 'ranked',
        ending: 'Ranked ending',
        feedback: 'Ranked feedback first.',
      },
    ];

    const target = render(value);
    expect(target.querySelector('[data-terminal-summary]')).toBeNull();
    expect(target.textContent).not.toContain('Successful outcome');

    button(target, 'Finish').click();
    flushSync();
    await tick();
    flushSync();

    const summary = target.querySelector('[data-terminal-summary="failure"]');
    const heading = target.querySelector<HTMLHeadingElement>('[data-completion-heading]');
    const live = target.querySelector<HTMLElement>('[data-completion-live]');
    expect(summary).toBeTruthy();
    expect(summary?.textContent).toContain('Unsuccessful outcome');
    expect(heading?.textContent).toContain('Ranked ending');
    expect(summary?.textContent).toContain('Ranked feedback first.');
    expect(summary?.textContent).not.toContain('Terminal fallback.');
    expect(summary?.textContent).toContain('Score: 0');
    expect(live?.getAttribute('aria-live')).toBe('polite');
    expect(live?.textContent).toContain('Ranked ending. Unsuccessful outcome.');
    expect(document.activeElement).toBe(heading);
  });

  it('keeps personal copies separate from the signed result and closed until requested', () => {
    const target = render(
      scenario(
        [
          {
            id: 'start',
            type: 'start',
            position: { x: 0, y: 0 },
            data: {
              title: 'Begin',
              content: 'Ready?',
              outputs: [{ id: 'finish', label: 'Finish' }],
            },
          },
          {
            id: 'end',
            type: 'outcome',
            position: { x: 100, y: 0 },
            data: { title: 'End', content: 'Done', outputs: [] },
          },
        ],
        [{ id: 'edge', source: 'start', sourceHandle: 'finish', target: 'end' }]
      )
    );
    button(target, 'Finish').click();
    flushSync();
    const ledger = target.querySelector<HTMLElement>('[data-completion-ledger]')!;
    const review = ledger.querySelector<HTMLAnchorElement>('[data-solo-review-link]')!;
    expect(review.href).toContain('/scenarios/review?id=outcome-player-scenario&solo=');
    expect(ledger.textContent).toMatch(/2 Scenes,\s*under 1 min,\s*0 answers/);
    const records = button(ledger, 'Download a copy');
    const result = button(ledger, 'Save results');
    expect(records.getAttribute('aria-expanded')).toBe('false');
    expect(ledger.querySelector('[data-solo-export]')).toBeNull();
    records.focus();
    records.click();
    flushSync();
    expect(records.getAttribute('aria-expanded')).toBe('true');
    const panel = document.getElementById(records.getAttribute('aria-controls')!)!;
    expect(
      [...panel.querySelectorAll('[data-solo-export]')].map((item) =>
        item.getAttribute('data-solo-export')
      )
    ).toEqual(['report', 'json', 'csv']);
    expect(panel.querySelector('a')?.href).toBe(`${review.href}&print=1`);
    expect(panel.textContent).toContain('These three include what you typed. Nothing is uploaded.');
    expect(result.getAttribute('aria-expanded')).toBe('false');
    expect(localStorage.getItem('cynario_identity')).toBeNull();
    records.click();
    flushSync();
    expect(document.activeElement).toBe(records);
    expect(ledger.querySelector('[data-solo-export]')).toBeNull();
  });

  it('does not announce or move focus on an initially complete one-Scene load', () => {
    const sentinel = document.createElement('button');
    sentinel.textContent = 'Keep focus';
    document.body.appendChild(sentinel);
    sentinel.focus();

    const target = render(
      scenario([
        {
          id: 'start',
          type: 'outcome',
          position: { x: 0, y: 0 },
          data: { title: 'Only Scene', content: 'Already done', outputs: [] },
        },
      ])
    );

    expect(target.querySelector('[data-completion-heading]')?.textContent).toContain(
      'Scenario complete'
    );
    expect(target.querySelector('[data-completion-live]')?.textContent?.trim()).toBe('');
    expect(document.activeElement).toBe(sentinel);
  });

  it('keeps a zero-output handle-less continuation nonterminal until Continue routes', async () => {
    const target = render(
      scenario(
        [
          {
            id: 'start',
            type: 'node',
            position: { x: 0, y: 0 },
            data: {
              title: 'Bridge',
              content: 'Continue onward',
              outputs: [],
              outcome: { type: 'neutral' },
            },
          },
          {
            id: 'end',
            type: 'outcome',
            position: { x: 100, y: 0 },
            data: { title: 'Actual end', content: 'Done', outputs: [] },
          },
        ],
        [{ id: 'edge', source: 'start', target: 'end' }]
      )
    );

    expect(target.querySelector('[data-terminal-summary]')).toBeNull();
    button(target, 'Continue').click();
    flushSync();
    await tick();
    expect(target.querySelector('[data-terminal-summary="unspecified"]')).toBeTruthy();
  });
});
