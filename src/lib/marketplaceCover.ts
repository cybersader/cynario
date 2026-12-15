import {
  COVER_IMAGE_MIME_TYPES,
  inspectCoverImage,
  type CoverImageMimeType,
  type OwnedCoverObjectUrl,
} from '@/lib/assets/cover';
import { hashBlob } from '@/lib/assets/assetRef';
import { readBoundedBinaryResponse } from '@/lib/http/readBoundedBinaryResponse';
import type { CoverFocalPoint } from '@/types/scenario';

export interface MarketplaceCover {
  /** Absolute public asset URL, bound to the Marketplace index origin. */
  url: string;
  /** Lowercase SHA-256 of the exact cover bytes. */
  sha256: string;
  /** Passive raster MIME verified against both the response and file magic. */
  mimeType: CoverImageMimeType;
  /** Optional normalized crop focus. */
  focalPoint?: CoverFocalPoint;
}

export const MARKETPLACE_COVER_MAX_BYTES = 20 * 1024 * 1024;
export const MARKETPLACE_COVER_TIMEOUT_MS = 10_000;

const SHA256_RE = /^[0-9a-f]{64}$/;

function parseHttpUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password || url.hash) return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * Strictly project untrusted index metadata into the public cover contract.
 * Without a source index URL there is no origin to bind the asset to, so the
 * projection is omitted rather than accepting an arbitrary third-party URL.
 */
export function sanitizeMarketplaceCover(
  value: unknown,
  sourceIndexUrl?: string
): MarketplaceCover | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const sourceUrl = parseHttpUrl(sourceIndexUrl);
  const record = value as Record<string, unknown>;
  const coverUrl = parseHttpUrl(record.url);
  if (!sourceUrl || !coverUrl || sourceUrl.origin !== coverUrl.origin) return undefined;
  if (typeof record.sha256 !== 'string' || !SHA256_RE.test(record.sha256)) return undefined;
  if (
    typeof record.mimeType !== 'string' ||
    !COVER_IMAGE_MIME_TYPES.includes(record.mimeType as CoverImageMimeType)
  ) {
    return undefined;
  }

  let focalPoint: CoverFocalPoint | undefined;
  if (record.focalPoint !== undefined) {
    if (
      !record.focalPoint ||
      typeof record.focalPoint !== 'object' ||
      Array.isArray(record.focalPoint)
    ) {
      return undefined;
    }
    const point = record.focalPoint as Record<string, unknown>;
    if (
      Object.keys(point).some((key) => key !== 'x' && key !== 'y') ||
      typeof point.x !== 'number' ||
      !Number.isFinite(point.x) ||
      point.x < 0 ||
      point.x > 1 ||
      typeof point.y !== 'number' ||
      !Number.isFinite(point.y) ||
      point.y < 0 ||
      point.y > 1
    ) {
      return undefined;
    }
    focalPoint = { x: point.x, y: point.y };
  }
  return {
    url: coverUrl.href,
    sha256: record.sha256,
    mimeType: record.mimeType as CoverImageMimeType,
    ...(focalPoint ? { focalPoint } : {}),
  };
}

export interface MarketplaceCoverLoadOptions {
  fetchFn?: typeof fetch;
  maxBytes?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/**
 * Fetch and verify a public Marketplace cover before creating an owned Blob URL.
 * The public URL is never handed to an image element directly.
 */
export async function loadMarketplaceCover(
  value: unknown,
  source: { url?: string } | null | undefined,
  options: MarketplaceCoverLoadOptions = {}
): Promise<OwnedCoverObjectUrl | null> {
  const cover = sanitizeMarketplaceCover(value, source?.url);
  if (!cover) return null;

  const blob = await fetchVerifiedBlob(cover, options);
  return blob && !options.signal?.aborted ? ownCoverUrl(blob) : null;
}

function ownCoverUrl(blob: Blob): OwnedCoverObjectUrl | null {
  if (typeof URL.createObjectURL !== 'function') return null;
  try {
    const url = URL.createObjectURL(blob);
    let revoked = false;
    return {
      url,
      type: blob.type as CoverImageMimeType,
      revoke() {
        if (!revoked) {
          revoked = true;
          try {
            URL.revokeObjectURL(url);
          } catch {
            // Best-effort cleanup after the consuming image is gone.
          }
        }
      },
    };
  } catch {
    return null;
  }
}

/** Per-Discover memory, never persisted. Each mounted image still owns its own URL. */
export class MarketplaceShelfCovers {
  #verified = new Map<string, Blob>();
  #bytes = 0;

