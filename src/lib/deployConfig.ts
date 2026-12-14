/**
 * Deploy-time configuration seam — `loadDeployConfig()`.
 *
 * A self-hosted / container deploy pins its org marketplace sources, branding,
 * and defaults by MOUNTING a single read-only `/config.json` at the web root
 * (see the self-hosting guides + the container distribution design). This module
 * boot-fetches that file SAME-ORIGIN and hands the validated result to the
 * consumers that compose it (marketplace.ts `getDefaultSources`).
 *
 * DEFAULTS: no config mounted (404 or an unredirected SPA shell) returns `null`.
 * Marketplace and branding use their compiled defaults even if config loading
 * fails. Live sharing preserves direct networking only when config is absent
 * and the build does not require a relay; failed config blocks sharing.
 *
 * ABSENT IS NOT FAILED (security review, PR #131): only a 404, or the SPA's
 * HTML shell served in its place at the same URL, means "no config mounted".
 * The body is parsed as JSON first, whatever its content type, so a real
 * config served as text/html is still read. A redirected response (for
 * example to an expired sign-in page) counts as failed, never absent. A network
 * error, a 5xx or other non-404 status, an oversized file, or a body that is
 * not a JSON object means the config EXISTS but could not be read. Those
 * still yield `null` for marketplace and branding, but `getDeployConfigLoadState()`
 * reports `'failed'`, and live sharing (`p2p/collabTransport.ts`) refuses to
 * join instead of silently falling back to public WebRTC signaling when the
 * unread config may have required a private relay. A failed load is not
 * cached, so the next `initDeployConfig()` call (a user's retry) fetches again.
 *
 * FAIL-CLOSED validation: the config is semi-trusted deploy input, but it still
 * passes a gate with the project's manners — size caps on the file and on inline
 * bundles, shape/field clamping, and it never throws (a bad field is dropped,
 * a bad file becomes `null`). Inline source bundles flow through the EXISTING
 * BUILD-2 file gate (`parseSourceFile`, over in marketplace.ts) — this module
 * only fetches/resolves the raw bundle TEXT and never introduces a new trust path.
 *
 * Boot: `initDeployConfig()` is idempotent — the shared layout warms the cache on
 * every page (app-wide reach: officialSourceEnabled, future branding/defaults),
 * and the marketplace island `await`s it before reading sources. `getDeployConfig()`
 * is the synchronous cache accessor consumers read (null until init resolves; null
 * on SSR, where there is no fetch — so SSR is byte-identical to the public app).
 *
 * `collab` (self-hosted signaling tracker / TURN relay for the P2P layer,
 * `src/lib/p2p/`) is read the same way — see `p2p/collabTransport.ts` for how
 * it's consumed and the precedence rule between it and Trystero's public
 * defaults.
 */

import { readBoundedResponseText } from './http/readBoundedResponse.ts';
import { readValidationInput, noteValidatedResponse } from './http/validatedResponse.ts';

/** Where the mounted config lives (same-origin → allowed by CSP `connect-src 'self'`). */
export const DEPLOY_CONFIG_URL = '/config.json';

/** Largest config response we'll stream and parse. */
const MAX_CONFIG_BYTES = 2_000_000;
const MAX_CONFIG_CHARS = 2_000_000;
/** Largest inline / separately-mounted source bundle. Mirrors marketplace's gate. */
const MAX_BUNDLE_BYTES = 5_000_000;
const MAX_BUNDLE_CHARS = 5_000_000;
/** Most deploy-pinned sources a config may declare. */
const MAX_SOURCES = 50;
/** Cap on short config strings (names/notes/urls/tokens). */
const MAX_STR = 2048;

/** A deploy source may suggest community/org — NEVER official (reserved for shipped content). */
export type DeployTrust = 'community' | 'org';

export interface DeployConfigBranding {
  productName?: string;
  logoUrl?: string;
  /** A design TOKEN value (e.g. an rgb triplet), never raw CSS. */
  accent?: string;
}

export type DeployIntegrityPolicy = 'if-declared' | 'hash-required' | 'signature-required';
export type DeploySourceKind = 'marketplace' | 'protected';

/** A pinned org index URL. Absolute http(s) only, mirroring addSource's posture. */
export interface DeployConfigUrlSource {
  type: 'url';
  /** Stable operator-local identity. Omitted configs retain legacy positional IDs. */
  id?: string;
  url: string;
  /** Legacy configs omit this and safely default to the ordinary plaintext Marketplace. */
  sourceKind?: DeploySourceKind;
  name?: string;
  trust?: DeployTrust;
  note?: string;
  /** Independently distributed Ed25519 publisher key (32 raw bytes as hex). */
  publicKey?: string;
  /**
   * `signature-required` always needs a pinned key. Plaintext Marketplace entries
   * also need a declared matching hash; protected bootstraps verify their canonical signature.
   */
  integrityPolicy?: DeployIntegrityPolicy;
}

