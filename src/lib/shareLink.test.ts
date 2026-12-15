import { describe, it, expect } from 'vitest';
import {
  buildShareLink,
  parseShareLink,
  QR_READABLE_CHAR_BUDGET,
  MAX_FRAGMENT_LENGTH,
} from './shareLink';
import { createScenario, inspectImport } from './storage';
import type { Scenario } from '@/types/scenario';

function makeScenario(): Scenario {
  // createScenario() seeds a real, valid scenario (Start node etc.) so this
  // exercises the same shape production code encrypts.
  return createScenario('Round-trip test scenario');
}

describe('shareLink — encrypt→decrypt round trip (pure functions)', () => {
  it('builds a self-contained link and decrypts it back to the same scenario', async () => {
    const scenario = makeScenario();
    const built = await buildShareLink(scenario, 'https://cynar.io');

    expect(built.url.startsWith('https://cynar.io/shared#')).toBe(true);
    expect(built.fragment.includes('.')).toBe(true);
    expect(built.fragmentLength).toBe(built.fragment.length);

    const parsed = await parseShareLink(built.fragment);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || !parsed.scenarioJson) throw new Error('expected ok result');
    const roundTripped = JSON.parse(parsed.scenarioJson);
    expect(roundTripped.id).toBe(scenario.id);
    expect(roundTripped.meta.title).toBe(scenario.meta.title);
    expect(roundTripped.nodes.length).toBe(scenario.nodes.length);
  });

  it('strips a leading # if the caller passes the raw location.hash', async () => {
    const scenario = makeScenario();
    const built = await buildShareLink(scenario, 'https://cynar.io');
    const parsed = await parseShareLink(`#${built.fragment}`);
    expect(parsed.ok).toBe(true);
  });

  it('normalizes a trailing slash on the origin and a bare path', async () => {
    const scenario = makeScenario();
    const built = await buildShareLink(scenario, 'https://cynar.io/', 'shared');
    expect(built.url).toBe(`https://cynar.io/shared#${built.fragment}`);
  });

  it('flags large scenarios as not QR-eligible', async () => {
    const scenario = makeScenario();
    // Pad the description so the encrypted payload exceeds the QR budget.
    scenario.meta.description = 'x'.repeat(QR_READABLE_CHAR_BUDGET * 2);
    const built = await buildShareLink(scenario, 'https://cynar.io');
    expect(built.qrEligible).toBe(false);
  });

  it('keeps small scenarios QR-eligible', async () => {
    const scenario = makeScenario();
    const built = await buildShareLink(scenario, 'https://cynar.io');
    expect(built.qrEligible).toBe(true);
  });
});

describe('shareLink — live-session flag round trip', () => {
  it('a normal link is not flagged live, and exposes the raw key', async () => {
    const scenario = makeScenario();
    const built = await buildShareLink(scenario, 'https://cynar.io');
    expect(built.live).toBe(false);
    expect(built.key.length).toBeGreaterThan(0);
    expect(built.fragment.endsWith('.live')).toBe(false);

    const parsed = await parseShareLink(built.fragment);
    expect(parsed.ok).toBe(true);
    expect(parsed.live).toBe(false);
  });

  it('a live link round-trips the flag and the same key used to decrypt', async () => {
    const scenario = makeScenario();
    const built = await buildShareLink(scenario, 'https://cynar.io', '/shared', { live: true });
    expect(built.live).toBe(true);
    expect(built.fragment.endsWith('.live')).toBe(true);
    expect(built.url.endsWith('.live')).toBe(true);

    const parsed = await parseShareLink(built.fragment);
    expect(parsed.ok).toBe(true);
    expect(parsed.live).toBe(true);
    expect(parsed.key).toBe(built.key);
    if (!parsed.ok || !parsed.scenarioJson) throw new Error('expected ok result');
    expect(JSON.parse(parsed.scenarioJson).id).toBe(scenario.id);
  });

  it('a live link still fails closed on a tampered ciphertext', async () => {
    const scenario = makeScenario();
    const built = await buildShareLink(scenario, 'https://cynar.io', '/shared', { live: true });
    const withoutLiveSuffix = built.fragment.slice(0, -'.live'.length);
    const [blob, key] = withoutLiveSuffix.split('.');
    const mid = Math.floor(blob.length / 2);
    const tamperedChar = blob[mid] === 'A' ? 'B' : 'A';
    const tampered = blob.slice(0, mid) + tamperedChar + blob.slice(mid + 1);
    const parsed = await parseShareLink(`${tampered}.${key}.live`);
    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toBe('decrypt-failed');
  });
});

