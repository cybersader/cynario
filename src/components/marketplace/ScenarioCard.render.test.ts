import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import {
  EXAMPLES_SOURCE,
  getExamplesCatalog,
  type MarketplaceEntry,
  type MarketplaceSource,
} from '@/lib/marketplace';
import type { Scenario, ScenarioNode } from '@/types/scenario';

const marketplaceMocks = vi.hoisted(() => ({
  getOpenedMarketplaceEntryContext: vi.fn(),
}));

vi.mock('@/lib/marketplace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/marketplace')>()),
  getOpenedMarketplaceEntryContext: marketplaceMocks.getOpenedMarketplaceEntryContext,
}));

import { toCardData } from './cardData';
import ScenarioCard from './ScenarioCard.svelte';
import { MARKETPLACE_SAVED_COPY_COMPLETE_EVENT } from './actions.client';
import { createScenarioOrigin, saveScenarioOrigin } from '@/lib/scenarioOrigin';
import {
  createScenarioImportRevision,
  saveScenarioImportRevision,
} from '@/lib/scenarioImportRevision';
import { deleteScenario, getScenarios, saveScenario } from '@/lib/storage';

const source: MarketplaceSource = {
  id: 'examples',
  name: 'Legacy card source',
  publisherSuggestedName: 'Publisher card source',
  localAlias: 'My card source',
  trust: 'official',
};

function node(id: string, data: Partial<ScenarioNode['data']> = {}): ScenarioNode {
  return {
    id,
    type: 'node',
    position: { x: 20, y: 20 },
    data: { title: id, content: '', ...data },
  };
}

function scenario(nodes: ScenarioNode[]): Scenario {
  return {
    id: 'scenario-1',
    version: '2',
    meta: {
      title: 'Mode taxonomy',
      created: '2026-01-01T00:00:00Z',
      modified: '2026-01-01T00:00:00Z',
    },
    nodes,
    edges: [],
  };
}

function entry(over: Partial<MarketplaceEntry> = {}): MarketplaceEntry {
  return {
    id: 'entry-1',
    title: 'Mode taxonomy',
    description: 'Preview media and Scene Modes are separate facts.',
    tags: [],
    source: source.id,
    ...over,
  };
}

let cleanup: (() => void) | null = null;

function renderCard(item: MarketplaceEntry, onTagSearch?: (tag: string) => void, owner = source) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ScenarioCard as never, {
    target,
    props: { data: toCardData(item, [owner]), onTagSearch },
  });
  flushSync();
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  return target;
}

function toggleDetails(target: HTMLElement) {
  const button = [...target.querySelectorAll<HTMLButtonElement>('button[aria-controls]')].find(
    (item) => compactText(item) === 'Details'
  )!;
  button.click();
  flushSync();
  return button;
}

function compactText(element: Element | null): string {
  return (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  localStorage.clear();
  marketplaceMocks.getOpenedMarketplaceEntryContext.mockReset().mockReturnValue(undefined);
});