/**
 * A pinned org file-bundle. Either INLINE (`bundle`, the SourceBundleFile object
 * carried inside config.json — the air-gap-simplest form, one mounted file) or a
 * separately-mounted same-origin JSON fetched at init (`bundleUrl`). Both resolve
 * to `bundleText`, which marketplace.ts feeds to `parseSourceFile`.
 */
export interface DeployConfigFileSource {
  type: 'file';
  /** Stable operator-local identity. Omitted configs retain legacy positional IDs. */
  id?: string;
  name?: string;
  trust?: DeployTrust;
  note?: string;
  /** Inline bundle object (raw config). */
  bundle?: unknown;
  /** Same-origin path to a mounted bundle JSON, fetched at init. */
  bundleUrl?: string;
  /** INTERNAL — resolved bundle JSON text (from `bundle` or fetched `bundleUrl`). */
  bundleText?: string;
}

export type DeployConfigSource = DeployConfigUrlSource | DeployConfigFileSource;

/**
 * A self-hosted TURN relay (`relays/turn/` — coturn) to hand the P2P layer.
 * Mirrors Trystero's own `TurnServerConfig` shape 1:1 (urls/username/credential)
 * so `p2p/collabTransport.ts` can pass this straight through as one entry of
 * `turnConfig` — no reshaping, no second schema to keep in sync.
 */
export interface DeployConfigTurn {
  urls: string[];
  username?: string;
  credential?: string;
}

/**
 * Self-host relay wiring for the live-collaboration P2P layer
 * (`src/lib/p2p/`). Both fields are OPTIONAL and OFF by default — omitting
 * `collab` entirely (or mounting no config at all) leaves Trystero's public
 * zero-infra defaults completely untouched; see `p2p/collabTransport.ts` for
 * the precedence rule this drives.
 */
export interface DeployConfigCollab {
  /** Self-hosted signaling-tracker URL(s) (`relays/signaling-tracker/` — a
   * WebSocket BitTorrent tracker). ws:// or wss:// only. When present and
   * non-empty, these REPLACE Trystero's default public tracker list
   * entirely (never merged with it) — same "custom pins replace defaults"
   * posture as `sources[]` above. */
  trackerUrls?: string[];
  /** Self-hosted TURN relay (`relays/turn/` — coturn). When present, ADDED
   * to (never replacing) Trystero's default STUN servers — TURN is a
   * fallback for hard NATs, not a signaling replacement. */
  turn?: DeployConfigTurn;
  /**
   * The BORING RELAY (`relays/room-relay/` — a tiny E2E-encrypted WebSocket
   * room relay, the Excalidraw model). ws:// or wss:// only. When present,
   * this is the WHOLE DATA PLANE for live collaboration on this deploy — it
   * REPLACES Trystero/WebRTC entirely for that session (no ICE/STUN/TURN at
   * all), rather than merely relaying P2P signaling like `trackerUrls`
   * above. See `p2p/collabTransport.ts`'s precedence rule: `relayUrl`
   * present always wins over `trackerUrls`/the public default, because a
   * plain `wss://` connection on 443 is the transport that actually survives
   * corporate proxies — that's the whole point of offering it as the
   * default. The relay never sees plaintext: every payload is AES-256-GCM
   * encrypted client-side with a key HKDF-derived from the share link
   * (`p2p/roomDerivation.ts`'s `relayKey`, a distinct derivation from
   * `roomId`/`password`) before it ever reaches the relay.
   */
  relayUrl?: string;
  /**
   * Optional shared admission secret for the room relay. NOT a replacement
   * for the E2E encryption key above and never sent over the wire itself —
   * the client derives a per-room HMAC token from it (`relayTransport.ts`'s
   * `deriveAdmissionToken`) and the relay checks that derived token, so the
   * relay never learns the secret nor anything about the content-encryption
   * key ("key-blind" admission). Leave unset to allow any client that knows
   * the room id to connect (the room id itself is already an unguessable
   * HKDF output, so this is defense in depth, not the only gate).
   */
  relayToken?: string;

