/**
 * Guided self-host setup — the pure builder behind `scripts/setup-self-host.mjs`.
 *
 * The owner's ask: "either copy-and-pasting or easy script run files that are
 * GUIDED, with colors and prettiness, to set up your servers if you're
 * self-hosting." This module holds every bit of that logic that can be pure
 * (no prompts, no filesystem, no ANSI) so the interactive shell stays thin —
 * it only collects answers and paints/writes what this module returns.
 *
 * SAME SCHEMA, NOT A SECOND ONE: the config this module emits is validated by
 * round-tripping it through the REAL `validateDeployConfig` (deployConfig.ts) —
 * the exact function the app calls at boot. Branding fields are clamped with
 * the exact same `cleanLabel` / `cleanAccent` / `cleanLogoUrl` helpers the app
 * uses, re-exported from deployConfig.ts for this purpose. If a field the
 * wizard emits would be dropped on load, that's a bug here, not a spec drift —
 * `buildSetup()` surfaces it as a warning rather than shipping a config that
 * silently behaves differently than what the wizard just showed the user.
 */
// NOTE: explicit `.ts` extension — this module is imported directly by Bun
// (scripts/setup-self-host.mjs, no bundler in between), which requires a
// resolvable specifier; Vitest's resolver accepts it too.
import {
  cleanAccent,
  cleanDeploySourceId,
  cleanLabel,
  cleanLogoUrl,
  cleanPublisherKey,
  cleanTrust,
  MAX_PRODUCT_NAME,
  validateDeployConfig,
  type DeployConfig,
  type DeployIntegrityPolicy,
  type DeploySourceKind,
} from './deployConfig.ts';

export const DEPLOY_TRUST_VALUES = ['org', 'community'] as const;
export type DeployTrustInput = (typeof DEPLOY_TRUST_VALUES)[number];

/** The four deployment shapes the wizard walks — mirrors the design doc's compose story. */
export const DEPLOY_FLAVORS = ['docker-run', 'compose', 'truenas', 'proxy-sso'] as const;
export type DeployFlavor = (typeof DEPLOY_FLAVORS)[number];

export const FLAVOR_LABELS: Record<DeployFlavor, string> = {
  'docker-run': 'Plain docker run: one command, one machine',
  compose: 'Docker Compose: the canonical single-service deploy',
  truenas: 'TrueNAS SCALE: custom app + dataset mount',
  'proxy-sso': 'Behind a proxy + SSO: an OIDC gate in front (Compose)',
};

/** TLS posture: is a reverse proxy terminating TLS in front of the container? */
export type TlsPosture = 'none' | 'proxy';

export interface SourceUrlInput {
  kind: 'url';
  id?: string;
  url: string;
  name?: string;
  trust?: DeployTrustInput;
  note?: string;
  sourceKind?: DeploySourceKind;
  publicKey?: string;
  integrityPolicy?: DeployIntegrityPolicy;
}

export interface SourceFileInput {
  kind: 'file';
  id?: string;
  /** Already-read + JSON.parse'd bundle content (the wizard reads the path). */
  bundle: unknown;
  name?: string;
  trust?: DeployTrustInput;
  note?: string;
}

export type SourceInput = SourceUrlInput | SourceFileInput;

export interface SetupAnswers {
  flavor: DeployFlavor;
  port: number;
  tls: TlsPosture;
  productName?: string;
  accent?: string;
  logoUrl?: string;
  sources: SourceInput[];
  officialSourceEnabled: boolean;
  theme: 'light' | 'dark';
  curatedVocab: boolean;
  /** The image ref used in emitted compose/run artifacts. */
  imageRef: string;
  /**
   * Optional relay add-ons (`relays/` in the repo) — these are SIBLING
   * containers to the app, never a replacement for it. Both default off:
   * the public Trystero trackers and no-TURN are the zero-infra default,
   * and "hopefully never" is a fine answer for most deploys. See the
   * deployment-map guide for when each one earns its place.
   */
  withTracker: boolean;
  withTurn: boolean;
  trackerPort: number;
  turnRealm: string;
  turnUser: string;
  /** Resolved before this module runs (CLI generates one if unset) — kept
   * here rather than generated inside `buildSetup` so the builder stays a
   * pure function of its answers. */
  turnPassword: string;
  turnExternalIp?: string;
  /**
   * The BORING RELAY (`relays/room-relay/`) — an ALTERNATIVE to
   * `withTracker`/`withTurn`, not an addition to them: when chosen, the
   * emitted config's `collab.relayUrl` wins the app's own precedence rule
   * (`p2p/collabTransport.ts`) over any tracker/TURN config, so choosing
   * both is harmless but the tracker/TURN add-ons become inert for this
   * deploy. Still defaults off — the public Trystero signaling defaults
   * remain the zero-infra baseline for most deploys.
   */
  withRoomRelay: boolean;
  roomRelayPort: number;
  /** Optional shared admission secret (never sent raw over the wire — see
   * `relayTransport.ts`'s `deriveAdmissionToken`). Empty string = no
   * admission gate (any client that knows the room id may connect). */
  roomRelayAdmissionSecret: string;
}

/** The image tag the design doc names for the first published channel. */
export const DEFAULT_IMAGE_REF = 'ghcr.io/cybersader/cynario:0.9.0-alpha.1';

