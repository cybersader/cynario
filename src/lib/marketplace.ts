/**
 * Mode-A federated index loader (the marketplace's data layer).
 *
 * A "marketplace" here is NOT a central store — it's a list of static JSON
 * *index* files (one per source) that a client reads and merges. This mirrors
 * Obsidian community plugins / Homebrew taps: every source is just a URL you
 * choose to trust. See knowledge-base/01-working/ideas/idea-marketplace-models.md
 * (Mode A) and dd-2026-06-22-scenario-schema-and-marketplace-metadata.md.
 *
 * Trust model (three DISTINCT things):
 *   - author  → the human creator        (lives in the scenario's metadata)
 *   - source  → the federated origin      (Examples / a community index / an org)
 *   - trust   → a property of the SOURCE   (official / community / org)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * STUBBED / NOT-YET-REAL (also surfaced in the build's notVerified list):
 *   - Network fetch of remote indexes is IMPLEMENTED (fetchIndex) but UNTESTED
 *     against a live index — no real public index exists yet, so the only source
 *     that returns entries today is the built-in Examples source (bundled, local).
 *   - Integrity + authenticity ARE enforced in resolveContent() for remote
 *     sources, fail-closed: a declared sha-256 `entry.hash` must match the RAW
 *     BYTES of the fetched content file, and — when a publisher key is pinned
 *     on the source the user trusts — `entry.sig` must be a valid Ed25519
 *     signature over those same bytes. The publisher contract is deliberately
 *     dumb: `sha256sum` the file, sign the file. The remote official source requires a hash;
 *     shipped Examples are trusted as part of the app. No live third-party index ships keys yet, so this
 *     is untested end-to-end against a real publisher.
 *   - The curated catalog entries that are display-only (no `content`) cannot be
 *     Played/Forked yet — only entries that resolve to a real Scenario can.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { uuid } from '@/lib/uuid';
import { verifyAsync as ed25519Verify, etc as edEtc } from '@noble/ed25519';
import type { Scenario } from '@/types/scenario';
import { safeSetItem } from '@/lib/safeStorage';
import { signBytesWithIdentity, type Identity } from '@/lib/identity';
import { getNodeOutputs, getEnterRules, getExitRules, getEdgeRules } from '@/types/scenario';
import { createSampleScenario, createLogicSampleScenario } from '@/lib/sampleScenario';
import publicTabletopScenario from './publicTabletopScenario.json';
import { getDeployConfig, type DeployConfig, type DeployIntegrityPolicy } from '@/lib/deployConfig';
import {
  BoundedResponseError,
  readBoundedResponse,
  readBoundedResponseText,
} from '@/lib/http/readBoundedResponse';
import { readValidationInput, noteValidatedResponse } from '@/lib/http/validatedResponse';
import { canonicalizeSourceUrl } from '@/lib/canonicalSourceUrl';
import {
  ENCRYPTED_MARKETPLACE_FORMAT,
  parseEncryptedMarketplaceBootstrap,
} from '@/lib/encryptedMarketplace';
import { sanitizeSceneModeSummary, type SceneModeSummary } from '@/lib/sceneModeSummary';
import { sanitizeMarketplaceCover, type MarketplaceCover } from '@/lib/marketplaceCover';
import {
  parseOptionalPublisherSourceIdentity,
  type OptionalPublisherSourceIdentityResult,
  type PublisherSourceIdentity,
} from '@/lib/sourceIdentity';
import {
  observeSourceLifecycle,
  type SourceLifecycleObservation,
} from '@/lib/sourceLifecycleObservation';
import { normalizeOptionalSourceName } from '@/lib/sourceName';
import { prepareScenarioForEmission } from '@/lib/storage';

// ============================================================================
// Types
// ============================================================================

/** Trust tier — a property of the SOURCE, not the scenario. */
export type Trust = 'official' | 'community' | 'org';

/** Author-chosen listing thumbnail (see dd-2026-06-22). `auto` = graph render. */
export interface Thumbnail {
  kind: 'auto' | 'image' | 'video';
  ref?: string;
  poster?: string;
}

/**
 * One manifest entry as it appears in a federated index file.
 * The on-disk index is an array of these (minus runtime-only `source`).
 */
export interface MarketplaceEntry {
  id: string;
  title: string;
  description?: string;
  /** Optional short editorial premise for a built-in Discover card. */
  premise?: string;
  tags: string[];
  author?: string;
  /** Resolved at load time: which source this came from (id of a Source). */
  source: string;
  /** Where the .cynario file lives (absolute or index-relative URL). */
  contentUrl?: string;
  /** Optional sha-256 integrity hash (hex) of the content file's raw bytes. */
  hash?: string;
  /** Retains a non-string declaration across index normalization and local file storage. */
  malformedFingerprint?: true;
  /** Optional Ed25519 signature (hex) over the content file's raw bytes. */
  sig?: string;
  /**
   * Optional publisher Ed25519 public key (hex) — DISPLAY-ONLY, never a trust
   * anchor. A key carried in the same index as its own signature authenticates
   * nothing (a tampered index swaps both together), so verification only ever
   * uses the source-pinned key (see MarketplaceSource.publicKey).
   */
  publicKey?: string;
  /** Sanitized public cover projection. Legacy thumbnail metadata remains separate. */
  cover?: MarketplaceCover;
  thumbnail?: Thumbnail;
  difficulty?: 'beginner' | 'intermediate' | 'advanced';
  estimatedMinutes?: number;
  /** Publisher-declared ISO calendar date (`YYYY-MM-DD`) for first publication. */
  published?: string;
  /** Publisher-declared ISO calendar date (`YYYY-MM-DD`) for the current revision. */
  updated?: string;
  /** Publisher-declared expected play duration; distinct from the structural estimate above. */
  durationMinutes?: number;
  /** Cynario-curated taxonomy IDs (tier one); unknown IDs remain harmless listing data. */
  categoryIds?: string[];
  /** Publisher-owned freeform tags (tier two), rendered separately from curated categories. */
  publisherTags?: string[];
  /** Source-declared editorial nomination; the storefront applies its own shelf cap. */
  featured?: boolean;
  /** Publisher-derived scenario Scene Mode mix; re-derived from content when available. */
  sceneModes?: SceneModeSummary;
  /**
   * Inline scenario content — only the built-in Examples source uses this
   * (bundled, no network). Remote entries carry `contentUrl` instead.
   */
  content?: Scenario;
}

const MARKETPLACE_LISTING_TERM_LIMIT = 32;
const MARKETPLACE_LISTING_TERM_CHARS = 64;
// Operational sanity bounds for untrusted listing metadata: calendar-valid but
// absurd values (year 9999 publication dates, 1e308-minute durations) are
// dropped per-field like any other malformed value.
const MARKETPLACE_LISTING_DATE_MIN = '2000-01-01';
const MARKETPLACE_LISTING_DATE_MAX = '2100-12-31';
const MARKETPLACE_LISTING_DURATION_MAX_MINUTES = 10080; // one week
const CATEGORY_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UNSAFE_LISTING_TEXT_PATTERN = /[\p{Cc}\p{Cf}]/u;

type MarketplaceListingMetadata = Pick<
  MarketplaceEntry,
  'published' | 'updated' | 'durationMinutes' | 'categoryIds' | 'publisherTags' | 'featured'
>;

function sanitizeIsoCalendarDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value)
    return undefined;
  if (value < MARKETPLACE_LISTING_DATE_MIN || value > MARKETPLACE_LISTING_DATE_MAX)
    return undefined;
  return value;
}

function sanitizeListingTerms(
  value: unknown,
  validate: (term: string) => boolean
): string[] | undefined {
  if (!Array.isArray(value) || value.length > MARKETPLACE_LISTING_TERM_LIMIT) return undefined;
  const terms: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const term = item.trim();
    if (
      !term ||
      term.length > MARKETPLACE_LISTING_TERM_CHARS ||
      UNSAFE_LISTING_TEXT_PATTERN.test(term) ||
      !validate(term) ||
      seen.has(term)
    ) {
      continue;
    }
    seen.add(term);
    terms.push(term);
  }
  return terms.length > 0 || value.length === 0 ? terms : undefined;
}

/**
 * Optional listing metadata is independently fail-closed: one malformed date,
 * duration, or taxonomy field never rejects an otherwise readable entry and
 * never causes missing legacy fields to be invented on the parsed object.
 */
function sanitizeListingMetadata(value: Record<string, unknown>): MarketplaceListingMetadata {
  const published = sanitizeIsoCalendarDate(value.published);
  const updated = sanitizeIsoCalendarDate(value.updated);
  const durationMinutes =
    typeof value.durationMinutes === 'number' &&
    Number.isFinite(value.durationMinutes) &&
    value.durationMinutes >= 0 &&
    value.durationMinutes <= MARKETPLACE_LISTING_DURATION_MAX_MINUTES
      ? value.durationMinutes
      : undefined;
  const categoryIds = sanitizeListingTerms(value.categoryIds, (term) =>
    CATEGORY_ID_PATTERN.test(term)
  );
  const publisherTags = sanitizeListingTerms(value.publisherTags, () => true);

  return {
    ...(published ? { published } : {}),
    ...(updated ? { updated } : {}),
    ...(durationMinutes !== undefined ? { durationMinutes } : {}),
    ...(categoryIds ? { categoryIds } : {}),
    ...(publisherTags ? { publisherTags } : {}),
    ...(typeof value.featured === 'boolean' ? { featured: value.featured } : {}),
  };
}

export type MarketplaceSourceKind = 'marketplace' | 'protected';