  /**
   * TEST-ONLY — forces every `RTCPeerConnection` this session creates to
   * `iceTransportPolicy: 'relay'`, i.e. host and server-reflexive (STUN)
   * candidates are never used; the connection can ONLY complete through a
   * configured TURN server. DEFAULT OFF (field absent everywhere except a
   * deliberately-mounted test config). This exists solely so
   * `test-rig/` (the NAT-realistic container test rig, see
   * `test-rig/README.md`) can PROVE TURN relay is actually used, rather than
   * merely configured — on a single host (or a permissive NAT) a correctly
   * wired TURN server has no reason to be picked, since a direct/STUN path
   * always succeeds first. Never set this in a real deploy config; there is
   * no legitimate production reason to forbid direct connections.
   */
  testOnlyIceTransportPolicy?: 'relay';

  /**
   * INTERNAL, set by validation: the config named a `relayUrl` that was not a
   * ws:// or wss:// URL. The operator meant to use a relay, so live sharing
   * refuses to join rather than quietly going direct.
   */
  relayUrlRejected?: true;
}

export interface DeployConfigTelemetry {
  mode?: 'off' | 'opt-in';
  privacyUrl?: string;
  issueUrl?: string | null;
  feedbackUrl?: string;
  jamUrl?: string;
  usage?: {
    provider: 'posthog' | 'umami' | 'plausible' | 'webhook' | 'none';
    endpoint?: string;
    siteId?: string;
    key?: string;
  };
  feedback?: {
    provider: 'posthog' | 'umami' | 'web3forms' | 'formspree' | 'webhook' | 'none';
    endpoint?: string;
    key?: string;
    microPrompts?: boolean;
  };
  replay?: {
    provider: 'posthog' | 'umami-recorder' | 'rrweb-local' | 'none';
    endpoint?: string;
    key?: string;
    masking?: 'strict' | 'moderate';
    optInOnly?: true;
  };
  errors?: {
    provider: 'posthog' | 'sentry-envelope' | 'none';
    endpoint?: string;
    dsn?: string;
  };
}

export interface DeployConfig {
  telemetry?: DeployConfigTelemetry;
  branding?: DeployConfigBranding;
  sources?: DeployConfigSource[];
  defaults?: { officialSourceEnabled?: boolean; theme?: 'light' | 'dark' };
  vocabulary?: { cynarioCuratedTags?: boolean };
  collab?: DeployConfigCollab;
}

// ── validation helpers (clamp, never throw) ─────────────────────────────────

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** A clean short string or undefined — trimmed, length-capped, non-empty. */
function cleanStr(v: unknown, max = MAX_STR): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  if (!t || t.length > max) return undefined;
  return t;
}

/** HTTPS only; ordinary endpoints cannot carry embedded credentials or fragments. */
export function cleanTelemetryUrl(v: unknown, dsn = false): string | undefined {
  const text = cleanStr(v);
  if (!text || /[\\\s]/.test(text)) return undefined;
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || url.hash || url.password || (!dsn && url.username)) {
      return undefined;
    }
    return text;
  } catch {
    return undefined;
  }
}

function cleanTelemetrySlot<const P extends readonly string[]>(
  raw: unknown,
  providers: P
): { provider: P[number]; endpoint?: string; key?: string } | undefined {
  if (!isPlainObject(raw) || typeof raw.provider !== 'string') return undefined;
  if (!providers.includes(raw.provider)) return undefined;
  const endpoint = cleanTelemetryUrl(raw.endpoint);
  // An invalid explicit endpoint must not silently fall back to a provider's public host.
  if (raw.endpoint !== undefined && !endpoint) return undefined;
  const key = cleanStr(raw.key, 256);
  return {
    provider: raw.provider,
    ...(endpoint ? { endpoint } : {}),
    ...(key ? { key } : {}),
  };
}