export const DEFAULT_ANSWERS: SetupAnswers = {
  flavor: 'compose',
  port: 8080,
  tls: 'none',
  sources: [],
  officialSourceEnabled: false,
  theme: 'dark',
  curatedVocab: true,
  imageRef: DEFAULT_IMAGE_REF,
  withTracker: false,
  withTurn: false,
  trackerPort: 8000,
  turnRealm: 'your-org.example',
  turnUser: 'cynario',
  turnPassword: '',
  withRoomRelay: false,
  roomRelayPort: 8787,
  roomRelayAdmissionSecret: '',
};

// ── field-level pre-checks (reuse the REAL clamp helpers for live feedback) ──

/** Same rule the app enforces on `branding.productName` — reused, not re-derived. */
export function checkProductName(v: string): string | null {
  if (!v.trim()) return null; // empty = "don't set a product name", always fine
  return cleanLabel(v, MAX_PRODUCT_NAME)
    ? null
    : `must be plain text, no <> , under ${MAX_PRODUCT_NAME} chars`;
}

/** Same rule the app enforces on `branding.accent` — an "R G B" token, each 0-255. */
export function checkAccent(v: string): string | null {
  if (!v.trim()) return null;
  return cleanAccent(v)
    ? null
    : 'must look like "R G B" (e.g. "13 150 233"), each 0-255: never raw CSS';
}

/** Same rule the app enforces on `branding.logoUrl` — root-relative or absolute http(s). */
export function checkLogoUrl(v: string): string | null {
  if (!v.trim()) return null;
  return cleanLogoUrl(v)
    ? null
    : 'must be a root-relative path (/brand/logo.svg) or an absolute http(s) URL';
}

