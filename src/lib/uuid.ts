/**
 * UUID v4 that works on insecure origins.
 *
 * `crypto.randomUUID()` (and all of `crypto.subtle`) only exists in secure
 * contexts — https or localhost. A self-hosted Cynario reached over plain
 * http (LAN IP, Tailscale IP, intranet hostname) is an INSECURE context, and
 * any module-scope `crypto.randomUUID()` call throws during import, killing
 * the whole Svelte island before it renders. Entity ids don't need the
 * secure-context gate — `crypto.getRandomValues()` is available everywhere
 * and gives the same randomness quality, so fall back to a hand-rolled v4.
 *
 * Sharing's AES-GCM (`crypto.ts`) genuinely needs `crypto.subtle` and keeps
 * its own on-demand guards; never route key material through this helper.
 */
export function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes =
    typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'
      ? crypto.getRandomValues(new Uint8Array(16))
      : Uint8Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'));
  return `${h.slice(0, 4).join('')}-${h.slice(4, 6).join('')}-${h.slice(6, 8).join('')}-${h.slice(8, 10).join('')}-${h.slice(10).join('')}`;
}