function cleanTelemetry(raw: unknown): DeployConfigTelemetry | undefined {
  if (!isPlainObject(raw)) return undefined;
  const value: DeployConfigTelemetry = {};
  const privacy = cleanStr(raw.privacyUrl);
  if (privacy?.startsWith('/') && !/^\/[/\\]/.test(privacy) && !/[\\\s]/.test(privacy)) {
    value.privacyUrl = privacy;
  } else if (cleanTelemetryUrl(privacy)) value.privacyUrl = privacy;
  for (const field of ['issueUrl', 'feedbackUrl', 'jamUrl'] as const) {
    const url = cleanTelemetryUrl(raw[field]);
    if (url) value[field] = url;
  }
  if (raw.issueUrl === null) value.issueUrl = null;
  const usage = cleanTelemetrySlot(raw.usage, ['posthog', 'umami', 'plausible', 'webhook', 'none']);
  if (usage && isPlainObject(raw.usage)) {
    value.usage = { ...usage, siteId: cleanStr(raw.usage.siteId, 256) };
  }
  const feedback = cleanTelemetrySlot(raw.feedback, [
    'posthog',
    'umami',
    'web3forms',
    'formspree',
    'webhook',
    'none',
  ]);
  if (feedback && isPlainObject(raw.feedback)) {
    value.feedback = { ...feedback };
    if (typeof raw.feedback.microPrompts === 'boolean') {
      value.feedback.microPrompts = raw.feedback.microPrompts;
    }
  }
  const replay = cleanTelemetrySlot(raw.replay, [
    'posthog',
    'umami-recorder',
    'rrweb-local',
    'none',
  ]);
  if (replay && isPlainObject(raw.replay)) {
    value.replay = { ...replay, optInOnly: true, masking: 'strict' };
    if (raw.replay.masking === 'moderate') value.replay.masking = 'moderate';
  }
  const errors = cleanTelemetrySlot(raw.errors, ['posthog', 'sentry-envelope', 'none']);
  if (errors && isPlainObject(raw.errors)) {
    // Error slots deliberately do not retain a generic key field.
    value.errors = { provider: errors.provider, endpoint: errors.endpoint };
    const dsn = cleanTelemetryUrl(raw.errors.dsn, true);
    if (dsn) value.errors.dsn = dsn;
  }
  if (raw.mode === 'off' || raw.mode === 'opt-in') value.mode = raw.mode;
  else if (raw.mode !== undefined) value.mode = 'off';
  else if (Object.keys(value).length) value.mode = 'opt-in';
  return Object.keys(value).length ? value : undefined;
}

export function cleanTrust(v: unknown): DeployTrust | undefined {
  return v === 'org' ? 'org' : v === 'community' ? 'community' : undefined;
}

/**
 * Cap on the rendered product name (fits the header without layout breakage).
 * Exported (with the clamp helpers below) so a config PRODUCER — e.g. the guided
 * self-host setup wizard (`selfHostSetup.ts`) — can validate/re-prompt against
 * the exact same rule this module enforces on load, instead of re-deriving a
 * second, potentially-divergent schema.
 */
export const MAX_PRODUCT_NAME = 120;

/**
 * A clean plain-text label, or undefined — trimmed, length-capped, and
 * REJECTED (not stripped) if it carries any HTML-looking punctuation. The
 * config is deployer-trusted but still clamped: consumers render this via
 * `textContent` (never `innerHTML`), so this is defense in depth, not the
 * only gate — but "no HTML" fails closed here rather than degrading to a
 * silently-sanitized value.
 */
export function cleanLabel(v: unknown, max: number): string | undefined {
  const t = cleanStr(v, max);
  if (!t) return undefined;
  return /[<>]/.test(t) ? undefined : t;
}

/**
 * A same-origin `logoUrl` or undefined: a root-relative path (`/brand/x.svg`)
 * or an absolute http(s) URL — the same posture as a source URL (cleanSource).
 * Never a `javascript:`/`data:`/bare scheme value.
 */
export function cleanLogoUrl(v: unknown): string | undefined {
  const t = cleanStr(v);
  if (!t) return undefined;
  if (t.startsWith('/') && !t.startsWith('//')) return t;
  try {
    const u = new URL(t);
    return u.protocol === 'https:' || u.protocol === 'http:' ? t : undefined;
  } catch {
    return undefined;
  }
}

/** An `--accent`-shaped design TOKEN ("R G B", each 0–255) or undefined. Never raw CSS. */
export function cleanAccent(v: unknown): string | undefined {
  const t = cleanStr(v, 32);
  if (!t) return undefined;
  const m = /^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})$/.exec(t);
  if (!m) return undefined;
  return m.slice(1).every((n) => Number(n) <= 255) ? t : undefined;
}

function cleanBranding(v: unknown): DeployConfigBranding | undefined {
  if (!isPlainObject(v)) return undefined;
  const b: DeployConfigBranding = {};
  const productName = cleanLabel(v.productName, MAX_PRODUCT_NAME);
  const logoUrl = cleanLogoUrl(v.logoUrl);
  const accent = cleanAccent(v.accent);
  if (productName) b.productName = productName;
  if (logoUrl) b.logoUrl = logoUrl;
  if (accent) b.accent = accent;
  return Object.keys(b).length ? b : undefined;
}

export function cleanPublisherKey(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const key = v.trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(key) ? key : undefined;
}

export function cleanIntegrityPolicy(v: unknown): DeployIntegrityPolicy | undefined {
  return v === 'if-declared' || v === 'hash-required' || v === 'signature-required' ? v : undefined;
}

/**
 * Stable operator-local source slug. Exact lowercase form only: never lowercase,
 * truncate, or rewrite a typo into a different identity.
 */