/** A TURN realm is shown to clients, not secret — just needs to be non-empty text. */
export function checkTurnRealm(v: string): string | null {
  if (!v.trim()) return 'a realm is required (any label, e.g. your-org.example)';
  if (/[<>"`]/.test(v)) return 'must be plain text, no <> " `';
  return null;
}

/** The static long-term-credential user name coturn will accept. */
export function checkTurnUser(v: string): string | null {
  if (!v.trim()) return 'a username is required';
  if (/[\s:]/.test(v)) return 'must not contain whitespace or ":" (coturn user:pass separator)';
  return null;
}

/** The static long-term-credential password. Weak but non-empty is still rejected — this
 * relay's whole security is this one shared secret. */
export function checkTurnPassword(v: string): string | null {
  if (!v.trim()) return 'a password is required';
  if (v.length < 12) return 'use at least 12 characters. This is the only thing gating your relay';
  if (/[\s:]/.test(v)) return 'must not contain whitespace or ":" (coturn user:pass separator)';
  return null;
}

/** The room-relay's optional admission secret. Empty is always fine (no
 * gate); if set at all, it's the only thing gating the relay's WebSocket
 * upgrade, same "at least 12 chars" bar as the TURN password. */
export function checkRoomRelayAdmissionSecret(v: string): string | null {
  if (!v.trim()) return null; // empty = no admission gate, always fine
  if (v.length < 12) return 'use at least 12 characters. This is the only thing gating your relay';
  return null;
}

/** A pinned source URL must be absolute http(s) — same posture as addSource. */
export function checkSourceUrl(
  v: string,
  sourceKind: DeploySourceKind = 'marketplace'
): string | null {
  if (!v.trim()) return 'a URL is required';
  try {
    const u = new URL(v);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'must be an http(s) URL';
    const hostname = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const loopback = hostname === 'localhost' || hostname === '::1' || hostname.startsWith('127.');
    if (
      sourceKind === 'protected' &&
      (u.username || u.password || u.hash || (u.protocol !== 'https:' && !loopback))
    ) {
      return 'protected sources require HTTPS outside localhost and cannot include credentials';
    }
    return null;
  } catch {
    return 'not a valid URL';
  }
}

export function checkSourcePublicKey(v: string): string | null {
  if (!v.trim()) return null;
  return cleanPublisherKey(v) ? null : 'must be a 64-character hex Ed25519 public key';
}

/** Optional in legacy configs, but recommended for every new managed source. */
export function checkSourceId(v: string): string | null {
  return cleanDeploySourceId(v)
    ? null
    : 'use 1 to 128 lowercase letters, numbers, dots, underscores, or hyphens';
}

// ── raw config assembly ──────────────────────────────────────────────────────

/**
 * The external-facing host placeholder for a flavor when no real address is
 * known yet — mirrors `buildVerifyChecklist`'s own base-URL choice per
 * flavor, so the two never drift on what "your host" means for a given
 * deploy shape. `localhost` is a genuinely correct default for the
 * tracker on `compose`/`docker-run` (a single-machine deploy where the
 * browser and the container share a host) — unlike TURN below, which never
 * works via `localhost` because its whole purpose is cross-network relay.
 */
function deployHostPlaceholder(answers: SetupAnswers): string {
  if (answers.flavor === 'truenas') return 'YOUR-TRUENAS-IP';
  if (answers.flavor === 'proxy-sso') return 'YOUR-DOMAIN';
  return 'localhost';
}

/**
 * The TURN relay's host: the real `turnExternalIp` if the wizard collected
 * one, else a flavor-appropriate placeholder the operator must replace —
 * `YOUR.PUBLIC.IP.ADDRESS` for compose/docker-run matches the exact literal
 * `buildTurnServerConf` already leaves in its own commented-out line, so the
 * two generated files point the same reader at the same fix.
 */
function turnHostPlaceholder(answers: SetupAnswers): string {
  const explicit = answers.turnExternalIp?.trim();
  if (explicit) return explicit;
  if (answers.flavor === 'truenas') return 'YOUR-TRUENAS-IP';
  if (answers.flavor === 'proxy-sso') return 'YOUR-DOMAIN';
  return 'YOUR.PUBLIC.IP.ADDRESS';
}

/**
 * `collab` — wires the emitted config at the SAME `trackerUrls`/`turn`/
 * `relayUrl` shape `deployConfig.ts` validates, so a chosen relay add-on
 * isn't just built and left for the operator to hand-wire themselves.
 * Absent when none of the three add-ons is chosen (all stay opt-in,
 * matching the rest of this module).
 */
function buildCollabConfig(answers: SetupAnswers): Record<string, unknown> | undefined {
  if (!answers.withTracker && !answers.withTurn && !answers.withRoomRelay) return undefined;
  const collab: Record<string, unknown> = {};
  if (answers.withTracker) {
    // `proxy-sso` always assumes a TLS-terminating proxy in front (see
    // buildNextSteps's unconditional `https://YOUR-DOMAIN`), independent of
    // the separate `tls` field other flavors use to opt into a proxy.
    const scheme = answers.tls === 'proxy' || answers.flavor === 'proxy-sso' ? 'wss' : 'ws';
    collab.trackerUrls = [`${scheme}://${deployHostPlaceholder(answers)}:${answers.trackerPort}`];
  }
  if (answers.withTurn) {
    collab.turn = {
      urls: [`turn:${turnHostPlaceholder(answers)}:3478`],
      username: answers.turnUser,
      credential: answers.turnPassword,
    };
  }
  if (answers.withRoomRelay) {
    // Same scheme rule as the tracker above — `relayUrl` is ws/wss only
    // (deployConfig.ts's `cleanRelayUrl`).
    const scheme = answers.tls === 'proxy' || answers.flavor === 'proxy-sso' ? 'wss' : 'ws';
    collab.relayUrl = `${scheme}://${deployHostPlaceholder(answers)}:${answers.roomRelayPort}`;
    if (answers.roomRelayAdmissionSecret.trim()) {
      collab.relayToken = answers.roomRelayAdmissionSecret.trim();
    }
  }
  return collab;
}

function toRawSource(s: SourceInput): Record<string, unknown> {
  const trust = s.trust && cleanTrust(s.trust) ? s.trust : undefined;
  if (s.kind === 'url') {
    return {
      type: 'url',
      ...(s.id ? { id: s.id } : {}),
      url: s.url,
      name: s.name,
      trust,
      note: s.note,
      sourceKind: s.sourceKind ?? 'marketplace',
      publicKey: s.publicKey,
      integrityPolicy: s.integrityPolicy,
    };
  }
  return {
    type: 'file',
    ...(s.id ? { id: s.id } : {}),
    name: s.name,
    trust,
    note: s.note,
    bundle: s.bundle,
  };
}

/** Build the pre-validation candidate config object from wizard answers. */
export function buildRawConfig(answers: SetupAnswers): Record<string, unknown> {
  const raw: Record<string, unknown> = {};

  const branding: Record<string, unknown> = {};
  if (answers.productName?.trim()) branding.productName = answers.productName.trim();
  if (answers.logoUrl?.trim()) branding.logoUrl = answers.logoUrl.trim();
  if (answers.accent?.trim()) branding.accent = answers.accent.trim();
  if (Object.keys(branding).length) raw.branding = branding;

  if (answers.sources.length) raw.sources = answers.sources.map(toRawSource);

  raw.defaults = { officialSourceEnabled: answers.officialSourceEnabled, theme: answers.theme };
  raw.vocabulary = { cynarioCuratedTags: answers.curatedVocab };

  const collab = buildCollabConfig(answers);
  if (collab) raw.collab = collab;

  return raw;
}

/**
 * Convert one VALIDATED source back into the shape the app actually reads off
 * disk. This matters for `type: 'file'`: `validateDeployConfig` resolves the
 * mountable `bundle` (the raw object) into an internal `bundleText` (a
 * stringified cache used by the in-memory pipeline) — writing `bundleText` to
 * `cynario.config.json` would ship a file the real loader can't read back
 * (`cleanSource` only recognizes `bundle`/`bundleUrl`), silently dropping the
 * pinned source on the very deploy this wizard just showed it in. Round-trip
 * back to `bundle` so what's on disk is what a human would have hand-authored.
 */
function toEmittedSource(s: NonNullable<DeployConfig['sources']>[number]): Record<string, unknown> {
  const base: Record<string, unknown> = {
    type: s.type,
    id: s.id,
    name: s.name,
    trust: s.trust,
    note: s.note,
  };
  if (s.type === 'file') {
    let bundle: unknown;
    try {
      bundle = s.bundleText ? JSON.parse(s.bundleText) : undefined;
    } catch {
      bundle = undefined;
    }
    return { ...base, bundle };
  }
  return {
    ...base,
    url: s.url,
    sourceKind: s.sourceKind ?? 'marketplace',
    publicKey: s.publicKey,
    integrityPolicy: s.integrityPolicy,
  };
}

/**
 * The validated config, converted to the exact JSON shape a human mounts —
 * i.e. what `cynario.config.example.json` looks like, not the in-memory
 * `DeployConfig` shape (which caches resolved bundle text for the app's own
 * runtime use, not for writing back to disk).
 */
export function toEmittedConfig(config: DeployConfig): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (config.branding) out.branding = config.branding;
  if (config.sources?.length) out.sources = config.sources.map(toEmittedSource);
  if (config.defaults) out.defaults = config.defaults;
  if (config.vocabulary) out.vocabulary = config.vocabulary;
  // Unlike `sources` (whose file entries get an async bundleText cache),
  // collab has no in-memory-only shape — the validated object IS what a
  // human would mount, so it round-trips with no reshaping.
  if (config.collab) out.collab = config.collab;
  return out;
}

