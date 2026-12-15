// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  planSnapshot,
  previewStagedPaths,
  stageSnapshot,
  scanSnapshot,
  validateOutput,
} from './export-public-snapshot.mjs';

const reviewPath = 'scripts/public-snapshot-paths.json';
const scanner = fileURLToPath(new URL('./check-sensitive.mjs', import.meta.url));
// Construct synthetic forbidden examples at runtime so the test source itself stays publishable.
const privateOrigin = ['img', 'home'].join('.');
const syntheticHost = ['fixture-node', 'example-tailnet', 'ts', 'net'].join('.');
const excluded = [
  '.github/ci-gates.json',
  '.github/CODEOWNERS',
  'scripts/check-release-base.mjs',
  'scripts/check-whats-new.mjs',
  'scripts/pagesDeployArtifact.mjs',
  'scripts/run-browser-gates.mjs',
  'src/lib/checkWhatsNew.test.ts',
  'src/lib/ciBrowserGates.test.ts',
  'src/lib/ciPlan.test.ts',
  'src/lib/ciWorkflowTriggers.test.ts',
  'src/lib/pagesDeployArtifact.test.ts',
  'src/lib/releasePreflight.test.ts',
  '.github/workflows/nested/future.yml',
  'tools/pages-deploy/nested/file',
  'scripts/ci-plan.mjs',
  'scripts/ci-plan-extra.mjs',
  'scripts/release-preflight.mjs',
  'scripts/release-preflight-extra.mjs',
  'knowledge-base/00-inbox/raw.md',
  'knowledge-base/01-working/2026-06-25-defang-scan.md',
  'knowledge-base/02-learnings/raw.md',
  'knowledge-base/03-reference/raw.md',
  'knowledge-base/04-archive/raw.md',
  '.private/raw.md',
  '.claude/settings.json',
  'design-catalog/raw.html',
  'design-review/raw.svg',
  'task_plan.md',
  'CLAUDE.md',
  'AGENTS.md',
  '_Start Here.md',
  'dev.bat',
  'image-nobg.svg',
  'docs/security-red-team-notes.md',
  'docs/security-red_team-notes.md',
  'docs/internal-only/notes.md',
  'docs/2026-06-25-defang-scan.md',
  'docs/releasing.md',
  'docs/research.md',
  'docs/open-questions.md',
  'docs/builder-workspace-map.html',
  'docs-site/src/assets/notes/private.svg',
  'docs-site/curated-notes.json',
  'scripts/flesh-ideation-2.mjs',
  'scripts/catalog-server.mjs',
  'scripts/check-public-snapshot-paths.mjs',
];
let scratch: string;
let repository: string;

function git(...args: string[]): string {
  return execFileSync(
    'git',
    [
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'user.name=Snapshot fixture',
      '-c',
      'user.email=fixture@example.invalid',
      ...args,
    ],
    { cwd: repository, encoding: 'utf8' }
  ).trim();
}

function write(path: string, text: string | Buffer): void {
  const target = join(repository, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
}

function commit(): void {
  git('add', '--all');
  git('commit', '--quiet', '-m', 'Synthetic snapshot fixture');
}

const srcExtensions = ['.astro', '.css', '.svelte', '.ts'];
function review(...paths: string[]): void {
  const exactPaths = ['LICENSE', 'README.md', 'scripts/tool.sh', ...paths];
  write(reviewPath, JSON.stringify({ srcExtensions, exactPaths }));
}

function scan(...args: string[]) {
  return spawnSync(process.execPath, [scanner, ...args], { cwd: repository, encoding: 'utf8' });
}

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'cynario-snapshot-test-'));
  repository = join(scratch, 'repo');
  mkdirSync(repository);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

