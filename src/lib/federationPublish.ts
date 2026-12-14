/**
 * Federated source PUBLISHING — the pure core behind `bun run federation:publish`.
 *
 * The owner's ask: make org federation "work really well and simple." The
 * primitive already exists (a source is just a static index + content files a
 * client fetches — see marketplace.ts's header comment) and the SIGN half
 * already ships (`makePublishArtifact`, used today by the single-scenario
 * PublishWizard). What's missing is the batch step: turn a directory of
 * scenarios into a COMPLETE, host-anywhere source directory in one command.
 *
 * This module does the format work only — no filesystem, no network, no
 * process/CLI concerns (those live in `scripts/federation-publish.mjs`, which
 * reads a directory, calls this, and writes the result to disk). That split
 * is what makes it unit-testable: `federationPublish.test.ts` builds a source
 * in memory, serves it through a mocked `fetch`, and round-trips it through
 * the REAL, unmodified client verify path (`fetchIndex` / `resolveContent`)
 * — the exact code a live client runs, never a re-implementation of it.
 *
 * OUTPUT SHAPE (what a static host serves):
 *   index.json          — { cynario, source: {name,trust,note}, entries: [...] }
 *   content/<id>.json    — one canonical-bytes file per scenario (the exact
 *                          bytes `entry.hash`/`entry.sig` are computed over)
 *
 * `entry.contentUrl` is always written ABSOLUTE (`${baseUrl}/content/<id>.json`)
 * — `resolveContent()` fetches `entry.contentUrl` AS-IS with no resolution
 * against the index's own URL, so a relative path would resolve against the
 * CONSUMING app's origin instead of the publisher's host and silently 404.
 * `baseUrl` is therefore a required, validated (absolute http/https) argument.
 *
 * Trust: an emitted source can only declare `community` or `org` — the same
 * posture as `parseSourceFile`/`sourceBundle.ts`; `official` is reserved for
 * content that ships with the app and is never honored from a published file.
 *
 * Size caps mirror the client's own (marketplace.ts's `MAX_REMOTE_RESPONSE_CHARS`
 * / `MAX_BUNDLE_ENTRIES`) so a publisher finds out BEFORE hosting that a file
 * or the whole index would be refused by a real client, not after.
 */

import {
  canonicalScenarioBytes,
  deriveFields,
  makePublishArtifact,
  sha256Hex,
  type MarketplaceEntry,
  type Trust,
} from './marketplace';
import { validateScenario } from './validateScenario';
import { prepareScenarioForEmission } from './storage';
import { validatePublisherIdentity, type Identity } from './identity';
import type { Scenario } from '@/types/scenario';
import { summarizeSceneModes } from './sceneModeSummary';
import {
  inspectCoverImage,
  normalizeCoverFocalPoint,
  type CoverImageMimeType,
} from './assets/cover';
import { hashBlob, parseAssetRef } from './assets/assetRef';
import { MARKETPLACE_COVER_MAX_BYTES } from './marketplaceCover';
import { parseOptionalPublisherSourceIdentity } from './sourceIdentity';
import {
  parseOptionalSourceLifecyclePublication,
  signSourceLifecycleStatement,
  type SourceLifecyclePublication,
  type SourceLifecycleStatement,
} from './sourceLifecycle';

// ── size caps (mirror the client's own refusal thresholds) ──────────────────

/** Mirrors marketplace's `MAX_REMOTE_RESPONSE_CHARS` — a client refuses an index past this. */
export const FEDERATION_MAX_INDEX_CHARS = 5_000_000;
/** Mirrors marketplace's `MAX_REMOTE_RESPONSE_CHARS` applied per content-file fetch. */
export const FEDERATION_MAX_ENTRY_CHARS = 5_000_000;
/** Above this a single content file is still published, but flagged as a warning. */
export const FEDERATION_WARN_ENTRY_CHARS = 1_500_000;
/** Mirrors marketplace's `MAX_BUNDLE_ENTRIES` — a client-side index-size posture. */
export const FEDERATION_MAX_ENTRIES = 2000;

const COVER_FILE_EXTENSION: Record<CoverImageMimeType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/avif': 'avif',
};

export function publishedCoverAssetPath(hash: string, mimeType: CoverImageMimeType): string {
  return `assets/${hash}.${COVER_FILE_EXTENSION[mimeType]}`;
}

// ── types ────────────────────────────────────────────────────────────────────