/** A subscribed source = an index URL the client trusts and shows. */
export interface MarketplaceSource {
  id: string;
  /**
   * Optional identity declared by a plaintext publisher when this URL was added.
   * Recognition metadata only; never a runtime key, trust anchor, or continuity proof.
   */
  publisherSourceId?: string;
  /** Opaque publisher-declared revision paired with publisherSourceId at add time. */
  publisherRevision?: string;
  /** Required legacy label retained as the compatibility fallback. */
  name: string;
  /** Plaintext publisher suggestion captured from a validated index or file bundle. */
  publisherSuggestedName?: string;
  /** Deployment-operator label. Used only for managed (`pinned`) sources. */
  operatorManagedName?: string;
  /** User-local label. Managed sources deliberately never honor aliases. */
  localAlias?: string;
  /** Legacy persisted records omit this and safely default to the plaintext Marketplace. */
  sourceKind?: MarketplaceSourceKind;
  /** Index URL. The built-in Examples source has no URL (it's bundled). */
  url?: string;
  trust: Trust;
  /** Built-in source can never be removed and is always on. */
  builtin?: boolean;
  /** Short line shown under the source name in the picker. */
  note?: string;
  /**
   * Optional pinned publisher Ed25519 public key (hex). When set, content from
   * this source MUST carry a valid signature (verified in resolveContent). This
   * is the strong trust anchor — it's pinned by the user when subscribing and
   * can't be swapped by a tampered index the way an entry-carried key can.
   */
  publicKey?: string;
  /** Deploy/runtime integrity posture. Absent keeps the legacy if-declared behavior. */
  integrityPolicy?: DeployIntegrityPolicy;
  /**
   * ADDITIVE (BUILD-2). Has the user explicitly granted trust to this source?
   * Adding a source is easy; TRUSTING it is a deliberate, separate act — a
   * fresh source stays `trusted: false` and its scenarios are kept OUT of the
   * browse shelf until the user grants trust (see isTrusted / getTrustedSources).
   * This flag is a UI/presentation gate ONLY — it is never consulted by the
   * frozen fetch/verify/merge pipeline, so the data contract stays byte-compatible.
   * The built-in Examples source is trusted implicitly (builtin).
   */
  trusted?: boolean;
  /**
   * ADDITIVE (deploy config). A source PINNED by the self-hosted deploy's mounted
   * config.json (composeDeploySources). It lives in the default source list (not
   * localStorage), so it's non-removable by construction and always trusted; this
   * flag is presentation-only (badge/copy) and is never read by the frozen
   * fetch/verify/merge pipeline.
   */
  pinned?: boolean;
  /**
   * ADDITIVE (BUILD-2). Marketplace-as-FILE: a source imported from a downloaded
   * bundle carries its entries INLINE here (zero-infra — no URL, no network).
   * `getSourceEntries()` returns these for a file source and falls back to
   * `fetchIndex()` for a URL source. Never read by resolveContent's verify gate.
   */
  bundledEntries?: MarketplaceEntry[];
  /** Browser-local time of a file import. Never publisher metadata or Scenario content. */
  localImportedAt?: string;
}

/** Display fields a card/detail computes off the real model (never stored). */
export interface DerivedFields {
  nodes: number;
  edges: number;
  decisions: number;
  outcomes: number;
  variables: number;
  computed: number;
  gatedPaths: number;
  hasLoop: boolean;
  estimatedMinutes: number;
  /** capability flag keys, in a stable order, for chip rendering */
  caps: CapKey[];
}

export type CapKey =
  | 'variables'
  | 'computed'
  | 'scoring'
  | 'gated'
  | 'retry'
  | 'branching'
  | 'outcomes';

// ============================================================================
// Built-in Examples source (always-on, bundled, works offline)
// ============================================================================

export const EXAMPLES_SOURCE: MarketplaceSource = {
  id: 'examples',
  name: 'Examples',
  sourceKind: 'marketplace',
  trust: 'official',
  builtin: true,
  note: 'Built-in, always available, works offline',
};

// ============================================================================
// Official remote source (the curated flagship — DORMANT until its repo is public)
// ============================================================================

/** Shared GitHub repository for the contributor link and the consumer's raw index URL. */
export const OFFICIAL_MARKETPLACE_REPO = 'cybersader/cynario-marketplace';
export const OFFICIAL_INDEX_URL = `https://raw.githubusercontent.com/${OFFICIAL_MARKETPLACE_REPO}/main/index.json`;

/**
 * The official, server-hosted (git-backed) index — the curated `official`-tier
 * source. NOT builtin: unlike bundled Examples it is fetched over the network
 * (fetchIndex only fetches non-builtin sources with a `url`). Trusted implicitly
 * (`trusted: true`) because it's a curator the app ships by default — but content
 * still routes through the import gate on Play/Fork like any remote source.
 */
export const OFFICIAL_SOURCE: MarketplaceSource = {
  id: 'official',
  name: 'Cynario Official',
  sourceKind: 'marketplace',
  url: OFFICIAL_INDEX_URL,
  trust: 'official',
  trusted: true,
  note: 'Remote Official catalog',
};

/**
 * Enabling this source by default is a separate decision from making the repo
 * public. While `false`, the official remote is NOT in the
 * default source list, so the app behaves EXACTLY as before this wiring: no extra
 * fetch, and crucially no "source unreachable or empty" notice for an official
 * index the user can't reach yet (the repo is private-first → raw URLs 404).
 * Bundled Examples remain the always-on offline fallback regardless of this flag.
 */
export const OFFICIAL_SOURCE_ENABLED = false;

/**
 * Compose the org-pinned sources declared by the mounted deploy config into
 * MarketplaceSource records. URL sources become pinned index subscriptions; file
 * sources run their INLINE bundle text through the EXISTING BUILD-2 gate
 * (`parseSourceFile`) — no new trust path. Deploy sources are `trusted` (the
 * deployer pinned them) and `pinned` (non-removable, badged), tier community/org
 * only (never official). Malformed entries are dropped, never thrown on. Returns
 * [] when there's no config (SSR, or no file mounted) — byte-identical to before.
 */
export function composeDeploySources(cfg: DeployConfig | null): MarketplaceSource[] {
  if (!cfg?.sources?.length) return [];
  const candidates: MarketplaceSource[] = [];
  cfg.sources.forEach((s, i) => {
    // Legacy id-less declarations deliberately retain their old post-validation
    // positional coordinate. Operators make that coordinate reorder-safe by first
    // assigning the matching numeric id (0, 1, …), then reordering later.
    const id = `deploy-${s.id ?? i}`;
    const trust: Trust = s.trust === 'org' ? 'org' : 'community';
    if (s.type === 'url') {
      if (!s.url) return;
      let host = '';
      try {
        host = new URL(s.url).hostname;
      } catch {
        return;
      }
      const operatorManagedName = normalizeOptionalSourceName(s.name);
      candidates.push({
        id,
        name: operatorManagedName ?? host,
        ...(operatorManagedName ? { operatorManagedName } : {}),
        sourceKind: s.sourceKind ?? 'marketplace',
        url: s.url,
        trust,
        trusted: true,
        pinned: true,
        note: s.note ?? 'Pinned by your organization',
        publicKey: s.publicKey,
        integrityPolicy: s.integrityPolicy,
      });
    } else if (s.type === 'file') {
      if (!s.bundleText) return;
      const parsed = parseSourceFile(s.bundleText, 'Organization pack');
      if (!parsed.ok) return;
      const operatorManagedName = normalizeOptionalSourceName(s.name);
      candidates.push({
        id,
        name: operatorManagedName ?? parsed.meta.name,
        ...(operatorManagedName ? { operatorManagedName } : {}),
        ...(parsed.meta.publisherSuggestedName
          ? { publisherSuggestedName: parsed.meta.publisherSuggestedName }
          : {}),
        sourceKind: 'marketplace',
        trust: s.trust ? trust : parsed.meta.trust,
        trusted: true,
        pinned: true,
        note: s.note ?? parsed.meta.note ?? 'Pinned by your organization',
        bundledEntries: parsed.entries.map((e) => ({ ...e, source: id })),
      });
    }
  });

  // Runtime-ID collisions can arise when an explicit numeric id overlaps an
  // id-less legacy position. Exact duplicates collapse; every conflicting member
  // is omitted rather than selected by declaration order.
  const byId = new Map<string, MarketplaceSource[]>();
  for (const source of candidates) {
    const group = byId.get(source.id) ?? [];
    group.push(source);
    byId.set(source.id, group);
  }
  const uniqueIds: MarketplaceSource[] = [];
  for (const group of byId.values()) {
    if (group.length === 1) {
      uniqueIds.push(group[0]);
      continue;
    }
    const first = JSON.stringify(group[0]);
    if (group.every((source) => JSON.stringify(source) === first)) uniqueIds.push(group[0]);
  }

  // One managed endpoint must not be loaded twice under different IDs/policies.
  // A URL collision is ambiguous, so omit the whole group fail-closed.
  const urlCounts = new Map<string, number>();
  for (const source of uniqueIds) {
    const canonical = canonicalizeSourceUrl(source.url);
    if (canonical) urlCounts.set(canonical, (urlCounts.get(canonical) ?? 0) + 1);
  }
  return uniqueIds.filter((source) => {
    const canonical = canonicalizeSourceUrl(source.url);
    return !canonical || urlCounts.get(canonical) === 1;
  });
}

/**
 * The always-present, non-user-added default sources, in browse order: Examples
 * first, then any org sources PINNED by the mounted deploy config, then the
 * official remote WHEN enabled. `officialEnabled` resolution: an explicit arg wins
 * (keeps the OFF/ON shapes directly testable); else the deploy config's
 * `defaults.officialSourceEnabled` override; else the compile-time constant. With
 * no config mounted this is exactly `[EXAMPLES_SOURCE]` (or `[…, OFFICIAL]` when
 * enabled) — byte-compatible with the prior behavior.
 */
export function getDefaultSources(officialEnabled?: boolean): MarketplaceSource[] {
  const cfg = getDeployConfig();
  const official =
    officialEnabled ?? cfg?.defaults?.officialSourceEnabled ?? OFFICIAL_SOURCE_ENABLED;
  const sources: MarketplaceSource[] = [EXAMPLES_SOURCE, ...composeDeploySources(cfg)];
  if (official) sources.push(OFFICIAL_SOURCE);
  return sources;
}

/**
 * The bundled catalog. Playable entries carry real scenario `content`
 * so Play/Fork work end-to-end; the rest are display-only previews
 * that illustrate the shelf until real indexes exist.
 *
 * Display-only entries deliberately omit `content` — `canRun()` returns false
 * for them and the UI shows the action as unavailable rather than faking it.
 */
