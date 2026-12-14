import { installSiteTelemetry } from '@/lib/telemetry/startup';
import * as telemetry from '@/lib/telemetry';
import { __setDeployConfigForTest } from '@/lib/deployConfig';
import { setBetaTelemetryOptIn } from '@/lib/telemetry/preferences';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { saveScenario } from '@/lib/storage';
import { loadBuilderWorkspace, saveBuilderWorkspace } from '@/lib/builderWorkspace';
import { saveLog, startSession } from '@/lib/runtime/playLog';
import type { Scenario } from '@/types/scenario';
import {
  PLAYER_TEST_TICKET_FORMAT,
  createPlayerUrl,
  issueBuilderTestLaunch,
  type PlayerOrigin,
} from '@/lib/playerLaunch';
import ScenarioPlayer from './ScenarioPlayer.svelte';

let cleanup: (() => void) | null = null;

function terminalScenario(id = 'player-origin-scenario'): Scenario {
  return {
    id,
    version: '2',
    startNodeId: 'start',
    meta: {
      title: 'Player origin fixture',
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-01T00:00:00.000Z',
    },
    settings: { allowReplay: true },
    variables: [{ id: 'score', label: 'Score', type: 'number', initial: 0 }],
    nodes: [
      {
        id: 'start',
        type: 'node',
        position: { x: 0, y: 0 },
        data: { title: 'Default start', content: 'Start content', outputs: [] },
      },
      {
        id: 'middle',
        type: 'node',
        position: { x: 100, y: 0 },
        data: { title: 'Ticket start', content: 'Ticket content', outputs: [] },
      },
    ],
    edges: [],
  };
}

function undoScenario(): Scenario {
  return {
    ...terminalScenario('player-undo-scenario'),
    settings: { allowReplay: true, undoModel: 'linear' },
    nodes: [
      {
        id: 'start',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'Undo start',
          content: 'Choose a path',
          outputs: [{ id: 'next', label: 'Continue to second Scene' }],
        },
      },
      {
        id: 'second',
        type: 'node',
        position: { x: 100, y: 0 },
        data: {
          title: 'Undo second',
          content: 'Second content',
          outputs: [{ id: 'finish', label: 'Finish' }],
        },
      },
      {
        id: 'end',
        type: 'outcome',
        position: { x: 200, y: 0 },
        data: { title: 'Undo end', content: 'Done', outputs: [] },
      },
    ],
    edges: [
      { id: 'edge-1', source: 'start', target: 'second', sourceHandle: 'next' },
      { id: 'edge-2', source: 'second', target: 'end', sourceHandle: 'finish' },
    ],
  };
}