export interface PublishSourceMeta {
  /** Becomes the source's display name (and the on-disk `source.name`). */
  name: string;
  /** community (default) or org. `official` is never accepted here. */
  trust?: Trust;
  note?: string;
  /** Optional opaque publisher recognition label; valid only with revision. */
  sourceId?: string;
  /** Optional opaque publisher revision label; valid only with sourceId. */
  revision?: string;
  /** Optional signed source-level lifecycle declaration; requires identity + sourceId/revision. */
  lifecycle?: SourceLifecyclePublication;
}

export interface PublishOptions {
  /** Sign + hash every entry with this identity. Omit/null to publish unsigned. */
  identity?: Identity | null;
  /** Directory name content files are written under. Default 'content'. */
  contentDir?: string;
  /** Resolve Scenario-owned cover bytes by their content-addressed hash. */
  resolveAsset?: (hash: string) => Promise<Blob | null>;
}

export interface PublishedFile {
  /** Path relative to the source directory root (e.g. 'index.json', 'content/x.json'). */
  path: string;
  content: string | Uint8Array;
}

export interface SkippedScenario {
  id?: string;
  title?: string;
  reason: string;
}

export interface PublishIndex {
  cynario: 'marketplace-index/1';
  source: {
    name: string;
    trust: Trust;
    note?: string;
    sourceId?: string;
    revision?: string;
    lifecycle?: SourceLifecycleStatement;
  };
  entries: MarketplaceEntry[];
}

export interface PublishResult {
  /** Every file to write, index.json first. */
  files: PublishedFile[];
  index: PublishIndex;
  /** The signer's public key, when `opts.identity` was supplied. */
  publicKey?: string;
  signed: boolean;
  /** Non-fatal: large files, truncated entry counts, an oversized index. */
  warnings: string[];
  /** Scenarios that failed validation or exceeded the per-file cap — never fatal to the batch. */
  skipped: SkippedScenario[];
}

// ── file-text parsing (the CLI's disk-read result flows through this) ──────

export type ParsedScenarioFile = { ok: true; scenario: Scenario } | { ok: false; reason: string };

/**
 * Parse one file's TEXT into a Scenario. Accepts a wrapped `.cynario` export
 * (`{ cynario, exported, scenario }`, from `exportScenario()`) or a bare
 * scenario object — the same two shapes `inspectImport` accepts. Unlike
 * `inspectImport`, this does NOT mint a new id/timestamps or run the full
 * untrusted-import sanitization pass: these are the PUBLISHER's own files
 * (trusted input, not a stranger's upload), and a stable id matters for
 * federation (re-publishing the same scenario should keep the same entry id).
 * It still runs `validateScenario` — the same structural/size/allow-list gate
 * — so a malformed file is reported, never silently published.
 */
export function parseScenarioFileText(text: string): ParsedScenarioFile {
  if (typeof text !== 'string' || !text.trim()) {
    return { ok: false, reason: 'file is empty' };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'not valid JSON' };
  }
  const obj = json as Record<string, unknown>;
  const raw = (obj?.scenario as Scenario) ?? (obj as unknown as Scenario);
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) {
    return { ok: false, reason: 'missing the basic scenario structure (nodes and edges)' };
  }
  const valid = validateScenario(raw);
  if (!valid.ok) {
    return { ok: false, reason: valid.errors[0] ?? 'failed scenario validation' };
  }
  try {
    return { ok: true, scenario: prepareScenarioForEmission(raw) };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : 'failed Scenario migration',
    };
  }
}

// ── the publisher ────────────────────────────────────────────────────────────

function unsafePathSegmentReason(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return 'must be a non-empty string';
  if (value === '.' || value === '..') return 'must not be a dot or dot-dot segment';
  if (value.includes('/') || value.includes('\\')) return 'must be a single path segment';
  if (/^[a-zA-Z]:/.test(value)) return 'must not use a Windows drive prefix';
  if ([...value].some((char) => char.charCodeAt(0) <= 31 || char.charCodeAt(0) === 127)) {
    return 'must not contain control characters';
  }
  return null;
}

function requireSafePathSegment(value: unknown, label: string): string {
  const reason = unsafePathSegmentReason(value);
  if (reason) throw new Error(`${label} ${reason} (got: ${JSON.stringify(value)})`);
  return value as string;
}

function normalizeBaseUrl(raw: string): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error(
      `baseUrl must be an absolute http(s) URL where this directory will be hosted (got: ${JSON.stringify(raw)})`
    );
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`baseUrl must be http(s): got protocol "${url.protocol}"`);
  }
  return trimmed;
}