/**
 * Pretty-print the validated config, carrying forward a leading `"//"` comment
 * key — JSON has no comments, so this mirrors `cynario.config.example.json`'s
 * convention of a documentation string as the first (harmless, ignored) key.
 */
export function toConfigJsonText(config: DeployConfig): string {
  const withNote = {
    '//':
      'Cynario deploy config: mount this (as cynario.config.json) read-only at /config.json. ' +
      'Generated by `bun run setup:self-host`. Everything is OPTIONAL; an empty {} is valid and ' +
      'equals the public app. See the self-hosting guides for the full reference.',
    ...toEmittedConfig(config),
  };
  return JSON.stringify(withNote, null, 2) + '\n';
}

// ── round-trip warnings ──────────────────────────────────────────────────────

/**
 * Diff the raw candidate against the validated result and describe anything
 * the real validator dropped. Empty array = the config ships exactly what the
 * wizard showed. Non-empty = fail-closed validation clamped something; the
 * caller should show these before writing the file, not after.
 */
export function diffWarnings(raw: Record<string, unknown>, config: DeployConfig): string[] {
  const warnings: string[] = [];
  const rawBranding = raw.branding as Record<string, unknown> | undefined;

  if (rawBranding?.productName && !config.branding?.productName) {
    warnings.push(
      'Product name was dropped by validation (plain text only, no <>, under 120 chars).'
    );
  }
  if (rawBranding?.logoUrl && !config.branding?.logoUrl) {
    warnings.push(
      'Logo URL was dropped by validation (must be root-relative or an absolute http(s) URL).'
    );
  }
  if (rawBranding?.accent && !config.branding?.accent) {
    warnings.push('Accent was dropped by validation (must be an "R G B" token, each 0-255).');
  }

  const rawSources = Array.isArray(raw.sources) ? (raw.sources as unknown[]) : [];
  const keptSources = config.sources?.length ?? 0;
  if (rawSources.length && keptSources < rawSources.length) {
    const dropped = rawSources.length - keptSources;
    warnings.push(
      `${dropped} of ${rawSources.length} source(s) were dropped by validation (bad URL, missing bundle, etc.).`
    );
  }

  const rawCollab = raw.collab as Record<string, unknown> | undefined;
  if (rawCollab?.trackerUrls && !config.collab?.trackerUrls) {
    warnings.push('Tracker URL was dropped by validation (this would be a bug in the wizard).');
  }
  if (rawCollab?.turn && !config.collab?.turn) {
    warnings.push('TURN config was dropped by validation (this would be a bug in the wizard).');
  }
  if (rawCollab?.relayUrl && !config.collab?.relayUrl) {
    warnings.push('Room-relay URL was dropped by validation (this would be a bug in the wizard).');
  }
  if (rawCollab?.trackerUrls && rawCollab?.relayUrl && config.collab?.relayUrl) {
    warnings.push(
      "Both a signaling tracker and the room relay are configured: the room relay wins for live collaboration on this deploy (see collabTransport.ts's precedence rule); the tracker stays inert unless you remove relayUrl."
    );
  }

  return warnings;
}

// ── compose / run / TrueNAS artifact builders ────────────────────────────────

const CONFIG_MOUNT_TARGET = '/usr/share/nginx/html/config.json';

function composeHeader(): string {
  return [
    '# Cynario: generated by `bun run setup:self-host`.',
    '# With no config mounted this is the public zero-infra app, byte for byte.',
    '# Edit cynario.config.json and re-run `docker compose up -d` to pick up changes',
    '# (served no-store: no rebuild needed).',
  ].join('\n');
}

/** The single-service Compose file for the `docker-run`/`compose` flavors. */
export function buildComposeYaml(answers: SetupAnswers): string {
  return `${composeHeader()}
services:
  cynario:
    image: ${answers.imageRef}
    # Building from a cloned repo instead? Comment out \`image\` above and use:
    # build:
    #   context: .
    #   dockerfile: Dockerfile
    ports:
      - '${answers.port}:80'
    restart: unless-stopped
    volumes:
      - ./cynario.config.json:${CONFIG_MOUNT_TARGET}:ro
    healthcheck:
      test: ['CMD', 'wget', '--no-verbose', '--tries=1', '--spider', 'http://localhost/health']
      interval: 30s
      timeout: 3s
      retries: 3
      start_period: 5s
`;
}

