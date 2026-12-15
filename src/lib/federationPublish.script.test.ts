import { afterEach, describe, expect, it } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { zipSync } from 'fflate';
import {
  generatePublisherPassphrase,
  parsePublisherArgs,
  readPublisherPasswordFile,
  readScenarioFiles,
  removeOneTerminalNewline,
  resolveOutputTarget,
  writeOutput,
} from '../../scripts/federation-publish.mjs';
import {
  decodeBase64Url,
  decryptMarketplaceObject,
  parseEncryptedMarketplaceBootstrap,
  unwrapCatalogRootKey,
} from './encryptedMarketplace';
import { deriveArgon2idHashWasm } from './encryptedMarketplaceArgon2';
import { parseEncryptedMarketplaceCatalog } from './encryptedMarketplacePublish';
import { ASSET_BUNDLE_IMPORT_LIMITS } from './assets/scenarioBundle';
import { generateIdentity, verifyBytes } from './identity';
import {
  canonicalSourceLifecycleStatementBytes,
  parseSourceLifecycleStatement,
} from './sourceLifecycle';

const tempDirs: string[] = [];

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `cynario-federation-${label}-`));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const PUBLISH_SCRIPT = resolve(process.cwd(), 'scripts/federation-publish.mjs');
const PROTECTED_PASSWORD = '  automation password with spaces  ';

function writeScenarioInput(root: string): string {
  const input = join(root, 'input');
  mkdirSync(input);
  writeFileSync(
    join(input, 'scenario.json'),
    JSON.stringify({
      id: 'private-cli-id',
      version: '2.0',
      startNodeId: 'start',
      meta: {
        title: 'Private CLI Scenario',
        created: '2026-01-01T00:00:00Z',
        modified: '2026-01-01T00:00:00Z',
        tags: ['private-cli-tag'],
      },
      nodes: [
        {
          id: 'start',
          type: 'node',
          position: { x: 0, y: 0 },
          data: { title: 'Start', content: 'Secret CLI content.', outputs: [] },
        },
      ],
      edges: [],
    }),
    'utf8'
  );
  return input;
}

function writeCoveredScenarioBundle(
  root: string,
  tamperAsset = false
): { input: string; hash: string } {
  const input = join(root, 'bundle-input');
  mkdirSync(input);
  const coverBytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x43, 0x4f, 0x56, 0x45, 0x52,
  ]);
  const hash = createHash('sha256').update(coverBytes).digest('hex');
  const scenario = {
    id: 'portable-cover',
    version: '2.0',
    startNodeId: 'start',
    meta: {
      title: 'Portable Cover',
      created: '2026-01-01T00:00:00Z',
      modified: '2026-01-01T00:00:00Z',
      cover: { image: `asset:sha256-${hash}`, focalPoint: { x: 0.25, y: 0.75 } },
    },
    nodes: [
      {
        id: 'start',
        type: 'node',
        position: { x: 0, y: 0 },
        data: { title: 'Start', content: '', outputs: [] },
      },
    ],
    edges: [],
  };
  const shippedBytes = tamperAsset ? new Uint8Array([...coverBytes, 0xff]) : coverBytes;
  const zipped = zipSync({
    'scenario.json': new TextEncoder().encode(JSON.stringify({ cynario: 1, scenario })),
    'manifest.json': new TextEncoder().encode(
      JSON.stringify({ assets: { [hash]: { type: 'image/png', size: shippedBytes.length } } })
    ),
    [`assets/${hash}`]: shippedBytes,
  });
  writeFileSync(join(input, 'portable.cynario.zip'), zipped);
  return { input, hash };
}

