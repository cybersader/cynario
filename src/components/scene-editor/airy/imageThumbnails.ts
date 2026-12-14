/**
 * Thumbnail resolution for the source editor's inline images (WYSIWYM slice 2b).
 *
 * The editor renders a small preview beside `![alt](src)`. Getting the bytes for
 * that preview is asynchronous and security-sensitive, so the async part lives
 * here — out of the synchronous CodeMirror decoration builder, which can only
 * read an already-resolved cache.
 *
 * Two sources, two very different postures:
 *
 *   • LOCAL `asset:sha256-…` — fetched from IndexedDB and passed through
 *     `resolvePassiveRaster`, the same passive-raster trust boundary the Player
 *     uses: sniffed MIME, size and dimension caps, decode check, and an OWNED
 *     object URL that must be revoked. Imported Scenarios carry other people's
 *     images, so the editor gets no cheaper path to them than the Player has.
 *
 *   • REMOTE `https://…` — never fetched on sight. Rendering a remote `<img>`
 *     IS the request, so an imported Scenario could ping a third-party server
 *     just by being opened, handing over the reader's IP. That is the exact
 *     "img-exfil posture" the remote-VIDEO gate already exists for, so images
 *     reuse its session-scoped, fail-closed (scenario, host) consent memory
 *     rather than inventing a second rule. Owner decision 2026-08-16: show
 *     thumbnails, but a web image has to ask first.
 *
 * The cache is per-editor-instance. It never resolves the same ref twice, and it
 * revokes every object URL it owns on dispose.
 */
import { resolvePassiveRaster } from '@/lib/assets/passiveRaster';
import { isAssetRef } from '@/lib/assets/assetRef';
import { recallConsent, rememberConsent } from '@/lib/video/consentMemory';

/** What the synchronous decoration builder is allowed to know about a source. */
export type ThumbnailState =
  /** Resolved and safe to show. */
  | { kind: 'ready'; url: string; width: number; height: number }
  /** Resolution is in flight; the view rebuilds when it lands. */
  | { kind: 'pending' }
  /** A remote host the reader has not approved this session. Nothing fetched. */
  | { kind: 'needs-consent'; host: string }
  /** Missing asset, failed trust check, or an unusable source. */
  | { kind: 'unavailable' }
  /** Not a source this layer previews at all (e.g. a bare relative path). */
  | { kind: 'skip' };

/** `https:`/`http:` only — anything else is not a remote fetch we can gate. */
export function remoteHostOf(src: string): string | null {
  try {
    const url = new URL(src);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.hostname || null;
  } catch {
    return null;
  }
}

export interface ThumbnailCacheOptions {
  /** Scope key for remembered consent; without it a remote image never loads. */
  scenarioId: string | null;
  /** Called when a resolution lands so the view can rebuild. */
  onResolved: () => void;
  /** Seam for tests — defaults to the real passive-raster resolver. */
  resolveAsset?: typeof resolvePassiveRaster;
}

interface OwnedEntry {
  state: ThumbnailState;
  revoke?: () => void;
}

export class ThumbnailCache {
  #entries = new Map<string, OwnedEntry>();
  #disposed = false;

  constructor(private readonly opts: ThumbnailCacheOptions) {}

  /**
   * The state the decoration builder should render for `src`.
   *
   * Synchronous by contract. An unseen local ref starts resolving in the
   * background and reports `pending`; the view is told to rebuild when it
   * finishes. A remote ref reports `needs-consent` until the reader approves
   * that host — and crucially, nothing is requested in the meantime.
   */
  get(src: string): ThumbnailState {
    if (this.#disposed) return { kind: 'skip' };

    const cached = this.#entries.get(src);
    if (cached) return cached.state;

    if (isAssetRef(src)) {
      this.#entries.set(src, { state: { kind: 'pending' } });
      void this.#resolveLocal(src);
      return { kind: 'pending' };
    }

    const host = remoteHostOf(src);
    if (host) {
      const state: ThumbnailState =
        this.opts.scenarioId && recallConsent(this.opts.scenarioId, host)
          ? { kind: 'ready', url: src, width: 0, height: 0 }
          : { kind: 'needs-consent', host };
      this.#entries.set(src, { state });
      return state;
    }

    // A relative path or an unknown scheme: not something this layer resolves.
    this.#entries.set(src, { state: { kind: 'skip' } });
    return { kind: 'skip' };
  }

  /**
   * Approve a remote host for the rest of the session and let its images load.
   * Mirrors the video gate exactly, including the session-only scope.
   */
  approveHost(host: string): void {
    if (!this.opts.scenarioId || !host) return;
    rememberConsent(this.opts.scenarioId, host);
    // Any source waiting on this host can now resolve to its URL.
    for (const [src, entry] of this.#entries) {
      if (entry.state.kind === 'needs-consent' && entry.state.host === host) {
        this.#entries.set(src, {
          state: { kind: 'ready', url: src, width: 0, height: 0 },
        });
      }
    }
    this.opts.onResolved();
  }

  async #resolveLocal(src: string): Promise<void> {
    const resolver = this.opts.resolveAsset ?? resolvePassiveRaster;
    let owned: Awaited<ReturnType<typeof resolvePassiveRaster>> = null;
    try {
      owned = await resolver(src);
    } catch {
      owned = null;
    }

    // Disposed mid-flight: own nothing, leak nothing.
    if (this.#disposed) {
      owned?.revoke();
      return;
    }

    this.#entries.set(
      src,
      owned
        ? {
            state: { kind: 'ready', url: owned.url, width: owned.width, height: owned.height },
            revoke: owned.revoke,
          }
        : { state: { kind: 'unavailable' } }
    );
    this.opts.onResolved();
  }

  /** Revoke every object URL this cache created. Safe to call twice. */
  dispose(): void {
    this.#disposed = true;
    for (const entry of this.#entries.values()) entry.revoke?.();
    this.#entries.clear();
  }
}
