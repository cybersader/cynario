import { describe, expect, it } from 'vitest';
import { getCoverBadges, coverBadgeDisplay, type CoverBadgeLocalState } from './coverBadges';
import { toCardData } from '@/components/marketplace/cardData';
import type { MarketplaceEntry, MarketplaceSource } from '@/lib/marketplace';

const now = new Date('2026-11-24T16:00:00Z');
const source: MarketplaceSource = { id: 'test-source', name: 'Test publisher', trust: 'org' };
const local: CoverBadgeLocalState = { savedCopy: false, differentRevision: false };

function card(entry: Partial<MarketplaceEntry> = {}, owner: MarketplaceSource = source) {
  return toCardData({ id: 'example', title: 'Example', tags: [], source: owner.id, ...entry }, [
    owner,
  ]);
}

function ids(data: ReturnType<typeof card>, state = local) {
  return getCoverBadges(data, state, now).map(({ id }) => id);
}

function modeSummary(
  ...modes: NonNullable<MarketplaceEntry['sceneModes']>['modes'][number]['mode'][]
) {
  return {
    kind: 'mixed' as const,
    modes: modes.map((mode) => ({ mode, count: 1, label: 'Ignored publisher label' })),
    totalScenes: modes.length,
    text: '',
  };
}

describe('Marketplace cover badge rules', () => {
  it('orders badge groups, switches the saved badge for updates, and caps the cover at three', () => {
    const data = card(
      {
        tags: ['facilitator-led'],
        sceneModes: modeSummary('decision', 'quiz', 'image', 'video', 'slides'),
        published: '2026-11-02',
        updated: '2026-11-05',
      },
      { ...source, sourceKind: 'protected', builtin: true }
    );
    const badges = getCoverBadges(data, { savedCopy: true, differentRevision: true }, now);
    expect(badges.map(({ id }) => id)).toEqual([
      'update',
      'protected',
      'org',
      'facilitated',
      'slides',
      'new',
      'offline',
      'preview',
    ]);
    expect(coverBadgeDisplay(badges)).toEqual({ visible: badges.slice(0, 3), hiddenCount: 5 });
    expect(coverBadgeDisplay(badges.slice(0, 2))).toEqual({
      visible: badges.slice(0, 2),
      hiddenCount: 0,
    });
    expect(
      getCoverBadges(data, { savedCopy: true, differentRevision: false }, now)[0]
    ).toMatchObject({ id: 'saved', accent: true });
  });

  it('replaces the trust tier only with actual signature evidence for this listing and pinned key', () => {
    const owner = { ...source, trust: 'official' as const, publicKey: 'key' };
    const listing = { sig: 'signature', contentUrl: './example.json' };
    const data = card(listing, owner);
    const checkedSignature = {
      sourceId: source.id,
      entryId: data.entry.id,
      contentUrl: listing.contentUrl,
      signature: listing.sig,
      publisherKey: owner.publicKey,
    };
    expect(ids(data)).toEqual(['official']);
    expect(ids(data, { ...local, checkedSignature })).toEqual(['verified']);
    expect(
      ids(card({ ...listing, sig: 'different' }, owner), { ...local, checkedSignature })
    ).toEqual(['official']);
    expect(
      ids(card(listing, { ...owner, publicKey: undefined }), { ...local, checkedSignature })
    ).toEqual(['official']);
    expect(ids(card(listing, { ...owner, builtin: true }), { ...local, checkedSignature })).toEqual(
      ['official', 'offline']
    );
    expect(ids(card({}, { ...source, trust: 'community' }))).toEqual(['community', 'preview']);
  });

  it.each([
    ['2026-10-25', '2026-11-23', 'new'],
    ['2026-10-24', '2026-11-23', 'updated'],
    [undefined, '2026-10-25T16:00:00Z', 'updated'],
    [undefined, '2026-10-25T15:59:59Z', undefined],
    ['2026-11-24', undefined, 'new'],
    ['2026-11-25', '2026-11-24T17:00:00Z', undefined],
    ['2026-02-30', 'yesterday', undefined],
  ] as const)(
    'handles publication %s and update %s against an injected clock',
    (published, updated, expected) => {
      const dates = ids(card({ published, updated })).filter(
        (id) => id === 'new' || id === 'updated'
      );
      expect(dates).toEqual(expected ? [expected] : []);
    }
  );

  it('uses declared mode metadata in badge priority and leaves decision-only listings unbadged for mode', () => {
    expect(ids(card({ sceneModes: modeSummary('decision', 'custom') }))).toEqual([
      'org',
      'preview',
    ]);
    expect(ids(card({ sceneModes: modeSummary('quiz', 'image', 'video') }))).toEqual([
      'org',
      'video',
      'preview',
    ]);
    expect(ids(card({ sceneModes: modeSummary('quiz', 'image') }))).toEqual([
      'org',
      'image',
      'preview',
    ]);
    expect(ids(card({ sceneModes: modeSummary('quiz') }))).toEqual(['org', 'quiz', 'preview']);
  });
});