function buildExamplesCatalog(): MarketplaceEntry[] {
  const sample = createSampleScenario();
  const logic = createLogicSampleScenario();
  const tabletop = structuredClone(publicTabletopScenario) as unknown as Scenario;

  const playable: MarketplaceEntry[] = [
    {
      id: tabletop.id,
      title: tabletop.meta.title,
      premise:
        'Lead a financial institution from a Friday handoff through containment and recovery.',
      description: tabletop.meta.description,
      tags: [...(tabletop.meta.tags ?? [])],
      author: tabletop.meta.author,
      source: EXAMPLES_SOURCE.id,
      difficulty: 'intermediate',
      published: '2026-09-08',
      updated: '2026-09-08',
      categoryIds: ['incident-response'],
      publisherTags: ['tabletop', 'financial-services', 'facilitator-led'],
      featured: true,
      thumbnail: { kind: 'auto' },
      content: tabletop,
    },
    {
      id: sample.id,
      title: 'Spot the Phish',
      premise:
        'Decide whether to report a suspicious invoice, verify its sender, or follow the link.',
      description:
        'A suspicious email lands in your inbox. Weigh the tells and decide whether to report it, verify the sender, or click through. See where each move leads. A quick, friendly first taste of how a Cynario scenario plays.',
      tags: ['phishing', 'awareness', 'email-triage'],
      author: 'Cynario',
      source: EXAMPLES_SOURCE.id,
      difficulty: 'beginner',
      estimatedMinutes: 4,
      published: '2026-06-22',
      updated: '2026-08-08',
      durationMinutes: 8,
      categoryIds: ['phishing', 'awareness'],
      publisherTags: ['email', 'invoice-fraud', 'first-scenario'],
      featured: true,
      thumbnail: { kind: 'auto' },
      content: sample,
    },
    {
      id: logic.id,
      title: 'Phishing Triage: The Monday Inbox',
      premise:
        'Inspect a flagged email, choose a response, and see how your triage decision scores.',
      description:
        'A flagged email hits the triage queue. Inspect the sender, links, and headers, decide how to respond, and get scored on the call you make. Play through branching paths, a gated report step, and ranked endings, then open the scenario and fork it.',
      tags: ['phishing', 'incident-response', 'awareness', 'email-triage'],
      author: 'Cynario',
      source: EXAMPLES_SOURCE.id,
      difficulty: 'beginner',
      estimatedMinutes: 6,
      published: '2026-07-05',
      updated: '2026-08-10',
      durationMinutes: 15,
      categoryIds: ['phishing', 'incident-response'],
      publisherTags: ['email-triage', 'scoring', 'branching'],
      featured: true,
      thumbnail: { kind: 'auto' },
      content: logic,
    },
  ];

  // Display-only previews (no content). They illustrate the breadth of the
  // built-in shelf; they cannot be Played/Forked until backed by real files.
  const previews: MarketplaceEntry[] = [
    {
      id: 'ex-onboarding-day-one',
      title: 'Welcome to the Team: Day One',
      description:
        "A new hire's first morning, made calm: who to ask, where things live, and what to do first. Turns day-one uncertainty into a short, confident starting checklist. No prior experience assumed.",
      tags: ['onboarding', 'workforce'],
      author: 'Cynario',
      source: EXAMPLES_SOURCE.id,
      difficulty: 'beginner',
      estimatedMinutes: 6,
      published: '2026-08-06',
      updated: '2026-08-06',
      durationMinutes: 10,
      categoryIds: ['onboarding'],
      publisherTags: ['new-hires', 'day-one'],
      featured: true,
      thumbnail: { kind: 'video' },
    },
    {
      id: 'ex-evac-floor-3',
      title: 'Evacuation Drill: Floor 3',
      description:
        'Practice the right calls when the alarm sounds: routes, roles, and the muster point. Take a wrong turn and you can loop back to try the corridor again, so the safe path becomes second nature.',
      tags: ['safety', 'workforce'],
      author: 'Cynario',
      source: EXAMPLES_SOURCE.id,
      difficulty: 'intermediate',
      estimatedMinutes: 8,
      published: '2026-07-18',
      updated: '2026-08-07',
      durationMinutes: 20,
      categoryIds: ['safety'],
      publisherTags: ['evacuation', 'floor-wardens'],
      featured: true,
      thumbnail: { kind: 'image' },
    },
    {
      id: 'ex-data-request',
      title: 'Handling a Data Request',
      description:
        "A customer asks for a copy of their personal data. Follow the policy step by step. Verify who's asking, scope the request, and respond correctly so a routine privacy request never becomes a compliance miss.",
      tags: ['compliance', 'awareness', 'privacy'],
      author: 'Cynario',
      source: EXAMPLES_SOURCE.id,
      difficulty: 'beginner',
      estimatedMinutes: 5,
      published: '2026-06-30',
      updated: '2026-07-28',
      durationMinutes: 15,
      categoryIds: ['compliance', 'awareness'],
      publisherTags: ['privacy', 'data-subject-request'],
      thumbnail: { kind: 'auto' },
    },
    {
      id: 'ex-difficult-conversation',
      title: 'Difficult Conversation',
      description:
        "Give honest feedback to a teammate who's struggling. Your tone and choices shape whether they walk away defensive or motivated. Practice the hard talk before it counts.",
      tags: ['workforce', 'communication'],
      author: 'Cynario',
      source: EXAMPLES_SOURCE.id,
      difficulty: 'intermediate',
      estimatedMinutes: 7,
      published: '2026-07-11',
      updated: '2026-07-11',
      durationMinutes: 12,
      categoryIds: ['communication'],
      publisherTags: ['feedback', 'people-leaders'],
      thumbnail: { kind: 'auto' },
    },
  ];

  return [...playable, ...previews];
}

// Only this module can mark a listing as shipped. A private, non-enumerable symbol
// survives reactive proxies but cannot arrive in JSON or be copied by object spread.
const shippedExample = Symbol('shipped Example');
const EXAMPLES_CATALOG = buildExamplesCatalog();
for (const entry of EXAMPLES_CATALOG) Object.defineProperty(entry, shippedExample, { value: true });

export function isShippedExample(entry: MarketplaceEntry): boolean {
  return Object.hasOwn(entry, shippedExample);
}

// ============================================================================
// Source subscriptions (persisted to localStorage)
// ============================================================================

const SOURCES_KEY = 'cynario_marketplace_sources';

/** Read the user's *added* sources (the built-in Examples source is implicit). */
export function getAddedSources(): MarketplaceSource[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SOURCES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    // Never let a persisted record masquerade as a default source (built-in
    // Examples, the reserved official id, or a deploy-pinned `deploy-*` source).
    return parsed
      .map(normalizePersistedSource)
      .filter((source): source is MarketplaceSource => source !== null);
  } catch {
    return [];
  }
}

function validLocalImportDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value))
    return false;
  const date = new Date(value);
  return (
    Number.isFinite(date.valueOf()) && date.toISOString() === value && date.getTime() <= Date.now()
  );
}

function normalizePersistedSource(value: unknown): MarketplaceSource | null {
  if (!value || typeof value !== 'object') return null;
  const source = value as Partial<MarketplaceSource>;
  if (
    typeof source.id !== 'string' ||
    !source.id ||
    source.id === EXAMPLES_SOURCE.id ||
    source.id === OFFICIAL_SOURCE.id ||
    source.id.startsWith('deploy-') ||
    source.builtin ||
    typeof source.name !== 'string' ||
    !source.name.trim()
  ) {
    return null;
  }
  const trust: Trust = source.trust === 'org' ? 'org' : 'community';
  const url = typeof source.url === 'string' ? source.url : undefined;
  const protectedUrlSource = source.sourceKind === 'protected' && !!url && !source.bundledEntries;
  const publisherIdentity = parseOptionalPublisherSourceIdentity(
    source.publisherSourceId,
    source.publisherRevision,
    Object.prototype.hasOwnProperty.call(source, 'publisherSourceId'),
    Object.prototype.hasOwnProperty.call(source, 'publisherRevision')
  );
  const publisherSuggestedName = normalizeOptionalSourceName(source.publisherSuggestedName);
  const operatorManagedName = normalizeOptionalSourceName(source.operatorManagedName);
  const localAlias = normalizeOptionalSourceName(source.localAlias);
  const {
    publisherSourceId: _untrustedPublisherSourceId,
    publisherRevision: _untrustedPublisherRevision,
    publisherSuggestedName: _untrustedPublisherSuggestedName,
    operatorManagedName: _untrustedOperatorManagedName,
    localAlias: _untrustedLocalAlias,
    localImportedAt,
    ...historicalSource
  } = source;
  return {
    ...historicalSource,
    ...(Array.isArray(source.bundledEntries) && !url && validLocalImportDate(localImportedAt)
      ? { localImportedAt }
      : {}),
    id: source.id,
    name: source.name,
    ...(publisherSuggestedName ? { publisherSuggestedName } : {}),
    ...(operatorManagedName ? { operatorManagedName } : {}),
    ...(localAlias ? { localAlias } : {}),
    trust,
    sourceKind: protectedUrlSource ? 'protected' : 'marketplace',
    builtin: undefined,
    pinned: undefined,
    ...(url ? { url } : {}),
    ...(publisherIdentity.ok && publisherIdentity.identity
      ? {
          publisherSourceId: publisherIdentity.identity.sourceId,
          publisherRevision: publisherIdentity.identity.revision,
        }
      : {}),
  };
}

export interface ManagedUserUrlMergeDiagnostic {
  kind: 'managed-user-url-merge';
  effectiveSourceId: string;
  hiddenUserSourceIds: string[];
  /** True when at least one hidden record required a stronger content check. */
  userCheckWasStricter: boolean;
}

export interface SourceComposition {
  sources: MarketplaceSource[];
  diagnostics: ManagedUserUrlMergeDiagnostic[];
}

function contentCheckStrength(source: MarketplaceSource): number {
  if (source.publicKey || source.integrityPolicy === 'signature-required') return 2;
  if (source.integrityPolicy === 'hash-required') return 1;
  return 0;
}

/**
 * Compose managed defaults with normalized user records. A canonical URL match
 * is reconciled only while both records are currently active: the managed record
 * wins wholesale and the user record remains untouched in localStorage so it can
 * return exactly as saved after unpinning.
 */
