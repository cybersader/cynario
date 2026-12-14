import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { outcomePresentation } from '@/lib/outcomePresentation';
import TerminalSummary from './TerminalSummary.svelte';

let cleanup: (() => void) | null = null;

function render(presentation = outcomePresentation()): HTMLElement {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(TerminalSummary as never, {
    target,
    props: { presentation },
  });
  flushSync();
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  return target;
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
});

describe('TerminalSummary', () => {
  it.each([
    ['success', 'Successful outcome', 'check-circle'],
    ['failure', 'Unsuccessful outcome', 'x-diamond'],
    ['neutral', 'Neutral outcome', 'minus-hexagon'],
    ['unspecified', 'Scenario complete', 'stop-square'],
  ] as const)('uses visible text and a distinct shape for %s', (type, label, icon) => {
    const terminalOutcome =
      type === 'unspecified' ? null : { type: type as 'success' | 'failure' | 'neutral' };
    const target = render(outcomePresentation({ terminalOutcome }));
    expect(target.textContent).toContain(label);
    expect(target.querySelector(`[data-outcome-indicator="${type}"]`)).toBeTruthy();
    expect(target.querySelector(`[data-outcome-icon="${icon}"]`)).toBeTruthy();
  });

  it('renders the guaranteed heading, fallback feedback, and score zero', () => {
    const target = render(
      outcomePresentation({
        terminalOutcome: { type: 'neutral', feedback: 'A balanced result.', score: 0 },
      })
    );
    expect(target.querySelector('h3')?.textContent).toContain('Scenario complete');
    expect(target.textContent).toContain('A balanced result.');
    expect(target.textContent).toContain('Score: 0');
  });

  it('provides a programmatic heading focus target without adding it to tab order', () => {
    const target = render();
    expect(target.querySelector('h3')?.getAttribute('tabindex')).toBe('-1');
  });
});
