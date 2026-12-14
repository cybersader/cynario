#!/usr/bin/env node
/* global console, process */
/**
 * Local, review-candidate export of tracked HEAD blobs. Never publishes or copies git history.
 *
 * EXCLUSION MANIFEST (denials take precedence over the candidate roots below):
 * - knowledge-base/**: ALL raw notes, including 00-inbox/, 01-working/, archives,
 *   2026-06-25-defang-scan.md and internal security/red-team notes. No raw-note exceptions.
 * - .private/**, .claude/**, design-catalog/**, design-review/**: private staging and tooling.
 * - task_plan.md, CLAUDE.md, AGENTS.md, _Start Here.md: private workspace instructions/history.
 * - image*.svg and *.bat at root: internal design sources and workstation launchers.
 * - docs/releasing.md: private release procedure.
 * - docs/research.md, docs/open-questions.md, docs/builder-workspace-map.html: internal planning.
 * - docs-site/src/assets/notes/** and docs-site/curated-notes.json: note mirrors and source paths.
 * - scripts/{build-builder-personas,build-catalog-index,build-flow-diagram,build-userflows,
 *   catalog-server,catalog-share,extract-flows,extract-taxonomy,fix-overlap,flesh-ideation*,
 *   process-obsidian-export,reconcile-doc,scene-to-svg,taxonomy-doc,wsl-run}.*:
 *   internal design/notes/workstation helpers.
 * - Any path component containing defang-scan, red-team, red_team, redteam or internal-only.
 * - .github/workflows/**, .github/{ci-gates.json,CODEOWNERS}, tools/pages-deploy/**,
 *   production CI and release scripts and their dedicated tests: private build infrastructure.
 * - scripts/public-snapshot-paths.json: private record of reviewed candidate paths.
 * - Each candidate needs an approved root and either a source rule or an exact path in that commit.
 * - scripts/check-public-snapshot-paths.mjs: private pre-commit and CI check for these rules.
 *
 * This is a content-scanned candidate, NOT publication approval or a build/license audit.
 * Preserve destination history, community files and public CI separately.
 * Usage: node scripts/export-public-snapshot.mjs --dry-run
 *        node scripts/export-public-snapshot.mjs --out .private/public-snapshot
 * Output must not exist. Dry-run performs the same export and strict scan in temporary storage.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { redactPathForStrict } from './check-sensitive.mjs';

const REVIEW_PATH = 'scripts/public-snapshot-paths.json';

const EXCLUDED_ROOTS = new Set([
  'knowledge-base',
  '.private',
  '.claude',
  'design-catalog',
  'design-review',
]);
const EXCLUDED_FILES = new Set([
  REVIEW_PATH,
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
  'scripts/check-public-snapshot-paths.mjs',
  'task_plan.md',
  'CLAUDE.md',
  'AGENTS.md',
  '_Start Here.md',
  'docs-site/curated-notes.json',
  'docs/releasing.md',
  'docs/research.md',
  'docs/open-questions.md',
  'docs/builder-workspace-map.html',
]);
const INTERNAL_HELPERS =
  /^scripts\/(?:build-builder-personas|build-catalog-index|build-flow-diagram|build-userflows|catalog-server|catalog-share|extract-flows|extract-taxonomy|fix-overlap|flesh-ideation(?:-\d+)?|process-obsidian-export|reconcile-doc|scene-to-svg|taxonomy-doc|wsl-run)\.[^/]+$/;
const CANDIDATE_ROOTS = new Set([
  '.github',
  '.husky',
  'docs',
  'docs-site',
  'patches',
  'public',
  'publishable',
  'relays',
  'samples',
  'scenarios',
  'schemas',
  'scripts',
  'src',
  'test-rig',
  'test-scenarios',
  'tools',
  'video',
]);
const CANDIDATE_FILES = new Set([
  '.dockerignore',
  '.gitattributes',
  '.gitignore',
  '.prettierignore',
  '.prettierrc',
  'astro.config.mjs',
  'bun.lock',
  'CODE_OF_CONDUCT.md',
  'CONTRIBUTING.md',
  'cynario.config.example.json',
  'docker-compose.yml',
  'Dockerfile',
  'eslint.config.js',
  'LICENSE',
  'nginx.conf',
  'nginx-security-headers.conf',
  'NOTICE',
  'package.json',
  'README.md',
  'SECURITY.md',
  'tailwind.config.mjs',
  'THIRD-PARTY-NOTICES.md',
  'tsconfig.json',
  'vite.scorm12.config.ts',
  'vitest.config.ts',
]);

function isExcluded(path) {
  return (
    EXCLUDED_ROOTS.has(path.split('/')[0]) ||
    EXCLUDED_FILES.has(path) ||
    /(^|\/)[^/]*(?:defang-scan|red[-_]?team|internal-only)[^/]*(\/|$)/i.test(path) ||
    /^(?:image[^/]*\.svg|[^/]+\.bat)$/i.test(path) ||
    path.startsWith('.github/workflows/') ||
    path.startsWith('tools/pages-deploy/') ||
    /^scripts\/(?:ci-plan|release-preflight)[^/]*\.mjs$/.test(path) ||
    path.startsWith('docs-site/src/assets/notes/') ||
    INTERNAL_HELPERS.test(path)
  );
}

function git(args, options = {}) {
  return execFileSync('git', args, { maxBuffer: 512 * 1024 * 1024, ...options });
}

export function validateOutput(out) {
  if (out) {
    // lstat also detects dangling symlinks. Never merge with, overwrite or delete a target.
    try {
      lstatSync(out);
      throw new Error('Output already exists; choose a new directory');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (!existsSync(dirname(out))) throw new Error('Output parent directory must already exist');
  }
}

function isSupportedPath(path) {
  return (
    typeof path === 'string' &&
    ![...path].some(
      (char) => char === '\\' || char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127
    ) &&
    !path.split('/').some((part) => !part || part === '.' || part === '..')
  );
}

// The hook previews the proposed tree only. Export and CI always pin a committed tree.
function readCandidates(repository, head) {
  const args = head ? ['ls-tree', '-rz', '--full-tree', head] : ['ls-files', '--stage', '-z'];
  const tree = git(args, { cwd: repository, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      // Normalize stage-zero index entries to ls-tree format. Other stages are unresolved conflicts.
      if (!head) line = line.replace(/^(\d+) ([a-f0-9]+) 0\t/, '$1 blob $2\t');
      const match = /^(\d+) (\w+) ([a-f0-9]+)\t(.+)$/s.exec(line);
      if (!match || !['blob', 'commit'].includes(match[2]))
        throw new Error('Invalid or unmerged git entry');
      const [, mode, type, oid, path] = match;
      if (!isSupportedPath(path)) throw new Error('Unsupported path in tracked tree');
      return { mode, type, oid, path };
    });
  const included = tree.filter(({ path }) => !isExcluded(path));
  if (!included.length) throw new Error('Snapshot has no candidate files');
  return { tree, included };
}

const SOURCE_EXTENSIONS = new Set(['.astro', '.css', '.svelte', '.ts']);
// Also require review for media with a source suffix, e.g. a renamed image.png.ts.
const BINARY_EXTENSION =
  /\.(?:avif|bin|gif|ico|jpe?g|mov|mp[34]|ogg|pdf|png|svg|ttf|wasm|wav|web[mp]|woff2?|zip)$/i;

function readRules(repository, entry) {
  let rules;
  try {
    if (!entry || !['100644', '100755'].includes(entry.mode)) throw new Error();
    rules = JSON.parse(
      git(['cat-file', 'blob', entry.oid], {
        cwd: repository,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      })
    );
  } catch {
    throw new Error(`Invalid review manifest: ${REVIEW_PATH} is missing or unreadable`);
  }
  const { srcExtensions, exactPaths } = rules ?? {};
  if (
    !Array.isArray(srcExtensions) ||
    !Array.isArray(exactPaths) ||
    Object.keys(rules).length !== 2 ||
    !srcExtensions.every((ext) => SOURCE_EXTENSIONS.has(ext)) ||
    !exactPaths.every(isSupportedPath) ||
    new Set(exactPaths).size !== exactPaths.length ||
    new Set(srcExtensions).size !== srcExtensions.length
  )
    throw new Error(`Invalid review manifest: ${REVIEW_PATH}`);
  return { srcExtensions, exactPaths: new Set(exactPaths) };
}

function checkCandidates(repository, head) {
  const { tree, included } = readCandidates(repository, head);
  const { srcExtensions, exactPaths } = readRules(
    repository,
    tree.find(({ path }) => path === REVIEW_PATH)
  );
  const unreviewed = [];
  const source = [];
  for (const entry of included) {
    const { path, type, mode } = entry;
    if (type !== 'blob' || !['100644', '100755'].includes(mode)) {
      throw new Error(
        `Symlinks, submodules and special files are refused: ${redactPathForStrict(path)}`
      );
    }
    const root = path.split('/')[0];
    if (!CANDIDATE_FILES.has(path) && !(path.includes('/') && CANDIDATE_ROOTS.has(root))) {
      unreviewed.push(`${redactPathForStrict(path)} (Unreviewed top-level path)`);
    } else if (!exactPaths.has(path)) {
      const ext = posix.extname(path);
      if (
        root === 'src' &&
        srcExtensions.includes(ext) &&
        !BINARY_EXTENSION.test(path.slice(0, -ext.length))
      ) {
        source.push(entry);
      } else unreviewed.push(redactPathForStrict(path));
    }
  }
  // A source-looking name never approves a binary blob. Inspect the entire object in one Git batch.
  for (const { entry, content } of readBlobs(repository, source)) {
    if (content.includes(0)) unreviewed.push(redactPathForStrict(entry.path));
  }
  for (const { path } of tree) exactPaths.delete(path);
  const problems = [];
  for (const [label, paths] of [
    ['unreviewed snapshot', unreviewed],
    ['stale approval', [...exactPaths].map(redactPathForStrict)],
  ]) {
    if (paths.length)
      problems.push(
        `${paths.length} ${label} path(s) in ${head ? 'HEAD' : 'index'}:\n  ${paths.sort().join('\n  ')}`
      );
  }
  if (problems.length) throw new Error(problems.join('\n'));
  return { head, included, excluded: tree.length - included.length };
}

export function planSnapshot(repository) {
  const head = git(['rev-parse', '--verify', 'HEAD^{commit}'], {
    cwd: repository,
    encoding: 'utf8',
  }).trim();
  return checkCandidates(repository, head);
}

// Return only the count. The index preview never supplies a plan to the exporter.
export function previewStagedPaths(repository) {
  return checkCandidates(repository, null).included.length;
}

function* readBlobs(repository, included) {
  if (!included.length) return;
  // Read immutable objects by OID in one batch, never files from the working directory/index.
  const blobs = git(['cat-file', '--batch'], {
    cwd: repository,
    input: included.map(({ oid }) => oid).join('\n') + '\n',
  });
  let offset = 0;
  for (const entry of included) {
    const end = blobs.indexOf(10, offset);
    const header = blobs.subarray(offset, end).toString('utf8');
    const match = /^([a-f0-9]+) blob (\d+)$/.exec(header);
    if (!match || match[1] !== entry.oid) throw new Error('Git blob batch did not match tree');
    const size = Number(match[2]);
    const content = blobs.subarray(end + 1, end + 1 + size);
    if (content.length !== size || blobs[end + 1 + size] !== 10) {
      throw new Error('Truncated git blob batch');
    }
    offset = end + 2 + size;
    yield { entry, content };
  }
}

export function stageSnapshot(repository, stage, included) {
  const payload = join(stage, 'payload');
  mkdirSync(payload);
  for (const { entry, content } of readBlobs(repository, included)) {
    const target = join(payload, entry.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, { flag: 'wx' });
    chmodSync(target, entry.mode === '100755' ? 0o755 : 0o644);
    utimesSync(target, 0, 0);
  }
  return payload;
}

function independentScan(payload) {
  // Never forward scanner output: reports may contain matched secrets. Disable online verification.
  for (const [tool, args] of [
    ['gitleaks', ['dir', '--no-banner', '--redact', payload]],
    ['trufflehog', ['filesystem', '--no-update', '--no-verification', '--fail', payload]],
  ]) {
    const result = spawnSync(tool, args, { stdio: 'ignore' });
    if (result.error?.code === 'ENOENT') continue;
    if (result.error || result.status !== 0)
      throw new Error(`${tool} reported findings or failed; snapshot refused`);
    return tool;
  }
  console.warn('Warning: independent scan skipped. Neither gitleaks nor trufflehog is on PATH.');
  return 'skipped';
}

export function scanSnapshot(stage, payload, included) {
  const manifest = join(stage, 'files.nul');
  writeFileSync(manifest, included.map(({ path }) => path).join('\0') + '\0');
  const scan = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL('./check-sensitive.mjs', import.meta.url)),
      '--public-snapshot',
      '--files-from',
      manifest,
    ],
    { cwd: payload, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }
  );
  if (scan.error || scan.status !== 0) {
    // Scanner diagnostics are redacted. Never print blob contents or a raw subprocess error.
    if (scan.stderr) process.stderr.write(scan.stderr);
    throw new Error('Strict sensitive scan failed; no output snapshot retained');
  }
  return independentScan(payload);
}

function main() {
  const args = process.argv.slice(2);
  const dryRun = args.length === 1 && args[0] === '--dry-run';
  if (!dryRun && !(args.length === 2 && args[0] === '--out' && args[1])) {
    throw new Error('Usage: export-public-snapshot.mjs --dry-run | --out <new-directory>');
  }
  const out = dryRun ? null : resolve(args[1]);
  validateOutput(out);
  const repository = process.cwd();
  const { head, included, excluded } = planSnapshot(repository);
  const stage = mkdtempSync(join(out ? dirname(out) : tmpdir(), '.cynario-snapshot-'));
  try {
    const payload = stageSnapshot(repository, stage, included);
    const independent = scanSnapshot(stage, payload, included);
    if (out) {
      // A concurrent target creation must not cause a merge with unrelated files.
      if (existsSync(out)) throw new Error('Output appeared during export; refusing replacement');
      renameSync(payload, out);
    }
    console.log(
      JSON.stringify({
        mode: dryRun ? 'dry-run' : 'export',
        head,
        included: included.length,
        excluded,
        independentScan: independent,
        sensitiveScan: 'passed',
        publicationApproved: false,
        ...(out ? { out } : {}),
      })
    );
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (
  import.meta.main ??
  (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
) {
  try {
    main();
  } catch (error) {
    console.error(`Snapshot refused: ${error.message}`);
    process.exitCode = 1;
  }
}