describe('shared commands in the public snapshot', () => {
  const wrapper = fileURLToPath(new URL('./run-private.mjs', import.meta.url));
  const checker = 'scripts/check-public-snapshot-paths.mjs';
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [wrapper, ...args], { cwd: repository, encoding: 'utf8' });

  it('explains missing private commands and mockup sources', () => {
    write('scripts/share.mjs', 'throw new Error("should not start")');
    for (const args of [
      [checker],
      ['scripts/catalog-share.mjs'],
      ['--mockups', 'scripts/share.mjs'],
    ]) {
      const result = run(...args);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('not available in the public snapshot');
    }
  });

  it('skips only an absent private gate and forwards staged arguments and failures', () => {
    expect(run(checker, '--if-private', '--staged').status).toBe(0);
    review();
    expect(run(checker, '--if-private').status).toBe(1);
    write(checker, "process.exit(process.argv[2] === '--staged' ? 42 : 43)");
    expect(run(checker, '--if-private', '--staged').status).toBe(42);
  });
});

describe('optional curated documentation', () => {
  const manifest = 'docs-site/.curated-vault-manifest.json';
  const source = 'knowledge-base/02-learnings';
  const stage = () =>
    spawnSync(process.execPath, ['scripts/build-curated-docs-vault.mjs'], {
      cwd: repository,
      encoding: 'utf8',
    });

  beforeEach(() => {
    for (const file of ['build-curated-docs-vault.mjs', 'curated-docs-copy.mjs']) {
      write(`scripts/${file}`, readFileSync(new URL(file, import.meta.url)));
    }
  });

  it('clears stale pages from staging and writes an empty manifest without sources', () => {
    const stale = 'docs-site/.curated-vault/learnings/stale.md';
    write(stale, 'Old note');
    const result = stage();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe('Skipping curated notes: source directories are absent.');
    expect(existsSync(join(repository, stale))).toBe(false);
    expect(JSON.parse(readFileSync(join(repository, manifest), 'utf8')).files).toEqual([]);
  });

  it('still requires explicit review and stages only approved sources when available', () => {
    write(`${source}/example.md`, 'Example');
    expect(stage().status).toBe(1);
    write(
      'docs-site/curated-notes.json',
      JSON.stringify({
        version: 1,
        approvedRoots: [source],
        notes: [{ source: `${source}/example.md`, target: 'learnings/example.md' }],
      })
    );
    const result = stage();
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(repository, manifest), 'utf8')).fileCount).toBe(1);
    write(`${source}/example.md`, '---\nprivate: true\n---\nExample');
    expect(stage().status).toBe(1);
    expect(existsSync(join(repository, manifest))).toBe(false);
  });
});