  async load(
    value: unknown,
    sourceId: string,
    indexUrl: string,
    cacheOnly: boolean,
    signal: AbortSignal
  ): Promise<OwnedCoverObjectUrl | null> {
    const cover = sanitizeMarketplaceCover(value, indexUrl);
    if (!cover || signal.aborted) return null;
    const key = JSON.stringify([sourceId, indexUrl, cover.url, cover.sha256, cover.mimeType]);
    const cached = this.#verified.get(key);
    if (cached) {
      this.#verified.delete(key);
      this.#verified.set(key, cached);
      return ownCoverUrl(cached);
    }
    if (cacheOnly) return null;
    const blob = await fetchVerifiedBlob(cover, { signal });
    if (!blob || signal.aborted) return null;
    if (!this.#verified.has(key)) {
      this.#verified.set(key, blob);
      this.#bytes += blob.size;
      // Retain at most two maximum-sized images or 64 smaller covers.
      while (this.#bytes > 2 * MARKETPLACE_COVER_MAX_BYTES || this.#verified.size > 64) {
        const oldest = this.#verified.entries().next().value!;
        this.#verified.delete(oldest[0]);
        this.#bytes -= oldest[1].size;
      }
    }
    return ownCoverUrl(blob);
  }
}

async function fetchVerifiedBlob(
  cover: MarketplaceCover,
  options: MarketplaceCoverLoadOptions
): Promise<Blob | null> {
  const fetchFn = options.fetchFn ?? fetch;
  const maxBytes = options.maxBytes ?? MARKETPLACE_COVER_MAX_BYTES;
  const timeoutMs = options.timeoutMs ?? MARKETPLACE_COVER_TIMEOUT_MS;
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) return null;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) return null;

  const controller = new AbortController();
  const abortFromParent = () => controller.abort(options.signal?.reason);
  if (options.signal?.aborted) abortFromParent();
  else options.signal?.addEventListener('abort', abortFromParent, { once: true });
  const timeout = setTimeout(
    () => controller.abort(new Error('Marketplace cover timed out.')),
    timeoutMs
  );

  try {
    const response = await fetchFn(cover.url, {
      method: 'GET',
      headers: { accept: cover.mimeType },
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'manual',
      signal: controller.signal,
    });
    if (!response.ok || response.redirected || response.type === 'opaqueredirect') return null;
    if (response.url) {
      const responseUrl = parseHttpUrl(response.url);
      const requestedUrl = parseHttpUrl(cover.url);
      if (!responseUrl || !requestedUrl || responseUrl.origin !== requestedUrl.origin) return null;
    }

    const responseType = (response.headers.get('content-type') ?? '')
      .split(';', 1)[0]
      .trim()
      .toLowerCase();
    if (responseType !== cover.mimeType) return null;

    const bytes = await readBoundedBinaryResponse(response, { maxBytes });
    if (controller.signal.aborted) return null;
    const blob = new Blob([bytes.slice()], { type: cover.mimeType });
    const inspected = await inspectCoverImage(blob);
    if (!inspected.ok || inspected.value.type !== cover.mimeType) return null;
    if ((await hashBlob(blob, controller.signal)) !== cover.sha256) return null;
    if (controller.signal.aborted) return null;
    return blob;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', abortFromParent);
  }
}
