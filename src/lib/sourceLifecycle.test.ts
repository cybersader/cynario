import { describe, expect, it } from 'vitest';
import { generateIdentity, signBytes, verifyBytes } from './identity';
import {
  SOURCE_LIFECYCLE_REASON_MAX_CHARS,
  SOURCE_LIFECYCLE_STATEMENT_FORMAT,
  SOURCE_LIFECYCLE_SUCCESSOR_URL_MAX_CHARS,
  canonicalSourceLifecycleStatementBytes,
  parseOptionalSourceLifecycle,
  parseOptionalSourceLifecyclePublication,
  parseSourceLifecycleSequenceText,
  parseSourceLifecycleStatement,
  signSourceLifecycleStatement,
  sourceLifecycleSidecarUrl,
  type SourceLifecycle,
  type SourceLifecycleStatement,
} from './sourceLifecycle';

const VALID_SIGNATURE = 'ab'.repeat(64);

function parse(value: unknown, present = true) {
  return parseOptionalSourceLifecycle(value, present);
}

function statement(overrides: Partial<SourceLifecycleStatement> = {}): SourceLifecycleStatement {
  return {
    format: SOURCE_LIFECYCLE_STATEMENT_FORMAT,
    sourceId: 'acme/training',
    revision: 'r7',
    sequence: 7,
    lifecycle: { state: 'withdrawn' },
    signature: { algorithm: 'Ed25519', value: VALID_SIGNATURE },
    ...overrides,
  };
}

describe('source lifecycle block validation', () => {
  it('accepts all four exact states and legacy absence', () => {
    for (const state of ['active', 'deprecated', 'withdrawn'] as const) {
      expect(parse({ state })).toEqual({ ok: true, lifecycle: { state } });
    }
    expect(
      parse({ state: 'replaced', successorUrl: 'https://example.test/new/index.json' })
    ).toEqual({
      ok: true,
      lifecycle: { state: 'replaced', successorUrl: 'https://example.test/new/index.json' },
    });
    expect(parse(undefined, false)).toEqual({ ok: true });
  });

  it('requires successor exactly for replaced and preserves accepted values', () => {
    expect(parse({ state: 'replaced' })).toEqual({ ok: false, reason: 'missing-successor' });
    expect(parse({ state: 'active', successorUrl: 'https://example.test/new' })).toEqual({
      ok: false,
      reason: 'unexpected-successor',
    });
    const value = {
      state: 'replaced',
      successorUrl: 'https://example.test/new?tenant=alpha',
      reason: 'Training moved to the new catalog.',
      stampedAt: '2026-08-02T14:30:00Z',
    } satisfies SourceLifecycle;
    expect(parse(value)).toEqual({ ok: true, lifecycle: value });
  });

  it.each([
    'https://example.test/new',
    'https://example.test/new?tenant=alpha',
    'http://localhost/new',
    'http://127.0.0.42/new',
    'http://[::1]/new',
  ])('accepts an allowed successor URL: %s', (successorUrl) => {
    expect(parse({ state: 'replaced', successorUrl }).ok).toBe(true);
  });

  it.each([
    '/relative',
    'ftp://example.test/new',
    'https://user@example.test/new',
    'https://user:secret@example.test/new',
    'https://example.test/new#fragment',
    'http://example.test/new',
    ' https://example.test/new',
    'https://example.test/new ',
    `https://example.test/${String.fromCodePoint(0x202e)}new`,
    `https://example.test/${'a'.repeat(SOURCE_LIFECYCLE_SUCCESSOR_URL_MAX_CHARS)}`,
  ])('rejects a hostile successor URL: %j', (successorUrl) => {
    expect(parse({ state: 'replaced', successorUrl })).toEqual({
      ok: false,
      reason: 'invalid-successor',
    });
  });

  it('accepts reason boundary lengths without trimming', () => {
    expect(parse({ state: 'deprecated', reason: 'a' }).ok).toBe(true);
    expect(
      parse({ state: 'deprecated', reason: 'a'.repeat(SOURCE_LIFECYCLE_REASON_MAX_CHARS) }).ok
    ).toBe(true);
  });

  it.each([
    '',
    ' padded',
    'padded ',
    'line\nbreak',
    `c0${String.fromCharCode(0)}`,
    `c1${String.fromCharCode(0x85)}`,
    `bidi${String.fromCodePoint(0x202e)}`,
    `zero${String.fromCodePoint(0x200b)}width`,
    `line${String.fromCodePoint(0x2028)}separator`,
    'a'.repeat(SOURCE_LIFECYCLE_REASON_MAX_CHARS + 1),
    null,
  ])('rejects a hostile reason: %j', (reason) => {
    expect(parse({ state: 'deprecated', reason })).toEqual({
      ok: false,
      reason: 'invalid-reason',
    });
  });

  it('accepts one exact UTC stamp and rejects alternate or impossible forms', () => {
    expect(parse({ state: 'active', stampedAt: '2026-08-02T14:30:00Z' }).ok).toBe(true);
    for (const stampedAt of [
      '2026-08-02T14:30:00+00:00',
      '2026-08-02T14:30:00.000Z',
      '2026-02-30T14:30:00Z',
      ' 2026-08-02T14:30:00Z',
      null,
    ]) {
      expect(parse({ state: 'active', stampedAt })).toEqual({
        ok: false,
        reason: 'invalid-stamp',
      });
    }
  });

  it('rejects unknown fields, wrong-case states, non-objects, and present hostile values', () => {
    expect(parse({ state: 'Active' })).toEqual({ ok: false, reason: 'unsupported-state' });
    expect(parse({ state: 'active', extra: true })).toEqual({
      ok: false,
      reason: 'unsupported-field',
    });
    for (const value of [null, [], 'active', 1]) {
      expect(parse(value)).toEqual({ ok: false, reason: 'invalid-object' });
    }
    expect(parse({ state: 'replaced', successorUrl: undefined })).toEqual({
      ok: false,
      reason: 'invalid-successor',
    });
  });
});

