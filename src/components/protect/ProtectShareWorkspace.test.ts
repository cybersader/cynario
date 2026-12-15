import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Scenario } from '@/types/scenario';
import { activeConfirm } from '@/stores/confirmStore';
import ProtectShareWorkspace from './ProtectShareWorkspace.svelte';

function scenario(id: string, title: string): Scenario {
  return {
    id,
    version: '2.0',
    meta: {
      title,
      created: '2026-07-26T00:00:00.000Z',
      modified: '2026-07-26T00:00:00.000Z',
    },
    nodes: [
      {
        id: `${id}-start`,
        type: 'start',
        position: { x: 0, y: 0 },
        data: { title: 'Start', content: '', outputs: [] },
      },
    ],
    edges: [],
  };
}

function seedScenarios(items: Scenario[]): void {
  localStorage.setItem('cynario_scenarios', JSON.stringify(items));
}

function markProtected(item: Scenario): void {
  localStorage.setItem(
    `cynario_scenario_provenance_${item.id}`,
    JSON.stringify({
      format: 'scenario-provenance/1',
      classification: 'protected-source',
      scenarioId: item.id,
      sourceUrl: 'https://training.example/protected/index.json',
      sourceId: 'source-fixture',
      revision: 'revision-fixture',
      originalScenarioId: 'original-fixture',
      importedAt: '2026-07-26T00:00:00.000Z',
      publisher: { status: 'unsigned' },
    })
  );
}

let component: ReturnType<typeof mount> | null = null;
let target: HTMLDivElement | null = null;

function render(path: string): HTMLDivElement {
  window.history.replaceState({}, '', path);
  target = document.createElement('div');
  document.body.appendChild(target);
  component = mount(ProtectShareWorkspace as never, { target });
  flushSync();
  return target;
}

function text(): string {
  return (target?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

async function settleUntil(expected: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    flushSync();
    if (text().includes(expected)) return;
  }
  throw new Error(`Timed out waiting for: ${expected}`);
}

afterEach(() => {
  if (component) unmount(component);
  target?.remove();
  component = null;
  target = null;
  activeConfirm.set(null);
  localStorage.clear();
  window.history.replaceState({}, '', '/');
});

describe('Protect & share launch context', () => {
  it('opens a Scenario action as a focused single-Scenario flow without the chooser', async () => {
    const focused = scenario('focused-scenario', 'Focused response drill');
    seedScenarios([focused, scenario('other-scenario', 'Other scenario')]);

    const view = render(`/protect?scenario=${encodeURIComponent(focused.id)}`);
    await settleUntil('Protecting one Scenario');

    expect(view.querySelector('[data-focused-scenario]')?.textContent).toContain(
      focused.meta.title
    );
    expect(text()).toContain('Only this Scenario will be packaged');
    expect(text()).not.toContain('Choose what travels');
    expect(text()).not.toContain('Select all');
    expect(view.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
    expect(
      view.querySelector<HTMLInputElement>('input[placeholder="Security Awareness 2026"]')?.value
    ).toBe(focused.meta.title);
    expect(view.querySelector('ol')?.textContent).not.toContain('Choose');
    expect(text()).toContain('Package signing');
    expect(text()).toContain('Set up package signing');
    expect(text()).not.toContain('Ed25519');
    expect(text()).not.toContain('Regenerate');

    const regenerateButton = view.querySelector<HTMLButtonElement>(
      'button[aria-label="Generate a new passphrase"]'
    );
    expect(regenerateButton?.title).toBe('Generate a new passphrase');
    expect(regenerateButton?.className).toContain('!h-11');

    const signingDetailsButton = view.querySelector<HTMLButtonElement>(
      'button[aria-label="Package signing details"]'
    );
    expect(signingDetailsButton?.getAttribute('aria-expanded')).toBe('false');
    expect(signingDetailsButton?.className).toContain('!h-11');
    signingDetailsButton?.click();
    flushSync();
    expect(signingDetailsButton?.getAttribute('aria-expanded')).toBe('true');
    expect(text()).toContain('Ed25519');
    expect(view.querySelector('#package-signing-details')).not.toBeNull();
  });

  it('keeps the top-level My Scenarios entry as the multi-Scenario chooser', async () => {
    seedScenarios([
      scenario('scenario-one', 'Scenario one'),
      scenario('scenario-two', 'Scenario two'),
    ]);

    const view = render('/protect');
    await settleUntil('Choose what travels');

    expect(text()).toContain('0 of 2 selected');
    expect(text()).toContain('Select all');
    expect(view.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    expect(view.querySelector('[data-focused-scenario]')).toBeNull();
    expect(view.querySelector('ol')?.textContent).toContain('Choose');
  });

  it('keeps protected-source redistribution disclosure in the focused flow', async () => {
    const focused = scenario('protected-scenario', 'Protected response drill');
    seedScenarios([focused]);
    markProtected(focused);

    const view = render(`/protect?scenario=${encodeURIComponent(focused.id)}`);
    await settleUntil('Review disclosure');

    const continueButton = [...view.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Continue to package')
    );
    expect(continueButton?.disabled).toBe(true);

    const reviewButton = [...view.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Review disclosure')
    );
    reviewButton?.click();
    flushSync();
    expect(text()).toContain('Re-protect protected-source scenarios?');
    expect(text()).toContain('Only continue if you are allowed to redistribute the content.');

    const allowButton = [...view.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Allow this package')
    );
    allowButton?.click();
    await settleUntil('Allowed for this package');
    expect(text()).toContain('Allowed for this package');
  });

  it('does not silently fall back to other Scenarios when contextual selection is stale', async () => {
    seedScenarios([scenario('available-scenario', 'Available scenario')]);

    const view = render('/protect?scenario=missing-scenario');
    await settleUntil('Scenario not found');

    expect(text()).toContain('Nothing else was selected in its place.');
    expect(text()).not.toContain('Choose what travels');
    expect(view.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
  });

  it('keeps targeted participant handoff progressive and separates every secret action', () => {
    const source = readFileSync(
      resolve('src/components/protect/ProtectShareWorkspace.svelte'),
      'utf8'
    );

    expect(source).toContain(
      'selectedScenarios.length === 1 ? selectedScenarios[0]?.id : undefined'
    );
    expect(source).toContain('data-scenario-participant-links');
    expect(source).toContain('Share one Scenario at a time');
    expect(source).toContain('Copy participant instructions');
    expect(source).toContain('Participant link (this Scenario)');
    expect(source).toContain('Package link (all Scenarios)');
    expect(source).toContain('Password (send separately)');
    expect(source).toContain('Publisher pin (send separately)');
    expect(source).toContain('class="min-h-[44px] w-full sm:w-auto"');
  });
});
