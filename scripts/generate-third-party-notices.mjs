#!/usr/bin/env node
/* global console, process */
/**
 * Reproducible inventory from package.json, installed dependencies and tracked public assets.
 * Run after `bun install --frozen-lockfile`. No network calls, timestamps or absolute paths.
 * --check rejects stale output; --strict additionally rejects unresolved review flags.
 * The dependency closure is conservative, not a claim that every package is in a browser bundle.
 * Separate docs-site, relay/test-rig and deployment package manifests need their own release audit.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSync as openFont } from 'fontkit';
import { format } from 'prettier';
import { elkNotices, reviewLicense } from './thirdPartyNotices.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = join(root, 'THIRD-PARTY-NOTICES.md');
const flags = process.argv.slice(2);
if (flags.some((flag) => !['--check', '--strict'].includes(flag))) {
  throw new Error('Usage: generate-third-party-notices.mjs [--check] [--strict]');
}
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
// Astro and @astrojs/svelte ship client hydration and renderer code into browser bundles,
// so keep them in the conservative runtime inventory rather than build-only.
const BUILD_ROOTS = new Set(['@astrojs/check', '@astrojs/tailwind', 'tailwindcss']);
// Validator generator emits Ajv runtime code into the application.
const GENERATED_RUNTIME_ROOTS = new Set(['ajv']);
const review = new Set();
const omittedOptional = new Set();
const packages = new Map();
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (values) => [...values].sort(compare);
const portable = (path) => relative(root, path).split('\\').join('/');
const escape = (value) =>
  String(value ?? 'Not declared')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('|', '&#124;')
    .replace(/[\r\n]+/g, ' ');

function resolvePackage(name, from) {
  let directory = from;
  while (true) {
    const candidate = join(directory, 'node_modules', name, 'package.json');
    if (existsSync(candidate)) return realpathSync(candidate);
    if (directory === root) break;
    const parent = dirname(directory);
    if (parent === directory || !parent.startsWith(root)) break;
    directory = parent;
  }
  return null;
}

function licenseTextFiles(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .filter(
      (file) => file.isFile() && /^(?:licen[cs]e|copying|notice)(?:[._-].*)?$/i.test(file.name)
    )
    .map((file) => join(directory, file.name))
    .sort(compare);
}

function visit(name, from, usage, optional = false) {
  const manifest = resolvePackage(name, from);
  if (!manifest) {
    if (optional) {
      omittedOptional.add(name);
      return;
    }
    throw new Error(`Missing dependency ${name}; run bun install --frozen-lockfile`);
  }
  let record = packages.get(manifest);
  if (!record) {
    const data = JSON.parse(readFileSync(manifest, 'utf8'));
    const files = licenseTextFiles(dirname(manifest));
    const license = reviewLicense(data, files);
    record = { data, files, usage: new Set(), manifest, license };
    packages.set(manifest, record);
    const id = `${data.name}@${data.version}`;
    if (license.status) review.add(`${id}: ${license.status}`);
    if (!files.length && !license.supplement) review.add(`${id}: no top-level license/notice text`);
  }
  if (record.usage.has(usage)) return;
  record.usage.add(usage);
  const dependencies = {
    ...record.data.dependencies,
    ...record.data.optionalDependencies,
  };
  for (const dependency of sorted(Object.keys(dependencies))) {
    visit(
      dependency,
      dirname(manifest),
      usage,
      Object.hasOwn(record.data.optionalDependencies ?? {}, dependency)
    );
  }
}

for (const name of sorted(Object.keys(pkg.dependencies ?? {}))) {
  visit(name, root, BUILD_ROOTS.has(name) ? 'build' : 'runtime');
}
for (const name of sorted(Object.keys(pkg.devDependencies ?? {}))) {
  visit(name, root, 'build');
  if (GENERATED_RUNTIME_ROOTS.has(name)) visit(name, root, 'runtime');
}

const records = [...packages.values()].sort((a, b) =>
  compare(
    `${a.data.name}@${a.data.version}:${portable(a.manifest)}`,
    `${b.data.name}@${b.data.version}:${portable(b.manifest)}`
  )
);
const runtime = records.filter((record) => record.usage.has('runtime'));
const build = records.filter((record) => !record.usage.has('runtime'));

function table(rows) {
  return [
    '| Package | Version | SPDX declaration | Author / copyright evidence | Repository | License files |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows.map(({ data, files, license }) => {
      const author = typeof data.author === 'object' ? data.author.name : data.author;
      const repository =
        typeof data.repository === 'object' ? data.repository.url : data.repository;
      const copyright = files.flatMap((file) =>
        readFileSync(file, 'utf8')
          .split('\n')
          .filter((line) => /^\s*(?:copyright|\(c\))/i.test(line))
      );
      const attribution =
        license.supplement?.copyright ??
        (copyright.length
          ? sorted(new Set(copyright.map((line) => line.trim()))).join('; ')
          : author);
      const locations = license.supplement ? 'Supplement below' : files.map(portable).join(', ');
      return `| ${escape(data.name)} | ${escape(data.version)} | ${escape(data.license ?? (license.note ? `${license.spdx} (LICENSE)` : 'UNKNOWN'))} | ${escape(attribution)} | ${escape(repository ?? data.homepage)} | ${escape(locations || 'MISSING')} |`;
    }),
  ].join('\n');
}

const assetRoots = ['public', 'docs-site/src/assets/marketplace', 'docs-site/src/assets/modes'];
const assets = execFileSync('git', ['ls-files', '-z', '--', ...assetRoots], {
  cwd: root,
  encoding: 'utf8',
})
  .split('\0')
  .filter(Boolean)
  .sort(compare);
const fontNotices = [];
const fontCompanionMap = new Map([
  ['Inter', 'public/fonts/OFL-Inter.txt'],
  ['JetBrains Mono', 'public/fonts/OFL-JetBrains-Mono.txt'],
]);
const bundledFontLicenses = new Set();
const fontCompanionByAsset = new Map();
for (const path of assets.filter((path) => /\.(woff2?|ttf|otf)$/i.test(path))) {
  const font = openFont(join(root, path));
  const names = font.name.records;
  const text = (key) => sorted(Object.values(names[key] ?? {})).join('; ') || 'Not embedded';
  const family = text('fontFamily');
  const ofl = /(?:openfontlicense\.org|scripts\.sil\.org\/OFL)/i.test(text('licenseURL'));
  const companionPath = ofl ? fontCompanionMap.get(family) : undefined;
  const hasCompanion =
    !!companionPath &&
    assets.includes(companionPath) &&
    readFileSync(join(root, companionPath), 'utf8').includes('SIL OPEN FONT LICENSE Version 1.1');
  if (hasCompanion) {
    bundledFontLicenses.add(companionPath);
    fontCompanionByAsset.set(path, companionPath);
  }
  fontNotices.push(
    `### ${path}\n\n` +
      `- Family: ${escape(family)}\n` +
      `- Version: ${escape(text('version'))}\n` +
      `- Copyright: ${escape(text('copyright'))}\n` +
      `- License URL embedded in this exact file: ${escape(text('licenseURL'))}\n` +
      `- License text embedded: ${escape(text('licenseDescription'))}\n` +
      `- Companion license file: ${hasCompanion ? `\`${companionPath}\`` : 'MISSING'}\n` +
      `- Identification: ${ofl ? 'SIL Open Font License family (OFL)' : 'UNKNOWN'}\n`
  );
  if (!hasCompanion) {
    review.add(
      `${path}: full companion license text/provenance must be supplied before distribution`
    );
  }
}

// Record evidence for the reviewed bytes only. New or replaced media needs fresh review.
const media = new Map();
for (const { provenance, files } of JSON.parse(
  readFileSync(join(root, 'scripts/asset-provenance.json'), 'utf8')
)) {
  for (const [path, sha256] of Object.entries(files)) {
    if (!provenance.trim() || media.has(path) || !assets.includes(path)) {
      throw new Error(`Invalid, duplicate or stale provenance for ${path}`);
    }
    media.set(path, { provenance, sha256 });
  }
}

const leagueLicense = 'public/fonts/OFL-League-Gothic.txt';
const leagueFont = openFont(
  join(root, 'node_modules/reveal.js/css/theme/fonts/league-gothic/league-gothic.woff')
);
const leagueNames = leagueFont.name.records;
const leagueSource =
  'https://github.com/theleagueof/league-gothic/blob/e6dce2137410648b2229d5d4717de8c1cd5f9b97/Open%20Font%20License.markdown';
if (!assets.includes(leagueLicense)) throw new Error(`Missing tracked license: ${leagueLicense}`);
if (
  !leagueNames.version.en.startsWith('Version 1.560;') ||
  !readFileSync(join(root, leagueLicense), 'utf8').includes('SIL OPEN FONT LICENSE Version 1.1')
) {
  review.add('reveal.js League Gothic font: recheck the release version and companion license');
}

const assetRows = assets.map((path) => {
  const sha256 = createHash('sha256')
    .update(readFileSync(join(root, path)))
    .digest('hex');
  let notice;
  if (path === leagueLicense) {
    notice = 'Companion SIL OFL 1.1 license for League Gothic in the reveal.js theme';
  } else if (bundledFontLicenses.has(path)) {
    notice = 'Companion SIL OFL 1.1 license text for bundled self-hosted font';
  } else if (fontCompanionByAsset.has(path)) {
    notice = `Self-hosted font (SIL OFL 1.1 companion license at ${fontCompanionByAsset.get(path)})`;
  } else if (path.startsWith('public/fonts/'))
    notice = 'Font metadata below; companion notice review required';
  else if (path.startsWith('public/scorm12-runtime/')) {
    notice = 'Generated application/runtime assets; dependency and embedded font notices apply';
  } else if (media.get(path)?.sha256 === sha256) {
    notice = escape(media.get(path).provenance);
  } else if (/\.(png|svg|webm)$/i.test(path) || path.startsWith('docs-site/src/assets/')) {
    notice =
      'Repository artwork/media; no per-file third-party license statement; ownership review required';
    review.add(`${path}: verify artwork/media ownership and synthetic content before publication`);
  } else notice = 'Project configuration/text under root Apache-2.0 license';
  return `| ${path} | ${sha256} | ${notice} |`;
});

const vendored = 'src/lib/slides/vendor/slides-ng/LICENSE';
const revealFontLicenses = [
  leagueLicense,
  'node_modules/reveal.js/css/theme/fonts/source-sans-pro/LICENSE',
];

const elk = records.find(
  ({ data }) => data.name === 'elkjs' && data.version === '0.11.1' && data.license === 'EPL-2.0'
);
const decisions = new Set();
const supplements = new Map();
for (const { data, license } of records) {
  const id = `${data.name}@${data.version}`;
  if (license.note)
    decisions.add(`- ${escape(id)} (${escape(license.spdx)}): ${escape(license.note)}`);
  const entry = license.supplement;
  if (!entry) continue;
  const attribution = entry.copyright ?? `Author from package.json: ${entry.author}`;
  const source =
    `[source](${entry.source})` +
    (entry.textSource ? `, [standard text](${entry.textSource})` : '');
  const evidence = `- ${escape(id)} (${source}): ${escape(attribution.replaceAll('\n', '; '))}${entry.note ? `; ${escape(entry.note)}` : ''}`;
  const text = [entry.text, entry.additionalNotice].filter(Boolean).join('\n\n');
  if (!supplements.has(text)) supplements.set(text, new Set());
  supplements.get(text).add(evidence);
}
const supplementalText = [...supplements]
  .map(([text, evidence]) => `${sorted(evidence).join('\n')}\n\n~~~~text\n${text}\n~~~~`)
  .join('\n\n');

// Preserve complete upstream runtime license/NOTICE text, deduplicated without losing package mapping.
const texts = new Map();
for (const record of runtime) {
  for (const path of record.files) {
    const text = readFileSync(path, 'utf8').trim();
    const names = texts.get(text) ?? [];
    names.push(`${record.data.name}@${record.data.version} (${portable(path)})`);
    texts.set(text, names);
  }
}
const fullText = [...texts.entries()]
  .map(([text, names]) => `### ${escape(sorted(names).join(', '))}\n\n~~~~text\n${text}\n~~~~`)
  .join('\n\n');

const markdown = `# Third-party notices

Rebuild with \`node scripts/generate-third-party-notices.mjs\` after
\`bun install --frozen-lockfile\`. Verify with \`--check\`; add \`--strict\` to fail on review flags.
This inventory reads actual installed versions and license declarations, not dependency ranges.
It makes no network requests and contains no generation timestamp or machine-specific path.

## Scope and interpretation

- Root manifest: \`${pkg.name}@${pkg.version}\`, project license \`${pkg.license}\`.
- Potential runtime/bundled closure: **${runtime.length} installed package instances**.
- Development/build-only closure: **${build.length} installed package instances**.
- Runtime means reachable from application dependencies, including generated Ajv validator code.
  It is conservative, not a tree-shaken bundle analysis. Shared runtime/build dependencies appear
  only in runtime. Astro and its Svelte integration have client code. Astro check, the Tailwind
  integration and Tailwind are build tools even though listed in dependencies.
- Dependency and optional-dependency edges are traversed; peer-only and uninstalled platform-specific
  packages are not inferred. Optional dependencies absent on this platform: ${escape(sorted(omittedOptional).join(', ') || 'none')}.
- Separate docs-site, relay/test-rig and deployment-tool manifests are outside this root inventory.
  Re-run the distribution audit for those artifacts and for another OS/install tree.
- SPDX expressions below are upstream declarations, not a blanket relicensing or legal clearance.
  Development tools are not automatically part of the browser distribution.
- Public assets and Marketplace and mode guide screenshots are inventoried by path and SHA-256.
  Reviewed media match the hashes in \`scripts/asset-provenance.json\`. New or changed media need
  provenance and privacy review; a filename alone does not establish ownership.
- Root font notices below come from the actual WOFF2 name tables, read with the installed Astro
  dependency \`fontkit\`, paired with bundled companion SIL OFL 1.1 license files under \`public/fonts/\`.

## Review flags

${sorted(review)
  .map((item) => `- **REVIEW:** ${escape(item)}`)
  .join('\n')}

## Reviewed licenses and distribution notes

The static site, nginx image and SCORM packages include this inventory as \`THIRD-PARTY-NOTICES.txt\`
and the Cynario license as \`LICENSE.txt\`. The inventory covers the full application, including
components absent from the smaller SCORM runtime. It does not license user-provided content.

These notes distinguish observed client use from the conservative inventory below.
\`--check\` tests determinism only.

${[...decisions].join('\n')}

${
  elk
    ? `Cynario uses elkjs ${elk.data.version} without local source changes. Its EPL-2.0 source is available at
[the upstream tag](https://github.com/kieler/elkjs/tree/${elk.data.version}). The layout engine is compiled
from [Eclipse ELK](https://github.com/eclipse/elk). The exact Java revision is unverified.
The upstream bundle includes these notices:

~~~~text
${elkNotices(elk.manifest)}
~~~~`
    : ''
}

## Potential runtime and bundled dependencies

${table(runtime)}

## Development and build-only dependencies

${table(build)}

## Public asset inventory

| Path | SHA-256 | License / provenance evidence |
| --- | --- | --- |
${assetRows.join('\n')}

## Self-hosted font metadata

${fontNotices.join('\n')}
${
  bundledFontLicenses.size
    ? `\n### Bundled self-hosted font license texts\n\n${sorted(bundledFontLicenses)
        .map(
          (path) =>
            `#### ${path}\n\n~~~~text\n${readFileSync(join(root, path), 'utf8').trim()}\n~~~~`
        )
        .join('\n\n')}\n`
    : ''
}

## reveal.js embedded font notices

Stock reveal.js theme CSS can embed Source Sans Pro and League Gothic; generated SCORM themes
must retain their notices even when ordinary decks override the selected family.

League Gothic: ${escape(leagueNames.version.en)}. Embedded WOFF copyright: ${escape(leagueNames.copyright.en)}.
The installed license points to the OFL. The full notice below comes from the
[League Gothic 1.560 release](${leagueSource}), formatted as plain text.

${revealFontLicenses.map((path) => `### ${path}\n\n~~~~text\n${readFileSync(join(root, path), 'utf8').trim()}\n~~~~`).join('\n\n')}

## Vendored Slides renderer

\`${vendored}\` supplies the following MIT license, independently of the root Apache license:

~~~~text
${readFileSync(join(root, vendored), 'utf8').trim()}
~~~~

## Supplemental license texts

For packages missing a top-level license file, these texts cover both inventory tables.
Sources and exact versions are recorded in \`scripts/third-party-licenses.json\`. Where no
package copyright line was found, an author credit identifies the package without asserting
copyright ownership. Standard texts come from the SPDX license list.

${supplementalText}

## Full runtime package license and notice texts

Keep these texts with redistributions containing the corresponding code. Build-tool texts remain
at the installed paths or in the supplements above; retain those too if distributing the development tools.

${fullText}
`;
const formatted = await format(markdown, { parser: 'markdown', printWidth: 100 });
if (flags.includes('--check')) {
  if (!existsSync(output) || readFileSync(output, 'utf8') !== formatted) {
    console.error(
      'Third-party notices are stale; regenerate with the installed locked dependencies'
    );
    process.exitCode = 1;
  }
} else writeFileSync(output, formatted);
console.log(
  `Notices: ${runtime.length} runtime, ${build.length} build-only, ${assets.length} public assets, ` +
    `${review.size} review flags${flags.includes('--check') ? ' (determinism check)' : ''}`
);
if (flags.includes('--strict') && review.size) process.exitCode = 1;
