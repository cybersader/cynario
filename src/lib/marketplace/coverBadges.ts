import type { CardData } from '@/components/marketplace/cardData';
import type { ICON } from '@/components/marketplace/icons';
import type { CheckedMarketplaceSignature } from '@/lib/marketplaceProvenance';

interface CoverBadge {
  name: string;
  explanation: string;
  icon: keyof typeof ICON;
  accent?: boolean;
}

const BADGES = {
  saved: {
    name: 'In My scenarios',
    explanation: 'You have a saved copy in this browser.',
    icon: 'bookmarkCheck',
    accent: true,
  },
  update: {
    name: 'Update available',
    explanation: 'Your saved copy came from a different source revision.',
    icon: 'refresh',
  },
  protected: {
    name: 'Protected',
    explanation: 'This source requires an unlock before its content can be opened.',
    icon: 'lock',
  },
  verified: {
    name: 'Verified',
    explanation: 'The downloaded file’s signature was checked against the pinned publisher key.',
    icon: 'shieldCheck',
  },
  official: {
    name: 'Official',
    explanation: 'This listing comes from a Cynario source.',
    icon: 'badgeCheck',
  },
  org: {
    name: 'Organization',
    explanation: 'This source is marked as an organization source.',
    icon: 'building',
  },
  community: {
    name: 'Community',
    explanation: 'This listing comes from a community source.',
    icon: 'users',
  },
  facilitated: {
    name: 'Facilitator-led',
    explanation: 'The publisher tagged this scenario for a facilitator to lead.',
    icon: 'easel',
  },
  slides: {
    name: 'Slides',
    explanation: 'The listing declares at least one slide scene.',
    icon: 'slides',
  },
  video: {
    name: 'Video',
    explanation: 'The listing declares at least one video scene.',
    icon: 'video',
  },
  image: {
    name: 'Image',
    explanation: 'The listing declares at least one image scene.',
    icon: 'image',
  },
  quiz: {
    name: 'Quiz',
    explanation: 'The listing declares at least one quiz scene.',
    icon: 'quiz',
  },
  new: {
    name: 'New',
    explanation: 'The listed publication date is within the last 30 days.',
    icon: 'sparkle',
  },
  updated: {
    name: 'Updated',
    explanation: 'The listed update date is within the last 30 days.',
    icon: 'refresh',
  },
  offline: {
    name: 'Works offline',
    explanation: 'The scenario is bundled with Cynario and does not require a source download.',
    icon: 'box',
  },
  preview: {
    name: 'Preview only',
    explanation: 'The listing has a preview but does not supply playable content.',
    icon: 'eye',
  },
} as const satisfies Record<string, CoverBadge>;

type BadgeKey = keyof typeof BADGES;
export type MarketplaceCoverBadge = CoverBadge & { id: BadgeKey };
export type CoverBadgeData = Pick<
  CardData,
  'entry' | 'source' | 'sceneModes' | 'trust' | 'bundled' | 'runnable'
>;

export interface CoverBadgeLocalState {
  savedCopy: boolean;
  differentRevision: boolean;
  checkedSignature?: CheckedMarketplaceSignature;
}

const MAIN_MODES = ['slides', 'video', 'image', 'quiz'] as const;
const RECENT_MS = 30 * 24 * 60 * 60 * 1000;
const COVER_LIMIT = 3;

function recent(value: string | undefined, now: Date): boolean {
  if (!value || !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value)) return false;
  const day = Date.parse(value.slice(0, 10));
  const instant = Date.parse(value);
  if (
    !Number.isFinite(day) ||
    !Number.isFinite(instant) ||
    new Date(day).toISOString().slice(0, 10) !== value.slice(0, 10)
  )
    return false;
  const nowMs = now.getTime();
  const age = (value.length === 10 ? Math.floor(nowMs / 86_400_000) * 86_400_000 : nowMs) - instant;
  return age >= 0 && age <= RECENT_MS;
}

export function getCoverBadges(
  data: CoverBadgeData,
  local: CoverBadgeLocalState,
  now: Date
): MarketplaceCoverBadge[] {
  const { entry, source } = data;
  const checked = local.checkedSignature;
  const verified =
    checked &&
    !entry.content &&
    !data.bundled &&
    checked.sourceId === entry.source &&
    checked.entryId === entry.id &&
    checked.contentUrl === entry.contentUrl &&
    checked.signature === entry.sig &&
    checked.publisherKey === source?.publicKey;
  const ids: BadgeKey[] = [];
  if (local.savedCopy) ids.push(local.differentRevision ? 'update' : 'saved');
  if (source?.sourceKind === 'protected') ids.push('protected');
  ids.push(verified ? 'verified' : data.trust);
  if (entry.tags.includes('facilitator-led') || entry.publisherTags?.includes('facilitator-led'))
    ids.push('facilitated');
  const main = MAIN_MODES.find((candidate) =>
    data.sceneModes?.modes.some(({ mode }) => mode === candidate)
  );
  if (main) ids.push(main);
  if (recent(entry.published, now)) ids.push('new');
  else if (recent(entry.updated, now)) ids.push('updated');
  if (data.bundled) ids.push('offline');
  if (!data.runnable) ids.push('preview');
  return ids.map((id) => ({ id, ...BADGES[id] }));
}

export function coverBadgeDisplay(badges: readonly MarketplaceCoverBadge[]) {
  return {
    visible: badges.slice(0, COVER_LIMIT),
    hiddenCount: Math.max(0, badges.length - COVER_LIMIT),
  };
}
