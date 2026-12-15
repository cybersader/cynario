import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { URL } from 'node:url';

const supplements = JSON.parse(
  readFileSync(new URL('./third-party-licenses.json', import.meta.url), 'utf8')
);

const reviewed = new Set([
  '0BSD',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC0-1.0',
  'ISC',
  'MIT',
  'Unlicense',
  'BlueOak-1.0.0',
  '(MIT OR CC0-1.0)',
  '(MIT AND Zlib)',
  '(Apache-2.0 OR MIT)',
]);

// Review the terms, not an inference about which files ship. Only exact SPDX strings match.
const obligations = new Map([
  ['MIT-0', 'No attribution condition under MIT-0.'],
  [
    'Python-2.0',
    'Retain the license agreements and copyright notices, summarize changes to derivatives and avoid implied endorsement.',
  ],
  [
    'CC-BY-4.0',
    'When sharing the data, credit the creators, retain supplied notices and source and license links, and indicate changes.',
  ],
]);

// The dependency closure includes build-time internals of Astro. These narrower observations
// come from the site and SCORM client chunks, not the root dependency classification.
const usage = new Map([
  [
    '@csstools/color-helpers@6.0.2',
    'Tests only (jsdom). Preserve the separate W3C credit in the package README.',
  ],
  ['@csstools/css-syntax-patches-for-csstree@1.1.5', 'Tests only (jsdom).'],
  ['argparse@2.0.1', 'Build only (js-yaml CLI).'],
  ['caniuse-lite@1.0.30001761', 'Build data for Autoprefixer and Browserslist.'],
]);

// These decisions apply only to the reviewed release, declaration and installed LICENSE bytes.
const decisions = new Map([
  [
    'dompurify@3.5.1',
    {
      declared: '(MPL-2.0 OR Apache-2.0)',
      elected: 'Apache-2.0',
      sha256: 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
      note: '(c) Cure53 and other contributors. Site and SCORM. Under LICENSE section 4, provide the license, mark modified files prominently, retain applicable copyright, patent, trademark and attribution notices in distributed derivative source and reproduce relevant NOTICE attributions readably if supplied. No separate NOTICE shipped. LICENSE-MPL is retained as upstream evidence only.',
    },
  ],
  [
    'zod-to-ts@1.2.0',
    {
      declared: undefined,
      identified: 'MIT',
      sha256: '901eb546213d344758178277346c83df776b3566895c507a82ee36447c6662ba',
      note: 'No package.json declaration. The installed LICENSE matches https://github.com/sachinraja/zod-to-ts/blob/v1.2.0/LICENSE. Astro content type generation only. Retain copyright and permission notices with copies or substantial portions.',
    },
  ],
]);

export function reviewLicense(data, files) {
  const id = `${data.name}@${data.version}`;
  const decision = decisions.get(id);
  if (decision && data.license === decision.declared) {
    const license = files.find((file) => basename(file) === 'LICENSE');
    if (
      !license ||
      createHash('sha256').update(readFileSync(license)).digest('hex') !== decision.sha256
    ) {
      throw new Error(`Recheck the installed LICENSE for ${id}`);
    }
    const result = decision.elected
      ? `Cynario elects ${decision.elected}`
      : `Identified as ${decision.identified}`;
    return { spdx: decision.elected ?? decision.identified, note: `${result}. ${decision.note}` };
  }

  const spdx = data.license;
  const note = obligations.has(spdx)
    ? [usage.get(id), obligations.get(spdx)].filter(Boolean).join(' ')
    : undefined;
  const entry = supplements.packages[id];
  let supplement;
  if (!files.length && entry && entry.spdx === spdx) {
    const text = supplements.texts[entry.text];
    if (!text?.trim() || !entry.source || !(entry.copyright || entry.author)) {
      throw new Error(`Incomplete license supplement for ${id}`);
    }
    supplement = { ...entry, text };
  }
  let status = entry && entry.spdx === spdx ? entry.status : undefined;
  if (id === 'elkjs@0.11.1' && spdx === 'EPL-2.0') {
    status =
      'EPL-2.0, site and nginx image. The license, both Kiel notices and source links ship with the release. The exact Eclipse ELK Java revision remains unverified.';
  }
  if (!reviewed.has(spdx) && !note && !status) {
    const reason = /(?:AGPL|LGPL|GPL|MPL|EPL|CDDL|OSL)-/i.test(spdx ?? '')
      ? 'copyleft or dual-license review'
      : 'unknown or unreviewed license';
    status = `${reason}, ${spdx ?? 'UNKNOWN'}`;
  }
  return { spdx, note, supplement, status };
}

// Ordinary minification drops these two comments. Keep the exact upstream notices here.
export function elkNotices(manifest) {
  const bundle = readFileSync(join(dirname(manifest), 'lib/elk.bundled.js'), 'utf8');
  const headers = bundle.match(/\/\*+\n \* Copyright [^\n]*Kiel University[^]*?\*\//g);
  if (
    headers?.length !== 2 ||
    !headers.every((header) => header.includes('SPDX-License-Identifier: EPL-2.0'))
  ) {
    throw new Error('Recheck elkjs upstream notices');
  }
  return headers.join('\n');
}