describe('Marketplace ScenarioCard taxonomy', () => {
  it('ignores legacy thumbnail claims and renders sanitized Mode presence without counts', () => {
    const target = renderCard(
      entry({
        thumbnail: { kind: 'video' },
        content: scenario([
          node('secret-decision', { sceneMode: 'decision' }),
          node('secret-slides', { sceneMode: 'slides' }),
        ]),
        sceneModes: {
          kind: 'mixed',
          totalScenes: 10,
          modes: [
            { mode: 'decision', label: 'Injected label', count: 8 },
            { mode: 'slides', label: 'Also injected', count: 2 },
          ],
          text: 'Injected summary with counts',
        },
      })
    );

    toggleDetails(target);
    expect(target.textContent).toContain('My card source');
    expect(target.textContent).not.toContain('Publisher card source');
    expect(target.textContent).not.toContain('Legacy card source');
    expect(target.textContent).not.toContain('Includes video');
    expect(
      [...target.querySelectorAll('[data-mode-presence] span')].map((item) => compactText(item))
    ).toEqual(['Decision', 'Slides']);
    expect(target.textContent).not.toContain('Injected');
    expect(target.textContent).not.toMatch(/Decision\s+8|Slides\s+2/);
    expect(target.querySelector('a')?.getAttribute('href')).toBe(
      '/scenario?source=examples&id=entry-1'
    );
    expect(target.querySelector('[data-mp-play]')?.getAttribute('data-mp-source')).toBe('examples');
    expect(target.querySelector('[data-mp-fork]')?.getAttribute('data-mp-source')).toBe('examples');
  });

  it('renders Image Mode presence from sanitized listing metadata', () => {
    const target = renderCard(
      entry({
        sceneModes: {
          kind: 'single',
          totalScenes: 1,
          modes: [{ mode: 'image', label: 'Injected image label', count: 1 }],
          text: 'Injected image summary',
        },
      })
    );

    toggleDetails(target);
    expect(
      [...target.querySelectorAll('[data-mode-presence] span')].map((item) => compactText(item))
    ).toEqual(['Image']);
    expect(target.textContent).not.toContain('Injected');
  });

  it('renders rich card metadata as escaped category pills, publisher tags, publisher, and source badge', () => {
    const target = renderCard(
      entry({
        author: '<img src=x onerror=alert(1)> Publisher',
        categoryIds: ['phishing', 'incident-response'],
        publisherTags: ['email-triage', 'finance-team'],
        tags: ['phishing'],
        durationMinutes: 12,
        estimatedMinutes: 99,
        published: '2026-08-10',
      })
    );

    expect(target.querySelector('[data-card-facts]')?.textContent).toContain('12 min');
    expect(target.textContent).not.toContain('estimated');
    toggleDetails(target);
    const categories = [...target.querySelectorAll('dt')].find(
      (dt) => compactText(dt) === 'Categories'
    );
    expect(compactText(categories?.nextElementSibling ?? null)).toBe('Phishing, Incident Response');
    expect(target.textContent).toContain('#email-triage');
    expect(target.textContent).toContain('#finance-team');
    expect(target.textContent).not.toContain('#phishing');
    expect(target.textContent).toContain('12 min estimated');
    expect(compactText(target)).toMatch(/Published\s*10 Aug 2026/);
    expect(target.textContent).toContain('<img src=x onerror=alert(1)> Publisher');
    expect(target.innerHTML).toContain('&lt;img src=x onerror=alert(1)&gt; Publisher');
    expect(target.querySelector('img[src="x"]')).toBeNull();
    expect(target.textContent).toContain('My card source');
  });

  it('does not derive Mode presence from inline Scenario content', () => {
    const target = renderCard(
      entry({
        thumbnail: { kind: 'image' },
        content: scenario([
          node('Readable spoiler title', {
            sceneMode: 'video',
            video: { src: '/secret-clip.mp4' },
          }),
        ]),
      })
    );

    expect(target.textContent).not.toContain('Includes image');
    expect(target.querySelector('[data-mode-presence]')).toBeNull();
    expect(target.textContent).not.toContain('Readable spoiler title');
    expect(target.innerHTML).not.toContain('/secret-clip.mp4');
    toggleDetails(target);
    expect([...target.querySelectorAll('dt')].map(compactText)).not.toContain('Modes');
    expect(target.querySelector('[data-mode-presence]')).toBeNull();
    expect(target.textContent).not.toContain('Readable spoiler title');
    expect(target.innerHTML).not.toContain('/secret-clip.mp4');
  });

  it('uses publisher-declared sanitized Mode presence for a remote listing', () => {
    const target = renderCard(
      entry({
        contentUrl: 'https://example.com/scenario.cynario',
        sceneModes: {
          kind: 'mixed',
          totalScenes: 2,
          modes: [
            { mode: 'decision', label: 'Decision', count: 1 },
            { mode: 'video', label: 'Video', count: 1 },
          ],
          text: 'Decision 1, Video 1',
        },
      })
    );
    toggleDetails(target);
    expect(
      [...target.querySelectorAll('[data-mode-presence] span')].map((item) => compactText(item))
    ).toEqual(['Decision', 'Video']);
    expect(target.textContent).not.toContain('Decision 1');
  });

  it('omits Mode presence when old remote metadata does not declare it', () => {
    const target = renderCard(
      entry({ thumbnail: { kind: 'image' }, contentUrl: 'https://example.com/scenario.cynario' })
    );

    expect(target.textContent).not.toContain('Includes image');
    expect(target.querySelector('[data-mode-presence]')).toBeNull();
    toggleDetails(target);
    expect([...target.querySelectorAll('dt')].map(compactText)).not.toContain('Modes');
    expect(target.querySelector('[data-mode-presence]')).toBeNull();
  });

  it('renders only a deterministic abstract preview, never real topology or labels', () => {
    const mapped = scenario([
      { ...node('Secret start'), type: 'start', position: { x: 0, y: 80 } },
      { ...node('Secret decision'), position: { x: 240, y: 20 } },
      { ...node('Secret ending'), position: { x: 520, y: 120 } },
    ]);
    mapped.edges = [
      { id: 'secret-edge-a', source: 'Secret start', target: 'Secret decision' },
      { id: 'secret-edge-b', source: 'Secret decision', target: 'Secret ending' },
    ];
    const target = renderCard(entry({ content: mapped }));
    const preview = target.querySelector('[data-marketplace-cover]');

    expect(preview?.querySelector('[data-cover-fallback]')).not.toBeNull();
    expect(preview?.querySelector('[data-topology-node]')).toBeNull();
    expect(preview?.querySelector('text')).toBeNull();
    expect(target.textContent).not.toMatch(/Secret start|Secret decision|Secret ending/);
    expect(target.innerHTML).not.toMatch(/secret-edge-a|secret-edge-b/);
    expect(target.textContent).not.toContain('Map unavailable');
  });

  it('keeps the abstract preview stable when hidden content and Mode counts change', () => {
    const first = toCardData(
      entry({
        content: scenario([node('First hidden topology')]),
        sceneModes: {
          kind: 'single',
          totalScenes: 1,
          modes: [{ mode: 'decision', label: 'Decision', count: 1 }],
          text: 'Decision',
        },
      }),
      [source]
    );
    const second = toCardData(
      entry({
        content: scenario([node('Completely different hidden topology'), node('Hidden ending')]),
        sceneModes: {
          kind: 'single',
          totalScenes: 999,
          modes: [{ mode: 'decision', label: 'Decision', count: 999 }],
          text: 'Decision, 999 Scenes',
        },
      }),
      [source]
    );

    expect(first.abstractPreview).toEqual(second.abstractPreview);
    expect('topology' in first).toBe(false);
    expect('derived' in first).toBe(false);
  });

  it('limits initial tag tab stops but keeps all publisher tags searchable', () => {
    const target = renderCard(
      entry({ publisherTags: Array.from({ length: 30 }, (_, i) => `tag-${i}`) })
    );
    toggleDetails(target);
    const links = () => target.querySelectorAll('a[href*="?q="]');
    expect(links()).toHaveLength(4);
    const more = [...target.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('26 more tags')
    )!;
    expect(more.getAttribute('aria-expanded')).toBe('false');
    more.click();
    flushSync();
    expect(links()).toHaveLength(30);
    expect(more.nextElementSibling).toBe(links()[4]);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    more.click();
    flushSync();
    expect(links()).toHaveLength(4);
  });

  it('opens listing Details without navigation or a fetch and searches the selected tag independently', () => {
    const search = vi.fn();
    const target = renderCard(
      entry({ contentUrl: '/content.cynario', publisherTags: ['invoice'] }),
      search
    );
    const fetch = vi.spyOn(globalThis, 'fetch');
    try {
      const link = target.querySelector<HTMLAnchorElement>('a[aria-label]')!;
      const navigate = vi.fn();
      link.addEventListener('click', navigate);
      const button = toggleDetails(target);
      expect(button.getAttribute('aria-expanded')).toBe('true');
      const panel = document.getElementById(button.getAttribute('aria-controls')!)!;
      expect(panel.hidden).toBe(false);
      expect(panel.textContent).toMatch(/Source revision\s*Not declared/);
      panel.querySelector<HTMLAnchorElement>('a[href="/marketplace?q=invoice"]')!.click();
      expect(search).toHaveBeenCalledWith('invoice');
      toggleDetails(target);
      expect(panel.hidden).toBe(true);
      expect(navigate).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
    }
  });

  it('does not invent minutes or offer disabled local-copy actions on preview listings', () => {
    const item = entry({ difficulty: 'advanced' });
    expect(toCardData(item).minsLabel).toBeNull();
    expect(toCardData(entry({ durationMinutes: 5 })).minsLabel).toBe('5 min');
    const target = renderCard(item);
    expect(target.textContent).toContain('Preview only');
    expect(target.textContent).toContain('Advanced');
    expect(target.textContent).not.toMatch(/min estimated/);
    toggleDetails(target);
    expect(target.querySelector('[data-mp-add], [data-mp-play], [data-mp-fork]')).toBeNull();
  });

  it('lets remote browse-card actions resolve and inspect content on activation', () => {
    const target = renderCard(entry({ contentUrl: 'https://example.com/scenario.cynario' }));

    toggleDetails(target);
    expect(target.querySelector<HTMLButtonElement>('[data-mp-play]')?.disabled).toBe(false);
    expect(target.querySelector<HTMLButtonElement>('[data-mp-fork]')?.disabled).toBe(false);
  });

  it('keeps the bookmark focused, confirms the save in place, and keeps Play primary', async () => {
    const bundled = getExamplesCatalog().find((item) => item.content)!;
    const target = renderCard(bundled, undefined, EXAMPLES_SOURCE);
    const bookmark = target.querySelector<HTMLButtonElement>('[data-mp-add]')!;
    const play = target.querySelector<HTMLButtonElement>('[data-mp-play]')!;
    const currentPath = location.href;
    expect(bookmark.getAttribute('aria-label')).toBe(`Add ${bundled.title} to My scenarios`);
    expect(bookmark.parentElement?.nextElementSibling).toBe(play);
    expect(compactText(play)).toBe('Play');
    expect(target.querySelector('[data-mp-add-confirmation]')?.textContent?.trim()).toBe('');

    bookmark.focus();
    bookmark.click();
    await vi.waitFor(() =>
      expect(bookmark.getAttribute('aria-label')).toBe(`Open ${bundled.title} in My scenarios`)
    );
    expect(document.activeElement).toBe(bookmark);
    expect(location.href).toBe(currentPath);
    expect(compactText(play)).toBe('Play');
    expect(getScenarios()).toHaveLength(1);
    const status = target.querySelector('[data-mp-add-confirmation]');
    expect(status?.getAttribute('aria-live')).toBe('polite');
    expect(status?.textContent).toContain('Added to My scenarios. Open library');
    expect(status?.querySelector('a')?.getAttribute('href')).toBe('/scenarios');
    const savedBadge = target.querySelector<HTMLButtonElement>('button[data-cover-badge="saved"]')!;
    expect(savedBadge.getAttribute('aria-label')).toBe('In My scenarios');
    expect(target.querySelectorAll('[data-cover-badge-row]')).toHaveLength(1);
    savedBadge.focus();
    flushSync();
    const label = savedBadge.querySelector('.badge-label');
    expect(compactText(label)).toBe('In My scenarios');
    savedBadge.click();
    flushSync();
    expect(savedBadge.querySelector('.badge-label')).toBe(label);
    expect(compactText(label)).toBe('In My scenarios: You have a saved copy in this browser.');
    expect(savedBadge.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(savedBadge.getAttribute('aria-describedby')!)?.textContent).toBe(
      'You have a saved copy in this browser.'
    );
    savedBadge.click();
    flushSync();
    expect(document.activeElement).toBe(savedBadge);
    expect(savedBadge.getAttribute('aria-expanded')).toBe('false');
    expect(savedBadge.hasAttribute('aria-describedby')).toBe(false);
    expect(target.querySelector('.badge-label')).toBeNull();
    toggleDetails(target);
    expect(target.querySelector('[data-badge-detail="offline"]')?.textContent).toContain(
      'Works offline'
    );
  });

  it('dismisses descriptions across pointer, keyboard, and overflow interactions', () => {
    const target = renderCard(
      entry({
        tags: ['facilitator-led'],
        sceneModes: {
          kind: 'mixed',
          totalScenes: 2,
          modes: [{ mode: 'slides', count: 1, label: 'Slides' }],
          text: 'Slides',
        },
      })
    );
    const first = target.querySelector<HTMLButtonElement>('[data-cover-badge]')!;
    const more = target.querySelector<HTMLButtonElement>('[data-cover-badge-overflow]')!;
    const label = () => target.querySelector('.badge-label');
    const enter = (badge: HTMLElement) =>
      badge.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    const escape = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    enter(first);
    flushSync();
    expect(compactText(label())).toBe(first.getAttribute('aria-label'));
    first.click();
    enter(first);
    escape();
    flushSync();
    expect(document.activeElement).toBe(first);
    expect(label()).toBeNull();
    enter(first);
    flushSync();
    expect(compactText(label())).toBe(first.getAttribute('aria-label'));
    first.click();
    enter(first);
    more.focus();
    flushSync();
    expect(label()).toBeNull();
    more.click();
    flushSync();
    const extra = target.querySelector<HTMLButtonElement>('.badge-extras [data-cover-badge]')!;
    extra.click();
    flushSync();
    expect(extra.getAttribute('aria-expanded')).toBe('true');
    escape();
    flushSync();
    expect(label()).toBeNull();
    expect(more.getAttribute('aria-expanded')).toBe('true');
    escape();
    flushSync();
    expect(document.activeElement).toBe(more);
    expect(more.getAttribute('aria-expanded')).toBe('false');
    first.click();
    enter(first);
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    flushSync();
    expect(label()).toBeNull();
  });

  it.each(['storage', 'pageshow', 'click'] as const)(
    'clears a removed saved copy without navigating or resaving: %s',
    async (trigger) => {
      const bundled = getExamplesCatalog().find((item) => item.content)!;
      const target = renderCard(bundled, undefined, EXAMPLES_SOURCE);
      const bookmark = target.querySelector<HTMLButtonElement>('[data-mp-add]')!;
      const path = location.href;
      const addName = `Add ${bundled.title} to My scenarios`;
      const openName = `Open ${bundled.title} in My scenarios`;
      bookmark.click();
      await vi.waitFor(() => expect(bookmark.getAttribute('aria-label')).toBe(openName));
      expect(deleteScenario(getScenarios()[0].id)).toBe(true);
      expect(bookmark.getAttribute('aria-label')).toBe(openName);
      if (trigger === 'storage') {
        window.dispatchEvent(
          new StorageEvent('storage', { key: 'unrelated', storageArea: localStorage })
        );
        flushSync();
        expect(bookmark.getAttribute('aria-label')).toBe(openName);
        window.dispatchEvent(
          new StorageEvent('storage', { key: 'cynario_scenario_index', storageArea: localStorage })
        );
      } else if (trigger === 'pageshow') {
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      } else {
        bookmark.click();
      }
      flushSync();
      expect(bookmark.getAttribute('aria-label')).toBe(addName);
      expect(target.querySelector('[data-cover-badge="saved"]')).toBeNull();
      expect(target.querySelector('[data-mp-add-confirmation] a')).toBeNull();
      expect(getScenarios()).toHaveLength(0);
      expect(location.href).toBe(path);
      bookmark.click();
      await vi.waitFor(() => expect(bookmark.getAttribute('aria-label')).toBe(openName));
      expect(getScenarios()).toHaveLength(1);
    }
  );

  it('names the two local-copy actions explicitly and keeps 44px touch targets', () => {
    const target = renderCard(entry({ content: scenario([node('start')]) }));
    const play = target.querySelector<HTMLButtonElement>('[data-mp-play]');
    toggleDetails(target);
    const fork = target.querySelector<HTMLButtonElement>('[data-mp-fork]');

    expect(compactText(play)).toBe('Play');
    expect(play?.getAttribute('aria-label')).toBe(
      'Play: Mode taxonomy, Official source, My card source'
    );
    expect(target.querySelector('[data-mp-add]')?.getAttribute('aria-label')).toBe(
      'Add Mode taxonomy, Official source, My card source to My scenarios'
    );
    expect(compactText(fork)).toBe('Fork fresh copy');
    expect(fork?.getAttribute('aria-label')).toBe(
      'Make an editable copy: Mode taxonomy, Official source, My card source'
    );
    expect(play?.className).toContain('min-h-11');
    expect(fork?.className).toContain('min-h-11');
  });

  it('shows the locked exact-value revision notice and refreshes through the completion event', async () => {
    const local = saveScenario({ ...scenario([node('start')]), id: 'local-r1' }).scenario;
    saveScenarioOrigin(
      createScenarioOrigin({
        scenarioId: local.id,
        sourceId: source.id,
        entryId: 'entry-1',
        relationship: 'saved-copy',
      })
    );
    saveScenarioImportRevision(
      createScenarioImportRevision({
        scenarioId: local.id,
        sourceId: 'publisher-source',
        revision: '<img src=x onerror=alert(1)> R1',
      })
    );
    marketplaceMocks.getOpenedMarketplaceEntryContext.mockReturnValue({
      generation: 91,
      entry: entry({ content: scenario([node('start')]) }),
      publisherIdentity: { sourceId: 'publisher-source', revision: 'R2 & exact' },
    });

    const target = renderCard(entry({ content: scenario([node('start')]) }));
    await tick();
    flushSync();

    expect(target.querySelector('button[aria-controls]')?.getAttribute('aria-expanded')).toBe(
      'false'
    );
    expect(compactText(target.querySelector('[data-saved-revision-notice]'))).toBe(
      'Your saved copy came from a different source revision.'
    );
    expect(target.querySelector('[data-saved-revision-notice]')?.closest('[hidden]')).toBeNull();
    expect(compactText(target.querySelector('[data-mp-play]'))).toBe('Play');
    toggleDetails(target);
    const values = [...target.querySelectorAll('bdi')].map((value) => value.textContent);
    expect(values).toEqual(['R2 & exact', '<img src=x onerror=alert(1)> R1']);
    expect(target.querySelector('img[src="x"]')).toBeNull();
    const panelId = target.querySelector('button[aria-controls]')!.getAttribute('aria-controls');
    const panel = [...target.querySelectorAll('[id]')].find((el) => el.id === panelId)!;
    expect(panel.querySelector('img')).toBeNull();
    expect(panel.querySelectorAll('bdi')[1].innerHTML).toBe(
      '&lt;img src=x onerror=alert(1)&gt; R1'
    );
    const saveAnother = target.querySelector<HTMLButtonElement>('[data-mp-save-current-revision]');
    expect(compactText(saveAnother)).toBe('Save this revision as another copy');
    expect(saveAnother?.getAttribute('data-mp-opened-generation')).toBe('91');
    expect(saveAnother?.className).toContain('min-h-11');
    expect(compactText(target.querySelector('[data-mp-play]'))).toBe('Play');
    expect(compactText(target.querySelector('[data-mp-fork]'))).toBe('Fork fresh copy');

    const current = saveScenario({ ...scenario([node('start')]), id: 'local-r2' }).scenario;
    saveScenarioOrigin(
      createScenarioOrigin({
        scenarioId: current.id,
        sourceId: source.id,
        entryId: 'entry-1',
        relationship: 'saved-copy',
      })
    );
    saveScenarioImportRevision(
      createScenarioImportRevision({
        scenarioId: current.id,
        sourceId: 'publisher-source',
        revision: 'R2 & exact',
      })
    );
    saveAnother?.focus();
    expect(document.activeElement).toBe(saveAnother);
    document.dispatchEvent(
      new CustomEvent(MARKETPLACE_SAVED_COPY_COMPLETE_EVENT, {
        detail: {
          sourceId: source.id,
          entryId: 'entry-1',
          scenarioId: current.id,
          openedGeneration: 91,
        },
      })
    );
    await tick();
    flushSync();

    const refreshedPlay = target.querySelector<HTMLButtonElement>('[data-mp-play]');
    expect(target.querySelector('[data-saved-revision-notice]')).toBeNull();
    expect(target.querySelector('[data-mp-save-current-revision]')).toBeNull();
    expect(compactText(refreshedPlay)).toBe('Play');
    expect(document.activeElement).toBe(refreshedPlay);
    const completion = target.querySelector('[data-mp-save-complete]');
    expect(compactText(completion?.querySelector('[role="status"]') ?? null)).toBe(
      'Saved another copy. Play is ready.'
    );
    const library = completion?.querySelector<HTMLAnchorElement>('a[href="/scenarios"]');
    expect(compactText(library ?? null)).toBe('View in My scenarios');
  });

  it('keeps the primary action as Play when an exact origin exists', async () => {
    const local = saveScenario({ ...scenario([node('start')]), id: 'local-saved' }).scenario;
    saveScenarioOrigin(
      createScenarioOrigin({
        scenarioId: local.id,
        sourceId: source.id,
        entryId: 'entry-1',
        relationship: 'saved-copy',
      })
    );
    saveScenarioImportRevision(
      createScenarioImportRevision({
        scenarioId: local.id,
        sourceId: 'publisher-source',
        revision: 'saved-r1',
      })
    );

    const target = renderCard(entry({ content: scenario([node('start')]) }));
    await tick();
    flushSync();

    const play = target.querySelector<HTMLButtonElement>('[data-mp-play]');
    expect(compactText(play)).toBe('Play');
    expect(play?.getAttribute('aria-label')).toBe(
      'Play: Mode taxonomy, Official source, My card source'
    );
    expect(target.textContent).not.toContain(
      'Your saved copy came from a different source revision.'
    );
    expect(target.textContent).not.toContain('Save this revision as another copy');
    toggleDetails(target);
    expect(target.querySelector('[data-mp-save-current-revision]')).toBeNull();
  });
});