export function getSourceComposition(
  defaultSources: MarketplaceSource[] = getDefaultSources(),
  addedSources: MarketplaceSource[] = getAddedSources()
): SourceComposition {
  const hiddenUserIds = new Set<string>();
  const diagnostics: ManagedUserUrlMergeDiagnostic[] = [];

  for (const managed of defaultSources) {
    if (!managed.pinned || !managed.url) continue;
    const canonicalManagedUrl = canonicalizeSourceUrl(managed.url);
    if (!canonicalManagedUrl) continue;
    const matches = addedSources.filter(
      (user) => !!user.url && canonicalizeSourceUrl(user.url) === canonicalManagedUrl
    );
    if (!matches.length) continue;
    for (const match of matches) hiddenUserIds.add(match.id);
    diagnostics.push({
      kind: 'managed-user-url-merge',
      effectiveSourceId: managed.id,
      hiddenUserSourceIds: matches.map((source) => source.id),
      userCheckWasStricter: matches.some(
        (source) => contentCheckStrength(source) > contentCheckStrength(managed)
      ),
    });
  }

  return {
    sources: [...defaultSources, ...addedSources.filter((source) => !hiddenUserIds.has(source.id))],
    diagnostics,
  };
}

/** Compatibility wrapper for callers that only need the effective rows. */
export function getAllSources(): MarketplaceSource[] {
  return getSourceComposition().sources;
}

/** Resolve an exact or currently-hidden source ID without creating a tombstone. */
export function resolveSourceInComposition(
  sourceId: string,
  composition: SourceComposition = getSourceComposition()
): MarketplaceSource | undefined {
  const exact = composition.sources.find((source) => source.id === sourceId);
  if (exact) return exact;
  const effectiveIds = composition.diagnostics
    .filter((diagnostic) => diagnostic.hiddenUserSourceIds.includes(sourceId))
    .map((diagnostic) => diagnostic.effectiveSourceId);
  const unique = [...new Set(effectiveIds)];
  if (unique.length !== 1) return undefined;
  return composition.sources.find((source) => source.id === unique[0]);
}

/** IDs that are operationally equivalent in the current managed/user merge only. */
export function getActiveEquivalentSourceIds(
  sourceId: string,
  composition: SourceComposition = getSourceComposition()
): string[] {
  const effective = resolveSourceInComposition(sourceId, composition);
  if (!effective) return [sourceId];
  const equivalent = new Set<string>([effective.id]);
  for (const diagnostic of composition.diagnostics) {
    if (diagnostic.effectiveSourceId !== effective.id) continue;
    for (const hiddenId of diagnostic.hiddenUserSourceIds) equivalent.add(hiddenId);
  }
  return [...equivalent];
}

type WriteFailure = (reason: string) => void;
function persistAddedSources(sources: MarketplaceSource[], onFailure?: WriteFailure): boolean {
  return safeSetItem(SOURCES_KEY, JSON.stringify(sources), (error) =>
    onFailure?.(
      error instanceof DOMException &&
        (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED')
        ? "this device's storage is full"
        : 'device storage is unavailable'
    )
  );
}

export type SourceDocumentClassification =
  | {
      ok: true;
      sourceKind: 'marketplace';
      publisherIdentity?: PublisherSourceIdentity;
      publisherSuggestedName?: string;
    }
  | { ok: true; sourceKind: 'protected' }
  | { ok: false; reason: string };

export type AddSourceUrlResult =
  | { ok: true; source: MarketplaceSource }
  | { ok: false; reason: string };

export interface SourceEntriesOptions {
  /** Commit lifecycle only when an existing source-open path explicitly opts in. */
  observeLifecycle?: boolean;
}

export interface MarketplaceIndexFetchResult {
  ok: boolean;
  reason?: string;
  entries: MarketplaceEntry[];
  publisherIdentity?: PublisherSourceIdentity;
  lifecycleObservation?: SourceLifecycleObservation;
}

interface OpenedMarketplaceSnapshot {
  generation: number;
  entries: Map<string, MarketplaceEntry>;
  publisherIdentity?: PublisherSourceIdentity;
}

export interface OpenedMarketplaceEntryContext {
  generation: number;
  entry: MarketplaceEntry;
  publisherIdentity?: PublisherSourceIdentity;
}

const openedEntrySnapshots = new Map<string, OpenedMarketplaceSnapshot>();
let nextOpenedEntryGeneration = 1;

function replaceOpenedEntrySnapshot(
  source: MarketplaceSource,
  entries: MarketplaceEntry[],
  publisherIdentity?: PublisherSourceIdentity
): void {
  openedEntrySnapshots.set(source.id, {
    generation: nextOpenedEntryGeneration++,
    entries: new Map(entries.map((entry) => [entry.id, entry])),
    ...(publisherIdentity ? { publisherIdentity } : {}),
  });
}

/** Return entry and publisher identity from the same successful source-open response. */
export function getOpenedMarketplaceEntryContext(
  id: string,
  sourceId?: string | null
): OpenedMarketplaceEntryContext | undefined {
  if (!sourceId) return undefined;
  const sourceIds = [sourceId];
  const effective = resolveSourceInComposition(sourceId);
  if (effective && effective.id !== sourceId) sourceIds.push(effective.id);
  for (const candidateSourceId of sourceIds) {
    const snapshot = openedEntrySnapshots.get(candidateSourceId);
    const entry = snapshot?.entries.get(id);
    if (snapshot && entry) {
      return {
        generation: snapshot.generation,
        entry,
        ...(snapshot.publisherIdentity ? { publisherIdentity: snapshot.publisherIdentity } : {}),
      };
    }
  }
  return undefined;
}

/** Compatibility accessor for consumers that only need the opened entry. */
export function getOpenedMarketplaceEntry(
  id: string,
  sourceId?: string | null
): MarketplaceEntry | undefined {
  return getOpenedMarketplaceEntryContext(id, sourceId)?.entry;
}

function plainIndexSourceBlock(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (
    (record.cynario !== 'marketplace-index/1' && record.cynario !== 'marketplace/1') ||
    !record.source ||
    typeof record.source !== 'object' ||
    Array.isArray(record.source)
  ) {
    return undefined;
  }
  return record.source as Record<string, unknown>;
}

function parsePlainIndexPublisherIdentity(value: unknown): OptionalPublisherSourceIdentityResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: true };
  const record = value as Record<string, unknown>;
  if (record.cynario !== 'marketplace-index/1') return { ok: true };
  const source = plainIndexSourceBlock(value);
  if (!source) return { ok: true };
  return parseOptionalPublisherSourceIdentity(
    source.sourceId,
    source.revision,
    Object.prototype.hasOwnProperty.call(source, 'sourceId'),
    Object.prototype.hasOwnProperty.call(source, 'revision')
  );
}

function parsePlainIndexPublisherSuggestedName(value: unknown): string | undefined {
  return normalizeOptionalSourceName(plainIndexSourceBlock(value)?.name);
}

async function observePlainIndexLifecycle(
  source: MarketplaceSource,
  value: unknown,
  publisherIdentity: OptionalPublisherSourceIdentityResult
): Promise<SourceLifecycleObservation | undefined> {
  if (!source.url || !value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const sourceBlock =
    record.cynario === 'marketplace-index/1' &&
    record.source &&
    typeof record.source === 'object' &&
    !Array.isArray(record.source)
      ? (record.source as Record<string, unknown>)
      : undefined;
  return observeSourceLifecycle({
    sourceUrl: source.url,
    lifecyclePresent:
      !!sourceBlock && Object.prototype.hasOwnProperty.call(sourceBlock, 'lifecycle'),
    lifecycleValue: sourceBlock?.lifecycle,
    expectedSourceId: publisherIdentity.ok ? publisherIdentity.identity?.sourceId : undefined,
    expectedRevision: publisherIdentity.ok ? publisherIdentity.identity?.revision : undefined,
    pinnedPublicKey: source.publicKey,
  });
}

/**
 * Classify a fetched source document without decrypting anything. Protected
 * sources use the existing encrypted-marketplace/1 bootstrap validator;
 * plaintext sources use the already-supported marketplace index shapes. A
 * document with an unknown discriminator/shape is refused rather than stored
 * as a misleading empty source.
 */
function foreignPlainIndex(record: Record<string, unknown>): boolean {
  return (
    record.format !== undefined ||
    (record.cynario !== undefined &&
      record.cynario !== 'marketplace/1' &&
      record.cynario !== 'marketplace-index/1')
  );
}
const FOREIGN_FORMAT = 'This source uses an unsupported Marketplace index format.';

export function classifySourceDocument(text: string): SourceDocumentClassification {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'That URL did not return valid JSON.' };
  }

  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const record = parsed as Record<string, unknown>;
    if (record.format === ENCRYPTED_MARKETPLACE_FORMAT) {
      try {
        parseEncryptedMarketplaceBootstrap(text);
        return { ok: true, sourceKind: 'protected' };
      } catch {
        return { ok: false, reason: 'That protected source bootstrap is invalid or unsupported.' };
      }
    }
    if (foreignPlainIndex(record)) return { ok: false, reason: FOREIGN_FORMAT };
    if (Array.isArray(record.entries)) {
      const publisherIdentity = parsePlainIndexPublisherIdentity(record);
      if (!publisherIdentity.ok) {
        return {
          ok: false,
          reason: 'That source has an invalid published identity or revision.',
        };
      }
      const publisherSuggestedName = parsePlainIndexPublisherSuggestedName(record);
      return {
        ok: true,
        sourceKind: 'marketplace',
        ...(publisherIdentity.identity ? { publisherIdentity: publisherIdentity.identity } : {}),
        ...(publisherSuggestedName ? { publisherSuggestedName } : {}),
      };
    }
  }

  // Bare arrays are the legacy remote-index shape fetchIndex already accepts.
  if (Array.isArray(parsed)) return { ok: true, sourceKind: 'marketplace' };
  return { ok: false, reason: 'That URL is not a recognized Marketplace or protected source.' };
}