describe('public snapshot selection and staging', () => {
  beforeEach(() => {
    git('init', '--quiet');
    write('README.md', 'Synthetic public documentation\n');
    write('LICENSE', 'Synthetic license fixture\n');
    write('scripts/tool.sh', '#!/bin/sh\nexit 0\n');
    chmodSync(join(repository, 'scripts/tool.sh'), 0o755);
    for (const path of excluded) write(path, `${syntheticHost}\n${privateOrigin}\n`);
    review(...excluded);
    commit();
  });

  it('keeps exclusions ahead of the manifest and leaves the repository unchanged', () => {
    const plan = planSnapshot(repository);
    expect(plan.head).toBe(git('rev-parse', 'HEAD'));
    expect(plan.excluded).toBe(excluded.length + 1);
    expect(plan.included.map(({ path }: { path: string }) => path)).toEqual([
      'LICENSE',
      'README.md',
      'scripts/tool.sh',
    ]);
    expect(git('status', '--porcelain')).toBe('');
  });

  it('requires exact approval for the root text lockfile and scans its contents', () => {
    write('bun.lock', '{ "lockfileVersion": 1 }\n');
    commit();
    expect(() => planSnapshot(repository)).toThrow('bun.lock');
    review(...excluded, 'bun.lock');
    commit();
    expect(planSnapshot(repository).included.map(({ path }: { path: string }) => path)).toContain(
      'bun.lock'
    );
    expect(scan('--public-snapshot', 'bun.lock').status).toBe(0);
    write('bun.lock', syntheticHost);
    const result = scan('--public-snapshot', 'bun.lock');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('tailnet host');
  });

  it('stages only committed blobs, with deterministic bytes, modes and no git history', () => {
    write('README.md', 'Dirty staged text must not be exported\n');
    git('add', 'README.md');
    write('public/untracked.txt', syntheticHost);
    const { included } = planSnapshot(repository);
    const copies = ['first', 'second'].map((name) => {
      const stage = join(scratch, name);
      mkdirSync(stage);
      const out = stageSnapshot(repository, stage, included);
      expect(existsSync(join(out, '.git'))).toBe(false);
      expect(existsSync(join(out, reviewPath))).toBe(false);
      expect(existsSync(join(out, 'public/untracked.txt'))).toBe(false);
      for (const path of excluded) expect(existsSync(join(out, path)), path).toBe(false);
      expect(readFileSync(join(out, 'README.md'), 'utf8')).toBe('Synthetic public documentation\n');
      expect(statSync(join(out, 'scripts/tool.sh')).mode & 0o777).toBe(0o755);
      expect(statSync(join(out, 'README.md')).mtimeMs).toBe(0);
      return readFileSync(join(out, 'README.md'));
    });
    expect(copies[0]).toEqual(copies[1]);
    expect(git('status', '--porcelain')).toContain('README.md');
  });

  it('lists missing and stale paths together, keeping staged approvals out of HEAD', () => {
    renameSync(join(repository, 'scripts/tool.sh'), join(repository, 'scripts/renamed.sh'));
    write('src/added.ts', 'Synthetic source');
    write('docs/new guide.md', 'Synthetic guide');
    git('add', '--all');
    expect(() => previewStagedPaths(repository)).toThrow('stale approval path(s) in index');
    expect(planSnapshot(repository).included).toHaveLength(3);
    commit();
    write(
      reviewPath,
      JSON.stringify({
        srcExtensions,
        exactPaths: ['LICENSE', 'README.md', 'docs/new guide.md', 'scripts/renamed.sh'],
      })
    );
    git('add', reviewPath);
    write(reviewPath, 'invalid worktree rules');
    expect(previewStagedPaths(repository)).toBe(5);
    expect(() => planSnapshot(repository)).toThrow(
      '2 unreviewed snapshot path(s) in HEAD:\n  docs/new guide.md\n  scripts/renamed.sh\n1 stale approval path(s) in HEAD:\n  scripts/tool.sh'
    );
    git('commit', '--quiet', '-m', 'Approve renamed fixture');
    expect(planSnapshot(repository).included).toHaveLength(5);
  });

  it('rejects stale approvals even without any new paths', () => {
    review('docs/missing.md');
    commit();
    expect(() => planSnapshot(repository)).toThrow(
      '1 stale approval path(s) in HEAD:\n  docs/missing.md'
    );
  });

  it('only approves configured text source under src by folder', () => {
    for (const ext of srcExtensions) write(`src/nested/file${ext}`, 'Synthetic source');
    commit();
    expect(planSnapshot(repository).included).toHaveLength(7);
    const other = [
      'src/notes.md',
      'src/image.png',
      'src/image.png.ts',
      'src/data.json',
      'src/code.js',
      'docs/new.ts',
      'docs-site/src/code.ts',
      'public/app.css',
      'samples/demo.ts',
      'scenarios/demo.ts',
      'scripts/utility.ts',
      'test-rig/demo.ts',
      'tools/demo.ts',
      '.github/demo.ts',
      'relays/demo.ts',
      'video/demo.ts',
      'test-scenarios/demo.ts',
      'vitest.config.ts',
    ];
    for (const path of other) write(path, 'Synthetic fixture');
    commit();
    expect(() => planSnapshot(repository)).toThrow(`${other.length} unreviewed snapshot path(s)`);
    review(...other);
    commit();
    expect(planSnapshot(repository).included).toHaveLength(7 + other.length);
  });

  it('checks source blobs for NUL bytes even beyond the first block and ignores worktree edits', () => {
    const path = 'src/data.ts';
    write(path, 'a'.repeat(16384) + '\0');
    commit();
    write(path, 'Plain text');
    expect(() => planSnapshot(repository)).toThrow(`  ${path}`);
    expect(() => previewStagedPaths(repository)).toThrow(`  ${path}`);
    review(path);
    git('add', reviewPath);
    git('commit', '--quiet', '-m', 'Review binary fixture');
    expect(planSnapshot(repository).included).toHaveLength(4);
  });

  it('refuses a submodule even under an approved source folder', () => {
    git(
      'update-index',
      '--add',
      '--cacheinfo',
      `160000,${git('rev-parse', 'HEAD')},src/external.ts`
    );
    git('commit', '--quiet', '-m', 'Synthetic gitlink');
    expect(() => planSnapshot(repository)).toThrow('Symlinks, submodules and special files');
    expect(() => previewStagedPaths(repository)).toThrow('Symlinks, submodules and special files');
  });

  it('redacts sensitive filenames in the new path report', () => {
    write(`docs/${privateOrigin}.md`, 'Synthetic guide');
    commit();
    expect(() => planSnapshot(repository)).toThrow('  docs/[redacted].md');
  });

  it('refuses unknown roots even with a matching manifest entry', () => {
    write('unreviewed/notes.md', 'Harmless text');
    review('unreviewed/notes.md');
    commit();
    expect(() => planSnapshot(repository)).toThrow('Unreviewed top-level path');
  });

  it('fails closed on a missing or malformed review manifest', () => {
    git('rm', reviewPath);
    commit();
    expect(() => planSnapshot(repository)).toThrow(/public-snapshot-paths/);
    for (const invalid of [
      '{',
      '{}',
      '[null]',
      JSON.stringify({ srcExtensions: ['.png'], exactPaths: [] }),
      JSON.stringify({ srcExtensions, exactPaths: [null] }),
      JSON.stringify({ srcExtensions, exactPaths: ['../notes.md'] }),
      JSON.stringify({ srcExtensions, exactPaths: [], folders: ['docs'] }),
    ]) {
      write(reviewPath, invalid);
      commit();
      expect(() => planSnapshot(repository)).toThrow('Invalid review manifest');
    }
  });

  it('refuses symlinks instead of reading external content', () => {
    symlinkSync('../README.md', join(repository, 'scripts/link'));
    review('scripts/link');
    commit();
    expect(() => planSnapshot(repository)).toThrow(
      'Symlinks, submodules and special files are refused'
    );
  });

  it('never overwrites an existing target or dangling symlink', () => {
    const out = join(scratch, 'existing');
    mkdirSync(out);
    writeFileSync(join(out, 'keep.txt'), 'Keep this');
    expect(() => validateOutput(out)).toThrow('Output already exists');
    expect(readFileSync(join(out, 'keep.txt'), 'utf8')).toBe('Keep this');
    const link = join(scratch, 'dangling');
    symlinkSync(join(scratch, 'missing'), link);
    expect(() => validateOutput(link)).toThrow('Output already exists');
  });
});

