import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount, type Component } from 'svelte';
import { createScenario, saveScenario } from '@/lib/storage';
import { saveScenarioProvenance } from '@/lib/scenarioProvenance';
import ScenarioList from '../ScenarioList.svelte';
import OwnedScenarioDetail from '../scenario-detail/OwnedScenarioDetail.svelte';
import MarketplaceBrowse from './MarketplaceBrowse.svelte';
import SubmissionTrigger from './SubmissionTrigger.svelte';

// Astro types islands as page functions; Vitest imports the Svelte client components.
function island<P extends Record<string, unknown>>(component: unknown, props: P) {
  return mount(component as Component<P>, { target, props });
}

const mounted: ReturnType<typeof mount>[] = [];
let target: HTMLDivElement;

beforeEach(() => {
  localStorage.clear();
  target = document.createElement('div');
  document.body.appendChild(target);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}'))
  );
});

afterEach(async () => {
  for (const component of mounted.splice(0)) await unmount(component);
  target.remove();
  localStorage.clear();
  history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

function button(label: string, root: ParentNode = target) {
  return [...root.querySelectorAll('button')].find(
    (el) => el.getAttribute('aria-label') === label || el.textContent?.includes(label)
  );
}

async function render(surface: 'marketplace' | 'library' | 'detail' | 'landing', id: string) {
  if (surface === 'marketplace') {
    history.replaceState(null, '', '/marketplace');
    mounted.push(island(SubmissionTrigger, {}));
    mounted.push(island(MarketplaceBrowse, { entries: [] }));
  } else if (surface === 'detail') {
    history.replaceState(null, '', `/scenarios/detail?id=${id}`);
    mounted.push(mount(OwnedScenarioDetail, { target }));
    await vi.waitFor(() =>
      expect(target.querySelector('#scenario-secondary-actions')).toBeTruthy()
    );
  } else {
    const variant = surface === 'landing' ? 'landing' : 'full';
    mounted.push(island(ScenarioList, { variant }));
    await vi.waitFor(() =>
      expect(target.querySelector(`[data-select-toggle="${id}"]`)).toBeTruthy()
    );
  }
  flushSync();
}

it('keeps the landing-page library unchanged', async () => {
  const { scenario } = saveScenario(createScenario('Home draft'));
  await render('landing', scenario.id);
  expect(button('Submit a scenario')).toBeUndefined();
  expect(button('Publish scenario')).toBeTruthy();
});

it('opens Marketplace with no selection and uses the single browse confirmation host', async () => {
  const { scenario } = saveScenario(createScenario('Protected exercise'));
  saveScenarioProvenance({
    format: 'scenario-provenance/1',
    classification: 'protected-source',
    scenarioId: scenario.id,
    sourceUrl: 'https://publisher.example/source.json',
    sourceId: 'source-1',
    revision: '1',
    originalScenarioId: 'synthetic',
    importedAt: '2026-08-24T00:00:00.000Z',
    publisher: { status: 'unsigned' },
  });
  await render('marketplace', scenario.id);
  button('Submit a scenario')!.click();
  await vi.waitFor(() => expect(button('Protected exercise')).toBeTruthy(), { timeout: 5000 });
  expect(button('Download ZIP')).toBeUndefined();
  button('Protected exercise')!.click();
  await tick();
  expect(target.querySelector('[role="dialog"] a')?.getAttribute('href')).toBe(
    'https://github.com/cybersader/cynario/issues/new?template=scenario_submission.yml'
  );
  button('Download ZIP')!.click();
  await vi.waitFor(() =>
    expect(
      target.querySelectorAll('[aria-label="Export this protected-source scenario?"]')
    ).toHaveLength(1)
  );
  button('Cancel')!.click();
  await vi.waitFor(() => expect(target.textContent).toContain('ZIP download cancelled.'));
});

it('opens blank feedback for a saved selection and returns to the same review', async ({
  onTestFinished,
}) => {
  // jsdom has no modal top layer. The mobile gate also checks native focus restoration.
  const proto = HTMLDialogElement.prototype;
  if (!proto.showModal) {
    proto.showModal = function () {
      this.open = true;
    };
    proto.close = function () {
      this.open = false;
    };
    onTestFinished(() => {
      Reflect.deleteProperty(proto, 'showModal');
      Reflect.deleteProperty(proto, 'close');
    });
  }
  const { scenario } = saveScenario(createScenario('Local only title'));
  await render('marketplace', scenario.id);
  button('Submit a scenario')!.click();
  await vi.waitFor(() => expect(button(scenario.meta.title)).toBeTruthy());
  button(scenario.meta.title)!.click();
  await tick();
  const trigger = button('No GitHub account?')!;
  trigger.click();
  await tick();
  const dialog = target.querySelector('dialog[open]')!;
  expect(dialog.textContent).not.toContain(scenario.meta.title);
  expect(dialog.querySelector('textarea')?.value).toBe('');
  expect(dialog.querySelector<HTMLInputElement>('input[type="email"]')?.value).toBe('');
  expect(dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(false);
  expect(button('Other', dialog)?.getAttribute('aria-pressed')).toBe('true');
  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  expect(dialog.dispatchEvent(escape)).toBe(true);
  dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
  await tick();
  expect(target.querySelector('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(target.querySelector('[role="dialog"]')?.textContent).toContain(scenario.meta.title);
});

it.each(['library', 'detail'] as const)(
  'opens %s directly on the selected saved scenario and keeps signing separate',
  async (surface) => {
    const { scenario } = saveScenario(createScenario('Selected exercise'));
    saveScenario(createScenario('Another exercise'));
    await render(surface, scenario.id);
    const root =
      target.querySelector(`[data-select-toggle="${scenario.id}"]`)?.closest('.scenario-card') ??
      target;
    const trigger = button('Submit a scenario', root)!;
    trigger.focus();
    trigger.click();
    await vi.waitFor(() => expect(button('Download ZIP')).toBeTruthy(), { timeout: 5000 });
    const review = target.querySelector('[role="dialog"]')!;
    expect(review.textContent).toContain(scenario.meta.title);
    expect(review.querySelector('a')?.getAttribute('href')).toBe(
      'https://github.com/cybersader/cynario/issues/new?template=scenario_submission.yml'
    );
    expect(review.textContent).not.toContain('Another exercise');
    expect(button('Back to choices')).toBeUndefined();
    button('Close', review)!.click();
    await tick();
    expect(target.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    button('Sign for self-hosting', root)!.click();
    await tick();
    expect(target.querySelector('[aria-label="Host a scenario yourself"]')).toBeTruthy();
  }
);

it.each(['library', 'detail'] as const)(
  'blocks the %s entry when provenance cannot be read',
  async (surface) => {
    const { scenario } = saveScenario(createScenario('Unreadable provenance'));
    localStorage.setItem(`cynario_scenario_provenance_${scenario.id}`, '{not-json');
    await render(surface, scenario.id);
    button('Submit a scenario')!.click();
    await tick();
    expect(target.textContent).toContain('protected-source handling could not be checked');
    expect(localStorage.getItem(`cynario_scenario_provenance_${scenario.id}`)).toBe('{not-json');
    expect(target.querySelector('[role="dialog"]')).toBeNull();
  }
);