/** Fetch, bound, classify, then persist a source URL. No credentials or secrets are stored. */
export async function addSourceFromUrl(
  url: string,
  name?: string,
  trust: Trust = 'community',
  fetchFn: typeof fetch = fetch
): Promise<AddSourceUrlResult> {
  const trimmed = url.trim();
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Enter a valid http(s) source URL.' };
  }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    return { ok: false, reason: 'Enter a valid http(s) source URL.' };
  }
  const canonicalUrl = canonicalizeSourceUrl(trimmed);
  if (getAddedSources().some((source) => canonicalizeSourceUrl(source.url) === canonicalUrl)) {
    return { ok: false, reason: 'You already added that source URL.' };
  }
  if (
    getDefaultSources().some(
      (source) =>
        source.pinned && !!source.url && canonicalizeSourceUrl(source.url) === canonicalUrl
    )
  ) {
    return { ok: false, reason: 'Your organization already provides that source.' };
  }

  let text: string;
  try {
    const response = await fetchFn(trimmed, {
      method: 'GET',
      headers: { accept: 'application/json' },
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'manual',
    });
    if (!response.ok) {
      return { ok: false, reason: 'That source could not be fetched.' };
    }
    text = await readBoundedResponseText(response, {
      maxBytes: MAX_REMOTE_RESPONSE_BYTES,
      maxChars: MAX_REMOTE_RESPONSE_CHARS,
    });
  } catch {
    return { ok: false, reason: 'That source could not be fetched within the size limit.' };
  }

  const classification = classifySourceDocument(text);
  if (!classification.ok) return classification;
  if (
    classification.sourceKind === 'protected' &&
    (parsedUrl.username ||
      parsedUrl.password ||
      parsedUrl.hash ||
      (parsedUrl.protocol !== 'https:' && !isLoopbackSourceHost(parsedUrl.hostname)))
  ) {
    return {
      ok: false,
      reason: 'Protected sources require HTTPS outside localhost and cannot include credentials.',
    };
  }

  let writeFailure = '';
  const source = addSource(
    trimmed,
    undefined,
    trust,
    classification.sourceKind,
    classification.sourceKind === 'marketplace' ? classification.publisherIdentity : undefined,
    classification.sourceKind === 'marketplace' ? classification.publisherSuggestedName : undefined,
    name,
    (reason) => {
      writeFailure = reason;
    }
  );
  if (!source)
    return {
      ok: false,
      reason: writeFailure ? `Not added: ${writeFailure}` : 'That source could not be added.',
    };
  if (classification.sourceKind === 'marketplace') {
    const parsed = JSON.parse(text) as unknown;
    const publisherIdentity = parsePlainIndexPublisherIdentity(parsed);
    await observePlainIndexLifecycle(source, parsed, publisherIdentity);
  }
  return { ok: true, source };
}

function isLoopbackSourceHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return normalized === 'localhost' || normalized === '::1' || normalized.startsWith('127.');
}

/**
 * Subscribe to a new index URL. New sources start as `community` trust — the
 * sandbox is what makes opening a stranger's scenario safe, not pre-vetting.
 * Returns the added source, or null if the URL is invalid / already present.
 */
export function addSource(
  url: string,
  name?: string,
  trust: Trust = 'community',
  sourceKind: MarketplaceSourceKind = 'marketplace',
  publisherIdentity?: PublisherSourceIdentity,
  publisherSuggestedName?: string,
  localAlias?: string,
  onFailure?: WriteFailure
): MarketplaceSource | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') return null;

  const canonicalUrl = canonicalizeSourceUrl(trimmed);
  const added = getAddedSources();
  if (added.some((source) => canonicalizeSourceUrl(source.url) === canonicalUrl)) return null;
  if (
    getDefaultSources().some(
      (source) =>
        source.pinned && !!source.url && canonicalizeSourceUrl(source.url) === canonicalUrl
    )
  ) {
    return null;
  }

  const cleanPublisherSuggestedName = normalizeOptionalSourceName(publisherSuggestedName);
  const cleanLocalAlias = normalizeOptionalSourceName(localAlias);
  const source: MarketplaceSource = {
    id: `src-${uuid()}`,
    ...(sourceKind === 'marketplace' && publisherIdentity
      ? {
          publisherSourceId: publisherIdentity.sourceId,
          publisherRevision: publisherIdentity.revision,
        }
      : {}),
    name: name?.trim() || parsedUrl.hostname,
    ...(cleanPublisherSuggestedName ? { publisherSuggestedName: cleanPublisherSuggestedName } : {}),
    ...(cleanLocalAlias ? { localAlias: cleanLocalAlias } : {}),
    sourceKind,
    url: trimmed,
    trust,
    // Adding is easy; TRUSTING is a separate, deliberate act — a fresh plaintext
    // source stays out of browse until granted. Protected sources never enter the
    // plaintext catalog at all; /campaign handles their local unlock boundary.
    trusted: false,
    note:
      sourceKind === 'protected'
        ? 'Password-protected, unlocks locally'
        : 'Added by you, not trusted yet',
  };
  return persistAddedSources([...added, source], onFailure) ? source : null;
}

/** Remove an added source by id (the built-in Examples source can't be removed). */
export function removeSource(id: string, onFailure?: WriteFailure): boolean {
  if (id === EXAMPLES_SOURCE.id) return false;
  return persistAddedSources(
    getAddedSources().filter((s) => s.id !== id),
    onFailure
  );
}

/** Set or clear a local display alias on a personal/file source. Managed sources reject aliases. */
export function setSourceLocalAlias(
  id: string,
  alias: string | null,
  onFailure?: WriteFailure
): boolean {
  if (id === EXAMPLES_SOURCE.id || id === OFFICIAL_SOURCE.id || id.startsWith('deploy-'))
    return false;
  const cleanAlias = alias && alias.trim() ? normalizeOptionalSourceName(alias) : undefined;
  if (alias && alias.trim() && !cleanAlias) return false;

  const added = getAddedSources();
  let changed = false;
  const next = added.map((source) => {
    if (source.id !== id || source.pinned) return source;
    changed = true;
    const { localAlias: _oldLocalAlias, ...rest } = source;
    return cleanAlias ? { ...rest, localAlias: cleanAlias } : rest;
  });
  return changed && persistAddedSources(next, onFailure);
}

// ============================================================================
// Trust-grant gate (ADDITIVE — presentation only, never touches verify/merge)
// ============================================================================

/**
 * Is this source trusted enough to show its scenarios in the browse shelf?
 * The built-in Examples source is trusted implicitly; every added source starts
 * UNtrusted and must be granted trust explicitly. This is a UI gate on visibility
 * — content still runs sandboxed and fail-closed regardless of trust (granting
 * trust surfaces a source's scenarios in YOUR browse; it does not relax the
 * import gate or the integrity/signature checks in resolveContent).
 */
export function isProtectedSource(source: Pick<MarketplaceSource, 'sourceKind'>): boolean {
  return source.sourceKind === 'protected';
}

export function isTrusted(source: MarketplaceSource): boolean {
  return !!source.builtin || source.trusted === true;
}

/** All trusted PLAINTEXT sources. Protected sources unlock only through /campaign. */
export function getTrustedSources(collection = getAllSources()): MarketplaceSource[] {
  return collection.filter((source) => isTrusted(source) && !isProtectedSource(source));
}

/**
 * Grant or revoke trust for an added source, persisted. The built-in source is
 * always trusted and can't be changed. No-op if the id isn't a known added source.
 */
export function setSourceTrust(id: string, trusted: boolean, onFailure?: WriteFailure): boolean {
  if (id === EXAMPLES_SOURCE.id) return false;
  const added = getAddedSources();
  let changed = false;
  const next = added.map((s) => {
    if (s.id !== id) return s;
    changed = true;
    return { ...s, trusted };
  });
  return changed && persistAddedSources(next, onFailure);
}

/**
 * Pin (or clear) a publisher Ed25519 public key on an ADDED source — the
 * strong trust anchor `resolveContent()` consults (see MarketplaceSource.
 * publicKey doc). This is the federation-era affordance the SourcesManager UI
 * previously scaffolded as "In development" — the verify half has always
 * shipped; this is the pin half. Once pinned, every entry from this source
 * MUST carry a valid signature over its fetched bytes or resolution fails
 * closed (no relaxation of the existing verify gate — this only supplies the
 * anchor it already looks for).
 *
 * `keyHex` must be exactly 32 raw bytes of hex (64 hex chars) to be accepted;
 * anything else (malformed, wrong length, non-hex) is rejected — returns
 * false and leaves the source unchanged. Pass `null`/empty to CLEAR a pinned
 * key. No-op (returns false) for the built-in source, a deploy-pinned source,
 * or an unknown id.
 */
export function setSourcePublicKey(
  id: string,
  keyHex: string | null,
  onFailure?: WriteFailure
): boolean {
  if (id === EXAMPLES_SOURCE.id) return false;
  let clean: string | undefined;
  if (keyHex && keyHex.trim()) {
    const trimmed = keyHex.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(trimmed)) return false;
    clean = trimmed;
  } else {
    clean = undefined;
  }
  const added = getAddedSources();
  let changed = false;
  const next = added.map((s) => {
    if (s.id !== id) return s;
    changed = true;
    return { ...s, publicKey: clean };
  });
  return changed && persistAddedSources(next, onFailure);
}

// ============================================================================
// Marketplace-as-FILE — import a source bundle from a downloaded file
// ============================================================================

export const MALFORMED_FINGERPRINT =
  "This listing's fingerprint is malformed, so the file can't be checked.";
export function fingerprintState(value: unknown): 'absent' | 'valid' | 'malformed' {
  if (value == null || value === '') return 'absent'; // Old unsigned publishers sometimes emitted the empty string.
  return typeof value === 'string' && value.length === 64 && /^[a-f0-9]+$/i.test(value)
    ? 'valid'
    : 'malformed';
}
export function hasMalformedFingerprint(
  entry: Pick<MarketplaceEntry, 'hash' | 'malformedFingerprint'>
): boolean {
  return !!entry.malformedFingerprint || fingerprintState(entry.hash) === 'malformed';
}
function readFingerprint(value: unknown): Pick<MarketplaceEntry, 'hash' | 'malformedFingerprint'> {
  if (fingerprintState(value) === 'absent') return {};
  return typeof value === 'string' ? { hash: value } : { malformedFingerprint: true };
}

/** A source bundle file that failed the gate, with a readable reason. */
export interface SourceFileError {
  ok: false;
  reason: string;
}

