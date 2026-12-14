import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mount, tick, unmount, type Component } from 'svelte';
import { createScenario, saveScenario } from '@/lib/storage';
import ScenarioList from './ScenarioList.svelte';

const MountableScenarioList = ScenarioList as unknown as Component<Record<string, unknown>>;
const mounted: Array<ReturnType<typeof mount>> = [];

async function settle(): Promise<void> {
  await tick();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
});

afterEach(async () => {
  for (const instance of mounted.splice(0)) await unmount(instance);
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('ScenarioList Scenario Home navigation', () => {
  it('makes the card body a detail link while Edit and Play remain sibling shortcuts', async () => {
    const saved = saveScenario(createScenario('Card navigation')).scenario;
    const target = document.createElement('div');
    document.body.appendChild(target);
    mounted.push(mount(MountableScenarioList, { target, props: { variant: 'full' } }));
    await settle();

    const card = target.querySelector('.scenario-card');
    const bodyLink = card?.querySelector<HTMLAnchorElement>('[data-scenario-detail-link]');
    const editLink = card?.querySelector<HTMLAnchorElement>(
      `a[href="/builder?id=${encodeURIComponent(saved.id)}"]`
    );
    const playLink = card?.querySelector<HTMLAnchorElement>('a[href^="/player?"]');

    expect(bodyLink?.getAttribute('href')).toBe(
      `/scenarios/detail?id=${encodeURIComponent(saved.id)}`
    );
    expect(bodyLink?.textContent).toContain('Card navigation');
    expect(editLink?.textContent).toContain('Edit');
    expect(playLink?.textContent).toContain('Play');
    expect(bodyLink?.contains(editLink ?? null)).toBe(false);
    expect(bodyLink?.contains(playLink ?? null)).toBe(false);
  });

  it('keeps the detail link usable when selecting a card', async () => {
    const saved = saveScenario(createScenario('Selectable card')).scenario;
    const target = document.createElement('div');
    document.body.appendChild(target);
    mounted.push(mount(MountableScenarioList, { target, props: { variant: 'full' } }));
    await settle();

    const bodyLink = target.querySelector<HTMLAnchorElement>('[data-scenario-detail-link]');
    const checkbox = target.querySelector<HTMLInputElement>(`[data-select-toggle="${saved.id}"]`)!;
    expect(checkbox.checked).toBe(false);
    checkbox.click();
    await tick();
    expect(checkbox.checked).toBe(true);
    expect(bodyLink?.tabIndex).toBe(0);
    expect(bodyLink?.getAttribute('aria-hidden')).toBeNull();
    expect(bodyLink?.contains(checkbox)).toBe(false);
  });
});