/** The docker-run flavor: an executable one-liner wrapper script. */
export function buildDockerRunScript(answers: SetupAnswers): string {
  return `#!/usr/bin/env bash
# Cynario: generated by \`bun run setup:self-host\`.
# With no config mounted this is the public zero-infra app, byte for byte.
set -euo pipefail

cd "$(dirname "$0")"

docker run -d --name cynario \\
  -p "${answers.port}:80" \\
  -v "$(pwd)/cynario.config.json:${CONFIG_MOUNT_TARGET}:ro" \\
  --restart unless-stopped \\
  ${answers.imageRef}

echo "Cynario is starting at http://localhost:${answers.port}"
`;
}

/** The proxy+SSO flavor: TLS edge → auth proxy → internal-only Cynario. */
export function buildProxyComposeYaml(answers: SetupAnswers): string {
  return `${composeHeader()}
# Cynario has no login of its own: that's deliberate. Caddy terminates public
# TLS, oauth2-proxy performs the OIDC exchange on an internal network, and the
# app is reachable only through those two hops. See the enterprise SSO guide.
services:
  tls-edge:
    image: caddy:2.11.4-alpine
    environment:
      ACME_EMAIL: \${ACME_EMAIL:?set ACME_EMAIL in .env}
      CYNARIO_HOSTNAME: \${CYNARIO_HOSTNAME:?set CYNARIO_HOSTNAME in .env}
    ports:
      - '80:80'
      - '443:443'
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config
    networks:
      - edge
    depends_on:
      - auth-proxy
    restart: unless-stopped

  auth-proxy:
    image: quay.io/oauth2-proxy/oauth2-proxy:v7.15.3
    command:
      - --provider=oidc
      - --oidc-issuer-url=\${OIDC_ISSUER_URL:?set OIDC_ISSUER_URL in .env}
      - --upstream=http://cynario:80/
      - --http-address=0.0.0.0:4180
      - --redirect-url=https://\${CYNARIO_HOSTNAME:?set CYNARIO_HOSTNAME in .env}/oauth2/callback
      - --email-domain=\${OIDC_EMAIL_DOMAIN:-*}
      - --cookie-secure=true
      - --reverse-proxy=true
    environment:
      OAUTH2_PROXY_CLIENT_ID: \${OIDC_CLIENT_ID:?set OIDC_CLIENT_ID in .env}
      OAUTH2_PROXY_CLIENT_SECRET: \${OIDC_CLIENT_SECRET:?set OIDC_CLIENT_SECRET in .env}
      OAUTH2_PROXY_COOKIE_SECRET: \${COOKIE_SECRET:?set COOKIE_SECRET in .env}
    expose:
      - '4180'
    networks:
      - edge
      - app
    depends_on:
      - cynario
    restart: unless-stopped

  cynario:
    image: ${answers.imageRef}
    expose:
      - '80'
    networks:
      - app
    restart: unless-stopped
    volumes:
      - ./cynario.config.json:${CONFIG_MOUNT_TARGET}:ro
    healthcheck:
      test: ['CMD', 'wget', '--no-verbose', '--tries=1', '--spider', 'http://localhost/health']
      interval: 30s
      timeout: 3s
      retries: 3
      start_period: 5s

networks:
  edge:
  app:
    internal: true

volumes:
  caddy_data:
  caddy_config:
`;
}

/** Caddy terminates HTTPS before forwarding to oauth2-proxy over the edge network. */
export function buildProxyCaddyfile(): string {
  return `{
\temail {$ACME_EMAIL}
}

{$CYNARIO_HOSTNAME} {
\tencode zstd gzip
\treverse_proxy auth-proxy:4180
}
`;
}

/** `.env.example` for the proxy-sso flavor — placeholders only, never real secrets. */
export function buildProxyEnvExample(): string {
  return `# Cynario TLS edge + auth proxy: fill these in, then rename to .env
ACME_EMAIL=admin@YOUR-DOMAIN.example
CYNARIO_HOSTNAME=cynario.YOUR-DOMAIN.example
OIDC_ISSUER_URL=https://YOUR-IDP.example/
OIDC_CLIENT_ID=your-client-id
OIDC_CLIENT_SECRET=your-client-secret
COOKIE_SECRET=generate-a-32-byte-random-string
OIDC_EMAIL_DOMAIN=*
`;
}

/** The TrueNAS SCALE flavor: a plain-text values sheet mirroring the custom-app form. */
export function buildTrueNasSheet(answers: SetupAnswers): string {
  const [repo, tag] = answers.imageRef.split(':');
  return `Cynario: TrueNAS SCALE custom app values
Generated by \`bun run setup:self-host\`.

Apps -> Discover Apps -> Custom App
────────────────────────────────────
Application Name        cynario

Image repository         ${repo}
Image tag                ${tag ?? 'latest'}

Port forwarding
  Host port               ${answers.port}
  Container port          80
  Protocol                TCP

Storage -> Add (skip for the plain public app)
  Type                    Host Path
  Host Path               /mnt/<pool>/apps/cynario/config.json   (put cynario.config.json here first)
  Mount Path              ${CONFIG_MOUNT_TARGET}
  Read Only               enabled

After Install goes Running, open http://YOUR-TRUENAS-IP:${answers.port}
`;
}

// ── optional relay add-ons (siblings, never a replacement for the app) ──────

/**
 * Sibling Dockerfile for the signaling-tracker add-on — same content as
 * `relays/signaling-tracker/Dockerfile`, kept as one source of truth in this
 * pure module so the wizard-emitted file and the repo's own tested copy
 * never drift.
 */