describe('source lifecycle publication and signed statement', () => {
  it('resolves the protected sibling without dropping an accepted bootstrap query', () => {
    expect(
      sourceLifecycleSidecarUrl('https://publisher.example/path/index.json?tenant=alpha&token=abc')
    ).toBe('https://publisher.example/path/lifecycle.json?tenant=alpha&token=abc');
  });

  it('requires a positive safe monotonic sequence through the shared parser', () => {
    expect(parseSourceLifecycleSequenceText('1')).toBe(1);
    expect(parseSourceLifecycleSequenceText(String(Number.MAX_SAFE_INTEGER))).toBe(
      Number.MAX_SAFE_INTEGER
    );
    for (const value of ['0', '-1', '1.5', '1e2', '01', '', String(Number.MAX_SAFE_INTEGER + 1)]) {
      expect(parseSourceLifecycleSequenceText(value)).toBeNull();
    }
    expect(parseOptionalSourceLifecyclePublication({ sequence: 1, state: 'active' }, true)).toEqual(
      {
        ok: true,
        publication: { sequence: 1, state: 'active' },
      }
    );
    expect(parseOptionalSourceLifecyclePublication({ sequence: 0, state: 'active' }, true)).toEqual(
      {
        ok: false,
        reason: 'invalid-sequence',
      }
    );
  });

  it('parses only the exact signed carrier-neutral statement shape', () => {
    expect(parseSourceLifecycleStatement(statement())).toEqual({
      ok: true,
      statement: statement(),
    });
    expect(parseSourceLifecycleStatement({ ...statement(), publicKey: '00'.repeat(32) })).toEqual({
      ok: false,
      reason: 'unsupported-field',
    });
    expect(
      parseSourceLifecycleStatement({
        ...statement(),
        signature: { algorithm: 'Ed25519', value: 'AA' },
      })
    ).toEqual({ ok: false, reason: 'invalid-signature' });
    expect(parseSourceLifecycleStatement({ ...statement(), sequence: 0 })).toEqual({
      ok: false,
      reason: 'invalid-sequence',
    });
  });

  it('canonical bytes are key-order and signature-field independent with the exact domain', () => {
    const first = statement();
    const reordered = {
      signature: { value: 'cd'.repeat(64), algorithm: 'Ed25519' as const },
      lifecycle: { state: 'withdrawn' as const },
      sequence: 7,
      revision: 'r7',
      sourceId: 'acme/training',
      format: SOURCE_LIFECYCLE_STATEMENT_FORMAT,
    };
    const firstBytes = canonicalSourceLifecycleStatementBytes(first);
    expect(canonicalSourceLifecycleStatementBytes(reordered)).toEqual(firstBytes);
    const prefix = new TextEncoder().encode('cynario\0source-lifecycle-signature\0v1\0');
    expect(Array.from(firstBytes.slice(0, prefix.length))).toEqual(Array.from(prefix));
  });

  it('signs source ID, carrier revision, sequence, and lifecycle with no carried trust anchor', async () => {
    const identity = await generateIdentity();
    const signed = await signSourceLifecycleStatement({
      sourceId: 'acme/training',
      revision: 'r7',
      publication: {
        sequence: 9,
        state: 'replaced',
        successorUrl: 'https://example.test/new/index.json',
        reason: 'Training moved.',
      },
      identity,
      keyId: 'publisher-current',
    });
    expect(signed).not.toHaveProperty('publicKey');
    expect(signed.signature.value).toBe(
      await signBytes(canonicalSourceLifecycleStatementBytes(signed), identity.privateKey)
    );
    expect(parseSourceLifecycleStatement(signed).ok).toBe(true);
    expect(
      await verifyBytes(
        canonicalSourceLifecycleStatementBytes(signed),
        signed.signature.value,
        identity.publicKey
      )
    ).toBe(true);

    for (const tampered of [
      { ...signed, sourceId: 'other/source' },
      { ...signed, revision: 'r8' },
      { ...signed, sequence: 10 },
      { ...signed, lifecycle: { ...signed.lifecycle, reason: 'Changed.' } },
      { ...signed, lifecycle: { state: 'withdrawn' as const } },
    ]) {
      expect(
        await verifyBytes(
          canonicalSourceLifecycleStatementBytes(tampered),
          signed.signature.value,
          identity.publicKey
        )
      ).toBe(false);
    }
  });

  it('rejects an incoherent identity before returning a lifecycle statement', async () => {
    const first = await generateIdentity();
    const second = await generateIdentity();
    await expect(
      signSourceLifecycleStatement({
        sourceId: 'acme/training',
        revision: 'r7',
        publication: { sequence: 9, state: 'withdrawn' },
        identity: { ...first, publicKey: second.publicKey },
      })
    ).rejects.toThrow(/do not match/);
  });
});