function runPublisher(args: string[]) {
  return spawnSync('bun', [PUBLISH_SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
}

async function writeIdentityKey(root: string) {
  const identity = await generateIdentity();
  const keyPath = join(root, 'publisher-key.json');
  writeFileSync(
    keyPath,
    JSON.stringify({
      privateKey: Buffer.from(identity.privateKey).toString('hex'),
      publicKey: identity.publicKey,
      created: identity.created,
    }),
    'utf8'
  );
  return { identity, keyPath };
}

describe('federation publisher output containment', () => {
  it('resolves a valid generated file beneath the selected root', () => {
    const root = makeTempDir('valid');
    expect(resolveOutputTarget(root, 'content/safe.json')).toBe(join(root, 'content', 'safe.json'));
  });

  it.each([
    '../escape.json',
    '/tmp/escape.json',
    'C:/escape.json',
    'C:\\escape.json',
    'content/C:escape.json',
    'content\\escape.json',
    './index.json',
    'content/../escape.json',
    'content//escape.json',
  ])('rejects an unsafe generated output path: %s', (filePath) => {
    const root = makeTempDir('reject');
    expect(() => resolveOutputTarget(root, filePath)).toThrow(/unsafe|escapes/);
  });

  it('refuses a symlinked output directory that resolves outside the selected root', () => {
    const root = makeTempDir('root');
    const outside = makeTempDir('outside');
    symlinkSync(outside, join(root, 'content'), 'dir');

    expect(() =>
      writeOutput(root, [{ path: 'content/escape.json', content: 'escaped' }], true)
    ).toThrow(/unsafe publisher output directory/);
    expect(existsSync(join(outside, 'escape.json'))).toBe(false);
  });

  it('refuses to follow an existing output-file symlink', () => {
    const root = makeTempDir('root-file');
    const outside = makeTempDir('outside-file');
    const outsideFile = join(outside, 'index.json');
    writeFileSync(outsideFile, 'unchanged', 'utf8');
    symlinkSync(outsideFile, join(root, 'index.json'), 'file');

    expect(() => writeOutput(root, [{ path: 'index.json', content: 'replacement' }], true)).toThrow(
      /unsafe publisher output target/
    );
    expect(readFileSync(outsideFile, 'utf8')).toBe('unchanged');
  });

  it('writes valid nested publisher files normally, including binary sidecars', () => {
    const root = makeTempDir('write');
    const result = writeOutput(
      root,
      [
        { path: 'index.json', content: 'index' },
        { path: 'content/safe.json', content: 'scenario' },
        { path: 'objects/opaque.cynenc', content: new Uint8Array([0, 1, 255]) },
      ],
      true
    );

    expect(result).toBe(root);
    expect(readFileSync(join(root, 'index.json'), 'utf8')).toBe('index');
    expect(readFileSync(join(root, 'content', 'safe.json'), 'utf8')).toBe('scenario');
    expect(readFileSync(join(root, 'objects', 'opaque.cynenc'))).toEqual(Buffer.from([0, 1, 255]));
  });
});

describe('plaintext federation publisher portable cover input', () => {
  it('preflights an oversized bundle before reading it into memory', () => {
    const root = makeTempDir('oversized-bundle');
    const input = join(root, 'input');
    mkdirSync(input);
    const bundlePath = join(input, 'oversized.cynario.zip');
    writeFileSync(bundlePath, new Uint8Array());
    truncateSync(bundlePath, ASSET_BUNDLE_IMPORT_LIMITS.compressedBytes + 1);

    const result = readScenarioFiles(input);

    expect(result.scenarios).toEqual([]);
    expect(result.assets.size).toBe(0);
    expect(result.fileErrors).toEqual([
      expect.objectContaining({
        file: 'oversized.cynario.zip',
        reason: expect.stringMatching(/compressed-size limit/),
      }),
    ]);
  });

  it('unpacks .cynario.zip, verifies its asset hash, and writes a binary public cover', () => {
    const root = makeTempDir('portable-cover');
    const { input, hash } = writeCoveredScenarioBundle(root);
    const output = join(root, 'output');
    const baseUrl = 'https://publisher.example/source';
    const run = runPublisher(['--in', input, '--out', output, '--base-url', baseUrl]);

    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    const index = JSON.parse(readFileSync(join(output, 'index.json'), 'utf8'));
    expect(index.entries[0].cover).toEqual({
      url: `${baseUrl}/assets/${hash}.png`,
      sha256: hash,
      mimeType: 'image/png',
      focalPoint: { x: 0.25, y: 0.75 },
    });
    expect(readFileSync(join(output, 'assets', `${hash}.png`))).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x43, 0x4f, 0x56, 0x45, 0x52])
    );
  });

  it('drops a bundle asset whose bytes do not match its member hash without dropping the Scenario', () => {
    const root = makeTempDir('portable-cover-tamper');
    const { input, hash } = writeCoveredScenarioBundle(root, true);
    const output = join(root, 'output');
    const run = runPublisher([
      '--in',
      input,
      '--out',
      output,
      '--base-url',
      'https://publisher.example/source',
    ]);

    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(`${run.stdout}\n${run.stderr}`).toMatch(
      /failed bundle validation|explicit SHA-256 verification/
    );
    expect(`${run.stdout}\n${run.stderr}`).toContain('generated fallback');
    const index = JSON.parse(readFileSync(join(output, 'index.json'), 'utf8'));
    expect(index.entries).toHaveLength(1);
    expect(index.entries[0].cover).toBeUndefined();
    expect(existsSync(join(output, 'assets', `${hash}.png`))).toBe(false);
  });
});

