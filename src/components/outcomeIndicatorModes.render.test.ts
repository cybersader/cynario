/**
 * Regression coverage for the chip-overflow A/B.
 *
 * The old evidence only found matching prop strings in source, so it "would pass
 * if OutcomeIndicator rendered both modes identically." These tests mount the
 * real Svelte output and prove that the setting changes text treatment in both
 * production hosts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { outcomePresentation } from '@/lib/outcomePresentation';
import { currentScenario } from '@/stores/scenarioStore';
import { resetSettings, updateSetting } from '@/stores/settingsStore';
import type { Scenario, ScenarioNode } from '@/types/scenario';
import OutcomeIndicator from './OutcomeIndicator.svelte';
import UnifiedNode from './nodes/UnifiedNode.svelte';
import EndingLens from './scene-editor/airy/EndingLens.svelte';

vi.mock('@xyflow/svelte', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  // Isolate badge rendering from handles and gestures, matching the add-path unit fixture.
  // UnifiedNode reads flow-owned connection state at component initialization.
  return { ...actual, Handle: () => {}, useStore: () => ({ connection: { inProgress: false } }) };
});

const cleanups: Array<() => void> = [];

function target(): HTMLElement {
  const element = document.createElement('div');
  document.body.appendChild(element);
  return element;
}

function track(component: unknown, host: HTMLElement): void {
  cleanups.push(() => {
    unmount(component as never);
    host.remove();
  });
}

function indicator(host: HTMLElement): HTMLElement {
  const element = host.querySelector<HTMLElement>('[data-outcome-indicator]');
  expect(element).not.toBeNull();
  return element!;
}

function visualLabel(element: HTMLElement): HTMLElement {
  // The icon and optional colour swatch are also aria-hidden; only the direct
  // child span is the visual text treatment selected by the A/B.
  const label = [...element.children].find(
    (child) => child.tagName === 'SPAN' && child.getAttribute('aria-hidden') === 'true'
  );
  expect(label).toBeTruthy();
  return label as HTMLElement;
}

function expectMiddleTreatment(host: HTMLElement, expectedLabel: string): string {
  const element = indicator(host);
  const label = visualLabel(element);

  expect(element.dataset.overflowMode).toBe('middle');
  expect(element.classList.contains('items-center')).toBe(true);
  expect(label.classList.contains('flex')).toBe(true);
  expect(label.children).toHaveLength(2);
  expect(label.querySelector('bdi')).not.toBeNull();
  // The STRUCTURE alone is not the behaviour. Two spans and a <bdi> would still
  // render with empty labels, and every assertion above would pass while the
  // author saw nothing — so require that the halves actually reconstruct the
  // label, which is the whole point of middle truncation (review finding,
  // 2026-08-19).
  const halves = [...label.children].map((c) => c.textContent ?? '').join('');
  expect(halves.replace(/\s+/g, ' ').trim()).toBe(expectedLabel);
  return element.outerHTML;
}

function expectWrapTreatment(host: HTMLElement, expectedLabel: string): string {
  const element = indicator(host);
  const label = visualLabel(element);

  expect(element.dataset.overflowMode).toBe('wrap');
  expect(element.classList.contains('items-start')).toBe(true);
  expect(label.classList.contains('line-clamp-2')).toBe(true);
  // Smart wrap: never break inside a word that fits ("Complet / e", 2026-10-29).
  // The label keeps its longest word (capped at 8rem) and the chip may not
  // collapse below it.
  expect(label.classList.contains('max-w-[8rem]')).toBe(true);
  expect(label.classList.contains('min-w-0')).toBe(false);
  expect(element.classList.contains('min-w-0')).toBe(false);
  expect(label.children).toHaveLength(0);
  expect(label.querySelector('bdi')).toBeNull();
  // Same reasoning: wrap mode's promise is the FULL label across two lines.
  expect((label.textContent ?? '').replace(/\s+/g, ' ').trim()).toBe(expectedLabel);
  return element.outerHTML;
}

/** What the fixture's terminal Scene is labelled — asserted, not assumed. */
const ENDING_LABEL = 'Failure';

function terminalFixture(): { scenario: Scenario; node: ScenarioNode } {
  const node: ScenarioNode = {
    id: 'ending',
    type: 'outcome',
    position: { x: 0, y: 0 },
    data: {
      title: 'Terminal Scene',
      content: 'The exercise has finished.',
      outputs: [],
      outcome: { type: 'failure' },
    },
  };
  const scenario: Scenario = {
    id: 'chip-overflow-render-fixture',
    version: '2',
    startNodeId: node.id,
    meta: {
      title: 'Chip overflow render fixture',
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-01T00:00:00.000Z',
    },
    nodes: [node],
    edges: [],
  };
  return { scenario, node };
}

function mountUnifiedNode(node: ScenarioNode): HTMLElement {
  const host = target();
  const component = mount(UnifiedNode as never, {
    target: host,
    props: { id: node.id, type: node.type, data: node.data, selected: false },
  });
  track(component, host);
  flushSync();
  return host;
}

function mountEndingLens(nodeId: string): HTMLElement {
  const host = target();
  const component = mount(EndingLens as never, { target: host, props: { nodeId } });
  track(component, host);
  flushSync();
  return host;
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  currentScenario.set(null);
  resetSettings();
  localStorage.clear();
  document.body.replaceChildren();
});

