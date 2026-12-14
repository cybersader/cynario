import { describe, it, expect, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { EXAMPLES_SOURCE, TRUST_META, type MarketplaceSource, type Trust } from '@/lib/marketplace';
import { toCardData } from './cardData';
import { ICON } from './icons';
import ScenarioCard from './ScenarioCard.svelte';

function check(
  source: MarketplaceSource,
  assertions: (target: HTMLElement) => void,
  extra: Partial<import('@/lib/marketplace').MarketplaceEntry> = {}
) {
  const target = document.createElement('div');
  const entry = {
    id: 'exercise',
    source: source.id,
    title: 'First response',
    tags: [],
    contentUrl: '/exercise',
    estimatedMinutes: 20,
    ...extra,
  };
  const component = mount(ScenarioCard as never, {
    target,
    props: { data: toCardData(entry, [source]) },
  });
  try {
    flushSync();
    assertions(target);
  } finally {
    unmount(component);
  }
}
function trustRow(target: HTMLElement) {
  target.querySelector<HTMLButtonElement>('button[aria-controls]')!.click();
  flushSync();
  const row = [...target.querySelectorAll('dt')].find(
    (dt) => dt.textContent.trim() === 'Trust'
  )?.nextElementSibling;
  expect(row?.querySelector('a')?.getAttribute('href')).toBe('/marketplace/sources');
  return row?.textContent;
}
const icons = { community: 'users', org: 'building', official: 'shield' } as const satisfies Record<
  Trust,
  keyof typeof ICON
>;
describe('Discover trust presentation', () => {
  for (const trust of Object.keys(TRUST_META) as Trust[])
    it(`labels ${trust} before the catalog on ordinary cards`, () => {
      const source = {
        id: 'local',
        name: '<catalog-marker> drills',
        url: 'https://catalog.example/index',
        trust,
        pinned: trust === 'org',
      };
      const tier = `${TRUST_META[trust].label} source`;
      check(source, (target) => {
        const line = target.querySelector('[data-card-facts]')!;
        const label = line.querySelector('[data-trust-tier]')!;
        expect(label.textContent.trim()).toBe(tier);
        expect(label.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
        expect([...label.querySelector('svg')!.children].map((el) => el.outerHTML).join('')).toBe(
          targetIcon(icons[trust])
        );
        expect(line.textContent.replace(/\s+/g, ' ')).toContain(`20 min, ${tier}, ${source.name}`);
        expect(line.textContent).not.toContain('catalog.example');
        expect(target.querySelector('catalog-marker')).toBeNull();
        expect(target.querySelector('a')?.getAttribute('aria-label')).toBe(
          `Open First response, ${tier}, ${source.name}`
        );
        expect(target.querySelector('[data-mp-play]')?.getAttribute('aria-label')).toBe(
          `Play: First response, ${tier}, ${source.name}`
        );
        const explanation = trustRow(target);
        expect(explanation).toContain(
          trust === 'official'
            ? "Official catalog, no publisher key pinned. This listing hasn't been independently verified."
            : trust === 'org'
              ? 'Configured by your organization'
              : 'Added by you'
        );
        expect(explanation?.replace("hasn't been independently verified", '')).not.toMatch(
          /reviewed|curated|verified|trusted by review|ships with Cynario/i
        );
        if (trust !== 'official') {
          expect(explanation).toContain('no publisher key is pinned');
          expect(explanation).toContain(
            'If a listing declares a SHA-256 hash, the download must match it.'
          );
        }
        expect(target.innerHTML).not.toContain(`(${TRUST_META[trust].label})`);
      });
    });
  it('keeps deployment control, tier, and publisher key pin separate', () => {
    check(
      {
        id: 'deploy-training',
        name: 'Training',
        trust: 'community',
        pinned: true,
        publicKey: 'ab'.repeat(32),
        url: 'https://catalog.example',
      },
      (target) => {
        expect(target.textContent).toContain('Community source');
        const text = trustRow(target);
        expect(text).toContain('Configured by your organization');
        expect(text).toContain('publisher key pinned');
        expect(text).not.toMatch(/signature verified|publisher verified/i);
      }
    );
  });
  it('describes the pin as a requirement, not a completed file or listing check', () =>
    check(
      {
        id: 'official',
        name: 'Official',
        url: 'https://catalog.example',
        trust: 'official',
        publicKey: 'ab'.repeat(32),
      },
      (target) => {
        expect(trustRow(target)).toContain(
          "Official catalog, publisher key pinned. Downloads require a valid signature from the pinned publisher key. This listing hasn't been independently verified."
        );
      }
    ));
  it('leaves bundled Examples out of the remote tiers', () =>
    check(EXAMPLES_SOURCE, (target) => {
      expect(target.querySelector('[data-trust-tier]')).toBeNull();
      expect(target.querySelector('a')?.getAttribute('aria-label')).toBe('Open First response');
      expect(trustRow(target)).toContain('Ships with the app');
      expect(target.textContent).not.toContain('Official source');
    }));
});
function targetIcon(icon: keyof typeof ICON) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.innerHTML = ICON[icon];
  return el.innerHTML;
}

it('marks only downloads without an enforceable file check; Details reads no scenario bytes', () => {
  const base: MarketplaceSource = {
    id: 'network',
    name: 'Catalog',
    url: 'https://catalog.example',
    trust: 'community',
  };
  const spy = vi.spyOn(globalThis, 'fetch');
  try {
    for (const [source, entry, shown] of [
      [base, {}, true],
      [base, { sig: 'ab' }, true],
      [base, { hash: 'ab' }, false],
      [base, { malformedFingerprint: true }, false],
      [base, { hash: 'a'.repeat(64) }, false],
      [base, { hash: '' }, true],
      [{ ...base, publicKey: 'key' }, {}, false],
      [{ ...base, integrityPolicy: 'hash-required' }, {}, false],
      [{ ...base, trust: 'official' }, {}, false],
      [EXAMPLES_SOURCE, {}, false],
      [base, { contentUrl: undefined }, false],
      [base, { content: {} }, false],
    ] as const) {
      check(
        source as MarketplaceSource,
        (target) => {
          const note = target.querySelector('[role="note"][aria-label="No integrity check"]');
          expect(!!note).toBe(shown);
          const malformed =
            'malformedFingerprint' in entry || ('hash' in entry && entry.hash === 'ab');
          expect(!!target.querySelector('[role="note"][aria-label="Malformed fingerprint"]')).toBe(
            malformed
          );
          if (malformed)
            expect(trustRow(target)).toContain("This listing's fingerprint is malformed");
          if (shown) {
            expect(note?.textContent).toContain('No integrity check');
            expect(note?.closest('[hidden]')).toBeNull();
            expect(trustRow(target)).toContain(
              'The publisher did not include a fingerprint for this file, so Cynario cannot tell whether it changed after publishing.'
            );
          }
        },
        entry as Partial<import('@/lib/marketplace').MarketplaceEntry>
      );
    }
    expect(spy).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
  }
});