describe('shareLink — fail-closed on bad input', () => {
  it('rejects an empty fragment', async () => {
    const parsed = await parseShareLink('');
    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toBe('empty');
    expect(parsed.message).toBeTruthy();
  });

  it('rejects a fragment with no separator', async () => {
    const parsed = await parseShareLink('not-a-real-share-link');
    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toBe('malformed');
  });

  it('rejects a fragment with an empty key half', async () => {
    const parsed = await parseShareLink('somefakeblob.');
    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toBe('malformed');
  });

  it('fails closed on a tampered ciphertext (never returns partial data)', async () => {
    const scenario = makeScenario();
    const built = await buildShareLink(scenario, 'https://cynar.io');
    const [blob, key] = built.fragment.split('.');
    // Flip a character in the middle of the ciphertext — AES-GCM must reject.
    const mid = Math.floor(blob.length / 2);
    const tamperedChar = blob[mid] === 'A' ? 'B' : 'A';
    const tampered = blob.slice(0, mid) + tamperedChar + blob.slice(mid + 1);
    const parsed = await parseShareLink(`${tampered}.${key}`);
    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toBe('decrypt-failed');
    expect(parsed.scenarioJson).toBeUndefined();
  });

  it('fails closed on a wrong key', async () => {
    const scenario = makeScenario();
    const built = await buildShareLink(scenario, 'https://cynar.io');
    const [blob] = built.fragment.split('.');
    const wrongKey = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    const parsed = await parseShareLink(`${blob}.${wrongKey}`);
    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toBe('decrypt-failed');
  });
});