function render(url: string, value = terminalScenario()): HTMLElement {
  saveScenario(value);
  window.history.replaceState(null, '', url);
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

function expectResolvedExit(
  target: HTMLElement,
  expected: { href: string; label: string; ariaLabel: string }
): void {
  const matches = [...target.querySelectorAll<HTMLAnchorElement>('a')].filter(
    (anchor) =>
      anchor.getAttribute('href') === expected.href &&
      anchor.getAttribute('aria-label') !== 'Edit this Scene'
  );
  // The same exit drives both standalone header and completion. The completion
  // exit sits inline with the completion card actions (owner decision
  // 2026-09-29), exactly once — no separate host block below the card.
  expect(matches.length).toBeGreaterThanOrEqual(2);
  expect(matches.some((anchor) => anchor.textContent?.includes(expected.label))).toBe(true);
  for (const anchor of matches) expect(anchor.getAttribute('aria-label')).toBe(expected.ariaLabel);
  const completionExits = matches.filter((anchor) => !anchor.closest('header'));
  expect(completionExits).toHaveLength(1);
  expect(completionExits[0].closest('[data-completion-actions]')).toBeTruthy();
  expect(completionExits[0].hasAttribute('data-completion-exit')).toBe(true);
  expect(target.querySelector('[data-host-completion-navigation]')).toBeNull();
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('ScenarioPlayer origin-aware exit integration', () => {
  const cases: Array<[string, PlayerOrigin, { href: string; label: string; ariaLabel: string }]> = [
    [
      'Builder',
      { kind: 'builder' },
      {
        href: '/builder?id=player-origin-scenario',
        label: 'Back to Builder',
        ariaLabel: 'Back to Builder for Player origin fixture',
      },
    ],
    [
      'My Scenarios',
      { kind: 'scenarios' },
      {
        href: '/scenarios',
        label: 'Back to My scenarios',
        ariaLabel: 'Back to My scenarios',
      },
    ],
    [
      'Marketplace browse',
      { kind: 'marketplace-browse' },
      {
        href: '/marketplace',
        label: 'Back to Marketplace',
        ariaLabel: 'Back to Marketplace browse',
      },
    ],
    [
      'Marketplace detail',
      { kind: 'marketplace-detail', sourceId: 'source/exact', entryId: 'entry exact' },
      {
        href: '/scenario?source=source%2Fexact&id=entry+exact',
        label: 'Back to Scenario details',
        ariaLabel: 'Back to this Marketplace scenario’s details',
      },
    ],
    [
      'protected shelf',
      {
        kind: 'protected-shelf',
        savedId: 'player-origin-scenario',
        entryId: 'protected-entry',
      },
      {
        href: '/campaign?saved=player-origin-scenario#entry=protected-entry',
        label: 'Back to protected source',
        ariaLabel: 'Back to this scenario in the protected source',
      },
    ],
    [
      'shared import',
      { kind: 'shared-import' },
      {
        href: '/scenarios',
        label: 'Back to My scenarios',
        ariaLabel: 'Back to My scenarios',
      },
    ],
    [
      'direct',
      { kind: 'direct' },
      {
        href: '/scenarios',
        label: 'Back to My scenarios',
        ariaLabel: 'Back to My scenarios',
      },
    ],
  ];

  it.each(cases)('uses one resolved exit for %s', (_name, origin, expected) => {
    const target = render(createPlayerUrl('player-origin-scenario', origin));
    expectResolvedExit(target, expected);
    expect(target.querySelector('[aria-label="Edit this Scene"]')).toBeNull();
  });

  it('uses direct fallback for plain and unknown launch URLs', () => {
    const plain = render('/player?id=player-origin-scenario&returnTo=https://evil.test');
    expectResolvedExit(plain, {
      href: '/scenarios',
      label: 'Back to My scenarios',
      ariaLabel: 'Back to My scenarios',
    });
  });

  it('confirms a new Marketplace save once without interrupting scene navigation', () => {
    const scenario = undoScenario();
    const target = render(
      createPlayerUrl(
        scenario.id,
        { kind: 'marketplace-browse' },
        { marketplaceAddComplete: true }
      ),
      scenario
    );
    const notice = target.querySelector('[data-marketplace-add-complete]')!;
    expect(notice.querySelector('[role="status"]')?.textContent).toBe('Saved to My scenarios');
    expect(notice.querySelector('a[href="/scenarios"]')?.textContent).toContain('Open library');

    const dismiss = notice.querySelector<HTMLButtonElement>('button')!;
    dismiss.focus();
    dismiss.click();
    flushSync();
    expect(target.querySelector('[data-marketplace-add-complete]')).toBeNull();
    expect(document.activeElement).toBe(target.querySelector('header a[href="/marketplace"]'));

    button(target, 'Continue to second Scene').click();
    flushSync();
    expect(target.querySelector('main h2')?.textContent).toContain('Undo second');
    expect(target.querySelector('[data-marketplace-add-complete]')).toBeNull();
  });

  it('does not claim a Marketplace add completed for an ordinary saved-copy launch', () => {
    const target = render(
      createPlayerUrl('player-origin-scenario', { kind: 'marketplace-browse' })
    );

    expect(target.querySelector('[data-marketplace-add-complete]')).toBeNull();
  });

  it('uses the resolved exit on load-error surfaces', () => {
    const target = render(
      createPlayerUrl('missing-scenario', {
        kind: 'marketplace-detail',
        sourceId: 'source/exact',
        entryId: 'entry exact',
      })
    );
    expect(target.textContent).toContain('Unable to Load Scenario');
    const exit = target.querySelector<HTMLAnchorElement>(
      'a[aria-label="Back to this Marketplace scenario’s details"]'
    );
    expect(exit?.getAttribute('href')).toBe('/scenario?source=source%2Fexact&id=entry+exact');
    expect(exit?.textContent).toContain('Back to Scenario details');
  });

  it('uses the resolved exit on stale-log surfaces', () => {
    const original = terminalScenario();
    saveLog(startSession(original, { seed: 1 }).log);
    const edited: Scenario = {
      ...original,
      meta: { ...original.meta, modified: '2026-02-01T00:00:00.000Z' },
    };
    const target = render(createPlayerUrl(edited.id, { kind: 'marketplace-browse' }), edited);

    expect(target.textContent).toContain('This scenario has changed');
    const exit = target.querySelector<HTMLAnchorElement>(
      'a[aria-label="Back to Marketplace browse"]'
    );
    expect(exit?.getAttribute('href')).toBe('/marketplace');
    expect(exit?.textContent).toContain('Back to Marketplace');
  });

  it('uses the resolved exit on refused-log surfaces', () => {
    const value = terminalScenario();
    localStorage.setItem(`cynario_playlog_${value.id}`, '{corrupt');
    const target = render(createPlayerUrl(value.id, { kind: 'shared-import' }), value);

    expect(target.textContent).toContain("A saved playthrough couldn't be read.");
    const exit = target.querySelector<HTMLAnchorElement>('a[aria-label="Back to My scenarios"]');
    expect(exit?.getAttribute('href')).toBe('/scenarios');
    expect(exit?.textContent).toContain('Back to My scenarios');
  });

  it('keeps embedded mobile completion behavior unchanged', () => {
    const target = document.createElement('div');
    document.body.appendChild(target);
    const component = mount(ScenarioPlayer as never, {
      target,
      props: { liveScenario: terminalScenario(), embedded: true },
    });
    flushSync();
    cleanup = () => {
      unmount(component);
      target.remove();
    };

    expect(target.querySelector('header')).toBeNull();
    const exit = target.querySelector<HTMLAnchorElement>('a[aria-label="Back to Home"]');
    expect(exit?.getAttribute('href')).toBe('/');
    expect(exit?.textContent).toContain('Back to Home');
    // The host exit sits inline with the completion card actions, beside Play
    // Again, and is rendered exactly once (no separate block below the card).
    const actions = exit?.closest<HTMLElement>('[data-completion-actions]');
    expect(actions).toBeTruthy();
    expect(exit?.hasAttribute('data-completion-exit')).toBe(true);
    expect(
      [...actions!.querySelectorAll('button')].some((b) => b.textContent?.includes('Play again'))
    ).toBe(true);
    expect(target.querySelector('[data-host-completion-navigation]')).toBeNull();
    expect(target.querySelectorAll('a[aria-label="Back to Home"]')).toHaveLength(1);
  });

  it('keeps Save results collapsed below the completion card until expanded', () => {
    const value = terminalScenario();
    const target = render(createPlayerUrl(value.id, { kind: 'builder' }), value);
    const panel = target.querySelector<HTMLElement>('[data-result-export]');
    expect(panel).not.toBeNull();
    const toggle = panel!.querySelector<HTMLButtonElement>('[data-result-export-toggle]')!;
    expect(toggle.textContent).toContain('Save results');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(panel!.querySelector('[data-result-export-details]')).toBeNull();
    toggle.click();
    flushSync();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel!.querySelector('[data-result-export-details]')).not.toBeNull();
    // the completion exit is not displaced by the export disclosure
    const actions = target.querySelector('[data-completion-actions]');
    expect(actions?.querySelector('[data-completion-exit]')).not.toBeNull();
  });
});

describe('ScenarioPlayer ticket, persistence, and export separation', () => {
  it('runs a valid ticket ephemerally from its bound Scene and hides result export', () => {
    const value = terminalScenario();
    const url = issueBuilderTestLaunch(value, {
      startNodeId: 'middle',
      overrides: { score: '7', unknown: 99 },
    });
    expect(url).not.toBeNull();

    const target = render(url!, value);
    expect(target.textContent).toContain('Ticket start');
    expect(target.textContent).toContain('Testing: Ticket start');
    expect(target.querySelector('header [aria-label="Edit this Scene"]')).not.toBeNull();
    expect(target.textContent).not.toContain('Save results');
    expect(localStorage.getItem(`cynario_playlog_${value.id}`)).toBeNull();
    expectResolvedExit(target, {
      href: `/builder?id=${value.id}`,
      label: 'Back to Builder',
      ariaLabel: 'Back to Builder for Player origin fixture',
    });
  });

  it.each<PlayerOrigin>([
    { kind: 'scenarios' },
    { kind: 'scenario-detail' },
    { kind: 'marketplace-browse' },
    { kind: 'direct' },
  ])('hides Edit this Scene for a test-mode run with non-Builder origin %j', (origin) => {
    const value = terminalScenario();
    const builderUrl = issueBuilderTestLaunch(value, { startNodeId: 'middle' });
    expect(builderUrl).not.toBeNull();
    const nonce = new URL(builderUrl!, 'https://cynar.io').searchParams.get('testTicket');
    expect(nonce).not.toBeNull();
    const target = render(
      `${createPlayerUrl(value.id, origin)}&testTicket=${encodeURIComponent(nonce!)}`,
      value
    );

    expect(target.textContent).toContain('Testing: Ticket start');
    expect(target.textContent).not.toContain('Save results');
    expect(target.querySelector('[aria-label="Edit this Scene"]')).toBeNull();
    expect(loadBuilderWorkspace(value).activeSceneId).toBeNull();
  });

  it('edits the currently displayed Scene without changing the ordinary Builder return', () => {
    const value = undoScenario();
    saveBuilderWorkspace(value, {
      tabs: [{ id: 'start', pinned: true }],
      activeSceneId: 'start',
      lenses: [{ sceneId: 'start', lens: 'rules' }],
    });
    const url = issueBuilderTestLaunch(value, { startNodeId: 'start' });
    expect(url).not.toBeNull();
    const target = render(`${url!}&returnTo=https://evil.test`, value);
    const edit = target.querySelector<HTMLAnchorElement>('header a[aria-label="Edit this Scene"]');
    const back = target.querySelector<HTMLAnchorElement>(
      'header a[aria-label="Back to Builder for Player origin fixture"]'
    );
    expect(edit).not.toBeNull();
    expect(edit?.textContent?.trim()).toBe('Edit this Scene');
    expect(edit?.classList.contains('min-h-[44px]')).toBe(true);
    expect(edit?.getAttribute('href')).toBe(`/builder?id=${value.id}`);
    expect(back?.getAttribute('href')).toBe(`/builder?id=${value.id}`);

    button(target, 'Continue to second Scene').click();
    flushSync();
    expect(target.textContent).toContain('Undo second');
    expect(loadBuilderWorkspace(value).activeSceneId).toBe('start');

    // Prevent jsdom navigation while exercising the real action handlers.
    back!.addEventListener('click', (event) => event.preventDefault());
    back!.click();
    flushSync();
    expect(loadBuilderWorkspace(value).activeSceneId).toBe('start');

    edit!.addEventListener('click', (event) => event.preventDefault());
    edit!.click();
    flushSync();
    expect(loadBuilderWorkspace(value)).toEqual({
      tabs: [
        { id: 'start', pinned: true },
        { id: 'second', pinned: true },
      ],
      activeSceneId: 'second',
      lenses: [{ sceneId: 'start', lens: 'rules' }],
    });
    expect(back?.getAttribute('href')).toBe(`/builder?id=${value.id}`);
  });

  it('omits authored facilitation bodies from ordinary Player output', () => {
    const value = terminalScenario();
    value.nodes[0].data.perspectiveContext = 'PLAYER-PERSPECTIVE-MARKER';
    value.nodes[0].data.presenterNotes = 'PLAYER-PRESENTER-NOTES-MARKER';
    value.nodes[0].data.aiGuidance = 'PLAYER-AI-GUIDANCE-MARKER';
    value.facilitation = {
      v: 1,
      supportDocuments: [
        {
          id: '77777777-7777-4777-8777-777777777777',
          title: 'PLAYER-SUPPORT-TITLE-MARKER',
          content: 'PLAYER-SUPPORT-CONTENT-MARKER',
        },
      ],
    };

    const target = render(createPlayerUrl(value.id, { kind: 'scenarios' }), value);
    const output = target.textContent ?? '';

    for (const marker of [
      'PLAYER-PERSPECTIVE-MARKER',
      'PLAYER-PRESENTER-NOTES-MARKER',
      'PLAYER-AI-GUIDANCE-MARKER',
      'PLAYER-SUPPORT-TITLE-MARKER',
      'PLAYER-SUPPORT-CONTENT-MARKER',
    ]) {
      expect(output).not.toContain(marker);
    }
  });

  it('keeps Builder origin independent: no valid ticket means normal persistence and export', () => {
    const value = terminalScenario();
    const target = render(createPlayerUrl(value.id, { kind: 'builder' }), value);

    expect(target.textContent).toContain('Default start');
    expect(target.textContent).not.toContain('Test Mode');
    expect(target.textContent).toContain('Save results');
    expect(localStorage.getItem(`cynario_playlog_${value.id}`)).not.toBeNull();
  });

  it.each(['missing', 'malformed', 'mismatched'])(
    'fails closed to normal play for a %s test ticket',
    (failure) => {
      const value = terminalScenario();
      const nonce = `ticket-${failure}`;
      if (failure === 'malformed') {
        sessionStorage.setItem(`cynario:player-test-ticket:${nonce}`, '{bad');
      } else if (failure === 'mismatched') {
        sessionStorage.setItem(
          `cynario:player-test-ticket:${nonce}`,
          JSON.stringify({
            format: PLAYER_TEST_TICKET_FORMAT,
            scenarioId: 'another-scenario',
            startNodeId: 'middle',
            overrides: {},
          })
        );
      }
      const url = `${createPlayerUrl(value.id, { kind: 'builder' })}&testTicket=${nonce}&startNode=middle`;
      const target = render(url, value);

      expect(target.textContent).toContain('Default start');
      expect(target.textContent).not.toContain('Ticket start');
      expect(target.textContent).not.toContain('Test Mode');
      expect(target.querySelector('[aria-label="Edit this Scene"]')).toBeNull();
      expect(target.textContent).toContain('Save results');
      expect(localStorage.getItem(`cynario_playlog_${value.id}`)).not.toBeNull();
    }
  );
});

it('counts a solo session and each rendered mode once across choices and Back', async () => {
  __setDeployConfigForTest(null);
  installSiteTelemetry();
  setBetaTelemetryOptIn(true);
  const track = vi.spyOn(telemetry, 'trackUsage').mockResolvedValue(true);
  const value = undoScenario();
  value.meta.title = 'CANARY_PRIVATE_TITLE';
  value.nodes[0].data.sceneMode = 'decision';
  value.nodes[1].data.sceneMode = 'custom';
  value.nodes[2].data.sceneMode = 'decision';
  const target = render(createPlayerUrl(value.id, { kind: 'scenarios' }), value);
  button(target, 'Continue to second Scene').click();
  flushSync();
  target.querySelector<HTMLButtonElement>('[data-player-back]')!.click();
  flushSync();
  button(target, 'Continue to second Scene').click();
  flushSync();
  button(target, 'Finish').click();
  flushSync();
  await Promise.resolve();
  expect(track.mock.calls).toEqual([
    ['session_mode', { mode: 'solo' }],
    ['mode_used', { mode: 'decision' }],
    ['mode_used', { mode: 'custom' }],
  ]);
  button(target, 'Play again').click();
  flushSync();
  await Promise.resolve();
  expect(track.mock.calls.slice(3)).toEqual([['session_mode', { mode: 'solo' }]]);
});

it('does not recount a solo session when resuming an existing saved playthrough', async () => {
  __setDeployConfigForTest(null);
  installSiteTelemetry();
  setBetaTelemetryOptIn(true);
  const track = vi.spyOn(telemetry, 'trackUsage').mockResolvedValue(true);
  const value = undoScenario();
  value.nodes[0].data.sceneMode = 'decision';
  value.nodes[1].data.sceneMode = 'quiz';
  const firstTarget = render(createPlayerUrl(value.id, { kind: 'scenarios' }), value);
  button(firstTarget, 'Continue to second Scene').click();
  flushSync();
  await Promise.resolve();
  cleanup?.();
  cleanup = null;
  track.mockClear();

  const resumedTarget = document.createElement('div');
  document.body.appendChild(resumedTarget);
  const resumed = mount(ScenarioPlayer as never, { target: resumedTarget });
  flushSync();
  cleanup = () => {
    unmount(resumed);
    resumedTarget.remove();
  };
  await Promise.resolve();
  expect(resumedTarget.textContent).toContain('Undo second');
  expect(track.mock.calls).toEqual([]);
});

describe('ScenarioPlayer in-content navigation remains PlayLog undo', () => {
  it('Back drops the latest PlayLog step instead of exiting the Player', () => {
    const value = undoScenario();
    const target = render(createPlayerUrl(value.id, { kind: 'scenarios' }), value);

    button(target, 'Continue to second Scene').click();
    flushSync();
    expect(target.textContent).toContain('Undo second');

    target.querySelector<HTMLButtonElement>('[data-player-back]')!.click();
    flushSync();
    expect(target.textContent).toContain('Undo start');
    expect(window.location.pathname).toBe('/player');
  });
});