export function cleanDeploySourceId(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const trimmed = v.trim();
  return /^[a-z0-9](?:[a-z0-9._-]{0,126}[a-z0-9])?$/.test(trimmed) ? trimmed : undefined;
}

function cleanSourceKind(v: unknown): DeploySourceKind | null {
  if (v === undefined) return 'marketplace';
  return v === 'marketplace' || v === 'protected' ? v : null;
}

function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return normalized === 'localhost' || normalized === '::1' || normalized.startsWith('127.');
}

/**
 * Validate + clamp one raw source entry to a DeployConfigSource, WITHOUT resolving
 * its bundle (that's async, done in loadDeployConfig). Returns null if unusable.
 */
function cleanSource(v: unknown): DeployConfigSource | null {
  if (!isPlainObject(v)) return null;
  const hasId = Object.prototype.hasOwnProperty.call(v, 'id');
  const id = cleanDeploySourceId(v.id);
  // A declared-but-invalid id invalidates the source. Falling back would silently
  // assign a different runtime identity after an operator typo.
  if (hasId && !id) return null;
  const name = cleanStr(v.name);
  const trust = cleanTrust(v.trust);
  const note = cleanStr(v.note);
  if (v.type === 'url') {
    const url = cleanStr(v.url);
    if (!url) return null;
    // Absolute http(s) only — same posture as addSource; no new trust path.
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
      if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') return null;
    } catch {
      return null;
    }
    const sourceKind = cleanSourceKind(v.sourceKind);
    if (!sourceKind) return null;
    if (
      sourceKind === 'protected' &&
      (parsedUrl.username ||
        parsedUrl.password ||
        parsedUrl.hash ||
        (parsedUrl.protocol !== 'https:' && !isLoopbackHost(parsedUrl.hostname)))
    ) {
      return null;
    }
    const publicKey = cleanPublisherKey(v.publicKey);
    const integrityPolicy = cleanIntegrityPolicy(v.integrityPolicy);
    // A deployment asking for mandatory signatures without a usable independent
    // trust anchor must lose the whole source, never silently weaken its policy.
    if (integrityPolicy === 'signature-required' && !publicKey) return null;
    return {
      type: 'url',
      ...(id ? { id } : {}),
      url,
      sourceKind,
      name,
      trust,
      note,
      publicKey,
      integrityPolicy,
    };
  }
  if (v.type === 'file') {
    const bundleUrl = cleanStr(v.bundleUrl);
    const hasInline = isPlainObject(v.bundle) || Array.isArray(v.bundle);
    if (!hasInline && !bundleUrl) return null;
    return {
      type: 'file',
      ...(id ? { id } : {}),
      name,
      trust,
      note,
      bundle: hasInline ? v.bundle : undefined,
      bundleUrl,
    };
  }
  return null;
}

/** Most tracker/TURN URLs a config may declare — generous for redundancy, small
 * enough that a malicious/broken config can't force an unbounded relay list. */
const MAX_RELAY_URLS = 8;

/**
 * Validate one URL string against an allowed scheme set, or drop it. Used for
 * both `trackerUrls` (ws/wss) and `turn.urls` (turn/turns) — fail-closed per
 * entry: a bad URL is dropped, it does not invalidate its siblings.
 */
function cleanSchemedUrl(v: unknown, allowedSchemes: readonly string[]): string | undefined {
  const t = cleanStr(v);
  if (!t) return undefined;
  // `turn:`/`turns:` URLs are not parseable by the WHATWG URL constructor
  // (they're RFC 7065 URIs, not RFC 3986 hierarchical URLs — `new URL('turn:host:3478')`
  // throws). Extract the scheme by hand instead of relying on URL parsing for
  // every case; still exact-match against the allowlist, never a substring/regex guess.
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(t);
  if (!schemeMatch) return undefined;
  const scheme = schemeMatch[1].toLowerCase();
  return allowedSchemes.includes(scheme) ? t : undefined;
}

const TRACKER_URL_SCHEMES = ['ws', 'wss'] as const;
const TURN_URL_SCHEMES = ['turn', 'turns'] as const;
const RELAY_URL_SCHEMES = ['ws', 'wss'] as const;

/** Cap on the admission-secret string — generous for a passphrase, small
 * enough to keep the config file from carrying an absurd value. */
const MAX_RELAY_TOKEN = 256;

/**
 * `collab.trackerUrls` — self-hosted signaling-tracker URLs. ws/wss only;
 * every other entry (bare host, http(s), javascript:, etc.) is dropped.
 * An empty result after filtering means "no usable tracker" → undefined,
 * so callers never have to distinguish "field absent" from "field emptied
 * by validation" (both fail safe to the public default).
 */
