import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, tick, unmount } from 'svelte';
import { createScenario, getScenario, saveScenario } from '@/lib/storage';
import { createPlayerUrl } from '@/lib/playerLaunch';
import { createPresenterUrl } from '@/lib/presentation/presenterLaunch';
import { presentationCurrentRunStorageKey } from '@/lib/presentation/presentationCurrent';
import {
  createFacilitatedPresentationRun,
  presentationTimerStorageKey,
} from '@/lib/presentation/presenterSession';
import {
  clearLog,
  PLAY_LOG_VERSION,
  readLogEntry,
  saveLog,
  type PlayLog,
} from '@/lib/runtime/playLog';
import { saveScenarioProvenance } from '@/lib/scenarioProvenance';
import { readCurrentRun } from '@/lib/scenarioHome/readCurrentRun';
import OwnedScenarioDetail from './OwnedScenarioDetail.svelte';

const presentationOverride = vi.hoisted(() => ({ completed: null as boolean | null }));

vi.mock('@/lib/scenarioHome/readCurrentPresentation', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/lib/scenarioHome/readCurrentPresentation')>();
  return {
    ...actual,
    readCurrentPresentation: async (...args: Parameters<typeof actual.readCurrentPresentation>) => {
      const projected = await actual.readCurrentPresentation(...args);
      return projected.status === 'ready' && presentationOverride.completed !== null
        ? { ...projected, completed: presentationOverride.completed }
        : projected;
    },
  };
});

const mounted: Array<ReturnType<typeof mount>> = [];

function render(search: string) {
  history.replaceState(null, '', `/scenarios/detail${search}`);
  const target = document.createElement('div');
  document.body.appendChild(target);
  const instance = mount(OwnedScenarioDetail, { target });
  mounted.push(instance);
  return target;
}

async function settle(): Promise<void> {
  await tick();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
  history.replaceState(null, '', '/scenarios/detail');
});