/** A source bundle file that passed the gate: proposed source meta + its entries. */
export interface SourceFileResult {
  ok: true;
  /** Suggested source metadata (name/trust/note) — NOT yet persisted or trusted. */
  meta: { name: string; publisherSuggestedName?: string; trust: Trust; note?: string };
  entries: MarketplaceEntry[];
}

/** Largest source-bundle file we'll parse (chars). Mirrors the import gate's manners. */
const MAX_SOURCE_FILE_CHARS = 5_000_000;
/** Largest number of entries a single bundle may declare. */
const MAX_BUNDLE_ENTRIES = 2000;
/** Hostile remote indexes/content are bounded while streaming, before full buffering. */
const MAX_REMOTE_RESPONSE_BYTES = 5_000_000;
const MAX_REMOTE_RESPONSE_CHARS = 5_000_000;

/**
 * Parse + validate a downloaded marketplace-source bundle. Fail-CLOSED and it
 * NEVER throws: any malformed/oversized/non-index input returns a readable
 * `reason` instead. Mirrors the ImportModal gate's manners (size caps, shape
 * checks, plain-language refusal) — this is a trust boundary, not a convenience.
 *
 * Accepted shape (lenient but explicit):
 *   { "cynario": "marketplace/1", "source": { name, trust, note }, "entries": [...] }
 * A bare `{ entries: [...] }` or a bare array of entries is also accepted (the
 * `source` block is then optional and the name falls back to the file name).
 * A file can SUGGEST a trust tier (community | org) but can NEVER claim
 * `official` — that tier is reserved for content that ships with the app. And
 * the imported source is ALWAYS untrusted until the user grants trust.
 */
export function parseSourceFile(
  text: string,
  fallbackName = 'Imported source'
): SourceFileResult | SourceFileError {
  if (typeof text !== 'string' || text.trim().length === 0) {
    return { ok: false, reason: 'The file is empty.' };
  }
  if (text.length > MAX_SOURCE_FILE_CHARS) {
    return { ok: false, reason: 'That file is too large to be a source index.' };
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, reason: "That file isn't valid JSON, so it can't be a source index." };
  }

  // Locate the entries array across the accepted shapes.
  let rawEntries: unknown;
  let sourceBlock: Record<string, unknown> | undefined;
  if (Array.isArray(json)) {
    rawEntries = json;
  } else if (json && typeof json === 'object') {
    const obj = json as Record<string, unknown>;
    if (foreignPlainIndex(obj)) return { ok: false, reason: FOREIGN_FORMAT };
    rawEntries = obj.entries;
    if (obj.source && typeof obj.source === 'object') {
      sourceBlock = obj.source as Record<string, unknown>;
    }
  }

  if (!Array.isArray(rawEntries)) {
    return {
      ok: false,
      reason:
        "This doesn't look like a marketplace source: it has no list of scenarios (an “entries” array).",
    };
  }
  if (rawEntries.length > MAX_BUNDLE_ENTRIES) {
    return { ok: false, reason: 'That source lists too many scenarios to import at once.' };
  }

  const entries = sanitizeBundleEntries(rawEntries);
  if (entries.length === 0) {
    return {
      ok: false,
      reason:
        'None of the scenarios in that file are readable (each needs at least an id and a title).',
    };
  }

  // Trust tier: a file may suggest community/org, NEVER official.
  const claimed = sourceBlock?.trust;
  const trust: Trust = claimed === 'org' ? 'org' : 'community';
  const publisherSuggestedName = normalizeOptionalSourceName(sourceBlock?.name);
  const name =
    publisherSuggestedName ?? normalizeOptionalSourceName(fallbackName) ?? 'Imported source';
  const note = typeof sourceBlock?.note === 'string' ? sourceBlock.note : undefined;

  return {
    ok: true,
    meta: {
      name,
      ...(publisherSuggestedName ? { publisherSuggestedName } : {}),
      trust,
      note,
    },
    entries,
  };
}

/**
 * Sanitize bundle entries the same way fetchIndex sanitizes a remote index, but
 * PRESERVING inline `content` — a file bundle is the zero-infra model where the
 * playable scenario travels inside the file. Any inline content still clears the
 * import gate (inspectImport) on Play/Fork because a file source is never
 * `official`. Malformed entries are dropped, never thrown on. `source` is left
 * blank here and stamped when the source is created.
 */
function sanitizeBundleEntries(raw: unknown[]): MarketplaceEntry[] {
  return raw
    .filter((e): e is Record<string, unknown> => !!e && typeof e === 'object')
    .filter((e) => typeof e.id === 'string' && typeof e.title === 'string')
    .map((e) => ({
      id: e.id as string,
      title: e.title as string,
      description: typeof e.description === 'string' ? e.description : undefined,
      tags: Array.isArray(e.tags)
        ? ((e.tags as unknown[]).filter((t) => typeof t === 'string') as string[])
        : [],
      author: typeof e.author === 'string' ? e.author : undefined,
      ...sanitizeListingMetadata(e),
      source: '',
      contentUrl: typeof e.contentUrl === 'string' ? e.contentUrl : undefined,
      ...readFingerprint(e.hash),
      sig: typeof e.sig === 'string' ? e.sig : undefined,
      publicKey: typeof e.publicKey === 'string' ? e.publicKey : undefined,
      // A downloaded source file has no authenticated index origin to bind a
      // remote cover to, so public cover metadata is intentionally omitted.
      cover: sanitizeMarketplaceCover(e.cover),
      difficulty:
        e.difficulty === 'beginner' ||
        e.difficulty === 'intermediate' ||
        e.difficulty === 'advanced'
          ? e.difficulty
          : undefined,
      estimatedMinutes: typeof e.estimatedMinutes === 'number' ? e.estimatedMinutes : undefined,
      sceneModes: sanitizeSceneModeSummary(e.sceneModes) ?? undefined,
      thumbnail:
        e.thumbnail && typeof e.thumbnail === 'object'
          ? (e.thumbnail as Thumbnail)
          : { kind: 'auto' },
      content: e.content && typeof e.content === 'object' ? (e.content as Scenario) : undefined,
    }));
}

/**
 * Persist a new FILE source from a parsed bundle. The source is created UNtrusted
 * (`trusted: false`) — the user must still grant trust before its scenarios show
 * in browse — with its entries carried inline (`bundledEntries`, stamped with the
 * new source id). Returns the added source, or null if there was nothing to add.
 */
export function addSourceFromFile(
  result: SourceFileResult,
  onFailure?: WriteFailure
): MarketplaceSource | null {
  if (!result.entries.length) return null;
  const id = `src-${uuid()}`;
  const source: MarketplaceSource = {
    id,
    name: result.meta.name,
    ...(result.meta.publisherSuggestedName
      ? { publisherSuggestedName: result.meta.publisherSuggestedName }
      : {}),
    sourceKind: 'marketplace',
    trust: result.meta.trust,
    note: 'Imported from a file, not trusted yet',
    localImportedAt: new Date().toISOString(),
    trusted: false,
    bundledEntries: result.entries.map((e) => ({ ...e, source: id })),
  };
  return persistAddedSources([...getAddedSources(), source], onFailure) ? source : null;
}

/**
 * Return a source snapshot without collapsing a valid empty index into transport failure.
 * Lifecycle observation is opt-in so content actions never become hidden refreshes.
 */
export async function getSourceEntriesResult(
  source: MarketplaceSource,
  options: SourceEntriesOptions = {}
): Promise<MarketplaceIndexFetchResult> {
  if (isProtectedSource(source)) return { ok: true, entries: [] };
  if (!source.url && source.trust !== 'official' && source.bundledEntries) {
    const entries = source.bundledEntries.map((e) => ({ ...e, source: source.id }));
    if (options.observeLifecycle) replaceOpenedEntrySnapshot(source, entries);
    return { ok: true, entries };
  }
  return fetchIndexResult(source, options);
}

/** Compatibility wrapper retained for existing entry-array consumers. */
export async function getSourceEntries(
  source: MarketplaceSource,
  options: SourceEntriesOptions = {}
): Promise<MarketplaceEntry[]> {
  return (await getSourceEntriesResult(source, options)).entries;
}

// ============================================================================
// Index fetch + catalog merge
// ============================================================================

