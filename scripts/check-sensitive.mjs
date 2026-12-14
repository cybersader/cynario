#!/usr/bin/env node
/* global Buffer, console, process */
/**
 * Develop-in-the-open guard.
 *
 * Rejects any TRACKED file that contains machine/personal infra identifiers or
 * secrets, so "keep it defanged" is enforced by construction instead of by
 * remembering to scrub. This is rule #1 of the open-dev strategy
 * (knowledge-base/01-working/dd-2026-06-25-developing-in-the-open.md).
 *
 * Patterns are GENERIC (no real value hardcoded), so this script leaks nothing
 * and it nudges authors toward the `<placeholder>` convention: a literal
 * tailnet host trips it; `<host>.<tailnet>.ts.net` does not.
 *
 * Usage:
 *   node scripts/check-sensitive.mjs            # scan all tracked files
 *   node scripts/check-sensitive.mjs <files...> # scan specific files (pre-commit)
 *   node scripts/check-sensitive.mjs --public-snapshot --files-from files.nul
 * Exit 1 (with a redacted report) if anything matches.
 */
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const NUL = String.fromCharCode(0);

const FORBIDDEN_TRACKED_FILES = [
  { name: 'generated deploy config', re: /^cynario\.config\.json$/i },
  { name: 'generated TURN config', re: /^turnserver\.conf$/i },
  { name: 'generated room-relay compose', re: /^docker-compose\.room-relay\.yml$/i },
  { name: 'publisher private-key export', re: /(^|\/)[^/]*\.federation-key\.json$/i },
  { name: 'password handoff file', re: /(^|\/)[^/]*password[^/]*\.txt$/i },
];