describe('plaintext federation publisher identity CLI', () => {
  it('emits both optional identity fields under index.source', () => {
    const root = makeTempDir('plain-identity');
    const input = writeScenarioInput(root);
    const output = join(root, 'output');
    const run = runPublisher([
      '--in',
      input,
      '--out',
      output,
      '--base-url',
      'https://publisher.example/source',
      '--source-id',
      'acme/security-training',
      '--revision',
      'Release:R7',
    ]);

    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    const index = JSON.parse(readFileSync(join(output, 'index.json'), 'utf8'));
    expect(index.source).toMatchObject({
      sourceId: 'acme/security-training',
      revision: 'Release:R7',
    });
    expect(index).not.toHaveProperty('sourceId');
    expect(index.entries[0]).not.toHaveProperty('sourceId');
  });

  it('keeps legacy plaintext output identity-free when both flags are omitted', () => {
    const root = makeTempDir('plain-legacy');
    const input = writeScenarioInput(root);
    const output = join(root, 'output');
    const run = runPublisher([
      '--in',
      input,
      '--out',
      output,
      '--base-url',
      'https://publisher.example/source',
    ]);

    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    const index = JSON.parse(readFileSync(join(output, 'index.json'), 'utf8'));
    expect(index.source).not.toHaveProperty('sourceId');
    expect(index.source).not.toHaveProperty('revision');
  });

  it.each([
    [['--source-id', 'catalog'], 'supplied together'],
    [['--revision', 'r1'], 'supplied together'],
    [['--source-id', 'catalog', '--revision', '   '], '--revision'],
    [['--source-id', 'x'.repeat(257), '--revision', 'r1'], '--source-id'],
    [['--source-id', 'catalog', '--revision', 'r'.repeat(257)], '--revision'],
  ])('rejects an incomplete or invalid pair before creating output: %j', (extra, message) => {
    const root = makeTempDir('plain-invalid');
    const input = writeScenarioInput(root);
    const output = join(root, 'output');
    const run = runPublisher([
      '--in',
      input,
      '--out',
      output,
      '--base-url',
      'https://publisher.example/source',
      ...extra,
    ]);

    expect(run.status).toBe(1);
    expect(`${run.stdout}\n${run.stderr}`).toContain(message);
    expect(existsSync(output)).toBe(false);
  });

  it('still requires both identity flags in protected mode', () => {
    const root = makeTempDir('protected-identity-required');
    const input = writeScenarioInput(root);
    const output = join(root, 'output');
    const run = runPublisher([
      '--protected',
      '--in',
      input,
      '--out',
      output,
      '--base-url',
      'https://publisher.example/protected',
      '--source-id',
      'catalog',
    ]);

    expect(run.status).toBe(1);
    expect(`${run.stdout}\n${run.stderr}`).toContain(
      '--source-id and --revision are required in protected mode.'
    );
    expect(existsSync(output)).toBe(false);
  });

  it('documents optional-together plaintext flags and required protected flags', () => {
    const run = runPublisher(['--help']);

    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(run.stdout).toContain('Opaque publisher source label (optional with --revision)');
    expect(run.stdout).toContain('Opaque publisher revision label (optional with --source-id)');
    expect(run.stdout).toContain('Supply both identity flags together, or omit both');
    expect(run.stdout).toContain('Stable source identifier (required in protected mode)');
    expect(run.stdout).toContain('Publisher revision identifier (required in protected mode)');
  });
});

