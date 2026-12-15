import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { MarketplaceEntry } from '@/lib/marketplace';
import MarketplaceBrowse from './MarketplaceBrowse.svelte';

function entry(over: Partial<MarketplaceEntry> & { id: string }): MarketplaceEntry {
  return {
    title: over.id,
    description: `${over.id} description`,
    tags: [],
    source: 'examples',
    estimatedMinutes: 10,
    ...over,
  } as MarketplaceEntry;
}

let cleanup: (() => void) | null = null;

function render(entries: MarketplaceEntry[]): HTMLElement {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(MarketplaceBrowse as never, { target, props: { entries } });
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
  localStorage.clear();
  history.replaceState(null, '', '/marketplace');
});

describe('MarketplaceBrowse storefront composition', () => {
  it('renders metadata-backed shelves in the locked order and attributes only curated Featured', () => {
    const target = render([
      entry({
        id: 'featured',
        title: 'Featured scenario',
        categoryIds: ['phishing'],
        tags: ['email'],
        featured: true,
        published: '2026-08-08',
        updated: '2026-08-09',
      }),
      entry({
        id: 'new',
        title: 'New scenario',
        categoryIds: ['onboarding'],
        published: '2026-08-10',
      }),
      entry({
        id: 'updated',
        title: 'Updated scenario',
        categoryIds: ['incident-response'],
        published: '2026-07-01',
        updated: '2026-08-10',
      }),
      entry({ id: 'legacy', title: 'Legacy scenario', tags: ['awareness'] }),
    ]);

    expect(
      [...target.querySelectorAll<HTMLElement>('[data-shelf]')].map((shelf) => shelf.dataset.shelf)
    ).toEqual(['featured', 'new', 'updated', 'browse']);
    expect(target.querySelector('[data-shelf="featured"]')?.textContent).toContain(
      'Featured scenario'
    );
    for (const [shelf, open] of Object.entries({
      featured: true,
      new: false,
      updated: false,
      browse: true,
    })) {
      const button = target.querySelector<HTMLButtonElement>(`[data-shelf="${shelf}"] h2 button`)!;
      expect(button.getAttribute('aria-expanded')).toBe(String(open));
      const members: Record<string, string[]> = {
        featured: ['Featured scenario'],
        new: ['New scenario', 'Featured scenario', 'Updated scenario'],
        updated: ['Updated scenario', 'Featured scenario'],
        browse: ['Featured scenario', 'New scenario', 'Updated scenario', 'Legacy scenario'],
      };
      const count = members[shelf].length;
      expect(
        [...button.querySelectorAll('span')].map((span) => span.textContent?.trim())
      ).toContain(`${count} ${count === 1 ? 'scenario' : 'scenarios'}`);
      if (!open) {
        expect(target.querySelector(`[data-shelf="${shelf}"] article`)).toBeNull();
        button.click();
        flushSync();
      }
      expect(
        [...target.querySelectorAll(`[data-shelf="${shelf}"] article h3`)].map(
          (el) => el.textContent
        )
      ).toEqual(members[shelf]);
    }
    expect(target.querySelector('[data-shelf="browse"]')?.textContent).toContain('Legacy scenario');
    expect((target.textContent?.match(/Picked by Cynario/g) ?? []).length).toBe(1);
  });

  it('keeps listing numbers on the same destinations across shelves and filtering', () => {
    const target = render(
      ['a', 'b'].map((id, i) =>
        entry({
          id,
          title: 'Duplicate workshop',
          featured: true,
          publisherTags: i ? ['triage'] : [],
          contentUrl: `/${id}`,
        })
      )
    );
    const browse = target.querySelector('[data-shelf="browse"]')!;
    function assertCard(article: Element, n: number) {
      const title = `Duplicate workshop (${n})`,
        id = n === 1 ? 'a' : 'b';
      expect(article.querySelector('h3')?.textContent?.trim()).toBe(title);
      const open = article.querySelector('a[aria-label]')!;
      expect(open.getAttribute('aria-label')).toContain(`Open ${title}`);
      expect(open.getAttribute('href')).toBe(`/scenario?source=examples&id=${id}`);
      const play = article.querySelector('[data-mp-play]')!;
      expect(play.getAttribute('aria-label')).toContain(`Play: ${title}`);
      expect(play.getAttribute('data-mp-play')).toBe(id);
    }
    for (const shelf of [browse, target.querySelector('[data-shelf="featured"]')!])
      shelf.querySelectorAll('article').forEach((a, i) => assertCard(a, i + 1));
    browse.querySelectorAll<HTMLButtonElement>('article button[aria-controls]')[1].click();
    flushSync();
    browse.querySelector<HTMLAnchorElement>('a[href="/marketplace?q=triage"]')!.click();
    flushSync();
    expect(browse.querySelectorAll('article')).toHaveLength(1);
    assertCard(browse.querySelector('article')!, 2);
  });
  it('filters Browse all from an expanded card tag without opening the scenario', () => {
    const target = render([entry({ id: 'one', publisherTags: ['triage'] }), entry({ id: 'two' })]);
    const browse = target.querySelector('[data-shelf="browse"]')!;
    browse.querySelector<HTMLButtonElement>('article button[aria-controls]')!.click();
    flushSync();
    browse.querySelector<HTMLAnchorElement>('a[href="/marketplace?q=triage"]')!.click();
    flushSync();
    expect(target.querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe('triage');
    expect([...browse.querySelectorAll('article h3')].map((title) => title.textContent)).toEqual([
      'one',
    ]);
  });

  it('keeps tag, typed and cleared queries in the address without dropping other parameters or the Browse all anchor', () => {
    history.replaceState({ marker: 1 }, '', '/marketplace?other=keep&q=old#marketplace-browse-all');
    const target = render([entry({ id: 'old', publisherTags: ['triage'] })]);
    const browse = target.querySelector('[data-shelf="browse"]')!;
    expect(browse.querySelector('#marketplace-browse-all')).not.toBeNull();
    const input = target.querySelector<HTMLInputElement>('input[type="search"]')!;
    expect(input.value).toBe('old');
    browse.querySelector<HTMLButtonElement>('article button[aria-controls]')!.click();
    flushSync();
    browse.querySelector<HTMLAnchorElement>('article a[href*="?q="]')!.click();
    flushSync();
    expect(location.search).toBe('?other=keep&q=triage');
    for (const text of ['test query', '']) {
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      flushSync();
      expect(new URL(location.href).searchParams.get('q')).toBe(text || null);
    }
    expect(location.hash).toBe('#marketplace-browse-all');
    expect(history.state.marker).toBe(1);
  });

  it('shows results after a search when Browse all was folded; repeated shelves keep their state', () => {
    const target = render([
      entry({ id: 'dated', published: '2026-01-01' }),
      entry({ id: 'undated' }),
    ]);
    target.querySelector<HTMLButtonElement>('[data-shelf="new"] h2 button')!.click();
    target.querySelector<HTMLButtonElement>('[data-shelf="browse"] h2 button')!.click();
    flushSync();
    const input = target.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'undated';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    expect(target.querySelector('[data-shelf="browse"] article h3')?.textContent).toBe('undated');
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    expect(
      target.querySelector('[data-shelf="new"] h2 button')?.getAttribute('aria-expanded')
    ).toBe('true');
  });

  it('distinguishes matching titles by resolved source in the fact line and action name', async () => {
    const names = ['Prairie training', 'Coastal training'];
    localStorage.setItem(
      'cynario_marketplace_sources',
      JSON.stringify(
        names.map((localAlias, i) => ({
          id: `test-${i}`,
          name: 'Publisher',
          localAlias,
          trust: 'community',
          trusted: true,
          bundledEntries: [
            entry({ id: 'same', title: 'Tabletop', contentUrl: '/scenario.cynario' }),
          ],
        }))
      )
    );
    const target = render([]);
    await vi.waitFor(() => expect(target.querySelectorAll('article')).toHaveLength(2));
    for (const [i, card] of [...target.querySelectorAll('article')].entries()) {
      expect(card.textContent).toContain(names[i]);
      expect(card.textContent).toContain('Community');
      expect(card.querySelector('[data-mp-play]')?.getAttribute('aria-label')).toContain(names[i]);
      expect(card.querySelector('a')?.getAttribute('aria-label')).toContain(names[i]);
    }
  });

  it('distinguishes identically named file catalogs only while their matching titles are visible', async () => {
    const name = 'Regional drills';
    localStorage.setItem(
      'cynario_marketplace_sources',
      JSON.stringify(
        ['north', 'south'].map((region) => ({
          id: `file-${region}`,
          name,
          trust: 'community',
          trusted: true,
          bundledEntries: [
            entry({
              id: 'same',
              title: 'Shared exercise',
              contentUrl: '/fixture.cynario',
              publisherTags: [region],
            }),
          ],
        }))
      )
    );
    const target = render([]);
    const cards = () => [...target.querySelectorAll('[data-shelf="browse"] article')];
    await vi.waitFor(() => expect(cards()).toHaveLength(2));
    const names = () => cards().map((card) => card.querySelector('a')!.getAttribute('aria-label')!);
    const both = names();
    expect(new Set(both).size).toBe(2);
    for (const [index, card] of cards().entries()) {
      const shownName = `${name}, File ${index + 1}`;
      expect(both[index]).toBe(
        `Open Shared exercise, Community source, ${name}, File ${index + 1}`
      );
      expect(card.textContent).toContain(shownName);
      expect(card.querySelector('[data-mp-play]')?.getAttribute('aria-label')).toBe(
        `Play: Shared exercise, Community source, ${name}, File ${index + 1}`
      );
    }
    const input = target.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = 'north';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    expect(cards()).toHaveLength(1);
    expect(cards()[0].textContent).not.toContain('File 1');
    expect(cards()[0].querySelector('a')?.getAttribute('aria-label')).toBe(
      `Open Shared exercise, Community source, ${name}`
    );
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    expect(names()).toEqual(both);
  });

  it('registers Image in the governed Mode filter and card surface', () => {
    const target = render([
      entry({
        id: 'image-mode',
        sceneModes: {
          kind: 'single',
          totalScenes: 1,
          modes: [{ mode: 'image', label: 'Injected', count: 1 }],
          text: 'Injected',
        },
      }),
    ]);

    // The cover badges carry their own disclosure, so pick the card's Details toggle by name.
    [
      ...target.querySelectorAll<HTMLButtonElement>(
        '[data-shelf="browse"] article button[aria-controls]'
      ),
    ]
      .find((button) => button.textContent?.trim() === 'Details')!
      .click();
    flushSync();
    expect(target.textContent).toContain('Image');
    expect(target.textContent).not.toContain('Injected');
    expect(
      [...target.querySelectorAll<HTMLElement>('[data-mode-presence] span')].map((item) =>
        item.textContent?.trim()
      )
    ).toContain('Image');
  });

  it('keeps mobile filters compact in a closed disclosure with Mode, Trust, and Duration', () => {
    const target = render([
      entry({
        id: 'mobile',
        categoryIds: ['phishing'],
        sceneModes: {
          kind: 'single',
          totalScenes: 1,
          modes: [{ mode: 'decision', label: 'Decision', count: 1 }],
          text: 'Decision',
        },
      }),
    ]);

    const disclosure = target.querySelector<HTMLDetailsElement>('details[data-mobile-filters]');
    expect(disclosure).not.toBeNull();
    expect(disclosure?.open).toBe(false);
    expect(disclosure?.querySelector('summary')?.textContent).toContain('Filters');
    expect(disclosure?.textContent).toContain('Mode');
    expect(disclosure?.textContent).toContain('Trust');
    expect(disclosure?.textContent).toContain('Duration');
  });
});