afterEach(async () => {
  presentationOverride.completed = null;
  for (const instance of mounted.splice(0)) await unmount(instance);
  vi.restoreAllMocks();
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('OwnedScenarioDetail', () => {
  it('requires fresh permission for each protected authored PDF and removes the print view synchronously', async () => {
    const scenario = createScenario('Synthetic visual case');
    scenario.nodes[0].data.content = 'Protected synthetic scene';
    const saved = saveScenario(scenario).scenario;
    saveScenarioProvenance({
      format: 'scenario-provenance/1',
      classification: 'protected-source',
      scenarioId: saved.id,
      sourceUrl: 'https://publisher.example/source.json',
      sourceId: 'source-1',
      revision: '1',
      originalScenarioId: 'synthetic',
      importedAt: '2026-08-24T00:00:00.000Z',
      publisher: { status: 'unsigned' },
    });
    const print = vi.spyOn(window, 'print').mockImplementation(() => {
      window.dispatchEvent(new Event('beforeprint'));
    });
    const target = render(`?id=${saved.id}`);
    await vi.waitFor(() =>
      expect(target.querySelector('[data-authored-scenario-pdf]')).not.toBeNull()
    );
    const action = target.querySelector<HTMLButtonElement>('[data-authored-scenario-pdf]')!;
    const decide = async (label: 'Cancel' | 'Continue to print') => {
      action.click();
      const dialog = await vi.waitFor(() => {
        const dialog = target.querySelector('[aria-label="Print this protected Scenario?"]');
        expect(dialog).not.toBeNull();
        return dialog!;
      });
      expect(document.body.querySelector('.authored-pdf-job')).toBeNull();
      [...dialog.querySelectorAll('button')]
        .find((button) => button.textContent?.trim() === label)!
        .click();
      await settle();
    };
    await decide('Cancel');
    expect(print).not.toHaveBeenCalled();
    await decide('Continue to print');
    expect(print).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('.authored-pdf-job')?.textContent).toContain(
      'Protected synthetic scene'
    );
    expect(document.title).toBe('synthetic-visual-case-authored-scenario');
    window.dispatchEvent(new Event('afterprint'));
    expect(document.body.querySelector('.authored-pdf-job')).toBeNull();
    expect(document.body.classList.contains('printing-authored-pdf')).toBe(false);
    expect(document.title).toBe('Synthetic visual case | Cynario');
    await decide('Cancel');
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('blocks the authored PDF if the source classification becomes unreadable after opening Home', async () => {
    const saved = saveScenario(createScenario('Synthetic corrupt source')).scenario;
    const target = render(`?id=${saved.id}`);
    await vi.waitFor(() =>
      expect(target.querySelector('[data-authored-scenario-pdf]')).not.toBeNull()
    );
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    localStorage.setItem(`cynario_scenario_provenance_${saved.id}`, '{');
    target.querySelector<HTMLButtonElement>('[data-authored-scenario-pdf]')!.click();
    await vi.waitFor(() => expect(target.textContent).toContain('Nothing was printed.'));
    expect(print).not.toHaveBeenCalled();
    expect(document.body.querySelector('.authored-pdf-job')).toBeNull();
  });

  it('reports cancelled media export without downloading and preserves the saved Scenario', async () => {
    const assets = await import('@/lib/assets/assetStore');
    const { activeConfirm } = await import('@/stores/confirmStore');
    vi.spyOn(assets, 'getAsset').mockResolvedValue(null);
    const anchor = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const scenario = createScenario('Synthetic missing cover');
    scenario.meta.cover = { image: `asset:sha256-${'a'.repeat(64)}` };
    const saved = saveScenario(scenario).scenario;
    const target = render(`?id=${encodeURIComponent(saved.id)}`);
    await settle();
    target.querySelector<HTMLDetailsElement>(
      'details:has(> summary[aria-label="Share and export"])'
    )!.open = true;
    await settle();
    const button = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (item) => item.textContent?.trim() === 'Export Scenario'
    )!;
    button.click();
    await settle();
    await vi.waitFor(() => expect(target.textContent).toContain('Export without these files'));
    const dialog = target.querySelector('[aria-label="Some media is unavailable on this device"]')!;
    (dialog.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(target.textContent).toContain('Export cancelled.');
    expect(anchor).not.toHaveBeenCalled();
    expect(getScenario(saved.id)).toBeDefined();
    activeConfirm.set(null);
  });
  it.each(['ready', 'needs-attention', 'unidentifiable', 'none'] as const)(
    'links Current presentation recovery separately from ordinary detail initialization: %s',
    async (status) => {
      const saved = saveScenario(createScenario('Synthetic recovery detail link')).scenario;
      const runId = '11111111-1111-4111-8111-111111111111';
      if (status !== 'none') {
        const created = await createFacilitatedPresentationRun(saved, { runId });
        expect(created.status).toBe('created');
      }
      if (status === 'needs-attention') {
        localStorage.setItem(
          presentationTimerStorageKey(saved.id, runId),
          '{synthetic-corrupt-timer'
        );
      } else if (status === 'unidentifiable') {
        localStorage.setItem(
          presentationCurrentRunStorageKey(saved.id),
          '{synthetic-corrupt-pointer'
        );
      }
      const target = render(`?id=${encodeURIComponent(saved.id)}`);
      await vi.waitFor(() => {
        expect(target.querySelector(`[data-current-presentation="${status}"]`)).not.toBeNull();
      });
      const section = target.querySelector(`[data-current-presentation="${status}"]`)!;
      const link = section.querySelector<HTMLAnchorElement>('[data-recover-current-presentation]')!;
      expect(link.textContent).toContain('Recover / audit');
      const url = new URL(link.href);
      expect(url.pathname).toBe('/scenarios/recovery');
      expect(url.searchParams.getAll('id')).toEqual([saved.id]);
      expect(url.searchParams.getAll('expectedrun')).toEqual(
        status === 'ready' || status === 'needs-attention' ? [runId] : []
      );
      const { parsePresentationAuditRoute } =
        await import('@/lib/presentation/presentationAuditSelection');
      expect(parsePresentationAuditRoute(url.search).ok).toBe(true);
      expect(target.querySelector('[data-audit-recovery]')).toBeNull();
      // This tests link integration only; normal detail load is not the zero-write entry.
    }
  );

  it('encodes a legitimate non-UUID Scenario ID without injecting recovery parameters', async () => {
    const scenario = createScenario('Synthetic encoded recovery link');
    scenario.id = 'audit-link&extra=1#fragment';
    const saved = saveScenario(scenario).scenario;
    const target = render(`?id=${encodeURIComponent(saved.id)}`);
    await vi.waitFor(() =>
      expect(target.querySelector('[data-recover-current-presentation]')).not.toBeNull()
    );
    const link = target.querySelector<HTMLAnchorElement>('[data-recover-current-presentation]')!;
    const url = new URL(link.href);
    expect(url.searchParams.getAll('id')).toEqual([saved.id]);
    expect([...url.searchParams.keys()]).toEqual(['id']);
    expect(url.hash).toBe('');
  });

  it('opens pre-session preparation from the AI group without starting or copying', async () => {
    const saved = saveScenario(createScenario('Synthetic pre-session detail')).scenario;
    const target = render(`?id=${encodeURIComponent(saved.id)}`);
    await settle();
    const entry = target.querySelector<HTMLButtonElement>(
      '[data-scenario-facilitator-context-action]'
    )!;
    expect(entry.textContent).toContain('Prepare facilitator context');
    expect(entry.previousElementSibling?.textContent).toContain('Live AI facilitation');
    expect(target.querySelector('[data-scenario-present-action]')?.textContent).toContain(
      'Present'
    );
    const before = localStorage.getItem(presentationCurrentRunStorageKey(saved.id));
    const writes = vi.spyOn(Storage.prototype, 'setItem');
    entry.closest('details')!.open = true;
    entry.focus();
    entry.click();
    await settle();
    expect(target.querySelector('[data-facilitator-scenario-context]')).not.toBeNull();
    expect(target.querySelector('[data-scenario-context-disclosure]')).toBeNull();
    expect(target.querySelector('[data-copy-scenario-context]')).toBeNull();
    expect(writes).not.toHaveBeenCalled();
    expect(localStorage.getItem(presentationCurrentRunStorageKey(saved.id))).toBe(before);
    target.querySelector<HTMLButtonElement>('[aria-label="Close facilitator context"]')!.click();
    await settle();
    expect(target.querySelector('[data-facilitator-scenario-context]')).toBeNull();
    expect(document.activeElement).toBe(entry);
    expect(window.location.pathname).toBe('/scenarios/detail');
  });

  it('renders one truthful local Scenario Home with actions, facts, and map', async () => {
    const saved = saveScenario(createScenario('Local response plan')).scenario;
    saved.meta.description = 'A locally stored incident-response exercise.';
    saved.meta.author = 'Author field value';
    saved.meta.tags = ['incident response', 'tabletop'];
    saved.nodes[0].data.presenterNotes = 'PRIVATE-PRESENTER-NOTE-MARKER';
    saved.facilitation = {
      v: 1,
      supportDocuments: [
        {
          id: 'db4a7aa1-75d5-4193-9383-c70291bb79c7',
          title: 'PRIVATE-SUPPORT-TITLE-MARKER',
          content: 'PRIVATE-SUPPORT-CONTENT-MARKER',
        },
      ],
    };
    saveScenario(saved);

    const target = render(`?id=${encodeURIComponent(saved.id)}`);
    await settle();

    expect(target.querySelectorAll('h1')).toHaveLength(1);
    expect(target.querySelector('h1')?.textContent).toContain('Local response plan');
    expect(target.textContent).toContain('Stored in this browser');
    expect(target.textContent).toContain('Author field:');
    expect(target.textContent).toContain('At a glance');
    expect(target.textContent).toContain('Narrative Map');
    expect(target.querySelector('[data-narrative-outline]')).not.toBeNull();
    expect(target.querySelector('[data-scenario-facilitation-summary]')?.textContent).toContain(
      '1 Scene with presenter context'
    );
    expect(target.querySelector('[data-scenario-facilitation-summary]')?.textContent).toContain(
      '1 support document'
    );
    expect(target.textContent).not.toContain('PRIVATE-PRESENTER-NOTE-MARKER');
    expect(target.textContent).not.toContain('PRIVATE-SUPPORT-TITLE-MARKER');
    expect(target.textContent).not.toContain('PRIVATE-SUPPORT-CONTENT-MARKER');
    expect(
      target
        .querySelector(`a[href="/builder?id=${encodeURIComponent(saved.id)}"]`)
        ?.getAttribute('aria-label')
    ).toBe('Edit');
    expect(
      target.querySelector(
        `a[href*="id=${encodeURIComponent(saved.id)}"][href*="origin=scenario-detail"]`
      )?.textContent
    ).toContain('Play');
    expect(target.querySelector('#current-run-heading')).toBeNull();
    expect(target.textContent).not.toContain('You created this');
    const aiChangesLink = target.querySelector<HTMLAnchorElement>('a[data-ai-changes-entry]');
    const aiEditKitButton = target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-entry]');
    expect(aiChangesLink?.textContent).toContain('Apply AI changes');
    expect(aiChangesLink?.getAttribute('href')).toBe(
      `/builder?id=${encodeURIComponent(saved.id)}&aiChanges=1`
    );
    expect(aiEditKitButton?.textContent).toContain('Prepare AI edit kit');
    expect(aiEditKitButton?.nextElementSibling).toBe(aiChangesLink);
    expect(
      aiChangesLink?.closest('details')?.querySelector('summary')?.getAttribute('aria-label')
    ).toBe('Use with AI');
    expect(aiEditKitButton?.closest('a')).toBeNull();

    aiEditKitButton?.click();
    await vi.waitFor(async () => {
      await settle();
      expect(target.querySelector('[data-ai-edit-kit-modal]')).not.toBeNull();
    });
    expect(window.location.pathname).toBe('/scenarios/detail');
  });

  it('keeps separate Play and Present actions stable across local run states', async () => {
    const draft = createScenario('Facilitated response exercise');
    const start = draft.nodes[0];
    start.data.outputs = [{ id: 'finish', type: 'button', label: 'Finish exercise' }];
    draft.nodes.push({
      id: 'finished',
      type: 'outcome',
      position: { x: 240, y: 0 },
      data: {
        title: 'Exercise complete',
        content: '',
        outputs: [],
        outcome: { type: 'success', score: 0 },
      },
    });
    draft.edges.push({
      id: 'finish-edge',
      source: start.id,
      target: 'finished',
      sourceHandle: 'finish',
    });
    const save = saveScenario(draft);
    expect(save.persisted).toBe(true);
    const saved = save.scenario;

    const playerDestination = createPlayerUrl(saved.id, { kind: 'scenario-detail' });
    const presenterDestination = createPresenterUrl(saved.id);
    const aiFacilitationDestination = createPresenterUrl(saved.id, { aiFacilitation: true });
    const log = (steps: PlayLog['steps']): PlayLog => ({
      v: PLAY_LOG_VERSION,
      scenarioId: saved.id,
      undoModel: saved.settings?.undoModel ?? 'linear',
      seed: 17,
      startNodeId: start.id,
      steps,
      created: '2026-08-28T20:00:00.000Z',
      modified: '2026-08-28T20:05:00.000Z',
      scenarioModified: saved.meta.modified,
    });

    const states: Array<{
      status: 'none' | 'in-progress' | 'complete';
      label: 'Play' | 'Resume' | 'View result';
      steps: PlayLog['steps'] | null;
    }> = [
      { status: 'none', label: 'Play', steps: null },
      { status: 'in-progress', label: 'Resume', steps: [{ nodeId: start.id }] },
      {
        status: 'complete',
        label: 'View result',
        steps: [{ nodeId: start.id, choice: 'finish' }, { nodeId: 'finished' }],
      },
    ];

    for (const state of states) {
      clearLog(saved.id);
      if (state.steps) expect(saveLog(log(state.steps))).toBe(true);

      const stored = getScenario(saved.id);
      expect(stored?.meta.modified).toBe(saved.meta.modified);
      expect(readCurrentRun(stored!)).toMatchObject({
        status: state.status,
        actionLabel: state.label,
      });

      const target = render(`?id=${encodeURIComponent(saved.id)}`);
      await settle();

      const actionModule = target
        .querySelector('#scenario-actions-heading')
        ?.closest<HTMLElement>('section');
      expect(actionModule).not.toBeNull();
      const present = actionModule!.querySelector<HTMLAnchorElement>(
        'a[data-scenario-present-action]'
      );
      const aiFacilitation = actionModule!.querySelector<HTMLAnchorElement>(
        'a[data-scenario-ai-facilitation-action]'
      );
      const play = [...actionModule!.querySelectorAll<HTMLAnchorElement>('a')].find(
        (link) => link.getAttribute('href') === playerDestination
      );

      expect(play?.textContent?.trim()).toBe(state.label);
      expect(play?.getAttribute('href')).toBe(playerDestination);
      expect(present?.getAttribute('aria-label')).toBe('Present');
      expect(present?.getAttribute('href')).toBe(presenterDestination);
      expect(aiFacilitation?.getAttribute('aria-label')).toBe('Live AI facilitation');
      expect(aiFacilitation?.getAttribute('href')).toBe(aiFacilitationDestination);
      expect(play?.parentElement?.nextElementSibling).toBe(present);
      expect(present?.nextElementSibling?.getAttribute('aria-label')).toBe('Edit');
      const aiGroup = aiFacilitation?.closest('details');
      expect(aiGroup?.querySelector('summary')?.getAttribute('aria-label')).toBe('Use with AI');
      expect(aiGroup?.open).toBe(false);
      const playCaption = actionModule!.querySelector('[data-scenario-player-action-caption]');
      const presentCaption = actionModule!.querySelector('[data-scenario-present-action-caption]');
      expect(playCaption?.textContent?.trim()).toBe(
        state.label === 'Play' ? 'Your own run, from the start' : 'Your own Player run'
      );
      expect(presentCaption?.textContent?.trim()).toBe('Lead a group');
      expect(play?.nextElementSibling).toBe(playCaption);
      expect(present?.contains(presentCaption)).toBe(true);
      expect(play?.getAttribute('aria-describedby')).toBe(playCaption?.id);
      expect(present?.getAttribute('aria-describedby')).toBe(presentCaption?.id);
      expect(play?.classList.contains('bg-accent-action')).toBe(true);
      expect(present?.classList.contains('scenario-tile')).toBe(true);
      expect(target.querySelectorAll('[data-scenario-present-action]')).toHaveLength(1);
      expect(target.querySelectorAll('[data-scenario-ai-facilitation-action]')).toHaveLength(1);
      expect(actionModule!.querySelector('select')).toBeNull();
      expect(actionModule!.textContent).not.toMatch(
        /facilitator classification|choose play|play or present/i
      );

      await unmount(mounted.pop()!);
      target.remove();
    }
  });

  it('separates Current Player run from Current presentation and removes only the confirmed exact run', async () => {
    const saved = saveScenario(createScenario('Run lifecycle surface')).scenario;
    const ordinaryLog: PlayLog = {
      v: PLAY_LOG_VERSION,
      scenarioId: saved.id,
      undoModel: saved.settings?.undoModel ?? 'linear',
      seed: 7,
      startNodeId: saved.startNodeId ?? saved.nodes[0].id,
      steps: [{ nodeId: saved.startNodeId ?? saved.nodes[0].id }],
      created: '2026-09-04T10:00:00.000Z',
      modified: '2026-09-04T10:01:00.000Z',
      scenarioModified: saved.meta.modified,
    };
    expect(saveLog(ordinaryLog)).toBe(true);
    const created = await createFacilitatedPresentationRun(saved, {
      runId: '11111111-1111-4111-8111-111111111111',
      timestamp: '2026-09-04T10:02:00.000Z',
      locks: null,
    });
    expect(created.status).toBe('created');

    const target = render(`?id=${encodeURIComponent(saved.id)}`);
    await settle();

    const presentation = target.querySelector<HTMLElement>('[data-current-presentation="ready"]');
    expect(presentation?.textContent).toContain('Current presentation');
    expect(presentation?.querySelector('h2')?.textContent?.trim()).toBe('Ready');
    expect(presentation?.textContent).toContain('11111111-1111-4111-8111-111111111111');
    expect(target.querySelector('[data-scenario-present-action]')?.getAttribute('aria-label')).toBe(
      'Reopen presentation'
    );
    expect(
      target.querySelector('[data-scenario-present-action-caption]')?.textContent?.trim()
    ).toBe('Lead a group');
    expect(presentation?.textContent).toContain('Stored only in this browser');
    expect(target.textContent).toContain('Current Player run');
    expect(target.querySelector('[data-end-current-presentation]')?.className).toContain(
      'min-h-11'
    );

    const removeButton = target.querySelector<HTMLButtonElement>(
      '[data-end-current-presentation]'
    )!;
    removeButton.click();
    await settle();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Keeps:');
    expect(dialog.textContent).toContain('Removes:');
    expect(dialog.textContent).toContain('This cannot be undone');
    expect(dialog.textContent).toContain('windows stay open');
    expect(dialog.textContent).toContain('Current Player run');

    const dangerConfirm = [...dialog.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'End and remove'
    );
    dangerConfirm?.focus();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(localStorage.getItem(presentationCurrentRunStorageKey(saved.id))).not.toBeNull();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(localStorage.getItem(presentationCurrentRunStorageKey(saved.id))).not.toBeNull();

    removeButton.click();
    await settle();
    const confirm = [
      ...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
    ].find((button) => button.textContent?.trim() === 'End and remove');
    confirm?.click();
    await vi.waitFor(async () => {
      await settle();
      expect(target.querySelector('[data-current-presentation="none"]')).not.toBeNull();
    });

    const status = target.querySelector<HTMLElement>('[data-current-presentation-status]');
    expect(status?.textContent).toContain('ended and was removed from this browser');
    expect(document.activeElement).toBe(status);
    expect(localStorage.getItem(presentationCurrentRunStorageKey(saved.id))).toBeNull();
    expect(readLogEntry(saved.id).status).toBe('ok');
    expect(target.querySelector('[data-scenario-present-action]')?.getAttribute('aria-label')).toBe(
      'Present'
    );
    expect(target.textContent).toContain('Current Player run');
  });

  it('labels a completed current presentation Completed and keeps Reopen and Recover / audit', async () => {
    const saved = saveScenario(createScenario('Completed presentation')).scenario;
    presentationOverride.completed = true;
    const runId = '33333333-3333-4333-8333-333333333333';
    expect(
      (
        await createFacilitatedPresentationRun(saved, {
          runId,
          timestamp: '2026-09-04T12:00:00.000Z',
          locks: null,
        })
      ).status
    ).toBe('created');

    const target = render(`?id=${encodeURIComponent(saved.id)}`);
    await settle();

    const presentation = target.querySelector<HTMLElement>('[data-current-presentation="ready"]');
    expect(presentation).not.toBeNull();
    expect(presentation?.querySelector('h2')?.textContent?.trim()).toBe('Completed');
    expect(presentation?.textContent).toContain(runId);
    expect(
      presentation?.querySelector('[data-recover-current-presentation]')?.textContent
    ).toContain('Recover / audit');
    expect(target.querySelector('[data-scenario-present-action]')?.getAttribute('aria-label')).toBe(
      'Reopen presentation'
    );
  });

  it('projects identifiable damaged runs separately from unidentifiable pointers', async () => {
    const saved = saveScenario(createScenario('Presentation attention states')).scenario;
    const runId = '22222222-2222-4222-8222-222222222222';
    expect(
      (
        await createFacilitatedPresentationRun(saved, {
          runId,
          timestamp: '2026-09-04T11:00:00.000Z',
          locks: null,
        })
      ).status
    ).toBe('created');
    localStorage.setItem(presentationTimerStorageKey(saved.id, runId), '{corrupt-timer');

    const attention = render(`?id=${encodeURIComponent(saved.id)}`);
    await settle();
    const needsAttention = attention.querySelector<HTMLElement>(
      '[data-current-presentation="needs-attention"]'
    );
    expect(needsAttention?.textContent).toContain('Needs attention');
    expect(needsAttention?.textContent).toContain(runId);
    expect(needsAttention?.textContent).toContain('timer corrupt');
    expect(needsAttention?.querySelector('[data-end-current-presentation]')).not.toBeNull();

    await unmount(mounted.pop()!);
    attention.remove();
    localStorage.setItem(presentationCurrentRunStorageKey(saved.id), '{corrupt-pointer');
    const unidentifiable = render(`?id=${encodeURIComponent(saved.id)}`);
    await settle();
    const blocked = unidentifiable.querySelector<HTMLElement>(
      '[data-current-presentation="unidentifiable"]'
    );
    expect(blocked?.textContent).toContain('Unidentifiable');
    expect(blocked?.textContent).toContain('cannot be identified safely');
    expect(blocked?.querySelector('[data-end-current-presentation]')).toBeNull();
  });

  it('renders the composed missing state for absent, duplicate, or incomplete IDs', async () => {
    const missing = render('?id=missing');
    await settle();
    expect(missing.querySelector('h1')?.textContent).toContain('Scenario not found');
    expect(missing.textContent).toContain('Back to My scenarios');
    expect(missing.textContent).toContain('Import Scenario');

    await unmount(mounted.pop()!);
    const duplicate = render('?id=one&id=two');
    await settle();
    expect(duplicate.querySelector('h1')?.textContent).toContain('Scenario not found');
  });

  it('distinguishes unavailable browser storage from a missing Scenario', async () => {
    const saved = saveScenario(createScenario('Unavailable storage')).scenario;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });

    const target = render(`?id=${encodeURIComponent(saved.id)}`);
    await settle();

    expect(target.querySelector('h1')?.textContent).toContain('cannot open local scenarios');
    expect(target.textContent).toContain('Retry');
    expect(target.textContent).not.toContain('Scenario not found');
  });

  it('keeps the Scenario usable when the current run is unreadable', async () => {
    const saved = saveScenario(createScenario('Run recovery')).scenario;
    localStorage.setItem(`cynario_playlog_${saved.id}`, '{not-json');

    const target = render(`?id=${encodeURIComponent(saved.id)}`);
    await settle();

    expect(target.querySelector('h1')?.textContent).toContain('Run recovery');
    expect(target.textContent).toContain('The current run cannot be read');
    expect(target.textContent).toContain('Start over');
    expect(target.querySelector('a[aria-label="Edit"]')).not.toBeNull();
  });

  it('keeps a corrupt-provenance Scenario stored while AI edit-kit transfer fails closed', async () => {
    const saved = saveScenario(createScenario('Corrupt provenance home')).scenario;
    localStorage.setItem(`cynario_scenario_provenance_${saved.id}`, '{not-json');
    const target = render(`?id=${encodeURIComponent(saved.id)}`);
    await settle();

    const editKit = target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-entry]');
    expect(editKit).not.toBeNull();
    editKit!.click();
    await vi.waitFor(async () => {
      await settle();
      expect(target.querySelector('[data-ai-edit-kit-unavailable]')).not.toBeNull();
    });

    expect(getScenario(saved.id)?.id).toBe(saved.id);
  });

  it('keeps Marketplace lineage separate from protected-source handling language', async () => {
    const saved = saveScenario(createScenario('Protected local copy')).scenario;
    expect(
      saveScenarioProvenance({
        format: 'scenario-provenance/1',
        classification: 'protected-source',
        scenarioId: saved.id,
        sourceUrl: 'https://publisher.example/source.json',
        sourceId: 'source-1',
        revision: 'revision-1',
        originalScenarioId: 'published-1',
        importedAt: '2026-08-24T00:00:00.000Z',
        publisher: { status: 'unsigned' },
      })
    ).toBe(true);

    const target = render(`?id=${encodeURIComponent(saved.id)}`);
    await settle();

    expect(target.textContent).toContain('Protected-source handling applies');
    expect(target.textContent).toContain('does not mean the local copy is encrypted at rest');
    const editKit = target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-entry]');
    expect(editKit).not.toBeNull();
    editKit!.click();
    await vi.waitFor(
      async () => {
        await settle();
        expect(target.querySelector('[data-ai-edit-kit-ready]')).not.toBeNull();
      },
      { timeout: 15000 }
    );
    target.querySelector<HTMLButtonElement>('[data-ai-edit-kit-copy]')!.click();
    await vi.waitFor(async () => {
      await settle();
      expect(target.querySelector('[data-ai-edit-kit-disclosure]')).not.toBeNull();
    });
    expect(target.textContent).not.toContain('Up to date');
    expect(target.textContent).not.toContain('Marketplace saved copy');
  });
});