export function buildTrackerDockerfile(): string {
  return `# Cynario: optional relay: a self-hostable WebSocket BitTorrent tracker.
# Generated by \`bun run setup:self-host --with-tracker\`.
FROM node:20-alpine
RUN npm install -g bittorrent-tracker@11.2.3

EXPOSE 8000/tcp
EXPOSE 8000/udp

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \\
  CMD wget --no-verbose --tries=1 --spider http://localhost:8000/stats.json || exit 1

ENTRYPOINT ["bittorrent-tracker"]
CMD ["--ws", "--http", "--port", "8000", "--stats"]
`;
}

/** The signaling-tracker's compose file — a sibling service, never a substitute for the app. */
export function buildTrackerComposeYaml(answers: SetupAnswers): string {
  return `# Cynario: optional relay: self-hosted signaling tracker for Trystero's
# default "torrent" P2P strategy. You do NOT need this for P2P sharing to
# work: public trackers are the zero-infra default. Stand this up only if
# you want signaling metadata to stay on infrastructure you control, or the
# public trackers are unreachable on your network. See the self-hosting
# guides ("Signaling tracker") for the full picture + verify steps.
services:
  cynario-tracker:
    build:
      context: .
      dockerfile: Dockerfile.tracker
    ports:
      - '${answers.trackerPort}:8000'
    restart: unless-stopped
    healthcheck:
      test: ['CMD', 'wget', '--no-verbose', '--tries=1', '--spider', 'http://localhost:8000/stats.json']
      interval: 30s
      timeout: 3s
      retries: 3
      start_period: 5s
`;
}

/**
 * The coturn TURN server's compose file — a sibling service for hard-NAT
 * WebRTC. Ports are protocol-standard (3478/5349) and the relay range is
 * fixed to match `turnserver.conf`'s min-port/max-port, so this takes no
 * per-answers variation — no arguments on purpose.
 */
export function buildTurnComposeYaml(): string {
  return `# Cynario: optional relay: self-hosted coturn TURN server for hard-NAT
# WebRTC (symmetric NAT, restrictive corporate firewalls). You do NOT need
# this for Cynario to work day to day: most networks connect directly or
# via STUN. "Hopefully never" is a fine answer. TURN sees connection
# metadata only (timing/volume/IPs): never plaintext; the data channel
# stays end-to-end encrypted regardless of who relays its bytes.
services:
  cynario-turn:
    image: coturn/coturn:4.19.2-r0
    restart: unless-stopped
    volumes:
      - ./turnserver.conf:/etc/coturn/turnserver.conf:ro
    command: ['-c', '/etc/coturn/turnserver.conf']
    ports:
      - '3478:3478/udp'
      - '3478:3478/tcp'
      - '5349:5349/udp'
      - '5349:5349/tcp'
      - '49160-49200:49160-49200/udp'
`;
}

/** The generated `turnserver.conf` — answers are already-validated by the CLI shell. */
export function buildTurnServerConf(answers: SetupAnswers): string {
  const externalIpLine = answers.turnExternalIp
    ? `external-ip=${answers.turnExternalIp}`
    : '# external-ip=YOUR.PUBLIC.IP.ADDRESS   # REQUIRED behind NAT/a cloud LB: set this before relying on it';
  return `# Cynario: coturn config. Generated by \`bun run setup:self-host --with-turn\`.
listening-port=3478
tls-listening-port=5349

min-port=49160
max-port=49200

${externalIpLine}

realm=${answers.turnRealm}
user=${answers.turnUser}:${answers.turnPassword}
lt-cred-mech

# Keep these restrictions: config.json gives every browser the TURN credential.
# The server must refuse internal destinations even for authenticated clients.
# For a required private peer, add only its explicit allowed-peer-ip exception.
no-multicast-peers
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.0.0.0-192.0.0.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=198.18.0.0-198.19.255.255
denied-peer-ip=224.0.0.0-255.255.255.255
denied-peer-ip=::1
denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff

# Cap simultaneous relay allocations across the whole server. Every browser
# shares one TURN account, so a per-user quota would cap the whole site and is
# deliberately not set. Each relayed participant uses about one allocation;
# raise this for larger sessions and keep it below the relay port range.
total-quota=120

no-cli
no-tls
no-dtls

log-file=stdout
`;
}

/**
 * Repo-relative path to the room-relay's ACTUAL server source
 * (`relays/room-relay/server.mjs`). This module deliberately does NOT embed
 * that ~300-line, security-relevant file as a second copy here — unlike the
 * tracker's Dockerfile above (a few lines wrapping a third-party npm
 * package), the room relay IS Cynario's own code, and a hand-duplicated copy
 * would be exactly the kind of silently-drifting second source of truth this
 * project's conventions warn against. Instead, `BuildResult.copyFiles` (see
 * `buildSetup` below) tells the impure CLI shell (which already does file
 * IO) to copy this exact repo file into the output directory — one real
 * file, never re-typed.
 */
export const ROOM_RELAY_SERVER_SOURCE_PATH = 'relays/room-relay/server.mjs';

/**
 * Sibling Dockerfile for the room-relay add-on — same content as
 * `relays/room-relay/Dockerfile`. Safe to keep as a short hand-written
 * mirror (unlike the server source above) because it's a few lines of
 * boilerplate wrapping the copied `server.mjs`, not the security logic
 * itself; `selfHostSetup.test.ts` still diffs this against the repo's own
 * copy so any drift fails loudly rather than silently.
 */