describe('sensitive content guard', () => {
  const fake = 'FAKE'.repeat(10);
  const syntheticAddress = [10, 90, 0, 12].join('.');
  const strict = '--public-snapshot';

  it.each([
    ['CGNAT IP', [100, 64, 0, 1].join('.')],
    ['CGNAT IP', [100, 127, 255, 254].join('.')],
    ['CGNAT IP', [100, 100, 1, 2].join('.')],
    ['CGNAT IP', [100, 64, 0, 0, 5].join('.')],
    ['AWS access key id', 'AKIA' + 'FAKE'.repeat(4)],
    ['AWS access key id', 'ASIA' + 'FAKE'.repeat(4)],
    ['Google API key', 'AIza' + 'a_'.repeat(17) + '-'],
    ['Stripe live key', 'sk_live_' + 'a1'.repeat(10)],
    ['Stripe live key', 'rk_live_' + fake],
    ['Cloudflare API token', `api_token = "${fake}"`],
    ['Cloudflare global API key', `CLOUDFLARE_GLOBAL_API_KEY="${'a'.repeat(37)}"`],
    ['Cloudflare global API key', `CF_API_KEY=${'f'.repeat(37)}`],
    ['windows personal path', ['C:', 'Users', 'fixture', 'project'].join('\\')],
    ['windows personal path', ['', 'mnt', 'c', 'Users', 'fixture', 'project'].join('/')],
    ['github token', 'ghp_' + fake],
    ['github token', 'github_pat_' + fake + '_' + fake],
    ['Cloudflare API token', `CLOUDFLARE_API_TOKEN="${fake}"`],
    ['Cloudflare API token', `"cf_api_token": "${fake}"`],
    ['Cloudflare API token', `Authorization: Bearer ${fake}`],
    ['Cloudflare API token', 'cfat_' + fake],
    ['Cloudflare API token', 'cfut_' + fake],
    ['JSON Web Token', ['eyJ' + fake, 'eyJ' + fake, fake].join('.')],
    ['provider secret key', 'sk-' + fake],
    ['provider secret key', 'sk-proj-' + fake],
    ['npm token', 'npm_' + fake],
    ['Slack token', 'xoxb-' + fake],
    ['Slack token', 'xoxp-' + fake],
    ['private key block', ['-----BEGIN', 'PRIVATE KEY-----'].join(' ')],
    ['private key block', ['-----BEGIN', 'OPENSSH PRIVATE KEY-----'].join(' ')],
    ['private key block', ['-----BEGIN', 'PGP PRIVATE KEY BLOCK-----'].join(' ')],
    ['tailnet host', syntheticHost],
    ['tailnet host', ['fixture', 'ts', 'net'].join('.')],
  ])('blocks %s in both modes without printing the match', (name, value) => {
    write('samples/synthetic.txt', `Header\n${value}\n`);
    for (const args of [[], [strict]]) {
      const result = scan(...args, 'samples/synthetic.txt');
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(`samples/synthetic.txt:2  [${name}`);
      expect(result.stderr).not.toContain(value);
      expect(result.stderr).not.toContain(fake);
    }
  });

  it.each([
    ['private image origin', privateOrigin],
    ['private repository name', ['cynario', 'private'].join('-')],
    ['Cloudflare account identifier', 'face'.repeat(8)],
    ['personal home path', ['', 'home', 'fixture', 'project'].join('/')],
    ['personal home path', ['', 'Users', 'fixture', 'project'].join('/')],
    ['private IP', syntheticAddress],
    ['private IP', [172, 16, 0, 1].join('.')],
    ['private IP', [172, 31, 255, 255].join('.')],
    ['private IP', [192, 168, 0, 1].join('.')],
  ])('reserves %s for the strict publication scan', (name, value) => {
    const file = 'tools/pages-deploy/deploy.mjs';
    write(file, `Header\n${value}\n`);
    expect(scan(file).status).toBe(0);
    const result = scan(strict, file);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`${file}:2  [${name}`);
    expect(result.stderr).not.toContain(value);
  });

  it.each(['home', 'Users', 'var/home'])(
    'detects bare and delimited personal paths under %s',
    (root) => {
      const path = ['', root, 'fixture'].join('/');
      const endings = ['', '/project', '"', "'", '`', ' text', ':42', ']', ')', '}'];
      write('docs/setup.md', endings.map((suffix) => path + suffix).join('\n'));
      const result = scan(strict, 'docs/setup.md');
      expect(result.status).toBe(1);
      expect(result.stderr.match(/\[personal home path\]/g)).toHaveLength(endings.length);
      expect(result.stderr).not.toContain(path);
    }
  );

  it('recognizes a labeled account identifier outside deployment files', () => {
    write('docs/setup.md', `ACCOUNT_ID=${'face'.repeat(8)}`);
    expect(scan(strict, 'docs/setup.md').stderr).toContain('Cloudflare account identifier');
  });

  it('allows both CGNAT range boundaries and the TURN deny list in both modes', () => {
    const first = [100, 64, 0, 0].join('.');
    const last = [100, 127, 255, 255].join('.');
    const file = 'samples/turn.conf';
    write(file, `${first}\n${last}\ndenied-peer-ip=${first}-${last}\n`);
    for (const args of [[], [strict]]) {
      const result = scan(...args, file);
      expect(result.status, result.stderr).toBe(0);
    }
  });

  it('permits only exact full RFC1918 deny lines in the three TURN files', () => {
    const files = [
      'relays/turn/turnserver.conf.example',
      'src/lib/selfHostSetup.ts',
      'src/lib/selfHostSetup.test.ts',
    ];
    const ranges = [
      [
        [10, 0, 0, 0],
        [10, 255, 255, 255],
      ],
      [
        [172, 16, 0, 0],
        [172, 31, 255, 255],
      ],
      [
        [192, 168, 0, 0],
        [192, 168, 255, 255],
      ],
    ].map(([first, last]) => `${first.join('.')}-${last.join('.')}`);
    const directives = ranges.map((range) => `denied-peer-ip=${range}`);
    write(files[0], directives.join('\n'));
    write(files[1], directives.join('\n'));
    write(files[2], ranges.map((range) => `    '${range}',`).join('\n'));
    expect(scan(strict, ...files).status).toBe(0);
    write('docs/turn.md', directives[0]);
    expect(scan(strict, 'docs/turn.md').stderr).toContain('private IP');
    write(files[0], `${directives[0].slice(0, -1)}4\n${directives[1]} ${syntheticAddress}\n`);
    expect(scan(strict, files[0]).stderr.match(/\[private IP/g)).toHaveLength(2);
  });

  it('allows placeholders, unrelated digests, imports and addresses outside private ranges', () => {
    write(
      'docs/public.md',
      [
        '<host>.<tailnet>.ts.net',
        '/home/<user>/',
        '/Users/<user>/',
        'src/home/section/path',
        'face'.repeat(8),
        ...[
          [172, 15, 0, 1],
          [172, 32, 0, 1],
          [100, 63, 255, 255],
          [100, 128, 0, 1],
          [192, 168, 1, 256],
        ].map((parts) => parts.join('.')),
      ].join('\n')
    );
    const result = scan(strict, 'docs/public.md');
    expect(result.status, result.stderr).toBe(0);
  });

  it('exempts only the reviewed address in the reviewed fixture, even on a mixed line', () => {
    const path = 'test-rig/fabric/entrypoint.sh';
    write(path, syntheticAddress);
    expect(scan(strict, path).status).toBe(0);
    write('test-rig/another.sh', syntheticAddress);
    expect(scan(strict, 'test-rig/another.sh').status).toBe(1);
    write(path, `${syntheticAddress} ${[10, 99, 0, 1].join('.')} ${syntheticHost}`);
    const result = scan(strict, path);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('private IP');
    expect(result.stderr).toContain('tailnet host');
  });

  it('scans NUL-containing files and files above the legacy size limit', () => {
    write(
      'public/large.bin',
      Buffer.concat([Buffer.alloc(6 * 1024 * 1024), Buffer.from(syntheticHost)])
    );
    const result = scan(strict, 'public/large.bin');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('tailnet host');
  });

  it('requires an explicit strict file list and fails on missing files', () => {
    const emptyManifest = join(scratch, 'empty.nul');
    writeFileSync(emptyManifest, '');
    for (const args of [[], ['missing.md'], ['--files-from', emptyManifest]]) {
      expect(scan(strict, ...args).status).not.toBe(0);
    }
  });

  it('rejects sensitive identifiers in filenames and redacts them from output', () => {
    const path = `docs/${privateOrigin}.md`;
    write(path, 'Harmless body text\n');
    const result = scan(strict, path);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('private image origin (in filename)');
    expect(result.stderr).not.toContain(privateOrigin);
  });

  it.each(['LE', 'BE'])('rejects UTF-16%s encoded sensitive text', (order) => {
    const text = Buffer.from(`\ufeffhttps://${privateOrigin}/leak.png\n`, 'utf16le');
    write('docs/utf16.txt', order === 'BE' ? text.swap16() : text);
    const result = scan(strict, 'docs/utf16.txt');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('private image origin');
    expect(result.stderr).not.toContain(privateOrigin);
  });

  it('never exempts the private audit in strict mode or an unrelated token in either mode', () => {
    const path = 'knowledge-base/01-working/2026-06-25-defang-scan.md';
    write(path, '\n'.repeat(81) + syntheticHost);
    expect(scan(path).status).toBe(0);
    const result = scan(strict, path);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('tailnet host');
    expect(result.stderr).not.toContain(syntheticHost);
    for (const line of [83, 186]) {
      write(path, '\n'.repeat(line - 1) + [100, 64, 0, 1].join('.'));
      expect(scan(path).stderr).toContain('CGNAT IP');
      expect(scan(strict, path).stderr).toContain('CGNAT IP');
    }
    write(path, '\n'.repeat(81) + 'npm_' + fake);
    expect(scan(path).status).toBe(1);
  });
});