/** Structured fetch boundary used by source-open surfaces. */
export async function fetchIndexResult(
  source: MarketplaceSource,
  options: SourceEntriesOptions = {}
): Promise<MarketplaceIndexFetchResult> {
  if (isProtectedSource(source)) return { ok: true, entries: [] };
  if (!source.url) {
    const entries = source.id === EXAMPLES_SOURCE.id ? EXAMPLES_CATALOG : [];
    if (options.observeLifecycle) replaceOpenedEntrySnapshot(source, entries);
    return { ok: true, entries };
  }
  const failed = (reason?: string): MarketplaceIndexFetchResult => {
    if (options.observeLifecycle) replaceOpenedEntrySnapshot(source, []);
    return { ok: false, entries: [], ...(reason ? { reason } : {}) };
  };
  if (source.builtin || source.id === EXAMPLES_SOURCE.id) return failed('Invalid remote source.');
  try {
    const requestedUrl = new URL(source.url);
    const res = await fetch(source.url, {
      headers: { accept: 'application/json' },
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'manual',
    });
    if (!res.ok || res.redirected || res.type === 'opaqueredirect') return failed();
    if (res.url) {
      const responseUrl = new URL(res.url);
      if (responseUrl.origin !== requestedUrl.origin) return failed();
    }
    const input = await readValidationInput(res, {
      maxBytes: MAX_REMOTE_RESPONSE_BYTES,
      maxChars: MAX_REMOTE_RESPONSE_CHARS,
    });
    const json = JSON.parse(typeof input === 'string' ? input : input.text) as unknown;
    const record = json as {
      entries?: unknown;
      cynario?: unknown;
      format?: unknown;
      source?: unknown;
    } | null;
    const rawEntries: unknown = Array.isArray(json) ? json : record?.entries;
    if (record && foreignPlainIndex(record)) return failed(FOREIGN_FORMAT);
    if (!Array.isArray(rawEntries))
      return failed('The source returned an invalid or unsupported Marketplace index.');
    if (source.trust === 'official') {
      const ids = new Set<string>();
      if (
        (record?.source !== undefined &&
          (!record.source || typeof record.source !== 'object' || Array.isArray(record.source))) ||
        rawEntries.length > MAX_BUNDLE_ENTRIES ||
        rawEntries.some((e) => {
          if (
            !e ||
            typeof e.id !== 'string' ||
            !e.id.trim() ||
            typeof e.title !== 'string' ||
            !e.title.trim() ||
            ids.has(e.id) ||
            (e.content !== undefined && !e.contentUrl) ||
            (e.contentUrl !== undefined &&
              (typeof e.contentUrl !== 'string' || !resolveEntryContentUrl(e, source)))
          )
            return true;
          ids.add(e.id);
          return false;
        })
      )
        return failed('The official index contains invalid or duplicate listings.');
    }
    const publisherIdentity = parsePlainIndexPublisherIdentity(json);
    if (!publisherIdentity.ok)
      return failed('The index has an invalid published identity or revision.');

    const entries: MarketplaceEntry[] = rawEntries
      .filter((e): e is Record<string, unknown> => !!e && typeof e === 'object')
      .filter((e) => typeof e.id === 'string' && typeof e.title === 'string')
      .map((e) => ({
        id: e.id as string,
        title: e.title as string,
        description: typeof e.description === 'string' ? e.description : undefined,
        tags: Array.isArray(e.tags)
          ? ((e.tags as unknown[]).filter((t) => typeof t === 'string') as string[])
          : [],
        author: typeof e.author === 'string' ? e.author : undefined,
        ...sanitizeListingMetadata(e),
        source: source.id,
        contentUrl: typeof e.contentUrl === 'string' ? e.contentUrl : undefined,
        ...readFingerprint(e.hash),
        sig: typeof e.sig === 'string' ? e.sig : undefined,
        publicKey: typeof e.publicKey === 'string' ? e.publicKey : undefined,
        cover: sanitizeMarketplaceCover(e.cover, source.url),
        difficulty:
          e.difficulty === 'beginner' ||
          e.difficulty === 'intermediate' ||
          e.difficulty === 'advanced'
            ? e.difficulty
            : undefined,
        estimatedMinutes: typeof e.estimatedMinutes === 'number' ? e.estimatedMinutes : undefined,
        sceneModes: sanitizeSceneModeSummary(e.sceneModes) ?? undefined,
        thumbnail:
          e.thumbnail && typeof e.thumbnail === 'object'
            ? (e.thumbnail as Thumbnail)
            : { kind: 'auto' },
      }));
    const lifecycleObservation = options.observeLifecycle
      ? await observePlainIndexLifecycle(source, json, publisherIdentity)
      : undefined;
    const currentPublisherIdentity = publisherIdentity.ok ? publisherIdentity.identity : undefined;
    if (options.observeLifecycle) {
      replaceOpenedEntrySnapshot(source, entries, currentPublisherIdentity);
    }
    if (typeof input !== 'string') noteValidatedResponse(res, 'source-index', input.bytes);
    return {
      ok: true,
      entries,
      ...(currentPublisherIdentity ? { publisherIdentity: currentPublisherIdentity } : {}),
      ...(lifecycleObservation ? { lifecycleObservation } : {}),
    };
  } catch (error) {
    if (error instanceof SyntaxError) return failed('The source did not return valid JSON.');
    if (error instanceof BoundedResponseError) return failed(error.message);
    return failed();
  }
}

/** Existing public API: failures still collapse to an empty entry list. */
export async function fetchIndex(
  source: MarketplaceSource,
  options: SourceEntriesOptions = {}
): Promise<MarketplaceEntry[]> {
  return (await fetchIndexResult(source, options)).entries;
}

/**
 * Load + merge the catalog across the given sources (defaults to all known).
 * Dedupes only exact source+entry coordinates. The same entry id from two
 * publishers remains distinct so provenance and deep links cannot be shadowed.
 * Built-in Examples are synchronous;
 * remote sources are fetched in parallel. Uses `getSourceEntries()` (not
 * `fetchIndex()` directly) so a FILE source's `bundledEntries` are included —
 * without this, a file-imported source's scenarios show in Browse (which
 * calls getSourceEntries per source) but 404 on their own detail page (which
 * resolves ids through this function via getEntry()).
 */
export async function loadCatalog(
  sources: MarketplaceSource[] = getAllSources()
): Promise<MarketplaceEntry[]> {
  const plaintextSources = sources.filter((source) => !isProtectedSource(source));
  const lists = await Promise.all(plaintextSources.map((s) => getSourceEntries(s)));
  const seen = new Set<string>();
  const merged: MarketplaceEntry[] = [];
  for (const list of lists) {
    for (const entry of list) {
      const coordinate = JSON.stringify([entry.source, entry.id]);
      if (seen.has(coordinate)) continue;
      seen.add(coordinate);
      merged.push(entry);
    }
  }
  return merged;
}

/** Synchronous accessor for the bundled Examples catalog (SSR-safe, no network). */
export function getExamplesCatalog(): MarketplaceEntry[] {
  return EXAMPLES_CATALOG;
}

/**
 * Look up a single trusted entry by its source-qualified coordinate. Legacy
 * id-only links remain valid only when they resolve unambiguously among trusted
 * sources; an untrusted subscription can never be surfaced by guessing its id.
 */
export async function getEntry(
  id: string,
  sourceId?: string | null,
  options: SourceEntriesOptions = {}
): Promise<MarketplaceEntry | undefined> {
  if (sourceId) {
    const source = resolveSourceInComposition(sourceId);
    if (!source || !isTrusted(source) || isProtectedSource(source)) return undefined;
    const entries = await getSourceEntries(source, options);
    return entries.find((entry) => entry.id === id);
  }

  const matches = (await loadCatalog(getTrustedSources())).filter((entry) => entry.id === id);
  return matches.length === 1 ? matches[0] : undefined;
}

// ============================================================================
// Tag facets (curated tag filters — a VIEW over tags, not a category field)
// ============================================================================

/**
 * Curated, promoted tags surfaced as browse facets. Trainer/educator words
 * lead, cyber alongside (per the browse mockups). These are NOT a field on the
 * scenario — they're a subset of tags chosen to be filter chips.
 */
export const CURATED_TAGS: string[] = [
  'onboarding',
  'compliance',
  'awareness',
  'workforce',
  'safety',
  'phishing',
  'incident-response',
  'tabletop',
];

/**
 * The curated tag vocabulary to actually surface as facets — `CURATED_TAGS`,
 * or `[]` when the mounted deploy config's `vocabulary.cynarioCuratedTags` is
 * explicitly `false` (the tag-governance level-③ deploy composition: an org
 * pins its own vocabulary in its index and turns Cynario's off). Config
 * absent/invalid → `getDeployConfig()` is `null` → unchanged `CURATED_TAGS`,
 * byte-identical to today. Read this (not the raw constant) at every browse
 * call site so the toggle actually reaches the UI.
 */
export function getCuratedTags(): string[] {
  const cfg = getDeployConfig();
  if (cfg?.vocabulary?.cynarioCuratedTags === false) return [];
  return CURATED_TAGS;
}

/** Count how many catalog entries carry each curated tag (for chip badges). */
export function tagFacets(entries: MarketplaceEntry[]): { tag: string; count: number }[] {
  return getCuratedTags()
    .map((tag) => ({
      tag,
      count: entries.filter((e) => e.tags.includes(tag)).length,
    }))
    .filter((f) => f.count > 0);
}

