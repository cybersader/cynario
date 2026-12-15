import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDirectory, '..');

const paths = {
  nativeSource: path.join(projectRoot, 'src/content/docs/architecture/overview.md'),
  nativeHtml: path.join(projectRoot, 'dist/docs/architecture/overview/index.html'),
  protectedSharingSource: path.join(projectRoot, 'src/content/docs/protected-sharing.md'),
  protectedSharingHtml: path.join(projectRoot, 'dist/docs/protected-sharing/index.html'),
  starlightSource: path.join(
    projectRoot,
    'docs-site/src/content/docs/architecture/logic-and-effects.mdx'
  ),
  starlightComponent: path.join(projectRoot, 'docs-site/src/components/LogicEffectsDiagram.astro'),
  starlightFrame: path.join(projectRoot, 'docs-site/src/components/DiagramFrame.astro'),
  starlightHtml: path.join(projectRoot, 'docs-site/dist/architecture/logic-and-effects/index.html'),
};

const failures = [];

async function readRequired(file, label) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    failures.push(`missing ${label} at ${path.relative(projectRoot, file)}`);
    return '';
  }
}

const [
  nativeSource,
  nativeHtml,
  protectedSharingSource,
  protectedSharingHtml,
  starlightSource,
  starlightComponent,
  starlightFrame,
  starlightHtml,
] = await Promise.all(Object.entries(paths).map(([label, file]) => readRequired(file, label)));

function expectText(content, pattern, label) {
  if (!pattern.test(content)) failures.push(`missing ${label}`);
}

function rejectText(content, pattern, label) {
  if (pattern.test(content)) failures.push(`found forbidden ${label}`);
}

function figure(html, id) {
  const match = html.match(
    new RegExp(`<figure[^>]*data-diagram=["']${id}["'][\\s\\S]*?<\\/figure>`, 'iu')
  );
  if (!match) {
    failures.push(`built output missing figure data-diagram="${id}"`);
    return '';
  }
  return match[0];
}

function expectAccessibleReferences(content, id) {
  const labelledBy = content.match(/aria-labelledby=["']([^"']+)["']/iu)?.[1].trim();
  const describedBy = content.match(/aria-describedby=["']([^"']+)["']/iu)?.[1].trim();
  if (!labelledBy) failures.push(`missing ${id} accessible title reference`);
  if (!describedBy) failures.push(`missing ${id} accessible summary reference`);

  for (const reference of `${labelledBy ?? ''} ${describedBy ?? ''}`.trim().split(/\s+/u)) {
    if (!reference) continue;
    expectText(
      content,
      new RegExp(`id=["']${reference}["']`, 'iu'),
      `${id} referenced #${reference}`
    );
  }

  const captionId = content.match(/<figcaption[^>]*id=["']([^"']+)["']/iu)?.[1];
  if (!captionId) failures.push(`missing ${id} visible caption identifier`);
  else if (!describedBy?.split(/\s+/u).includes(captionId)) {
    failures.push(`${id} caption #${captionId} is not included in aria-describedby`);
  }
}

function visibleText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style[\s\S]*?<\/style>/giu, ' ')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&(?:nbsp|#160);/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/\s+/gu, ' ')
    .trim();
}

expectText(
  nativeSource,
  /data-diagram="cynario-system-constellation"/u,
  'native diagram identifier'
);
expectText(
  nativeSource,
  /\*\*Builder\*\*[\s\S]{0,30}\*\*Player\*\* are product surfaces/iu,
  'surface contract'
);
expectText(nativeSource, /Mode\*\* is[\s\S]{0,30}selected per Scene/iu, 'per-Scene Mode contract');
expectText(nativeSource, /append-only PlayLog/iu, 'PlayLog source-of-truth contract');
expectText(
  nativeSource,
  /localStorage \+ IndexedDB \+ OPFS \+ files/u,
  'complete local persistence contract'
);
expectText(nativeSource, /Optional infrastructure/iu, 'optional infrastructure boundary');
rejectText(nativeSource, /CYNARIO WEB APP/u, 'retired high-level ASCII diagram');

