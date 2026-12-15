/**
 * Async resolution seam for a video source (video-upload v2).
 *
 * `coerceVideoSrc` (./videoScene) validates a src into one of three canonical
 * shapes; this module turns that validated shape into something a `<video>`
 * element can actually play:
 *   - `asset:sha256-…` → a fresh object URL over the LOCAL blob in IndexedDB, or
 *     `null` when the blob is absent on THIS device (an imported scenario that
 *     arrived without its bytes → the caller degrades to a poster/button and the
 *     region choices fall back to ordinary buttons — see regionRendersAsHotspot).
 *   - `https://` / root-relative → the URL passes straight through (`local:
 *     false`); the actual network fetch happens only when the element's `src` is
 *     set, which the player CONSENT-GATES.
 *
 * `local: true` marks a source that plays entirely from on-device bytes — NO
 * remote fetch happens, so the caller needs NO consent gate for it.
 *
 * REVOKE CONTRACT (mirrors assetStore.assetObjectUrl): when `revoke` is present
 * the caller OWNS the returned object URL and MUST call `revoke()` when the
 * media element is torn down (scene change / unmount / src change). This module
 * never revokes on the caller's behalf. Passthrough (remote) results carry no
 * `revoke` — nothing to release.
 *
 * Pure remote passthrough is synchronous in spirit but the signature is async so
 * the asset path (an IndexedDB read + integrity verify) shares one seam.
 */
import { parseAssetRef } from '@/lib/assets/assetRef';
import { assetObjectUrl } from '@/lib/assets/assetStore';
import type { AssetResolver } from '@/lib/learning/assetResolver';
import { parseYouTubeUrl, youTubeEmbedUrl } from './videoScene';

/**
 * The player surface a resolved source drives:
 *   - `file`    — a `<video>` element (asset object URL or a raw https/relative URL);
 *   - `youtube` — a YouTube IFrame-API embed (the overlay/poller surface). `videoId`
 *     is the sniffed 11-char id; `playableUrl` is the nocookie embed URL.
 * Additive: existing `file` callers keep their `{ playableUrl, local, revoke? }`
 * shape unchanged aside from the discriminant.
 */
export type VideoKind = 'file' | 'youtube';

export interface ResolvedVideoSrc {
  /** Which player surface this source drives. */
  kind: VideoKind;
  /** A URL the surface can load: an object URL (asset), the raw URL, or the embed. */
  playableUrl: string;
  /** Present only for `kind==='youtube'` — the sniffed 11-char video id. */
  videoId?: string;
  /** Present only for object URLs — the caller MUST call it on teardown. */
  revoke?: () => void;
  /** true = plays from on-device bytes only. */
  local: boolean;
  /** true = mounting the player contacts a third-party origin and needs consent. */
  requiresConsent: boolean;
}

function hasUrlControlChars(value: string): boolean {
  return [...value].some((char) => {
    const code = char.charCodeAt(0);
    return code <= 31 || code === 127;
  });
}

export function mediaUrlRequiresConsent(src: string): boolean {
  try {
    if (typeof window !== 'undefined' && window.location?.href) {
      const url = new URL(src, window.location.href);
      return url.origin !== window.location.origin;
    }
    // A plain root-relative path is same-origin by definition. Reject authority-like
    // slash/backslash forms conservatively when no browser origin is available.
    return !(
      src.startsWith('/') &&
      !src.startsWith('//') &&
      !src.includes('\\') &&
      !hasUrlControlChars(src)
    );
  } catch {
    return true;
  }
}

/**
 * Which surface an authored src WILL drive, decided without resolving it.
 *
 * `resolveVideoSrc` below sets `kind` by exactly this rule, so an authoring rail
 * that needs the provider class before anything is loaded can ask here instead of
 * sniffing the URL a second time — two sniffs of the same string are two things
 * that can drift apart, and a warning that disagrees with the player is worse
 * than no warning.
 */
export function videoKindOf(src: unknown): VideoKind {
  return typeof src === 'string' && parseYouTubeUrl(src) !== null ? 'youtube' : 'file';
}

/**
 * Resolve a (already-coerced) video src to a playable URL, or `null` when it
 * cannot be played here (missing local asset, unresolvable input). Never throws.
 */
export async function resolveVideoSrc(
  src: unknown,
  assetResolver?: AssetResolver
): Promise<ResolvedVideoSrc | null> {
  if (typeof src !== 'string' || src.length === 0) return null;

  // Provider: a YouTube URL routes to the IFrame-API surface. No fetch here — the
  // component consent-gates the script + iframe; we only hand over the sniffed id.
  const yt = parseYouTubeUrl(src);
  if (yt) {
    return {
      kind: 'youtube',
      videoId: yt.videoId,
      playableUrl: youTubeEmbedUrl(yt.videoId),
      local: false,
      requiresConsent: true,
    };
  }

  const asset = parseAssetRef(src);
  if (asset) {
    // Local upload: verify-on-read + object URL. Package mode supplies its own
    // closed resolver; normal application callers retain the existing assetStore
    // path byte-for-byte. Malformed asset input never falls through to raw URLs.
    if (assetResolver) {
      const resolved = await assetResolver.resolve(src, { maxBytes: 1024 * 1024 * 1024 });
      if (!resolved) return null;
      return {
        kind: 'file',
        playableUrl: resolved.url,
        revoke: resolved.revoke,
        local: true,
        requiresConsent: false,
      };
    }
    const url = await assetObjectUrl(asset.hash);
    if (!url) return null;
    return {
      kind: 'file',
      playableUrl: url,
      revoke: () => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          /* best-effort: the element is gone; nothing to release cleanly */
        }
      },
      local: true,
      requiresConsent: false,
    };
  }

  // HTTPS or root-relative passthrough. Same-origin/root-relative video contacts
  // only this app's origin; cross-origin video remains behind the consent gate.
  return {
    kind: 'file',
    playableUrl: src,
    local: false,
    requiresConsent: mediaUrlRequiresConsent(src),
  };
}