describe('federation publisher key coherence', () => {
  it('rejects a mismatched keyfile before console or file output', async () => {
    const root = makeTempDir('mismatched-key');
    const input = writeScenarioInput(root);
    const output = join(root, 'output');
    const first = await generateIdentity();
    const second = await generateIdentity();
    const keyPath = join(root, 'publisher-key.json');
    writeFileSync(
      keyPath,
      JSON.stringify({
        privateKey: Buffer.from(first.privateKey).toString('hex'),
        publicKey: second.publicKey,
        created: first.created,
      }),
      'utf8'
    );

    const run = runPublisher([
      '--in',
      input,
      '--out',
      output,
      '--base-url',
      'https://publisher.example/source',
      '--key',
      keyPath,
    ]);

    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('private/public keys do not match');
    expect(existsSync(output)).toBe(false);
  });

  it('rejects noncanonical key hex before file output', async () => {
    const root = makeTempDir('noncanonical-key');
    const input = writeScenarioInput(root);
    const output = join(root, 'output');
    const { identity, keyPath } = await writeIdentityKey(root);
    writeFileSync(
      keyPath,
      JSON.stringify({
        privateKey: Buffer.from(identity.privateKey).toString('hex'),
        publicKey: identity.publicKey.toUpperCase(),
        created: identity.created,
      }),
      'utf8'
    );

    const run = runPublisher([
      '--in',
      input,
      '--out',
      output,
      '--base-url',
      'https://publisher.example/source',
      '--key',
      keyPath,
    ]);

    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('non-canonical Ed25519 key hex');
    expect(existsSync(output)).toBe(false);
  });
});

