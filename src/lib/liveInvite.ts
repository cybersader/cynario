import { arrayBufferToBase64, base64ToArrayBuffer } from './crypto';

export const LIVE_CAPABILITY_BYTES = 32;
export const LIVE_CAPABILITY_CHARS = 43;
const LIVE_CAPABILITY_RE = /^[A-Za-z0-9_-]{43}$/;

export interface BuiltLiveInvite {
  url: string;
  fragment: string;
  capability: string;
}

export type LiveCapabilityParseResult =
  | { ok: true; capability: string }
  | { ok: false; reason: 'empty' | 'malformed'; message: string };

export function buildLiveInvite(origin: string, path = '/live'): BuiltLiveInvite {
  const bytes = crypto.getRandomValues(new Uint8Array(LIVE_CAPABILITY_BYTES));
  const capability = arrayBufferToBase64(bytes.buffer as ArrayBuffer);
  const normalizedOrigin = origin.replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;

  return {
    url: `${normalizedOrigin}${normalizedPath}#${capability}`,
    fragment: capability,
    capability,
  };
}

export function buildHandoffInvite(origin: string): BuiltLiveInvite {
  return buildLiveInvite(origin, '/receive');
}

export function parseLiveCapability(fragment: string): LiveCapabilityParseResult {
  const raw = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  if (!raw) {
    return {
      ok: false,
      reason: 'empty',
      message: 'This live-session link has no room capability attached to it.',
    };
  }

  if (raw.length !== LIVE_CAPABILITY_CHARS || !LIVE_CAPABILITY_RE.test(raw)) {
    return {
      ok: false,
      reason: 'malformed',
      message: "This isn't shaped like a Cynario live-session link: it may be cut off or altered.",
    };
  }

  try {
    const decoded = base64ToArrayBuffer(raw);
    if (decoded.byteLength !== LIVE_CAPABILITY_BYTES || arrayBufferToBase64(decoded) !== raw) {
      throw new Error('non-canonical capability');
    }
  } catch {
    return {
      ok: false,
      reason: 'malformed',
      message: "This isn't shaped like a Cynario live-session link: it may be cut off or altered.",
    };
  }

  return { ok: true, capability: raw };
}