function cleanTrackerUrls(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const cleaned = v
    .slice(0, MAX_RELAY_URLS)
    .map((u) => cleanSchemedUrl(u, TRACKER_URL_SCHEMES))
    .filter((u): u is string => !!u);
  return cleaned.length ? cleaned : undefined;
}

/**
 * `collab.turn` — a self-hosted TURN relay. Requires at least one valid
 * turn:/turns: URL to be usable at all; username/credential are plain
 * clamped strings (coturn's long-term-credential values, not secrets this
 * module needs to treat specially — they're already deploy-trusted the same
 * way a mounted config's marketplace URLs are).
 */
function cleanTurn(v: unknown): DeployConfigTurn | undefined {
  if (!isPlainObject(v)) return undefined;
  const rawUrls = Array.isArray(v.urls) ? v.urls : typeof v.urls === 'string' ? [v.urls] : [];
  const urls = rawUrls
    .slice(0, MAX_RELAY_URLS)
    .map((u) => cleanSchemedUrl(u, TURN_URL_SCHEMES))
    .filter((u): u is string => !!u);
  if (!urls.length) return undefined;
  const turn: DeployConfigTurn = { urls };
  const username = cleanStr(v.username);
  const credential = cleanStr(v.credential);
  if (username) turn.username = username;
  if (credential) turn.credential = credential;
  return turn;
}

/**
 * `collab.relayUrl` — the boring room-relay's WebSocket endpoint. A single
 * ws/wss URL (unlike `trackerUrls`, this is one relay, not a redundant list —
 * the relay IS the data plane, not a rendezvous hint among several). Anything
 * else (bad scheme, empty) drops the whole field, same fail-safe posture as
 * every other collab field.
 */
function cleanRelayUrl(v: unknown): string | undefined {
  return cleanSchemedUrl(v, RELAY_URL_SCHEMES);
}

/** `collab.relayToken` — a plain clamped string; see the field's doc comment
 * on `DeployConfigCollab` for why this is safe to carry in deploy-trusted
 * config even though it's a shared secret (it's never transmitted raw). */
function cleanRelayToken(v: unknown): string | undefined {
  return cleanStr(v, MAX_RELAY_TOKEN);
}

/** Every key `collab` understands. Anything else that mentions a relay is a typo. */
const COLLAB_KEYS = new Set([
  'trackerUrls',
  'turn',
  'relayUrl',
  'relayToken',
  'testOnlyIceTransportPolicy',
]);

/** `collab` as a whole — an object with none of `trackerUrls`/`turn`/
 * `relayUrl` usable collapses to undefined (no half-populated,
 * effectively-inert key sitting in the validated config).
 *
 * FAIL CLOSED on a malformed block (re-review, PR #131): a `collab` that is
 * present but not a plain object (a string, an array), or that carries an
 * unknown key that looks like a relay setting (`relayURL`, `relay_url`,
 * `relay`), marks the relay rejected, so sharing refuses with a plain message
 * instead of silently going direct on a deploy that meant to use a relay. */
function cleanCollab(v: unknown): DeployConfigCollab | undefined {
  if (v === undefined || v === null) return undefined;
  if (!isPlainObject(v)) {
    console.warn(
      '[cynario] config.json collab is not an object. Live sharing stays off until it is fixed.'
    );
    return { relayUrlRejected: true };
  }
  const collab: DeployConfigCollab = {};
  const misspelled = Object.keys(v).filter((k) => !COLLAB_KEYS.has(k) && /relay/i.test(k));
  if (misspelled.length) {
    console.warn(
      `[cynario] config.json collab has an unknown relay setting (${misspelled
        .map((k) => JSON.stringify(k.slice(0, 40)))
        .join(', ')}). Did you mean relayUrl? Live sharing stays off until it is fixed.`
    );
    collab.relayUrlRejected = true;
  }
  const trackerUrls = cleanTrackerUrls(v.trackerUrls);
  const turn = cleanTurn(v.turn);
  const relayUrl = cleanRelayUrl(v.relayUrl);
  if (v.relayUrl !== undefined && v.relayUrl !== null && !relayUrl) {
    console.warn(
      '[cynario] config.json collab.relayUrl is not a ws:// or wss:// URL. Live sharing stays off until it is fixed.'
    );
    collab.relayUrlRejected = true;
  }
  // relayToken only means anything alongside a usable relayUrl — never
  // ship an orphaned secret whose relay was itself dropped by validation.
  const relayToken = relayUrl ? cleanRelayToken(v.relayToken) : undefined;
  if (trackerUrls) collab.trackerUrls = trackerUrls;
  if (turn) collab.turn = turn;
  if (relayUrl) collab.relayUrl = relayUrl;
  if (relayToken) collab.relayToken = relayToken;
  // TEST-ONLY field — the literal 'relay' is the only accepted value, exact
  // match only (no truthy-string coercion), so a typo or a non-test config
  // can never accidentally trip it.
  if (v.testOnlyIceTransportPolicy === 'relay') collab.testOnlyIceTransportPolicy = 'relay';
  return Object.keys(collab).length ? collab : undefined;
}