/** Human label for a tag chip (kebab → Title Case). */
export function tagLabel(tag: string): string {
  return tag
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

// ============================================================================
// Derived display fields (computed off the real model — never stored)
// ============================================================================

/** True if this entry resolves to a real scenario that can be played/forked. */
export function canRun(entry: MarketplaceEntry): boolean {
  return !!entry.content;
}

/**
 * Compute card/detail facts off a real Scenario: counts, capability flags, and
 * a read-time estimate. Mirrors the import-gate summarizer so the numbers match.
 */
export function deriveFields(scenario: Scenario): DerivedFields {
  const nodes = scenario.nodes ?? [];
  const edges = scenario.edges ?? [];

  // A "decision" = a choice-edge (an edge carrying a sourceHandle/output) OR,
  // failing that, an outgoing edge from a multi-output node.
  const decisions = edges.length;

  // Endings = terminal nodes (no outputs and nothing leading onward).
  const outcomes = nodes.filter((n) => {
    if (getNodeOutputs(n).length > 0) return false;
    return !edges.some((e) => e.source === n.id);
  }).length;

  const variables = scenario.variables?.length ?? 0;
  const computed = scenario.computed?.length ?? 0;
  const gatedPaths = edges.filter((e) => e.data?.logic?.visibility).length;
  const hasLoop = edges.some((e) => e.data?.logic?.once);

  // Scoring = a declared number variable is deliberately MUTATED somewhere.
  // Semantics (roadmap "does any write to a score-like var count?"): count the
  // numeric-mutation ops — `inc`/`dec`/`set`/`clamp` — targeting a number var,
  // so `set score = score + 1` registers (the reported gap), not just inc/dec.
  // `roll` is excluded (randomness, not decision-scoring); flag/list/capture ops
  // don't target a number. Actions are collected through the COMPOSE normalizers
  // (getEnterRules/getExitRules/getEdgeRules) so a rule-stacked OR legacy scenario
  // both count — a legacy-only walk would miss every `enter[]`/`rules[]` action.
  const numberVars = new Set(
    (scenario.variables ?? []).filter((v) => v.type === 'number').map((v) => v.id)
  );
  const SCORING_OPS = new Set(['inc', 'dec', 'set', 'clamp']);
  const allActions = [
    ...nodes.flatMap((n) => [
      ...getEnterRules(n.data.logic).flatMap((r) => r.do ?? []),
      ...getExitRules(n.data.logic).flatMap((r) => r.do ?? []),
    ]),
    ...edges.flatMap((e) => getEdgeRules(e.data?.logic).flatMap((r) => r.do ?? [])),
  ];
  const scoring =
    numberVars.size > 0 &&
    allActions.some((a) => SCORING_OPS.has(a.type) && numberVars.has((a as { var: string }).var));

  const branching = nodes.some((n) => getNodeOutputs(n).length >= 2);

  const caps: CapKey[] = [];
  if (variables > 0) caps.push('variables');
  if (computed > 0) caps.push('computed');
  if (scoring) caps.push('scoring');
  if (gatedPaths > 0) caps.push('gated');
  if (hasLoop) caps.push('retry');
  if (branching) caps.push('branching');
  if (outcomes > 0) caps.push('outcomes');

  const estimatedMinutes = Math.max(1, Math.round((nodes.length * 25 + edges.length * 5) / 60));

  return {
    nodes: nodes.length,
    edges: edges.length,
    decisions,
    outcomes,
    variables,
    computed,
    gatedPaths,
    hasLoop,
    estimatedMinutes,
    caps,
  };
}

export function resolveEntryContentUrl(
  entry: Pick<MarketplaceEntry, 'contentUrl'>,
  source?: Pick<MarketplaceSource, 'url'>
): string | null {
  if (!entry.contentUrl) return null;
  try {
    const url = source?.url ? new URL(entry.contentUrl, source.url) : new URL(entry.contentUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.href;
  } catch {
    return null;
  }
}

/** A refusal safe to show to the reader. Never include response bodies or URLs. */
export class MarketplaceContentError extends Error {}

/** Resolve through the source's integrity policy before parsing a remote Scenario. */
export async function resolveContentOrThrow(
  entry: MarketplaceEntry,
  source?: MarketplaceSource
): Promise<Scenario | null> {
  const src = source ?? getAllSources().find((s) => s.id === entry.source);
  if (!src || src.id !== entry.source || isProtectedSource(src)) {
    throw new MarketplaceContentError('This listing no longer has a matching Marketplace source.');
  }
  if (src.id === EXAMPLES_SOURCE.id || src.builtin) {
    if (src.url || src.id !== EXAMPLES_SOURCE.id || !isShippedExample(entry)) {
      throw new MarketplaceContentError('This listing is not a bundled Example.');
    }
    return entry.content ?? null;
  }
  if (hasMalformedFingerprint(entry)) throw new MarketplaceContentError(MALFORMED_FINGERPRINT);
  const policy = src.integrityPolicy ?? 'if-declared';
  const hashRequired = src.trust === 'official' || policy !== 'if-declared';
  const signatureRequired = !!src.publicKey || policy === 'signature-required';
  if (entry.content) {
    // Imported file bundles carry parsed objects, not a content file's original
    // bytes. They still cross import inspection and cannot satisfy a required check.
    if (src.url || !src.bundledEntries || hashRequired || signatureRequired) {
      throw new MarketplaceContentError(
        'Inline scenario data cannot satisfy this source’s content checks.'
      );
    }
    return entry.content;
  }
  if (!entry.contentUrl) return null; // Display-only preview.
  const contentUrl = resolveEntryContentUrl(entry, src);
  if (!contentUrl) throw new MarketplaceContentError('The listing has an invalid content URL.');
  if (hashRequired && !entry.hash)
    throw new MarketplaceContentError('The listing is missing its required SHA-256 hash.');
  if (signatureRequired && (!src.publicKey || !entry.sig)) {
    throw new MarketplaceContentError('The required publisher signature or pinned key is missing.');
  }
  try {
    const res = await fetch(contentUrl, { headers: { accept: 'application/json' } });
    if (!res.ok) throw new MarketplaceContentError('The scenario file could not be downloaded.');
    const { bytes, text } = await readBoundedResponse(res, {
      maxBytes: MAX_REMOTE_RESPONSE_BYTES,
      maxChars: MAX_REMOTE_RESPONSE_CHARS,
    });
    if (entry.hash) {
      const digest = await sha256Bytes(bytes);
      if (!digest || digest !== entry.hash.toLowerCase())
        throw new MarketplaceContentError(
          'The scenario file did not match the listing’s SHA-256 hash.'
        );
    }
    if (signatureRequired && !(await verifyContentSignature(bytes, entry.sig, src.publicKey!))) {
      throw new MarketplaceContentError(
        'The scenario signature did not verify against the pinned publisher key.'
      );
    }
    const json = JSON.parse(text) as { scenario?: Scenario };
    const content = json?.scenario ?? (json as unknown as Scenario);
    if (!content || typeof content !== 'object' || Array.isArray(content))
      throw new MarketplaceContentError('The scenario file is not a JSON object.');
    return content;
  } catch (error) {
    if (error instanceof MarketplaceContentError) throw error;
    if (error instanceof BoundedResponseError) throw new MarketplaceContentError(error.message);
    if (error instanceof SyntaxError)
      throw new MarketplaceContentError('The scenario file is not valid JSON.');
    throw new MarketplaceContentError('The scenario file could not be downloaded or verified.');
  }
}

/** Compatibility API for callers that only distinguish resolved from unavailable. */
export async function resolveContent(
  entry: MarketplaceEntry,
  source?: MarketplaceSource
): Promise<Scenario | null> {
  try {
    return await resolveContentOrThrow(entry, source);
  } catch {
    return null;
  }
}

/**
 * Verify an Ed25519 signature (hex) over the raw fetched content-file bytes
 * against a publisher public key (hex). Returns false (never throws) on any
 * bad input or verification failure — a strict fail-closed gate.
 */
async function verifyContentSignature(
  bytes: Uint8Array,
  sigHex: string | undefined,
  pubKeyHex: string
): Promise<boolean> {
  if (!sigHex) return false;
  try {
    const sig = edEtc.hexToBytes(sigHex.trim());
    const key = edEtc.hexToBytes(pubKeyHex.trim());
    return await ed25519Verify(sig, bytes, key);
  } catch {
    return false;
  }
}

// ============================================================================
// Integrity hash (sha-256) — modeled, not enforced
// ============================================================================

/**
 * Compute a sha-256 hex digest of a scenario's re-stringified JSON. Used to
 * SHOW an integrity line ("sha-256, 9f3c…a14e") on third-party detail pages.
 * NOTE: this is a display fingerprint of the parsed object — it is NOT the
 * verified `entry.hash`, which covers the content file's raw fetched bytes.
 */
export async function contentHash(scenario: Scenario): Promise<string> {
  return sha256Hex(JSON.stringify(scenario));
}

/**
 * sha-256 hex digest of a string's UTF-8 bytes. Exported for federationPublish.ts
 * (see canonicalScenarioBytes above) — the same primitive, never reimplemented.
 */
export async function sha256Hex(text: string): Promise<string> {
  return sha256Bytes(new TextEncoder().encode(text));
}

async function sha256Bytes(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return '';
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Short, human-readable form of a hex hash: "9f3c…a14e". */
export function shortHash(hex: string): string {
  if (!hex || hex.length < 8) return hex;
  return `${hex.slice(0, 4)}…${hex.slice(-4)}`;
}

// ============================================================================
// Publish (the SIGN side) — produce artifacts resolveContent() accepts
// ============================================================================

/**
 * A publishable artifact — the EXACT shape resolveContent() verifies against.
 *  - `content` is the raw bytes a downloader fetches (what `res.text()` returns).
 *  - `hash` is sha-256 hex OVER those bytes (matches `entry.hash`).
 *  - `sig` is an Ed25519 signature OVER those same bytes (matches `entry.sig`).
 *  - `publicKey` is the signer's key hex (what a source pins as `publicKey`).
 * A publisher writes `content` to a static file, puts `hash`/`sig`/`publicKey`
 * into their index entry, and the shipped verifier accepts it byte-for-byte.
 */
export interface PublishArtifact {
  content: string;
  hash: string;
  sig: string;
  publicKey: string;
}

/**
 * Canonical serialization of a scenario file's bytes.
 *
 * The verification contract is raw-bytes, so what matters here is only that the
 * SAME scenario always produces the SAME bytes (reproducible re-publish), not
 * any cross-tool canonical standard. We recursively sort object keys and emit
 * 2-space-pretty JSON in a `{ cynario: 1, scenario }` wrapper — the same wrapper
 * shape resolveContent() unwraps. Arrays keep their order (order is meaning in
 * nodes/edges). This is a pragmatic MVP, NOT RFC-8785 JCS: it is deliberately
 * NOT claimed to interoperate with other canonicalizers — an OPEN owner
 * decision if cross-tool canonical signing is ever required.
 *
 * Exported (alongside `sha256Hex` below) so a batch publisher
 * (`federationPublish.ts`, the `federation:publish` CLI's pure core) can
 * produce hash/content bytes for an UNSIGNED entry using the EXACT same
 * canonicalization `makePublishArtifact`/`resolveContent` use — never a
 * second, potentially-divergent byte encoding.
 */
export function canonicalScenarioBytes(scenario: Scenario): string {
  const sortKeys = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sortKeys);
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(value as Record<string, unknown>).sort()) {
        out[k] = sortKeys((value as Record<string, unknown>)[k]);
      }
      return out;
    }
    return value;
  };
  return JSON.stringify({ cynario: 1, scenario: sortKeys(scenario) }, null, 2);
}

/**
 * Build a signed, verifiable artifact from a scenario + a publisher identity.
 *
 * CAPABILITY, NOT POLICY: this is called explicitly by a publish flow; nothing
 * auto-signs an export. The bytes hashed and signed are IDENTICAL
 * (`content`), which is exactly what resolveContent() re-derives on download:
 * `sha256Hex(res.text())` and `ed25519Verify(sig, encode(res.text()), key)`.
 */
export async function makePublishArtifact(
  scenario: Scenario,
  identity: Identity
): Promise<PublishArtifact> {
  const content = canonicalScenarioBytes(prepareScenarioForEmission(scenario));
  const hash = await sha256Hex(content);
  if (fingerprintState(hash) !== 'valid')
    throw new Error('Signing requires a secure page (HTTPS or localhost) with Web Crypto.');
  const sig = await signBytesWithIdentity(content, identity);
  return { content, hash, sig, publicKey: identity.publicKey };
}

// ============================================================================
// Trust tier presentation helpers
// ============================================================================

export const TRUST_META: Record<Trust, { label: string; chip: string }> = {
  official: {
    label: 'Official',
    chip: 'border-accent/40 bg-accent/10 text-accent-strong',
  },
  community: {
    label: 'Community',
    chip: 'border-border-strong bg-surface-2 text-fg-muted',
  },
  org: {
    label: 'Org',
    chip: 'border-warning/40 bg-warning/10 text-warning',
  },
};