export function buildRoomRelayDockerfile(): string {
  return `# Cynario: the BORING RELAY: a tiny self-hostable WebSocket room relay for
# live collaboration (the Excalidraw model). Generated by
# \`bun run setup:self-host --with-room-relay\`. See server.mjs for the whole
# implementation: one file, no framework, stores nothing on disk, sees
# ciphertext only. Runs under Bun as an explicit non-root user with a
# read-only root filesystem (enforced in docker-compose.room-relay.yml's
# \`read_only: true\`: the process never writes to disk).
FROM oven/bun:1.3.11-alpine

WORKDIR /app
COPY server.mjs ./server.mjs

RUN addgroup -S relay && adduser -S relay -G relay
USER relay

EXPOSE 8787/tcp

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \\
  CMD wget --no-verbose --tries=1 --spider http://localhost:8787/health || exit 1

ENTRYPOINT ["bun", "server.mjs"]
`;
}

/** The room-relay's compose file — a sibling service, an ALTERNATIVE to the
 * tracker/TURN add-ons (see `buildCollabConfig`'s precedence note), never a
 * substitute for the app itself. */
export function buildRoomRelayComposeYaml(answers: SetupAnswers): string {
  const admissionLine = answers.roomRelayAdmissionSecret.trim()
    ? `      ROOM_RELAY_ADMISSION_SECRET: '${answers.roomRelayAdmissionSecret.trim()}'\n`
    : '';
  return `# Cynario: optional relay: the BORING RELAY (a tiny E2E-encrypted
# WebSocket room relay for live collaboration: the Excalidraw model). This
# is an ALTERNATIVE to the signaling-tracker/TURN add-ons, not an addition to
# them: see the self-hosting guides ("How sharing connects") for the full
# picture + verify steps. You do NOT need this for live collaboration to
# work: the public Trystero signaling defaults are the zero-infra baseline.
services:
  cynario-room-relay:
    build:
      context: .
      dockerfile: Dockerfile.room-relay
    ports:
      - '${answers.roomRelayPort}:8787'
    read_only: true
    restart: unless-stopped
    environment:
      PORT: '8787'
${admissionLine}    healthcheck:
      test: ['CMD', 'wget', '--no-verbose', '--tries=1', '--spider', 'http://localhost:8787/health']
      interval: 30s
      timeout: 3s
      retries: 3
      start_period: 5s
`;
}

// ── next steps + verify checklist ────────────────────────────────────────────

export interface VerifyCheck {
  label: string;
  command?: string;
  expect?: string;
}

/** The copy-paste "what to do next" block, per flavor. Plain strings — the CLI colors them. */
export function buildNextSteps(answers: SetupAnswers): string[] {
  const steps: string[] = [];
  if (answers.flavor === 'compose') {
    steps.push('docker compose up -d');
    steps.push('docker compose logs -f   # watch it come up');
  } else if (answers.flavor === 'docker-run') {
    steps.push('chmod +x run-cynario.sh');
    steps.push('./run-cynario.sh');
  } else if (answers.flavor === 'proxy-sso') {
    steps.push('cp .env.example .env   # fill in hostname, ACME email, and IdP values');
    steps.push('docker compose up -d');
    steps.push('open https://YOUR-DOMAIN once DNS points at this host and Caddy obtains TLS');
  } else if (answers.flavor === 'truenas') {
    steps.push('Copy cynario.config.json onto your dataset (see truenas-values.txt)');
    steps.push('Apps -> Discover Apps -> Custom App, using the values in truenas-values.txt');
  }
  if (answers.tls === 'none' && answers.flavor !== 'proxy-sso') {
    steps.push(
      'Plain HTTP intranet? Drop upgrade-insecure-requests/HSTS in nginx-security-headers.conf and rebuild: see the docker guide.'
    );
  }
  if (answers.withTracker) {
    steps.push(
      'docker compose -f docker-compose.tracker.yml up -d --build   # optional: self-hosted signaling tracker'
    );
    steps.push(
      `cynario.config.json already points collab.trackerUrls at it (${deployHostPlaceholder(answers)}:${answers.trackerPort}): replace the host if that placeholder isn't your real address.`
    );
  }
  if (answers.withTurn) {
    steps.push(
      'docker compose -f docker-compose.turn.yml up -d   # optional: self-hosted TURN relay'
    );
    if (!answers.turnExternalIp) {
      steps.push(
        "Set external-ip in turnserver.conf to this host's public address before relying on the TURN relay."
      );
    }
    steps.push(
      `cynario.config.json already points collab.turn at it: update the host in both files together if you change it.`
    );
  }
  if (answers.withRoomRelay) {
    steps.push(
      'docker compose -f docker-compose.room-relay.yml up -d --build   # optional: the boring relay (Excalidraw model)'
    );
    steps.push(
      `cynario.config.json already points collab.relayUrl at it (${deployHostPlaceholder(answers)}:${answers.roomRelayPort}): replace the host if that placeholder isn't your real address.`
    );
    if (answers.withTracker) {
      steps.push(
        'Heads up: the room relay takes precedence over the signaling tracker for live collaboration on this deploy (see the "both configured" warning above): the tracker container is harmless to also run, just unused for this purpose.'
      );
    }
  }
  return steps;
}

