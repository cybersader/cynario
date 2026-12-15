import { describe, expect, it } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import type { MarketplaceSource } from '@/lib/marketplace';
import { visibleSourceNames, catalogOrigins } from './sourceQualifier';
import { matchesCard } from './browseModel';
import { toCardData } from './cardData';
import ScenarioCard from './ScenarioCard.svelte';

function fixture(...fields: Partial<MarketplaceSource>[]) {
  const sources = fields.map(
    (f, i): MarketplaceSource => ({
      id: `local-${i}`,
      name: 'Regional drills',
      trust: 'community',
      ...f,
    })
  );
  const origins = catalogOrigins(sources);
  const cards = sources.map((s) =>
    toCardData(
      { id: 'shared', title: 'Shared exercise', tags: [], source: s.id, contentUrl: '/exercise' },
      sources
    )
  );
  const names = visibleSourceNames(cards, origins);
  return { cards, sources, origins, labels: cards.map((c) => names.get(c)) };
}

describe('visible catalog origins', () => {
  it('uses the host alone for different hosts, including deployment sources and IDNs', () => {
    const { cards, origins, labels } = fixture(
      { url: 'https://bücher.example/team?token=x' },
      { url: 'https://drills.example.org:8443/other', pinned: true }
    );
    expect(labels).toEqual([
      'Regional drills, xn--bcher-kva.example',
      'Regional drills, drills.example.org',
    ]);
    expect(visibleSourceNames([cards[0]], origins).size).toBe(0);
  });
  it('keeps URL components private in collapsed and expanded cards, including all attributes', () => {
    const { cards, labels } = fixture(
      ...['z7Km', 'maple-river-stone', 'a7bd-82ce-33fe-a'].map((region) => ({
        url: `https://private-user:private-pass@drills.example.org/${region}/unused.json?token=private-query#private-fragment`,
      }))
    );
    for (const i of cards.keys()) {
      const label = `Regional drills, drills.example.org (${i + 1})`;
      const target = document.createElement('div');
      const component = mount(ScenarioCard as never, {
        target,
        props: { data: cards[i], qualifiedSourceName: labels[i] },
      });
      try {
        flushSync();
        for (const open of [false, true]) {
          if (open) {
            target.querySelector<HTMLButtonElement>('button[aria-controls]')!.click();
            flushSync();
          }
          expect(target.innerHTML).not.toMatch(
            /private-(user|pass|query|fragment)|unused\.json|token=|z7Km|maple-river-stone|a7bd-82ce-33fe-a/
          );
          const fact = target.querySelector('[data-card-facts]')!.textContent;
          for (const text of [
            fact,
            ...Array.from(target.querySelectorAll('[aria-label]'), (e) =>
              e.getAttribute('aria-label')
            ),
          ])
            expect(text).not.toMatch(/https?:|\/\//i);
          expect(target.textContent).toContain(label);
          expect(target.querySelector('a')?.getAttribute('aria-label')).toBe(
            `Open Shared exercise, Community source, ${label}`
          );
          expect(target.querySelector('[data-mp-play]')?.getAttribute('aria-label')).toBe(
            `Play: Shared exercise, Community source, ${label}`
          );
          if (open)
            expect(
              [...target.querySelectorAll('dt')].find((dt) => dt.textContent?.trim() === 'Source')
                ?.nextElementSibling?.textContent
            ).toBe(label);
        }
      } finally {
        unmount(component);
      }
    }
  });
  it('groups the absolute DNS spelling with its undotted host without changing either URL', () => {
    const urls = ['https://catalog.example./one', 'https://catalog.example/two'];
    const { sources, labels } = fixture(...urls.map((url) => ({ url })));
    expect(labels).toEqual([
      'Regional drills, catalog.example (1)',
      'Regional drills, catalog.example (2)',
    ]);
    expect(sources.map((s) => s.url)).toEqual(urls);
  });
  it('omits ports even when ports alone distinguish the sources', () => {
    expect(
      fixture({ url: 'https://catalog.example:8443/team' }, { url: 'https://catalog.example/team' })
        .labels
    ).toEqual(['Regional drills, catalog.example (1)', 'Regional drills, catalog.example (2)']);
  });
  it('never echoes a secret path, encoded markup or hostile URL', () => {
    for (const secret of [
      'd546909fc15c1f3d63a72e3a68bd56a0',
      'GhP_a7gYTJk9802sj8j2M0dkL83w',
      '%3Cimg%20onerror%3Dx%3E',
    ]) {
      const { labels } = fixture(
        { url: `https://a.example/${secret}` },
        { url: 'https://a.example/private' }
      );
      expect(new Set(labels).size).toBe(2);
      expect(labels).toEqual(['Regional drills, a.example (1)', 'Regional drills, a.example (2)']);
    }
    const { labels } = fixture(
      { url: 'https://<img onerror=boom>.example/' },
      { url: 'https://good.example/' }
    );
    expect(labels.join('')).not.toMatch(/img|boom|onerror/);
  });
  it('keeps both members of an unsafe-path pair local, without hiding an unrelated host', () => {
    const { labels } = fixture(
      { url: 'https://same.example/north/1234567890abcdef9876' },
      { url: 'https://same.example/south/index.json' },
      { url: 'https://other.example/public' }
    );
    expect(labels.slice(0, 2)).toEqual([
      'Regional drills, same.example (1)',
      'Regional drills, same.example (2)',
    ]);
    expect(labels[2]).toBe('Regional drills, other.example');
  });
  it('keeps File 2/3 and same-host (2)/(3) when the first listing is hidden', () => {
    for (const kind of ['file', 'url']) {
      const { cards, origins } = fixture(
        ...[1, 2, 3].map((i) =>
          kind === 'file' ? { bundledEntries: [] } : { url: `https://same.example/${i}` }
        )
      );
      const reversed = [cards[2], cards[1]];
      const names = visibleSourceNames(reversed, origins);
      expect(reversed.map((c) => names.get(c))).toEqual(
        [3, 2].map(
          (i) => `Regional drills, ${kind === 'file' ? 'File ' + i : 'same.example (' + i + ')'}`
        )
      );
      expect(visibleSourceNames([cards[1]], origins).get(cards[1])).toBeUndefined();
    }
  });
  it('disambiguates final visible AND spoken labels, including a name that copies an ordinal', () => {
    const { cards, labels } = fixture(
      { url: 'https://a.example/x' },
      { url: 'https://b.example/x' },
      { name: 'Regional drills, a.example', url: 'https://other.example' },
      { name: 'Regional drills, a.example (1)', url: 'https://four.example' },
      { name: 'Regional drills, b.example', url: 'https://spoken.example' }
    );
    expect(new Set(labels).size).toBe(5);
    const shown: string[] = [],
      spoken: string[] = [],
      play: string[] = [];
    for (const [i, c] of cards.entries()) {
      const target = document.createElement('div');
      const component = mount(ScenarioCard as never, {
        target,
        props: { data: c, qualifiedSourceName: labels[i] },
      });
      try {
        flushSync();
        shown.push(target.querySelector('[data-card-facts]')!.textContent);
        spoken.push(target.querySelector('a')!.getAttribute('aria-label')!);
        play.push(target.querySelector('[data-mp-play]')!.getAttribute('aria-label')!);
      } finally {
        unmount(component);
      }
    }
    for (const values of [shown, spoken, play]) expect(new Set(values).size).toBe(5);
  });
  it('removes invisible formatting from names and tags before display, matching and linking', () => {
    const { cards, labels, sources } = fixture(
      { name: '北\u200b区\u202e训练', url: 'https://a.example' },
      { name: '北区训练', url: 'https://b.example' }
    );
    expect(labels).toEqual(['北区训练, a.example', '北区训练, b.example']);
    const c = toCardData({ ...cards[0].entry, tags: ['消\u2066息', '消息', 'a\ufe0fb'] }, sources);
    expect(matchesCard(c, { query: '消息', tag: null, source: 'all' }, 'all')).toBe(true);
    const target = document.createElement('div');
    const component = mount(ScenarioCard as never, {
      target,
      props: { data: c, qualifiedSourceName: labels[0] },
    });
    try {
      flushSync();
      target.querySelector<HTMLButtonElement>('button[aria-controls]')!.click();
      flushSync();
      expect(target.textContent).not.toMatch(/\u200b|\u202e|\u2066|\ufe0f/);
      expect(target.innerHTML).not.toMatch(/%E2%81%A6|%EF%B8%8F/i);
      expect(
        [...target.querySelectorAll('a[href*="?q="]')].map((a) => a.textContent.trim())
      ).toEqual(['#消息', '#ab']);
    } finally {
      unmount(component);
    }
  });
  it('numbers a host from all subscriptions including trusted sources with no visible listings', () => {
    const { cards, origins } = fixture(
      { url: 'https://old.example/a' },
      { url: 'https://büch\u200ber.example/a', trusted: false },
      { url: 'https://bücher.example/b' },
      { url: 'https://xn--bcher-kva.example/c' }
    );
    const shown = cards.slice(2);
    const names = visibleSourceNames(shown, origins);
    expect(shown.map((c) => names.get(c))).toEqual([
      'Regional drills, xn--bcher-kva.example (2)',
      'Regional drills, xn--bcher-kva.example (3)',
    ]);
  });
  it('treats hostile text as text rather than markup on the mounted card', () => {
    const { cards, labels } = fixture(
      { name: '<catalog-marker> drills', url: 'https://<catalog-marker>.example/index' },
      { name: '<catalog-marker> drills', url: 'https://safe.example/' }
    );
    for (const [i, c] of cards.entries()) {
      const target = document.createElement('div');
      const component = mount(ScenarioCard as never, {
        target,
        props: { data: c, qualifiedSourceName: labels[i] },
      });
      try {
        flushSync();
        expect(target.querySelector('catalog-marker')).toBeNull();
        expect(target.textContent).toContain('<catalog-marker> drills');
        expect(target.innerHTML).not.toContain('.example/index');
      } finally {
        unmount(component);
      }
    }
  });
  it('uses import order for old files and local date/time only as needed', () => {
    const year = new Date().getFullYear();
    const local = (y: number, day: number, hour: number) =>
      new Date(y, 10, day, hour, 24).toISOString();
    const { labels } = fixture(
      { bundledEntries: [] },
      { bundledEntries: [] },
      { bundledEntries: [], localImportedAt: local(year, 21, 9) },
      { bundledEntries: [], localImportedAt: local(year, 21, 16) },
      { bundledEntries: [], localImportedAt: local(year - 1, 21, 9) }
    );
    expect(labels).toEqual([
      'Regional drills, File 1',
      'Regional drills, File 2',
      'Regional drills, File, added 21 Nov, 09:24',
      'Regional drills, File, added 21 Nov, 16:24',
      `Regional drills, File, added 21 Nov ${year - 1}`,
    ]);
  });
});