describe('OutcomeIndicator dense labels', () => {
  const labels = [
    ['success', 'Success', 'Successful outcome'],
    ['failure', 'Failure', 'Unsuccessful outcome'],
    ['neutral', 'Neutral outcome', 'Neutral outcome'],
    ['unspecified', 'Complete', 'Scenario complete'],
  ] as const;

  it.each(labels)('renders readable dense %s text in every overflow mode', (type, short, full) => {
    const presentation = outcomePresentation({
      terminalOutcome: type === 'unspecified' ? null : { type },
    });
    for (const overflowMode of ['end', 'middle', 'wrap'] as const) {
      const host = target();
      host.style.width = '240px';
      const component = mount(OutcomeIndicator as never, {
        target: host,
        props: { presentation, dense: true, overflowMode },
      });
      track(component, host);
      flushSync();

      const badge = indicator(host);
      expect((visualLabel(badge).textContent ?? '').trim()).toBe(short);
      expect(badge.getAttribute('aria-label')).toBe(full);
      expect(badge.title).toBe(full);
      expect(badge.classList.contains('max-w-full')).toBe(true);
    }
  });

  it.each(labels)('keeps the non-dense %s wording unchanged', (type, _short, full) => {
    const host = target();
    const component = mount(OutcomeIndicator as never, {
      target: host,
      props: {
        presentation: outcomePresentation({
          terminalOutcome: type === 'unspecified' ? null : { type },
        }),
      },
    });
    track(component, host);
    flushSync();

    expect((visualLabel(indicator(host)).textContent ?? '').trim()).toBe(full);
  });

  it.each(['success', 'failure', 'neutral'] as const)(
    'keeps an authored %s status name instead of replacing it with a generic label',
    (type) => {
      const presentation = outcomePresentation({
        terminalOutcome: { type, statusId: 'custom' },
        statuses: [{ id: 'custom', name: 'Needs review', semanticType: type }],
      });
      const host = target();
      const component = mount(OutcomeIndicator as never, {
        target: host,
        props: { presentation, dense: true },
      });
      track(component, host);
      flushSync();

      expect((visualLabel(indicator(host)).textContent ?? '').trim()).toBe('Needs review');
    }
  );
});

describe('OutcomeIndicator chip overflow modes render differently', () => {
  it('retains long custom wording in both treatments when truncation is needed', () => {
    const name = 'Containment requires a cross-team review before the exercise can safely conclude';
    const presentation = outcomePresentation({
      terminalOutcome: { type: 'neutral', statusId: 'custom' },
      statuses: [{ id: 'custom', name, semanticType: 'neutral' }],
    });
    for (const overflowMode of ['middle', 'wrap'] as const) {
      const host = target();
      const component = mount(OutcomeIndicator as never, {
        target: host,
        props: { presentation, dense: true, overflowMode },
      });
      track(component, host);
      flushSync();

      if (overflowMode === 'middle') expectMiddleTreatment(host, name);
      else expectWrapTreatment(host, name);
      expect(indicator(host).title).toBe(name);
      expect(indicator(host).getAttribute('aria-label')).toBe(name);
    }
  });

  it('uses split middle clipping for truncate and a single wrapping label for wrap', () => {
    const presentation = outcomePresentation({ terminalOutcome: { type: 'failure' } });

    const middleHost = target();
    const middleComponent = mount(OutcomeIndicator as never, {
      target: middleHost,
      props: { presentation, dense: true, overflowMode: 'middle' },
    });
    track(middleComponent, middleHost);
    flushSync();

    const wrapHost = target();
    const wrapComponent = mount(OutcomeIndicator as never, {
      target: wrapHost,
      props: { presentation, dense: true, overflowMode: 'wrap' },
    });
    track(wrapComponent, wrapHost);
    flushSync();

    const middleMarkup = expectMiddleTreatment(middleHost, ENDING_LABEL);
    const wrapMarkup = expectWrapTreatment(wrapHost, ENDING_LABEL);
    expect(middleMarkup).not.toBe(wrapMarkup);
  });
});

describe('The chip overflow setting reaches both named surfaces', () => {
  it('changes the UnifiedNode canvas badge from middle clipping to wrapping', () => {
    const { scenario, node } = terminalFixture();
    currentScenario.set(scenario);
    updateSetting('chipOverflowMode', 'truncate');
    const host = mountUnifiedNode(node);

    const middleMarkup = expectMiddleTreatment(host, ENDING_LABEL);
    updateSetting('chipOverflowMode', 'wrap');
    flushSync();

    const wrapMarkup = expectWrapTreatment(host, ENDING_LABEL);
    expect(wrapMarkup).not.toBe(middleMarkup);
  });

  it('changes the EndingLens chip from middle clipping to wrapping', () => {
    const { scenario, node } = terminalFixture();
    currentScenario.set(scenario);
    updateSetting('chipOverflowMode', 'truncate');
    const host = mountEndingLens(node.id);

    const middleMarkup = expectMiddleTreatment(host, ENDING_LABEL);
    updateSetting('chipOverflowMode', 'wrap');
    flushSync();

    const wrapMarkup = expectWrapTreatment(host, ENDING_LABEL);
    expect(wrapMarkup).not.toBe(middleMarkup);
  });
});