describe('federation publisher lifecycle CLI', () => {
  it('documents lifecycle flags, signing requirements, and the public protected sidecar', () => {
    const run = runPublisher(['--help']);
    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    for (const flag of [
      '--lifecycle=<state>',
      '--lifecycle-sequence=<n>',
      '--successor-url=<url>',
      '--reason=<text>',
      '--stamped-at=<utc>',
    ]) {
      expect(run.stdout).toContain(flag);
    }
    expect(run.stdout).toContain('Requires --key, --source-id, and --revision');
    expect(run.stdout).toContain('Protected mode writes public lifecycle.json');
    expect(run.stdout).toContain('visible to anyone who can fetch the source URL');
  });

  it('emits and verifies a signed plaintext lifecycle statement', async () => {
    const root = makeTempDir('plain-lifecycle');
    const input = writeScenarioInput(root);
    const output = join(root, 'output');
    const { identity, keyPath } = await writeIdentityKey(root);
    const run = runPublisher([
      '--in',
      input,
      '--out',
      output,
      '--base-url',
      'https://publisher.example/source',
      '--source-id',
      'acme/training',
      '--revision',
      'r7',
      '--key',
      keyPath,
      '--lifecycle',
      'replaced',
      '--lifecycle-sequence',
      '7',
      '--successor-url',
      'https://publisher.example/new/index.json?tenant=alpha',
      '--reason',
      'Training moved.',
      '--stamped-at',
      '2026-08-02T14:30:00Z',
    ]);

    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(run.stdout).toContain('signed Scenario content and lifecycle notice');
    const index = JSON.parse(readFileSync(join(output, 'index.json'), 'utf8'));
    const parsed = parseSourceLifecycleStatement(index.source.lifecycle);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error('Expected lifecycle statement');
    expect(parsed.statement.lifecycle).toEqual({
      state: 'replaced',
      successorUrl: 'https://publisher.example/new/index.json?tenant=alpha',
      reason: 'Training moved.',
      stampedAt: '2026-08-02T14:30:00Z',
    });
    expect(
      await verifyBytes(
        canonicalSourceLifecycleStatementBytes(parsed.statement),
        parsed.statement.signature.value,
        identity.publicKey
      )
    ).toBe(true);
  });

  it('emits and verifies a signed protected public lifecycle sidecar', async () => {
    const root = makeTempDir('protected-lifecycle');
    const input = writeScenarioInput(root);
    const output = join(root, 'output');
    const passwordFile = join(root, 'password.txt');
    writeFileSync(passwordFile, `${PROTECTED_PASSWORD}\n`, 'utf8');
    const { identity, keyPath } = await writeIdentityKey(root);
    const run = runPublisher([
      '--protected',
      '--in',
      input,
      '--out',
      output,
      '--base-url',
      'https://campaign.example/source',
      '--source-id',
      'acme-protected',
      '--revision',
      'r8',
      '--password-file',
      passwordFile,
      '--key',
      keyPath,
      '--key-id',
      'publisher-current',
      '--lifecycle',
      'withdrawn',
      '--lifecycle-sequence',
      '8',
      '--reason',
      'This source is no longer maintained.',
    ]);

    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(run.stdout).toContain('signed bootstrap and lifecycle notice');
    const sidecarText = readFileSync(join(output, 'lifecycle.json'), 'utf8');
    const parsed = parseSourceLifecycleStatement(JSON.parse(sidecarText));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error('Expected lifecycle sidecar');
    expect(parsed.statement.signature.keyId).toBe('publisher-current');
    expect(
      await verifyBytes(
        canonicalSourceLifecycleStatementBytes(parsed.statement),
        parsed.statement.signature.value,
        identity.publicKey
      )
    ).toBe(true);
    for (const secret of [
      PROTECTED_PASSWORD,
      'Private CLI Scenario',
      'private-cli-tag',
      'private-cli-id',
    ]) {
      expect(sidecarText).not.toContain(secret);
    }
  }, 30_000);

  it.each([
    [['--successor-url', 'https://example.test/new'], '--successor-url requires --lifecycle'],
    [['--reason', 'Moved'], '--reason requires --lifecycle'],
    [['--stamped-at', '2026-08-02T14:30:00Z'], '--stamped-at requires --lifecycle'],
    [['--lifecycle-sequence', '1'], '--lifecycle-sequence requires --lifecycle'],
  ])('rejects ancillary lifecycle flags before creating output: %j', (extra, message) => {
    const root = makeTempDir('lifecycle-ancillary');
    const input = writeScenarioInput(root);
    const output = join(root, 'output');
    const run = runPublisher([
      '--in',
      input,
      '--out',
      output,
      '--base-url',
      'https://publisher.example/source',
      ...extra,
    ]);
    expect(run.status).toBe(1);
    expect(`${run.stdout}\n${run.stderr}`).toContain(message);
    expect(existsSync(output)).toBe(false);
  });

  it('requires lifecycle signing before protected password acquisition or output creation', () => {
    const root = makeTempDir('lifecycle-key-required');
    const input = writeScenarioInput(root);
    for (const protectedFlag of [[], ['--protected']]) {
      const output = join(root, `output-${protectedFlag.length}`);
      const run = runPublisher([
        ...protectedFlag,
        '--in',
        input,
        '--out',
        output,
        '--base-url',
        'https://publisher.example/source',
        '--source-id',
        'acme/training',
        '--revision',
        'r7',
        '--lifecycle',
        'withdrawn',
        '--lifecycle-sequence',
        '1',
      ]);
      expect(run.status).toBe(1);
      expect(`${run.stdout}\n${run.stderr}`).toContain('--lifecycle requires --key');
      expect(run.stdout).not.toContain('Protected passphrase');
      expect(existsSync(output)).toBe(false);
    }
  });

  it.each([
    [['--lifecycle', 'replaced', '--lifecycle-sequence', '1'], 'missing-successor'],
    [
      [
        '--lifecycle',
        'active',
        '--lifecycle-sequence',
        '1',
        '--successor-url',
        'https://example.test/new',
      ],
      'unexpected-successor',
    ],
    [['--lifecycle', 'Active', '--lifecycle-sequence', '1'], 'unsupported-state'],
    [['--lifecycle', 'deprecated', '--lifecycle-sequence', '0'], 'invalid-sequence'],
    [
      ['--lifecycle', 'deprecated', '--lifecycle-sequence', '1', '--reason', ' padded'],
      'invalid-reason',
    ],
    [
      [
        '--lifecycle',
        'deprecated',
        '--lifecycle-sequence',
        '1',
        '--stamped-at',
        '2026-08-02T14:30:00.000Z',
      ],
      'invalid-stamp',
    ],
    [
      [
        '--lifecycle',
        'replaced',
        '--lifecycle-sequence',
        '1',
        '--successor-url',
        'http://example.test/new',
      ],
      'invalid-successor',
    ],
  ])('rejects invalid lifecycle flags before creating output: %j', async (extra, message) => {
    const root = makeTempDir('lifecycle-invalid');
    const input = writeScenarioInput(root);
    const output = join(root, 'output');
    const { keyPath } = await writeIdentityKey(root);
    const run = runPublisher([
      '--in',
      input,
      '--out',
      output,
      '--base-url',
      'https://publisher.example/source',
      '--source-id',
      'acme/training',
      '--revision',
      'r7',
      '--key',
      keyPath,
      ...extra,
    ]);
    expect(run.status).toBe(1);
    expect(`${run.stdout}\n${run.stderr}`).toContain(message);
    expect(existsSync(output)).toBe(false);
  });
});