/**
 * Resolve a file source's `bundleText`: serialize an inline bundle (clamped) or
 * fetch a same-origin `bundleUrl` (clamped). Returns the source with `bundleText`
 * set, or null to DROP it (fail-closed) if the bundle is missing/oversized/errored.
 */
async function resolveFileSource(
  s: DeployConfigFileSource
): Promise<DeployConfigFileSource | null> {
  // Inline bundle wins — it's already in the (already-size-capped) config file.
  if (s.bundle !== undefined) {
    let text: string;
    try {
      text = JSON.stringify(s.bundle);
    } catch {
      return null;
    }
    if (!text || text.length > MAX_BUNDLE_CHARS) return null;
    return { ...s, bundle: undefined, bundleText: text };
  }
  if (s.bundleUrl && typeof fetch !== 'undefined') {
    try {
      const res = await fetch(s.bundleUrl, {
        cache: 'no-store',
        headers: { accept: 'application/json' },
      });
      if (!res.ok) return null;
      const text = await readBoundedResponseText(res, {
        maxBytes: MAX_BUNDLE_BYTES,
        maxChars: MAX_BUNDLE_CHARS,
      });
      if (!text) return null;
      return { ...s, bundleUrl: undefined, bundleText: text };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Validate a parsed config object into a clean DeployConfig, resolving file
 * bundles (async). Pure aside from the bundleUrl fetch; never throws.
 */
export async function validateDeployConfig(raw: unknown): Promise<DeployConfig | null> {
  if (!isPlainObject(raw)) return null;
  const cfg: DeployConfig = {};

  const branding = cleanBranding(raw.branding);
  if (branding) cfg.branding = branding;

  if (Array.isArray(raw.sources)) {
    const cleaned: DeployConfigSource[] = [];
    for (const item of raw.sources.slice(0, MAX_SOURCES)) {
      const s = cleanSource(item);
      if (!s) continue;
      if (s.type === 'file') {
        const resolved = await resolveFileSource(s);
        if (resolved) cleaned.push(resolved);
      } else {
        cleaned.push(s);
      }
    }
    // Explicit IDs are unique across URL and file declarations. Omit every
    // member of a collision rather than selecting one by array order.
    const explicitIdCounts = new Map<string, number>();
    for (const source of cleaned) {
      if (source.id) explicitIdCounts.set(source.id, (explicitIdCounts.get(source.id) ?? 0) + 1);
    }
    const unique = cleaned.filter((source) => !source.id || explicitIdCounts.get(source.id) === 1);
    if (unique.length) cfg.sources = unique;
  }

  if (isPlainObject(raw.defaults)) {
    const d: DeployConfig['defaults'] = {};
    if (typeof raw.defaults.officialSourceEnabled === 'boolean') {
      d.officialSourceEnabled = raw.defaults.officialSourceEnabled;
    }
    if (raw.defaults.theme === 'light' || raw.defaults.theme === 'dark') {
      d.theme = raw.defaults.theme;
    }
    if (Object.keys(d).length) cfg.defaults = d;
  }

  if (isPlainObject(raw.vocabulary) && typeof raw.vocabulary.cynarioCuratedTags === 'boolean') {
    cfg.vocabulary = { cynarioCuratedTags: raw.vocabulary.cynarioCuratedTags };
  }

  const collab = cleanCollab(raw.collab);
  if (collab) cfg.collab = collab;
  const telemetry = cleanTelemetry(raw.telemetry);
  if (telemetry) cfg.telemetry = telemetry;

  // An empty-but-valid config still resolves to a config object (harmless);
  // returning it (not null) lets a deploy mount `{}` to prove the seam works.
  return cfg;
}

/**
 * How the last `/config.json` load ended:
 *   'absent'  no config mounted (404, the SPA shell at the same URL, or SSR):
 *             the public app
 *   'loaded'  a config was read and validated
 *   'failed'  a config may exist but could not be read (network error, a
 *             non-404 HTTP error, a redirect, oversized, not JSON, not an
 *             object)
 */
export type DeployConfigLoadState = 'absent' | 'loaded' | 'failed';

export interface DeployConfigLoadResult {
  state: DeployConfigLoadState;
  config: DeployConfig | null;
}

/**
 * The SPA's HTML shell served in place of a missing file means "no config".
 * Only consulted after the body failed to parse as JSON, so a content type
 * alone never hides a real config. A leading BOM or HTML comment is skipped.
 */
function looksLikeHtml(res: Response, text: string): boolean {
  const type = res.headers.get('content-type') ?? '';
  const head = text.replace(/^\uFEFF/, '').replace(/^(\s*<!--[\s\S]*?-->)*\s*/, '');
  return /\btext\/html\b/i.test(type) || /^<(!doctype\s+html|html)[\s>]/i.test(head);
}

/**
 * Fetch + validate the mounted `/config.json`, reporting whether it was absent,
 * loaded, or failed. Never throws on transport, decoding or JSON errors. Safe on
 * SSR (no `fetch`/`window`): reports absent there.
 */
export async function loadDeployConfigResult(): Promise<DeployConfigLoadResult> {
  const absent: DeployConfigLoadResult = { state: 'absent', config: null };
  const failed: DeployConfigLoadResult = { state: 'failed', config: null };
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return absent;
  let res: Response;
  let input: Awaited<ReturnType<typeof readValidationInput>>;
  let json: unknown;
  try {
    res = await fetch(DEPLOY_CONFIG_URL, {
      cache: 'no-store',
      headers: { accept: 'application/json' },
    });
    // A redirect means the server sent us somewhere else (a sign-in page, a
    // moved file): whatever came back is not this deploy's answer. Fail
    // closed; the user's retry fetches again.
    if (res.redirected) return failed;
    if (res.status === 404) return absent; // no config mounted = the public app
    if (!res.ok) return failed; // 5xx, 403 and friends: a config may exist
    input = await readValidationInput(res, {
      maxBytes: MAX_CONFIG_BYTES,
      maxChars: MAX_CONFIG_CHARS,
    });
    const text = typeof input === 'string' ? input : input.text;
    if (!text) return failed;
    try {
      json = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch {
      // Not JSON. Only the SPA shell at this same URL means "nothing mounted".
      return looksLikeHtml(res, text) ? absent : failed;
    }
  } catch {
    return failed;
  }
  // As on the normal boot path, an unexpected exception from the validator
  // itself is not a fallback: it propagates.
  const validated = validateDeployConfig(json);
  const config = await validated;
  if (typeof input !== 'string' && config) noteValidatedResponse(res, 'deploy-config', input.bytes);
  return config ? { state: 'loaded', config } : failed;
}

/**
 * Fetch + validate the mounted `/config.json`. Returns `null` when no config is
 * mounted and when one could not be read; `loadDeployConfigResult()` tells
 * those apart. Never throws on transport errors.
 */
export async function loadDeployConfig(): Promise<DeployConfig | null> {
  return (await loadDeployConfigResult()).config;
}

// ── module cache + idempotent boot ──────────────────────────────────────────

let cache: DeployConfig | null = null;
let loadState: DeployConfigLoadState | null = null;
let inflight: Promise<DeployConfig | null> | null = null;

/**
 * Boot the config once (idempotent). The shared layout calls this on every page
 * to warm the cache app-wide; consumers that need it ready (the marketplace
 * island) `await` the same in-flight promise. Populates the cache as a side effect.
 * A FAILED load is not kept: the next call fetches again, so a retry can succeed.
 */
export function initDeployConfig(): Promise<DeployConfig | null> {
  if (inflight) return inflight;
  const attempt = loadDeployConfigResult().then((result) => {
    cache = result.config;
    loadState = result.state;
    if (result.state === 'failed' && inflight === attempt) inflight = null;
    return result.config;
  });
  inflight = attempt;
  return attempt;
}

/** Synchronous accessor — the cached config, or null until init resolves / no config. */
export function getDeployConfig(): DeployConfig | null {
  return cache;
}

/** How the last load ended, or null before any load finished. */
export function getDeployConfigLoadState(): DeployConfigLoadState | null {
  return loadState;
}

/** TEST-ONLY: reset the module cache between cases. */
export function __resetDeployConfigForTest(): void {
  cache = null;
  loadState = null;
  inflight = null;
}

/** TEST-ONLY: seed the cache directly (skip the fetch) for composition tests. */
export function __setDeployConfigForTest(
  cfg: DeployConfig | null,
  state: DeployConfigLoadState = cfg ? 'loaded' : 'absent'
): void {
  cache = cfg;
  loadState = state;
  inflight = Promise.resolve(cfg);
}