describe('strict scan of a staged payload', () => {
  const runScan = () => scanSnapshot(scratch, repository, [{ path: 'README.md' }]);
  beforeEach(() => {
    write('README.md', 'Synthetic guide');
    vi.stubEnv('PATH', scratch);
  });

  function tool(name: string, status: number) {
    writeFileSync(
      join(scratch, name),
      `#!/bin/sh\nprintf '%s\\n' "$@" > "$0.args"\nexit ${status}\n`,
      { mode: 0o755 }
    );
  }

  it('stops on a surviving private origin before accepting the staged payload', () => {
    write('README.md', `https://${privateOrigin}/private.png\n`);
    const report = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(runScan).toThrow('Strict sensitive scan failed');
    expect(report).toHaveBeenCalledWith(expect.stringContaining('private image origin'));
    expect(report).not.toHaveBeenCalledWith(expect.stringContaining(privateOrigin));
  });

  it('warns and continues if neither independent scanner is installed', () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(runScan()).toBe('skipped');
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('independent scan skipped'));
  });

  it('prefers Gitleaks and scans only the staged directory', () => {
    tool('gitleaks', 0);
    tool('trufflehog', 1);
    expect(runScan()).toBe('gitleaks');
    expect(readFileSync(join(scratch, 'gitleaks.args'), 'utf8').trim().split('\n')).toEqual([
      'dir',
      '--no-banner',
      '--redact',
      repository,
    ]);
    expect(existsSync(join(scratch, 'trufflehog.args'))).toBe(false);
  });

  it('falls back to offline TruffleHog with findings configured to fail', () => {
    tool('trufflehog', 0);
    expect(runScan()).toBe('trufflehog');
    expect(readFileSync(join(scratch, 'trufflehog.args'), 'utf8').trim().split('\n')).toEqual([
      'filesystem',
      '--no-update',
      '--no-verification',
      '--fail',
      repository,
    ]);
  });

  it.each([
    ['gitleaks', 1],
    ['trufflehog', 183],
    ['gitleaks', 2],
  ] as const)('fails closed when %s exits with status %i', (name, status) => {
    tool(name, status);
    expect(runScan).toThrow(`${name} reported findings or failed`);
  });
});