describe('protected publisher password helpers', () => {
  it('removes exactly one terminal newline without trimming meaningful spaces', () => {
    expect(removeOneTerminalNewline('  secret value  \n')).toBe('  secret value  ');
    expect(removeOneTerminalNewline('secret\r\n')).toBe('secret');
    expect(removeOneTerminalNewline('secret\n\n')).toBe('secret\n');
    expect(removeOneTerminalNewline(' secret ')).toBe(' secret ');

    const root = makeTempDir('password-file');
    const passwordFile = join(root, 'password.txt');
    writeFileSync(passwordFile, `${PROTECTED_PASSWORD}\r\n`, 'utf8');
    expect(readPublisherPasswordFile(passwordFile)).toBe(PROTECTED_PASSWORD);
  });

  it('generates a deterministic 84-bit multiword passphrase from injected randomness', () => {
    const generated = generatePublisherPassphrase((length: number) =>
      Uint8Array.from({ length }, (_, index) => index)
    );
    expect(generated.split('-')).toHaveLength(14);
    expect(generated).toBe(
      'amber-anchor-apple-apron-atlas-bamboo-beacon-birch-bison-breeze-bronze-cactus-canyon-cedar'
    );
  });

  it('refuses a password command-line value without echoing it in the error', () => {
    const secret = 'do-not-echo-this-password';
    expect(() => parsePublisherArgs([`--password=${secret}`])).toThrow(/intentionally unsupported/);
    try {
      parsePublisherArgs(['--password', secret]);
    } catch (error) {
      expect(String(error)).not.toContain(secret);
    }
  });

  it('rejects duplicate and malformed options', () => {
    expect(() => parsePublisherArgs(['--in', 'one', '--in', 'two'])).toThrow(/Duplicate/);
    expect(() => parsePublisherArgs(['--protected=yes'])).toThrow(/does not accept a value/);
    expect(() => parsePublisherArgs(['--unknown', 'value'])).toThrow(/Unknown option/);
  });
});