/**
 * Build a complete, hostable source directory from a list of scenarios.
 *
 * `baseUrl` is where the OUTPUT DIRECTORY itself will be served from (e.g.
 * `https://acme.example/cynario-source` if you'll host `index.json` at
 * `https://acme.example/cynario-source/index.json`) — required so every
 * entry's `contentUrl` is a real, fetchable absolute URL (see the module
 * header). Throws only on malformed publisher options (`baseUrl` or
 * `contentDir`, which are publisher-facing usage errors the CLI reports and
 * exits on); per-scenario problems are collected in `skipped`/`warnings`
 * instead — one bad file never aborts the batch.
 */
export async function publishSource(
  scenarios: Scenario[],
  meta: PublishSourceMeta,
  baseUrl: string,
  opts: PublishOptions = {}
): Promise<PublishResult> {
  const publisherIdentity = parseOptionalPublisherSourceIdentity(
    meta.sourceId,
    meta.revision,
    Object.prototype.hasOwnProperty.call(meta, 'sourceId'),
    Object.prototype.hasOwnProperty.call(meta, 'revision')
  );
  if (!publisherIdentity.ok) {
    if (publisherIdentity.reason === 'incomplete') {
      throw new Error('sourceId and revision must be supplied together.');
    }
    if (publisherIdentity.reason === 'invalid-source-id') {
      throw new Error(
        'sourceId must be a non-empty, control-free string of at most 256 characters.'
      );
    }
    throw new Error('revision must be a non-empty, control-free string of at most 256 characters.');
  }

  const identity = opts.identity ?? null;
  if (identity && !globalThis.crypto?.subtle)
    throw new Error('Signing requires a secure environment (HTTPS or localhost) with Web Crypto.');
  if (identity) await validatePublisherIdentity(identity);
  const lifecyclePublication = parseOptionalSourceLifecyclePublication(
    meta.lifecycle,
    Object.prototype.hasOwnProperty.call(meta, 'lifecycle')
  );
  if (!lifecyclePublication.ok) {
    throw new Error(`Invalid source lifecycle publication: ${lifecyclePublication.reason}.`);
  }
  let lifecycle: SourceLifecycleStatement | undefined;
  if (lifecyclePublication.publication) {
    if (!identity)
      throw new Error('A publisher signing identity is required for lifecycle publication.');
    if (!publisherIdentity.identity) {
      throw new Error('sourceId and revision are required for lifecycle publication.');
    }
    lifecycle = await signSourceLifecycleStatement({
      sourceId: publisherIdentity.identity.sourceId,
      revision: publisherIdentity.identity.revision,
      publication: lifecyclePublication.publication,
      identity,
    });
  }

  const base = normalizeBaseUrl(baseUrl);
  const contentDir = requireSafePathSegment(opts.contentDir ?? 'content', 'contentDir');
  const trust: Trust = meta.trust === 'org' ? 'org' : 'community';

  const warnings: string[] = [];
  const skipped: SkippedScenario[] = [];
  const entries: MarketplaceEntry[] = [];
  const files: PublishedFile[] = [];
  const coverAssets = new Map<
    string,
    { mimeType: CoverImageMimeType; bytes: Uint8Array; path: string } | null
  >();

  let list = scenarios;
  if (list.length > FEDERATION_MAX_ENTRIES) {
    warnings.push(
      `${list.length} scenarios exceed the index cap of ${FEDERATION_MAX_ENTRIES}. Only the first ${FEDERATION_MAX_ENTRIES} were published.`
    );
    list = list.slice(0, FEDERATION_MAX_ENTRIES);
  }

  for (const candidate of list) {
    let scenario: Scenario;
    try {
      scenario = prepareScenarioForEmission(candidate);
    } catch (error) {
      skipped.push({
        id: typeof candidate?.id === 'string' ? candidate.id : undefined,
        title: candidate?.meta?.title,
        reason: error instanceof Error ? error.message : 'failed Scenario migration',
      });
      continue;
    }
    // validateScenario checks structure/size/allow-list, but doesn't require
    // `meta` (it isn't part of the runtime's security surface) — a usable
    // index entry needs at least a title, so guard here rather than crash.
    if (!scenario?.id || typeof scenario.meta?.title !== 'string' || !scenario.meta.title.trim()) {
      skipped.push({
        id: typeof scenario?.id === 'string' ? scenario.id : undefined,
        title: scenario?.meta?.title,
        reason: 'scenario is missing an id or a meta.title, needed for the index entry',
      });
      continue;
    }
    const unsafeIdReason = unsafePathSegmentReason(scenario.id);
    if (unsafeIdReason) {
      skipped.push({
        id: scenario.id,
        title: scenario.meta.title,
        reason: `scenario id ${unsafeIdReason}`,
      });
      continue;
    }

    let content: string;
    let hash: string | undefined;
    let sig: string | undefined;
    let publicKey: string | undefined;
    if (identity) {
      const art = await makePublishArtifact(scenario, identity);
      content = art.content;
      hash = art.hash;
      sig = art.sig;
      publicKey = art.publicKey;
    } else {
      content = canonicalScenarioBytes(scenario);
      hash = (await sha256Hex(content)) || undefined;
      if (!hash)
        warnings.push(
          `"${scenario.meta.title}" published without a fingerprint: hashing requires a secure environment (HTTPS or localhost) with Web Crypto.`
        );
    }

    if (content.length > FEDERATION_MAX_ENTRY_CHARS) {
      skipped.push({
        id: scenario.id,
        title: scenario.meta?.title,
        reason: `content exceeds the ${FEDERATION_MAX_ENTRY_CHARS}-char per-file cap a real client would refuse on fetch`,
      });
      continue;
    }
    if (content.length > FEDERATION_WARN_ENTRY_CHARS) {
      warnings.push(
        `"${scenario.meta?.title ?? scenario.id}" is a large content file (${content.length} chars): under the cap, but worth trimming.`
      );
    }

    const derived = deriveFields(scenario);
    const relPath = `${contentDir}/${scenario.id}.json`;

    let cover: MarketplaceEntry['cover'];
    if (scenario.meta.cover) {
      const parsedCoverRef = parseAssetRef(scenario.meta.cover.image);
      const coverHash = parsedCoverRef?.hash;
      let resolvedCover = coverHash ? (coverAssets.get(coverHash) ?? null) : null;
      if (coverHash && !coverAssets.has(coverHash)) {
        resolvedCover = null;
        if (opts.resolveAsset) {
          try {
            const blob = await opts.resolveAsset(coverHash);
            if (blob && blob.size <= MARKETPLACE_COVER_MAX_BYTES) {
              const inspected = await inspectCoverImage(blob);
              const actualHash = inspected.ok ? await hashBlob(blob) : '';
              if (inspected.ok && actualHash === coverHash) {
                const path = publishedCoverAssetPath(coverHash, inspected.value.type);
                resolvedCover = {
                  mimeType: inspected.value.type,
                  bytes: new Uint8Array(await blob.arrayBuffer()),
                  path,
                };
                files.push({ path, content: resolvedCover.bytes });
              }
            }
          } catch {
            resolvedCover = null;
          }
        }
        coverAssets.set(coverHash, resolvedCover);
      }

      if (coverHash && resolvedCover) {
        cover = {
          url: `${base}/${resolvedCover.path}`,
          sha256: coverHash,
          mimeType: resolvedCover.mimeType,
          ...(scenario.meta.cover.focalPoint
            ? { focalPoint: normalizeCoverFocalPoint(scenario.meta.cover.focalPoint) }
            : {}),
        };
      } else {
        warnings.push(
          `"${scenario.meta.title}" cover bytes were missing or invalid: published with the generated fallback.`
        );
      }
    }

    entries.push({
      id: scenario.id,
      title: scenario.meta.title,
      description: scenario.meta.description || undefined,
      tags: scenario.meta.tags ?? [],
      author: scenario.meta.author || undefined,
      source: '', // stamped by the recipient's addSource, same as every other source shape
      contentUrl: `${base}/${relPath}`,
      ...(hash ? { hash } : {}),
      sig,
      publicKey,
      estimatedMinutes: derived.estimatedMinutes,
      sceneModes: summarizeSceneModes(scenario),
      cover,
      thumbnail: { kind: 'auto' },
    });
    files.push({ path: relPath, content });
  }

  const index: PublishIndex = {
    cynario: 'marketplace-index/1',
    source: {
      name: meta.name,
      trust,
      note: meta.note,
      ...(publisherIdentity.identity
        ? {
            sourceId: publisherIdentity.identity.sourceId,
            revision: publisherIdentity.identity.revision,
          }
        : {}),
      ...(lifecycle ? { lifecycle } : {}),
    },
    entries,
  };
  const indexText = JSON.stringify(index, null, 2);
  if (indexText.length > FEDERATION_MAX_INDEX_CHARS) {
    warnings.push(
      `index.json is ${indexText.length} chars, over the ${FEDERATION_MAX_INDEX_CHARS}-char cap a real client refuses on fetch: publish fewer/smaller scenarios per source.`
    );
  }
  files.unshift({ path: 'index.json', content: indexText });

  return { files, index, publicKey: identity?.publicKey, signed: !!identity, warnings, skipped };
}