const OCTET = /(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)/.source;
const PATTERNS = [
  {
    name: 'CGNAT IP (100.64/10)',
    // TURN deny lists use the two range boundaries, never assigned to hosts.
    re: new RegExp(
      String.raw`\b(?!100\.(?:64\.0\.0|127\.255\.255)(?![\d.]))100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.${OCTET}\.${OCTET}\b`
    ),
  },
  { name: 'tailnet host (*.ts.net)', re: /\b(?:[a-z0-9][a-z0-9-]*\.){1,8}ts\.net\b/i },
  // require a LETTER in the username so a redaction like `C:\Users\...` (ellipsis) passes
  {
    name: 'windows personal path (/mnt/c/Users/<real>)',
    re: /\/mnt\/c\/Users\/(?!<)[A-Za-z0-9._-]*[A-Za-z][A-Za-z0-9._-]*/,
  },
  {
    name: 'windows personal path (C:\\Users\\<real>)',
    re: /[A-Za-z]:\\Users\\(?!<)[A-Za-z0-9._-]*[A-Za-z][A-Za-z0-9._-]*/,
  },
  { name: 'private key block', re: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/ },
  { name: 'AWS access key id', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: 'Google API key', re: /\bAIza[\w-]{35}(?![\w-])/ },
  { name: 'Stripe live key', re: /\b[rs]k_live_[A-Za-z0-9]{20,}\b/ },
  { name: 'github token', re: /\b(?:gh[posru]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,})\b/ },
  {
    name: 'Cloudflare API token',
    // Legacy tokens have no unique prefix. Require a provider label, Wrangler assignment or Bearer context.
    re: /\b(?:cf[au]t_[\w-]{20,}|(?:(?:(?:cloudflare|cf)[_ -]?(?:api[_ -]?)?token|api_token)["']?\s*[:=]\s*["']?|Bearer\s+)[\w-]{40}(?![\w-]))/i,
  },
  {
    name: 'Cloudflare global API key',
    re: /\b(?:(?:cloudflare|cf)[_ -]?(?:global[_ -]?)?|global[_ -]?)api[_ -]?key["']?\s*[:=]\s*["']?[a-f0-9]{37}\b/i,
  },
  { name: 'JSON Web Token', re: /\beyJ[\w-]{5,}\.[\w-]+\.[\w-]+/ },
  { name: 'provider secret key', re: /\bsk-[\w-]{20,}/ },
  { name: 'npm token', re: /\bnpm_[A-Za-z0-9]{20,}/ },
  { name: 'Slack token', re: /\bxox[a-z]-[\w-]{10,}/i },
];

const PUBLIC_PATTERNS = [
  ...PATTERNS,
  { name: 'private image origin', re: /img\.home/i },
  { name: 'private repository name', re: /cynario[-]private/i },
  // Require an absolute path, not e.g. an import from a nested home component directory.
  {
    name: 'personal home path',
    re: /(?<![\w.-])\/(?:var\/home|home|Users)\/[\w.-]+(?=[/"'`\s:\])}]|$)/,
  },
  {
    name: 'private IP (RFC1918)',
    re: new RegExp(
      String.raw`\b(?:10\.${OCTET}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.${OCTET}\.${OCTET}\b`
    ),
  },
  {
    name: 'Cloudflare account identifier',
    re: /\b[0-9a-f]{32}\b/i,
    // A bare 32-hex string is also a common digest. Scope it to deployment tooling or account context.
    context: /deploy|cloudflare|accounts?[_ /-]?(?:id)?\b/i,
  },
];

const TURN_DENIED_RANGE =
  /(?:10\.0\.0\.0-10\.255\.255\.255|172\.16\.0\.0-172\.31\.255\.255|192\.168\.0\.0-192\.168\.255\.255)/
    .source;

// Review exceptions by exact repository path and match, never by directory. A second,
// unrelated match on the same line must still block publication.
const REVIEWED_MATCHES = [
  {
    path: 'knowledge-base/01-working/2026-06-25-defang-scan.md',
    reason: 'Historical audit records personal paths and hosts in the private repository only.',
    privateOnly: true,
    pattern: /^(tailnet host|windows personal path)/,
    lines: [64, 82, 86, 87, 93, 185, 194],
  },
  {
    path: 'knowledge-base/01-working/2026-06-25-defang-scan.md',
    reason: 'Two historical CGNAT examples. Any edit to either line requires fresh review.',
    privateOnly: true,
    pattern: /^CGNAT IP /,
    lineHashes: {
      83: '766652ff86215d5ece2c194055761e4461a301967e753de9cbb5e59acf2d0dee',
      186: '954357c70c1166e09603d5652dcd03e3d06d9714a1fe83f0df2e534cd8a8512d',
    },
  },
  ...[
    'relays/turn/turnserver.conf.example',
    'src/lib/selfHostSetup.ts',
    'src/lib/selfHostSetup.test.ts',
  ].map((path) => ({
    path,
    reason: 'TURN templates deny each complete RFC1918 block, not individual host addresses.',
    pattern: /^private IP \(RFC1918\)$/,
    fullLine: path.endsWith('.test.ts')
      ? new RegExp(`^    '${TURN_DENIED_RANGE}',$`)
      : new RegExp(`^denied-peer-ip=${TURN_DENIED_RANGE}$`),
  })),
  ...[
    'test-rig/README.md',
    'test-rig/fabric/entrypoint.sh',
    'test-rig/fabric/nat-session.mjs',
    'test-rig/fabric/nginx-fabric.conf',
    'test-rig/fabric/turnserver.conf',
    'test-rig/scenarios/config.direct.json',
    'test-rig/scenarios/config.relay.json',
  ].map((path) => ({
    path,
    reason: 'Isolated network namespace addresses documented in test-rig/README.md.',
    pattern: /^private IP \(RFC1918\)$/,
    value: /^10\.(?:90\.0\.(?:1|1[012]|2[12])|9[12]\.0\.(?:0|1|10))$/,
  })),
];
for (const entry of REVIEWED_MATCHES) {
  if (!entry.path?.trim() || !entry.reason?.trim())
    throw new Error('Missing review path or reason');
}

function isFinding(pattern, path, line, number, strict) {
  if (!pattern.re.test(line)) return false;
  if (pattern.context && !pattern.context.test(path) && !pattern.context.test(line)) return false;
  const exception = REVIEWED_MATCHES.find(
    (entry) =>
      entry.path === path && entry.pattern.test(pattern.name) && !(strict && entry.privateOnly)
  );
  if (!exception) return true;
  if (exception.fullLine) return !exception.fullLine.test(line);
  if (exception.lineHashes)
    return exception.lineHashes[number] !== createHash('sha256').update(line).digest('hex');
  if (exception.lines) return !exception.lines.includes(number);
  return line
    .match(new RegExp(pattern.re.source, `${pattern.re.flags}g`))
    .some((match) => !exception.value.test(match));
}

export function redactPathForStrict(path) {
  for (const { re } of PUBLIC_PATTERNS) {
    path = path.replace(new RegExp(re.source, `${re.flags}g`), '[redacted]');
  }
  return path;
}

function tracked() {
  return execSync('git ls-files -z', { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split(NUL)
    .filter(Boolean);
}

const decodeStrictTexts = (buf) => {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return [buf.subarray(2).toString('utf16le')];
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const body = buf.subarray(2);
    const swapped = Buffer.allocUnsafe(body.length - (body.length % 2));
    for (let i = 0; i + 1 < body.length; i += 2) {
      swapped[i] = body[i + 1];
      swapped[i + 1] = body[i];
    }
    return [swapped.toString('utf16le')];
  }
  const utf8 = buf.toString('utf8');
  if (!buf.includes(0)) return [utf8];
  // Also inspect UTF-16LE/BE views when NUL bytes appear (catches BOM-less UTF-16 text).
  const even = buf.length - (buf.length % 2);
  const views = [utf8];
  if (even >= 2) {
    views.push(buf.subarray(0, even).toString('utf16le'));
    const swapped = Buffer.allocUnsafe(even);
    for (let i = 0; i < even; i += 2) {
      swapped[i] = buf[i + 1];
      swapped[i + 1] = buf[i];
    }
    views.push(swapped.toString('utf16le'));
  }
  return views;
};

if (
  import.meta.main ??
  (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
) {
  const argv = process.argv.slice(2);
  // Snapshot scans include audits, samples, binaries and large files.
  // An explicit NUL-delimited manifest avoids argv limits and never consults another git tree.
  const strict = argv[0] === '--public-snapshot';
  if (strict) argv.shift();
  let files;
  if (argv[0] === '--files-from' && argv.length === 2) {
    files = readFileSync(argv[1], 'utf8').split(NUL).filter(Boolean);
  } else if (argv.some((arg) => arg.startsWith('--'))) {
    throw new Error(
      'Usage: check-sensitive.mjs [--public-snapshot] [--files-from manifest | files...]'
    );
  } else {
    if (strict && !argv.length)
      throw new Error('Public snapshot scan requires an explicit file list');
    files = argv.length ? argv : tracked();
  }
  if (strict && !files.length) throw new Error('Public snapshot file list must not be empty');
  const patterns = strict ? PUBLIC_PATTERNS : PATTERNS;
  const violations = [];
  for (const f of files) {
    const displayPath = relative(process.cwd(), f).replaceAll('\\', '/');
    const reportPath = redactPathForStrict(displayPath);
    const forbiddenFile = FORBIDDEN_TRACKED_FILES.find(({ re }) => re.test(displayPath));
    if (forbiddenFile) {
      violations.push({ file: reportPath, line: 1, name: forbiddenFile.name });
      continue;
    }
    if (strict) {
      for (const p of patterns) {
        if (p.re.test(displayPath)) {
          violations.push({
            file: reportPath,
            line: 1,
            name: `${p.name} (in filename)`,
          });
        }
      }
    }

    let st;
    try {
      st = statSync(f);
    } catch {
      if (strict) violations.push({ file: reportPath, line: 1, name: 'missing/unreadable file' });
      continue; // deleted/renamed
    }
    if (!st.isFile()) {
      if (strict) violations.push({ file: reportPath, line: 1, name: 'not a regular file' });
      continue;
    }
    if (!strict && st.size > 5 * 1024 * 1024) continue;
    let texts;
    try {
      if (strict) {
        texts = decodeStrictTexts(readFileSync(f));
      } else {
        const text = readFileSync(f, 'utf8');
        if (text.indexOf(NUL) !== -1) continue; // legacy binary exception
        texts = [text];
      }
    } catch {
      if (strict) violations.push({ file: reportPath, line: 1, name: 'unreadable file' });
      continue;
    }
    const seen = new Set();
    for (const text of texts) {
      text.split('\n').forEach((line, i) => {
        for (const p of patterns) {
          if (isFinding(p, displayPath, line, i + 1, strict)) {
            const key = `${i + 1}:${p.name}`;
            if (seen.has(key)) continue;
            seen.add(key);
            violations.push({
              file: reportPath,
              line: i + 1,
              name: p.name,
            });
          }
        }
      });
    }
  }

  if (violations.length) {
    console.error('\n✘ Sensitive content found in tracked files (develop-in-the-open guard):\n');
    for (const v of violations) {
      console.error(`  ${v.file}:${v.line}  [${v.name}]`);
    }
    console.error(
      '\nFix: redact private values or remove the file from the publication payload.\n'
    );
    process.exit(1);
  }
  console.log(`✓ no sensitive infra/secrets in ${files.length} tracked file(s)`);
}
