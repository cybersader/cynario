/**
 * Tests for the async video-source resolution seam (video-upload v2).
 *
 * The asset-store dependency is MOCKED so the two branches are deterministic and
 * don't need IndexedDB: a "present" hash yields a fake object URL, any other hash
 * yields null (the missing-blob path). Real `parseAssetRef` still gates the input.
 */
import { describe, it, expect, vi } from 'vitest';

const PRESENT = 'a'.repeat(64);
const MISSING = 'b'.repeat(64);

vi.mock('@/lib/assets/assetStore', () => ({
  assetObjectUrl: vi.fn(async (hash: string) => (hash === PRESENT ? 'blob:fake/obj-url' : null)),
}));

import { resolveVideoSrc } from './videoSource';

describe('resolveVideoSrc', () => {
  it('resolves a present asset ref to a LOCAL object URL with a working revoke', async () => {
    const revoke = vi.fn();
    const orig = globalThis.URL.revokeObjectURL;
    globalThis.URL.revokeObjectURL = revoke as typeof orig;

    const r = await resolveVideoSrc(`asset:sha256-${PRESENT}`);
    expect(r).not.toBeNull();
    expect(r!.kind).toBe('file');
    expect(r!.local).toBe(true);
    expect(r!.requiresConsent).toBe(false);
    expect(r!.playableUrl).toBe('blob:fake/obj-url');
    r!.revoke!();
    expect(revoke).toHaveBeenCalledWith('blob:fake/obj-url');

    globalThis.URL.revokeObjectURL = orig;
  });

  it('returns null when a local asset blob is missing on this device (caller falls back)', async () => {
    expect(await resolveVideoSrc(`asset:sha256-${MISSING}`)).toBeNull();
  });

  it('passes an https URL through as a NON-local FILE source (no fetch here; caller gates it)', async () => {
    const r = await resolveVideoSrc('https://example.com/a.mp4');
    expect(r).toEqual({
      kind: 'file',
      playableUrl: 'https://example.com/a.mp4',
      local: false,
      requiresConsent: true,
    });
    expect(r!.revoke).toBeUndefined();
  });

  it('passes a root-relative path through without third-party consent', async () => {
    expect(await resolveVideoSrc('/media/brief.mp4')).toEqual({
      kind: 'file',
      playableUrl: '/media/brief.mp4',
      local: false,
      requiresConsent: false,
    });
  });

  it('recognizes an absolute same-origin URL as consent-free', async () => {
    const src = `${window.location.origin}/media/brief.mp4`;
    expect(await resolveVideoSrc(src)).toEqual({
      kind: 'file',
      playableUrl: src,
      local: false,
      requiresConsent: false,
    });
  });

  it('fails closed for slash-backslash authority smuggling', async () => {
    const src = '/\\attacker.example/leak.mp4';
    expect((await resolveVideoSrc(src))?.requiresConsent).toBe(true);
  });

  it('routes a YouTube URL to the youtube surface (id + nocookie embed, non-local)', async () => {
    const r = await resolveVideoSrc('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(r).toEqual({
      kind: 'youtube',
      videoId: 'dQw4w9WgXcQ',
      playableUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?enablejsapi=1&playsinline=1',
      local: false,
      requiresConsent: true,
    });
    // a Shorts URL routes the same way (owner's live target)
    const s = await resolveVideoSrc('https://www.youtube.com/shorts/dQw4w9WgXcQ');
    expect(s!.kind).toBe('youtube');
    expect(s!.videoId).toBe('dQw4w9WgXcQ');
    expect(s!.revoke).toBeUndefined();
  });

  it('returns null for empty / non-string input (fail-closed)', async () => {
    expect(await resolveVideoSrc('')).toBeNull();
    expect(await resolveVideoSrc(null)).toBeNull();
    expect(await resolveVideoSrc(42)).toBeNull();
    expect(await resolveVideoSrc(undefined)).toBeNull();
  });
});