describe('protected federation publisher CLI', () => {
  it('preserves password-file spaces/newline semantics and emits decryptable opaque output', async () => {
    const root = makeTempDir('protected-cli');
    const input = writeScenarioInput(root);
    const output = join(root, 'output');
    const passwordFile = join(root, 'password.txt');
    writeFileSync(passwordFile, `${PROTECTED_PASSWORD}\n`, 'utf8');

    const run = runPublisher([
      '--protected',
      '--in',
      input,
      '--out',
      output,
      '--base-url',
      'https://campaign.example/cli',
      '--source-id',
      'cli.source',
      '--revision',
      'r1',
      '--password-file',
      passwordFile,
      '--name',
      'CLI Campaign',
    ]);
    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(`${run.stdout}\n${run.stderr}`).not.toContain(PROTECTED_PASSWORD);

    const bootstrap = parseEncryptedMarketplaceBootstrap(
      readFileSync(join(output, 'index.json'), 'utf8')
    );
    const rootKey = await unwrapCatalogRootKey(
      {
        sourceId: bootstrap.sourceId,
        passphrase: PROTECTED_PASSWORD,
        slot: bootstrap.keySlots[0],
      },
      deriveArgon2idHashWasm
    );
    const catalogCiphertext = readFileSync(
      join(output, 'objects', `${bootstrap.catalog.objectId}.cynenc`)
    );
    const catalogPlaintext = await decryptMarketplaceObject({
      ciphertext: catalogCiphertext,
      plaintextSize: bootstrap.catalog.plaintextSize,
      rootKey,
      rootSalt: decodeBase64Url(bootstrap.rootSalt),
      identity: {
        sourceId: bootstrap.sourceId,
        objectId: bootstrap.catalog.objectId,
        kind: 'catalog',
      },
      noncePrefix: decodeBase64Url(bootstrap.catalog.noncePrefix),
    });
    const catalog = parseEncryptedMarketplaceCatalog(catalogPlaintext);
    expect(catalog.entries[0].ref).toEqual({
      sourceId: 'cli.source',
      scenarioId: 'private-cli-id',
    });
    expect(readdirSync(join(output, 'objects'))).toHaveLength(2);
    expect(readFileSync(join(output, 'index.json'), 'utf8')).not.toContain('Private CLI Scenario');
  }, 30_000);

  it('prints a generated passphrase exactly once and never writes it to output', () => {
    const root = makeTempDir('generated-cli');
    const input = writeScenarioInput(root);
    const output = join(root, 'output');
    const run = runPublisher([
      '--protected',
      '--in',
      input,
      '--out',
      output,
      '--base-url',
      'https://campaign.example/generated',
      '--source-id',
      'generated.source',
      '--revision',
      'r1',
      '--generate-passphrase',
    ]);
    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    const match = run.stdout.match(/Generated passphrase \(shown once\): ([a-z-]+)/);
    expect(match?.[1].split('-')).toHaveLength(14);
    const passphrase = match?.[1] ?? '';
    expect(run.stdout.split(passphrase)).toHaveLength(2);
    expect(readFileSync(join(output, 'index.json'), 'utf8')).not.toContain(passphrase);
    for (const name of readdirSync(join(output, 'objects'))) {
      expect(readFileSync(join(output, 'objects', name)).includes(Buffer.from(passphrase))).toBe(
        false
      );
    }
  }, 30_000);

  it('has no password value flag and refuses non-empty output before password work', () => {
    const root = makeTempDir('cli-refusals');
    const input = writeScenarioInput(root);
    const output = join(root, 'output');
    mkdirSync(output);
    writeFileSync(join(output, 'existing.txt'), 'keep', 'utf8');
    const secret = 'do-not-echo-this-password';

    const passwordFlag = runPublisher([
      '--protected',
      '--in',
      input,
      '--out',
      join(root, 'other-output'),
      '--base-url',
      'https://campaign.example/refusal',
      '--source-id',
      'refusal.source',
      '--revision',
      'r1',
      '--password',
      secret,
    ]);
    expect(passwordFlag.status).toBe(1);
    expect(`${passwordFlag.stdout}\n${passwordFlag.stderr}`).toContain(
      '--password is intentionally unsupported'
    );
    expect(`${passwordFlag.stdout}\n${passwordFlag.stderr}`).not.toContain(secret);

    const existingOutput = runPublisher([
      '--protected',
      '--in',
      input,
      '--out',
      output,
      '--base-url',
      'https://campaign.example/refusal',
      '--source-id',
      'refusal.source',
      '--revision',
      'r1',
      '--generate-passphrase',
    ]);
    expect(existingOutput.status).toBe(1);
    expect(`${existingOutput.stdout}\n${existingOutput.stderr}`).toContain('--force');
    expect(existingOutput.stdout).not.toContain('Generated passphrase');
    expect(readFileSync(join(output, 'existing.txt'), 'utf8')).toBe('keep');
  });
});