// The overview is deliberately small. Check the security guidance in the guide,
// including the published HTML, rather than requiring it all inside the illustration.
for (const [kind, content] of [
  ['source', protectedSharingSource],
  ['published guide', protectedSharingHtml],
]) {
  const text = visibleText(content);
  for (const [pattern, label] of [
    [/one password unlocks every scenario in the package/iu, 'package-wide unlock'],
    [
      /targeted link selects a scenario after the participant unlocks the package/iu,
      'targeting after unlock',
    ],
    [/separate packages and use a different password for each/iu, 'audience isolation'],
    [/each separately created package gets its own random encryption key/iu, 'key isolation'],
    [/managed source.{0,150}publisher public key.{0,40}signature-required/iu, 'managed trust'],
    [/never include a password, root key or other unlock capability/iu, 'managed secret exclusion'],
    [
      /source hostname, object paths, client addresses, ciphertext sizes, request timing and access patterns/iu,
      'observable request metadata',
    ],
    [
      /public .{0,5}index\.json.{0,250}encrypted package key.{0,150}signing information/iu,
      'public bootstrap metadata',
    ],
    [/browser requests package files with.{0,15}credentials: .omit./iu, 'credential-free fetches'],
    [
      /older .{0,5}\?source=.{0,90}send the source address to the app host/iu,
      'legacy query exposure',
    ],
  ])
    expectText(text, pattern, `${kind}: ${label}`);
}
rejectText(
  protectedSharingSource,
  /```mermaid|<mermaid[\s>]/iu,
  'protected-sharing Mermaid source'
);
rejectText(protectedSharingSource, /client:/u, 'protected-sharing hydration directive');
rejectText(protectedSharingSource, /<script[\s>]/iu, 'protected-sharing client script');

expectText(starlightSource, /<LogicEffectsDiagram\s*\/>/u, 'Logic & Effects composition');
const remainingPlaceholders = starlightSource.match(/diagram forthcoming/giu) ?? [];
if (remainingPlaceholders.length !== 1) {
  failures.push(
    `expected one untouched Logic & Effects placeholder, found ${remainingPlaceholders.length}`
  );
}
expectText(starlightComponent, /Memory and Context form the read-only input/iu, 'read direction');
expectText(starlightComponent, /Writes return only to Memory/iu, 'Memory-only return path');
expectText(starlightFrame, /data-diagram=\{id\}/u, 'typed diagram frame identifier');
rejectText(starlightComponent, /client:/u, 'client hydration directive');
rejectText(starlightComponent, /<script/u, 'client script');
rejectText(starlightFrame, /client:/u, 'frame hydration directive');

for (const [id, html] of [
  ['cynario-system-constellation', nativeHtml],
  ['logic-effects-flow', starlightHtml],
]) {
  const builtFigure = figure(html, id);
  if (!builtFigure) continue;
  expectAccessibleReferences(builtFigure, id);
  expectText(builtFigure, /<figcaption[\s>]/u, `${id} visible caption`);
  rejectText(builtFigure, /<astro-island[\s>]/u, `${id} hydrated island`);
  rejectText(builtFigure, /<script[\s>]/iu, `${id} client script`);
  rejectText(builtFigure, /mermaid/iu, `${id} Mermaid output`);
}

const sharingFlow =
  protectedSharingHtml.match(/<figure[^>]*class="sharing-flow"[^>]*>[\s\S]*?<\/figure>/iu)?.[0] ??
  '';
expectText(sharingFlow, /aria-label="Where the scenario goes"/u, 'named sharing illustration');
expectText(
  visibleText(sharingFlow),
  /Your device.*encrypts.*Your web host.*encrypted files.*Participant’s browser.*with the password/iu,
  'device to host to browser flow'
);
rejectText(sharingFlow, /<astro-island|<script|mermaid/iu, 'interactive sharing illustration');

if (failures.length > 0) {
  console.error('Diagram structural check failed:');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exitCode = 1;
} else {
  console.log(
    'Diagram structural check passed: native constellation, protected sharing, and Starlight logic flow.'
  );
}