describe('shareLink — SECURITY: hostile crypto inputs (fail closed, never hang/throw)', () => {
  it('refuses an oversized fragment BEFORE attempting base64 decode / decrypt (DoS-by-size)', async () => {
    // Neither half needs to be real — the size gate must fire first, cheaply,
    // regardless of whether the attacker knows a valid key.
    const hostileBlob = 'A'.repeat(MAX_FRAGMENT_LENGTH + 10);
    const parsed = await parseShareLink(`${hostileBlob}.someKey`);
    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toBe('too-large');
    expect(parsed.scenarioJson).toBeUndefined();
  });

  it('accepts a fragment right at the size boundary without tripping the size gate', async () => {
    // A large-but-legitimate scenario should still get as far as attempting a
    // real decrypt (and fail on auth, not on size) — the cap must not be so
    // tight it starves honest large scenarios.
    const scenario = makeScenario();
    scenario.meta.description = 'x'.repeat(100_000);
    const built = await buildShareLink(scenario, 'https://cynar.io');
    expect(built.fragment.length).toBeLessThan(MAX_FRAGMENT_LENGTH);
    const parsed = await parseShareLink(built.fragment);
    expect(parsed.ok).toBe(true);
  });

  it('fails closed on a truncated blob shorter than the AES-GCM IV (12 bytes)', async () => {
    // A blob with fewer than 12 raw bytes can't even carry a full IV — the
    // decrypt attempt must reject cleanly, not throw uncaught or hang.
    const tinyBlob = 'AAAA'; // ~3 raw bytes, base64url
    const parsed = await parseShareLink(`${tinyBlob}.someKey`);
    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toBe('decrypt-failed');
  });

  it('fails closed on a key of the wrong byte length (not 16/24/32 raw bytes)', async () => {
    const scenario = makeScenario();
    const built = await buildShareLink(scenario, 'https://cynar.io');
    const [blob] = built.fragment.split('.');
    // 10 raw bytes — not a valid AES key length for importKey('AES-GCM').
    const shortKey = 'AAAAAAAAAAAAAA'; // base64url of 10 zero bytes (padded)
    const parsed = await parseShareLink(`${blob}.${shortKey}`);
    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toBe('decrypt-failed');
  });

  it('fails closed on a bit-flipped GCM auth tag (last 16 bytes of the ciphertext)', async () => {
    const scenario = makeScenario();
    const built = await buildShareLink(scenario, 'https://cynar.io');
    const [blob, key] = built.fragment.split('.');
    // Flip a character 8 positions before the end (skipping the LAST base64
    // group entirely) — AES-GCM appends the 16-byte auth tag at the end of the
    // ciphertext, so this lands inside the tag while avoiding the trailing
    // group's padding-only bits, which base64's bit-packing can leave
    // semantically unused (flipping those decodes to the SAME byte — a real
    // edge case, not a flaky assertion). Distinct from the existing
    // mid-ciphertext tamper test.
    const idx = blob.length - 8;
    const flipped = blob[idx] === 'A' ? 'B' : 'A';
    const tampered = blob.slice(0, idx) + flipped + blob.slice(idx + 1);
    const parsed = await parseShareLink(`${tampered}.${key}`);
    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toBe('decrypt-failed');
    expect(parsed.scenarioJson).toBeUndefined();
  });

  it('fails closed on garbage (non-base64url) characters in the blob half', async () => {
    const parsed = await parseShareLink('!!!not-base64!!!.someKey');
    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toBe('decrypt-failed');
  });

  it('takes the LAST "." as the separator, so a hostile extra-dot blob fails closed rather than smuggling a param', async () => {
    // A crafted fragment with an extra "." tries to smuggle a third segment;
    // lastIndexOf means the "blob" half then contains a literal "." (invalid
    // base64url), which must fail decode rather than silently drop content.
    const parsed = await parseShareLink('fakeblob.part2.realkey');
    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toBe('decrypt-failed');
  });

  it('rejects a fragment that is only a separator', async () => {
    const parsed = await parseShareLink('.');
    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toBe('malformed');
  });

  it('never throws synchronously or asynchronously on any hostile fragment shape', async () => {
    const hostileFragments = [
      '',
      '#',
      '.',
      '..',
      'a'.repeat(10),
      'a.a',
      '!@#$%^&*().!@#$%^&*()',
      '  . ',
      'A'.repeat(MAX_FRAGMENT_LENGTH + 1000) + '.k',
    ];
    for (const frag of hostileFragments) {
      await expect(parseShareLink(frag)).resolves.toBeDefined();
    }
  });

  it('end-to-end: a decrypted __proto__ payload does not pollute Object.prototype once handed to inspectImport', async () => {
    // The decrypted scenarioJson is UNTRUSTED exactly like an imported file —
    // this exercises the whole share-link→inspectImport chain, not just
    // validateScenario in isolation (already covered in import-gate.test.ts).
    // IMPORTANT: built via JSON.parse (like a real hostile payload would
    // arrive) so "__proto__" lands as an own DATA property — an object
    // *literal* with a literal `__proto__: {...}` key instead sets the
    // object's actual prototype at construction time and would never
    // round-trip through JSON.stringify, silently testing nothing.
    const hostile = JSON.parse('{"nodes":[],"edges":[],"__proto__":{"pwned":true}}');
    const built = await buildShareLink(hostile as unknown as Scenario, 'https://cynar.io');
    const parsed = await parseShareLink(built.fragment);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || !parsed.scenarioJson) throw new Error('expected ok result');
    expect(parsed.scenarioJson).toContain('__proto__');
    inspectImport(parsed.scenarioJson, 'received via an encrypted share link');
    expect(({} as Record<string, unknown>).pwned).toBeUndefined();
  });
});