/** The final "verify it works" checklist — curl the health/headers, open the URL. */
export function buildVerifyChecklist(answers: SetupAnswers): VerifyCheck[] {
  const base =
    answers.flavor === 'truenas'
      ? 'http://YOUR-TRUENAS-IP'
      : answers.flavor === 'proxy-sso'
        ? 'https://YOUR-DOMAIN'
        : 'http://localhost';
  const port = answers.flavor === 'proxy-sso' ? '' : `:${answers.port}`;
  const url = `${base}${port}`;
  return [
    {
      label: 'The app serves',
      command: `curl -s -o /dev/null -w '%{http_code}\\n' ${url}/`,
      expect: '200',
    },
    {
      label: 'Security headers ship',
      command: `curl -sI ${url}/ | grep -iE 'content-security-policy|strict-transport|x-frame-options'`,
      expect: 'Content-Security-Policy, Strict-Transport-Security, X-Frame-Options: DENY',
    },
    {
      label: 'Your config loaded',
      command: `curl -s ${url}/config.json | head`,
      expect: 'your JSON (a 404 here just means no config is mounted)',
    },
    { label: 'Open it in a browser', command: `${url}/` },
    ...(answers.withTracker
      ? [
          {
            label: 'Signaling tracker accepts announces',
            command: `curl -s http://localhost:${answers.trackerPort}/stats.json`,
            expect:
              'a JSON object with a "torrents" key (0 is fine: it means the tracker is up and empty)',
          },
        ]
      : []),
    ...(answers.withTurn
      ? [
          {
            label: 'TURN relay answers a STUN probe',
            command:
              'docker compose -f docker-compose.turn.yml exec cynario-turn turnutils_stunclient -p 3478 127.0.0.1',
            expect: 'a line reporting a UDP reflexive address',
          },
        ]
      : []),
    ...(answers.withRoomRelay
      ? [
          {
            label: 'The boring relay answers its health check',
            command: `curl -s http://localhost:${answers.roomRelayPort}/health`,
            expect: '{"ok":true,"rooms":0,"connections":0}',
          },
        ]
      : []),
  ];
}

// ── the single entry point the CLI calls ─────────────────────────────────────

export interface BuildResult {
  raw: Record<string, unknown>;
  config: DeployConfig;
  configJson: string;
  warnings: string[];
  /** filename -> text content (relative to the chosen output directory). */
  files: Record<string, string>;
  /** filenames (subset of `files`' keys) that should be written executable. */
  executableFiles: string[];
  /**
   * Output filename -> REPO-RELATIVE source path the impure CLI shell should
   * copy byte-for-byte (this pure module never touches the filesystem). Used
   * for `server.mjs` when `withRoomRelay` is chosen — see
   * `ROOM_RELAY_SERVER_SOURCE_PATH`'s doc comment for why that file is
   * copied rather than re-embedded as a template string.
   */
  copyFiles: Record<string, string>;
  nextSteps: string[];
  verifyChecklist: VerifyCheck[];
}

/**
 * Build every emitted artifact from a completed set of answers. Round-trips
 * the generated config through the REAL `validateDeployConfig` so what ships
 * is guaranteed to be exactly what the app will load — never a divergent
 * wizard-only shape.
 */
export async function buildSetup(answers: SetupAnswers): Promise<BuildResult> {
  const raw = buildRawConfig(answers);
  const config = (await validateDeployConfig(raw)) ?? {};
  const warnings = diffWarnings(raw, config);
  const configJson = toConfigJsonText(config);

  const files: Record<string, string> = { 'cynario.config.json': configJson };
  const executableFiles: string[] = [];

  if (answers.flavor === 'compose') {
    files['docker-compose.yml'] = buildComposeYaml(answers);
  } else if (answers.flavor === 'docker-run') {
    files['run-cynario.sh'] = buildDockerRunScript(answers);
    executableFiles.push('run-cynario.sh');
  } else if (answers.flavor === 'proxy-sso') {
    files['docker-compose.yml'] = buildProxyComposeYaml(answers);
    files['Caddyfile'] = buildProxyCaddyfile();
    files['.env.example'] = buildProxyEnvExample();
  } else if (answers.flavor === 'truenas') {
    files['truenas-values.txt'] = buildTrueNasSheet(answers);
  }

  if (answers.withTracker) {
    files['Dockerfile.tracker'] = buildTrackerDockerfile();
    files['docker-compose.tracker.yml'] = buildTrackerComposeYaml(answers);
  }
  if (answers.withTurn) {
    files['docker-compose.turn.yml'] = buildTurnComposeYaml();
    files['turnserver.conf'] = buildTurnServerConf(answers);
  }

  const copyFiles: Record<string, string> = {};
  if (answers.withRoomRelay) {
    files['Dockerfile.room-relay'] = buildRoomRelayDockerfile();
    files['docker-compose.room-relay.yml'] = buildRoomRelayComposeYaml(answers);
    copyFiles['server.mjs'] = ROOM_RELAY_SERVER_SOURCE_PATH;
  }

  return {
    raw,
    config,
    configJson,
    warnings,
    files,
    executableFiles,
    copyFiles,
    nextSteps: buildNextSteps(answers),
    verifyChecklist: buildVerifyChecklist(answers),
  };
}
