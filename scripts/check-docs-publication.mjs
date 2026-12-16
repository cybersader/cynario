import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { fileURLToPath } from 'node:url';
import {
  privateSourceInstructionPatterns,
  publicationHrefViolation,
  publicationTextViolations,
} from './docs-publication-policy.mjs';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDirectory, '..');
const docsSiteRoot = path.join(projectRoot, 'docs-site');
const distRoot = path.join(docsSiteRoot, 'dist');
const nativeDistRoot = path.join(projectRoot, 'dist');
const manifestPath = path.join(docsSiteRoot, '.curated-vault-manifest.json');
const basePath = '/cynario/';

const forbiddenPublicText = [
  { label: 'legacy raw-vault route', pattern: /(?:href=["'][^"']*)?\/cynario\/notes\//iu },
  { label: 'raw-vault claim', pattern: /(?:full vault|mirrors every raw note)/iu },
];

const forbiddenPrivateSourceInstructions = privateSourceInstructionPatterns();

const forbiddenOpenTrailText = [
  { label: 'private API header', pattern: /x-api-key/iu },
  { label: 'private deployment identifier', pattern: /(?:application|project|environment)Id/iu },
  { label: 'host Tailscale socket', pattern: /tailscaled\.sock/iu },
  { label: 'private Traefik filesystem path', pattern: /\/etc\/dokploy\/traefik/iu },
  { label: 'tailnet hostname', pattern: /[a-z0-9-]+\.[a-z0-9-]+\.ts\.net/iu },
];

const unavailablePagesOrigin = /https:\/\/cybersader\.github\.io\/cynario(?:\/|\b)/iu;
const retiredProtectedSharingAnchor = ['protect--share-password', 'capability-sources'].join('-');
const retiredUseCaseClaims = [
  { label: 'built-in voting promise', pattern: /built-in voting/iu },
  { label: 'automatic analytics promise', pattern: /automatic analytics/iu },
  { label: 'authenticated completion promise', pattern: /authenticated completion/iu },
  { label: 'automatic upload promise', pattern: /automatic uploads?/iu },
  { label: 'absolute no-upload promise', pattern: /nothing (?:is )?uploaded/iu },
];

const currentProtectedFlowFiles = [
  'README.md',
  'docs/overview.md',
  'docs/architecture.md',
  'docs/data-model.md',
  'docs/security-risks.md',
  'src/pages/docs.astro',
  'src/content/docs/sharing.md',
  'src/content/docs/architecture/data-model.md',
  'docs-site/src/content/docs/index.mdx',
  'docs-site/src/content/docs/active/current-focus.mdx',
  'docs-site/src/content/docs/roadmap.mdx',
  'docs-site/src/content/docs/guides/marketplace/index.mdx',
  'docs-site/src/content/docs/guides/enterprise/federation.mdx',
  'docs-site/src/content/docs/guides/enterprise/content-distribution.mdx',
  'docs-site/src/content/docs/guides/enterprise/overview.mdx',
  'docs-site/src/content/docs/guides/self-hosting/index.mdx',
  'docs-site/src/content/docs/guides/self-hosting/deployment-map.mdx',
  'docs-site/src/content/docs/guides/self-hosting/production-deployment.mdx',
];

const lifecycleReleaseStatusFiles = [
  'README.md',
  'docs-site/src/content/docs/active/current-focus.mdx',
  'docs-site/src/content/docs/guides/enterprise/federation.mdx',
  'docs-site/src/content/docs/guides/marketplace/index.mdx',
  'docs-site/src/content/docs/roadmap.mdx',
  // Added after this file drifted into saying a shipped capability was still
  // "pending" — it states release status, so it belongs under the same guard.
  'docs/security-analysis.md',
  'docs/README.md',
  'docs/sharing-strategy.md',
  'docs/zero-knowledge-sharing.md',
  'src/pages/docs.astro',
];
const staleLifecycleReleasePatterns = [
  { label: 'lifecycle pending owner review', pattern: /pending owner review/iu },
  { label: 'lifecycle shipment commit pending', pattern: /shipment commit remain(?:s)? pending/iu },
  {
    label: 'lifecycle working-tree candidate',
    pattern: /current working[- ]tree (?:candidate|implements)/iu,
  },
  { label: 'lifecycle verified candidate', pattern: /verified candidate/iu },
  { label: 'lifecycle candidate wording', pattern: /source-lifecycle candidate/iu },
  // Owner call (2026-08-05): "release truth" is not how a person talks. Say what
  // shipped instead. Guarded so it cannot drift back in one heading at a time.
  { label: 'jargon: "release truth"', pattern: /release truth/iu },
];

const { version } = JSON.parse(await readFile(path.join(projectRoot, 'package.json'), 'utf8'));
const publicRoadmap = 'https://cynar.io/roadmap/';
const roadmapReleaseSurfaces = [
  ...[
    'src/pages/docs.astro',
    'src/content/docs/getting-started.md',
    'src/content/docs/builder-guide.md',
    'src/content/docs/concepts/glossary.md',
  ].map((relative) => ({
    relative,
    required: [
      ['six modes', /six (?:Scene |authoring )?Modes/iu],
      ['Image and Custom modes', /\bImage\b[\s\S]{0,200}\bCustom\b/iu],
    ],
    forbidden: [
      [
        'stale five-mode total',
        /five (?:per-Scene authoring |Scene |core |friendly |authoring )Modes/iu,
      ],
    ],
  })),
  {
    relative: 'src/pages/roadmap.astro',
    required: [
      ['six Scene Modes including Image', /six Scene Modes[\s\S]{0,180}Image/iu],
      ['eligible SCORM export', /eligible Scenarios[\s\S]{0,150}SCORM 1\.2/iu],
      ['Marketplace shipped', /A Marketplace you control[\s\S]{0,120}Shipped/iu],
      ['single-SCO SCORM 1.2 export shipped', /SCORM 1\.2 export[\s\S]{0,180}Shipped/iu],
      [
        'external LMS validation remains open',
        /One SCORM import succeeded on an earlier build[\s\S]{0,80}testing across learning platforms is still open/iu,
      ],
      ['Knowledge Apps not implemented', /Knowledge Apps[\s\S]{0,160}not implemented/iu],
      [
        'portable export separated from organization services',
        /not part of portable SCORM export/iu,
      ],
    ],
    forbidden: [
      ['stale five-mode claim', /five (?:Scene|authoring) Modes/iu],
      ['stale Static Marketplace summary', /Static Marketplace/iu],
      ['broad SCORM compatibility claim', /(?:Moodle|vendor|market-wide) compatible/iu],
    ],
  },
  {
    relative: 'docs-site/src/content/docs/roadmap.mdx',
    required: [
      ['six authoring modes including Image', /Six authoring modes[\s\S]{0,240}\*\*Image\*\*/u],
      [
        'Marketplace storefront v1 shipped',
        /Marketplace Discover storefront v1[\s\S]{0,120}Production-proven/iu,
      ],
      [
        'single-SCO SCORM 1.2 export shipped',
        /Single-SCO SCORM 1\.2 export[\s\S]{0,120}Shipped on main/iu,
      ],
      ['external compatibility remains open', /External compatibility remains open/iu],
      [
        'Scenario only implemented content kind',
        /Scenario is the[\s\S]{0,40}only implemented kind/iu,
      ],
      ['Knowledge Apps not implemented', /Knowledge Apps are not[\s\S]{0,40}implemented/iu],
      ['organization service separate from portable export', /not part of portable SCORM export/iu],
    ],
    forbidden: [
      ['stale five-mode claim', /five (?:Scene|authoring) Modes/iu],
      ['all LMS work described as exploring', /Lightweight LMS shell/iu],
      ['broad SCORM compatibility claim', /(?:Moodle|vendor|market-wide) compatible/iu],
    ],
  },
  {
    relative: 'docs/current-status.md',
    historical: [
      ['Release B shipped and published', /Release B is shipped and published/iu],
      ['exact Scenario 3 implementation commit', /3cf96b4/u],
      ['Scenario 2.1 rollback implementation commit', /5e74e2b/u],
      ['exact-head CI run success', /Exact-head CI run[\s\S]{0,40}passed/iu],
      ['sensitive guard run success', /sensitive-content guard run[\s\S]{0,40}passed/iu],
      [
        'Cloudflare Pages exact release deployment',
        /Cloudflare Pages[\s\S]{0,140}deployed exact commit `?3cf96b4/iu,
      ],
    ],
    required: [
      ['six Scene Modes including Image', /Six Scene Modes[\s\S]{0,160}Image/iu],
      ['Marketplace storefront v1', /Marketplace storefront v1/iu],
      ['single-SCO SCORM 1.2 export', /single-SCO SCORM 1\.2 export/iu],
      ['resolved YouTube policy', /production YouTube-provider CSP policy was resolved/iu],
      [
        'real LMS validation remains open',
        /current package validation on a named LMS remains open/iu,
      ],
      [
        'Scenario only implemented learning content kind',
        /Scenario is the only implemented learning-content kind/iu,
      ],
      ['Knowledge Apps not implemented', /Knowledge Apps are not implemented/iu],
    ],
    forbidden: [
      ['stale five-mode claim', /five (?:Scene|authoring) Modes/iu],
      ['superseded YouTube policy', /production YouTube-provider (?:CSP )?policy remains open/iu],
      ['stale September baseline', /Last updated:\*\* 2026-09-28/iu],
      ['stale August 4 release header', /Last updated:\*\* 2026-08-04/iu],
      ['stale e092321 current release claim', /Release baseline:[^\n]*e092321/iu],
      ['stale e35ccb8 shipped baseline', /Shipped release baseline:[^\n]*e35ccb8/iu],
      ['stale uncommitted Release B claim', /Release B[^\n]{0,100}uncommitted/iu],
      [
        'all-green exact-head claim',
        /(?:CI|remote guards?)[^\n]{0,60}(?:is|are|remain) (?:fully |all-)?green/iu,
      ],
      [
        'broad affirmative SCORM compatibility claim',
        /(?:Cynario is|we are|the release is) (?:Moodle|vendor|market-wide) compatible/iu,
      ],
    ],
  },
];

const currentFocusRelative = 'docs-site/src/content/docs/active/current-focus.mdx';
const currentFocusRequiredClaims = [
  {
    label: 'broad choose-your-own-adventure product definition',
    pattern: /modern choose-your-own-adventure engine/iu,
  },
  {
    label: 'Governance Slices 1–2 shipped',
    pattern: /Governance Slice 1[\s\S]*Governance Slice 2/iu,
  },
  {
    label: 'complete Foundation Wave shipped',
    pattern: /Foundation A[\s\S]*Foundation B[\s\S]*Foundation C/iu,
  },
  {
    label: 'Slice 3A compatibility floor shipped',
    pattern: /Governance Slice 3A[\s\S]*compatibility floor/iu,
  },
  {
    label: 'Slice 3B exact revision recognition shipped',
    pattern: /Governance Slice 3B[\s\S]*exact revision recognition/iu,
  },
  {
    label: 'typed-answer disclosure for both exports',
    pattern: /JSON and CSV[\s\S]{0,120}typed answers/iu,
  },
];
const staleCurrentFocusPatterns = [
  { label: 'public-alpha use next step', pattern: /next step is real public-alpha use/iu },
  { label: 'outdated export list', pattern: /only through four explicit/iu },
  { label: 'stale August 1 release snapshot', pattern: /August 1, 2026/iu },
  {
    label: 'narrow workplace-only product definition',
    pattern: /workplace decision-scenario builder\/player/iu,
  },
  {
    label: 'Foundation C still active',
    pattern: /publisher signing\/transformation hardening is the final active foundation/iu,
  },
  {
    label: 'Slice 3A still described as next',
    pattern: /next permitted product boundary is \*\*Governance Slice 3A\*\*/iu,
  },
  {
    label: 'Slice 3B still described as next',
    pattern: /next permitted product boundary is \*\*Governance Slice 3B\*\*/iu,
  },
  {
    label: 'deployment review still described as next',
    pattern: /next step is deployment review/iu,
  },
];

const marketplaceGuideRelative = 'docs-site/src/content/docs/guides/marketplace/index.mdx';
const marketplaceRevisionClaims = [
  {
    label: 'owner-locked revision sentence',
    pattern: /Your saved copy came from a different source revision\./u,
  },
  { label: 'saved-copy detail label', pattern: /Saved\s+copy/u },
  { label: 'source declaration detail label', pattern: /Source\s+now\s+declares/u },
  {
    label: 'second-copy action',
    pattern: /Save this revision as another copy/u,
  },
  {
    label: 'Scenario-detail silence',
    pattern: /Scenario\s+detail\s+does\s+not\s+repeat\s+the\s+notice/iu,
  },
];
const enterpriseDistributionRelative =
  'docs-site/src/content/docs/guides/enterprise/content-distribution.mdx';
const enterpriseRevisionClaims = [
  { label: 'stable publisher source identity', pattern: /keep the publisher `sourceId`/iu },
  { label: 'preserved local copy', pattern: /preserved local copy/iu },
  { label: 'no publisher-label ranking', pattern: /does not rank publisher labels/iu },
  {
    label: 'no application server requirement',
    pattern: /without introducing an application server/iu,
  },
];

const protectedSharingRelative = 'src/content/docs/protected-sharing.md';
const starlightConfigReferenceRelative = 'docs-site/src/content/docs/guides/self-hosting/index.mdx';
const starlightProtectedSourceClaims = [
  {
    label: 'sources sourceKind reference row',
    pattern: /`sources\[\]\.sourceKind`[\s\S]{0,360}"marketplace"[\s\S]{0,120}"protected"/iu,
  },
  {
    label: 'protected managed-source secret exclusion',
    pattern:
      /sourceKind:\s*"protected"(?=[\s\S]{0,300}password)(?=[\s\S]{0,300}root keys?)(?=[\s\S]{0,300}unlock capabilities?)/iu,
  },
];

const identityTruthFiles = [
  'docs-site/src/content/docs/guides/enterprise/overview.mdx',
  'docs-site/src/content/docs/guides/enterprise/sso-gate.mdx',
  'docs-site/src/content/docs/guides/self-hosting/deployment-map.mdx',
];
const retiredIdentityClaims = [
  {
    label: 'retired browser OIDC/PKCE rung',
    pattern: /(?:browser-only|browser-based)\s+(?:OIDC|PKCE)/iu,
  },
  { label: 'retired browser PKCE flow', pattern: /Authorization-Code-with-PKCE/iu },
  { label: 'retired three-rung ladder', pattern: /\b(?:three|3)[- ]rung\b/iu },
  { label: 'retired next-two-rungs ladder', pattern: /\bnext two rungs\b/iu },
];

const canonicalTier2Files = [
  'docs-site/src/content/docs/guides/enterprise/sso-gate.mdx',
  'docs-site/src/content/docs/guides/self-hosting/docker.mdx',
  'docs-site/examples/enterprise/tier-2/compose.yaml',
  'src/lib/selfHostSetup.ts',
];
const canonicalProxyImage =
  /(?:image:\s*|docker\s+pull\s+)(quay\.io\/oauth2-proxy\/oauth2-proxy|caddy)(?::([^\s'"#]+))?/giu;
const exactImageVersion = /^v?\d+\.\d+\.\d+(?:-[a-z0-9][a-z0-9.-]*)?(?:@sha256:[a-f0-9]{64})?$/iu;

const htmlFiles = await listFiles(distRoot, (file) => file.endsWith('.html'));
if (htmlFiles.length === 0)
  throw new Error('docs-site/dist contains no HTML files; run the docs build first');

const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const expectedOpenTrailRoutes = new Set(
  manifest.files.map(({ target }) =>
    path.join('open-trail', target.replace(/\.md$/u, ''), 'index.html').split(path.sep).join('/')
  )
);
const actualOpenTrailRoutes = new Set(
  htmlFiles
    .map((file) => path.relative(distRoot, file).split(path.sep).join('/'))
    .filter((file) => file.startsWith('open-trail/'))
);
const expectedPublicOpenTrailPaths = new Set(
  manifest.files.map(({ target }) => `${basePath}open-trail/${target.replace(/\.md$/u, '')}/`)
);

assertSameSet(actualOpenTrailRoutes, expectedOpenTrailRoutes, 'open-trail routes');
await assertMissing(path.join(distRoot, 'notes'), 'legacy docs-site/dist/notes output');

const failures = [];

const productionGuideRelative =
  'docs-site/src/content/docs/guides/self-hosting/production-deployment.mdx';
const productionGuide = await readFile(path.join(projectRoot, productionGuideRelative), 'utf8');
for (const [label, pattern] of [
  ['zero-container static-host default', /0 containers/iu],
  ['one app container default', /1 app container/iu],
  ['private-repository public-site distinction', /Public website and public repository/iu],
  ['optional-container decision', /Do you need another container/iu],
  ['repository-publication boundary', /If the repository itself will become public/iu],
  ['production-origin verification', /Verify the production origin/iu],
]) {
  if (!pattern.test(productionGuide)) failures.push(`${productionGuideRelative}: missing ${label}`);
}

const productionRoute = path.join(
  distRoot,
  'guides',
  'self-hosting',
  'production-deployment',
  'index.html'
);
if (!(await exists(productionRoute))) {
  failures.push('missing production deployment route');
}

const audienceSourceFiles = [path.join(projectRoot, 'README.md')];
for (const root of [
  path.join(projectRoot, 'docs'),
  path.join(projectRoot, 'docs-site', 'src', 'content'),
  path.join(projectRoot, 'src', 'content'),
  path.join(projectRoot, 'src', 'pages'),
]) {
  audienceSourceFiles.push(
    ...(await listFiles(root, (file) => /\.(?:astro|md|mdx)$/iu.test(file)))
  );
}

const starlightConfigRelative = 'docs-site/astro.config.mjs';
const starlightConfig = await readFile(path.join(projectRoot, starlightConfigRelative), 'utf8');
if (/\beditLink\s*:/u.test(starlightConfig)) {
  failures.push(`${starlightConfigRelative}: private-repository edit affordance`);
}
if (/\bsocial\s*:\s*\[[\s\S]{0,500}\bicon\s*:\s*['"]github['"]/u.test(starlightConfig)) {
  failures.push(`${starlightConfigRelative}: private-repository GitHub social affordance`);
}

for (const file of audienceSourceFiles) {
  const source = await readFile(file, 'utf8');
  const relative = path.relative(projectRoot, file);
  if (unavailablePagesOrigin.test(source)) {
    failures.push(`${relative}: unavailable public Pages URL`);
  }
  if (source.includes(retiredProtectedSharingAnchor)) {
    failures.push(`${relative}: stale protected-sharing anchor occurrence`);
  }
  for (const label of publicationTextViolations(relative, source)) {
    failures.push(`${relative}: ${label}`);
  }
  for (const target of sourceLinkTargets(source)) {
    const hrefViolation = publicationHrefViolation(target);
    if (hrefViolation) failures.push(`${relative}: ${hrefViolation} ${target}`);
  }
  for (const check of forbiddenPrivateSourceInstructions) {
    if (check.pattern.test(source)) failures.push(`${relative}: ${check.label}`);
  }
}

const protectedSharingPath = path.join(projectRoot, protectedSharingRelative);
const protectedSharingSource = (await exists(protectedSharingPath))
  ? await readFile(protectedSharingPath, 'utf8')
  : '';
if (!protectedSharingSource)
  failures.push(`${protectedSharingRelative}: missing native docs route`);
for (const check of [...forbiddenPublicText, ...forbiddenOpenTrailText]) {
  if (check.pattern.test(protectedSharingSource)) {
    failures.push(`${protectedSharingRelative}: ${check.label}`);
  }
}
for (const [label, pattern] of [
  ['canonical protected-sharing route title', /^title: Share a scenario with a password$/mu],
  [
    'targeting presentation-filter boundary',
    /targeted link selects a scenario after the participant unlocks the package/iu,
  ],
  [
    'separate-package recipient isolation',
    /different audiences, create separate packages and use a different password for each/iu,
  ],
  [
    'managed configuration excludes secrets',
    /managed source[\s\S]{0,300}config\.json[\s\S]{0,60}never include a password, root key or other unlock capability/iu,
  ],
]) {
  if (!pattern.test(protectedSharingSource)) {
    failures.push(`${protectedSharingRelative}: missing ${label}`);
  }
}

const protectedSharingRouteRelative = 'docs/protected-sharing/index.html';
const protectedSharingRoute = path.join(nativeDistRoot, protectedSharingRouteRelative);
if (!(await exists(protectedSharingRoute))) {
  failures.push(`${protectedSharingRouteRelative}: missing native built route`);
} else {
  const html = await readFile(protectedSharingRoute, 'utf8');
  if (unavailablePagesOrigin.test(html)) {
    failures.push(`${protectedSharingRouteRelative}: unavailable public Pages URL`);
  }
  for (const check of [
    ...forbiddenPublicText,
    ...forbiddenPrivateSourceInstructions,
    ...forbiddenOpenTrailText,
  ]) {
    if (check.pattern.test(html)) {
      failures.push(`${protectedSharingRouteRelative}: ${check.label}`);
    }
  }
  for (const target of sourceLinkTargets(html)) {
    const hrefViolation = publicationHrefViolation(target);
    if (hrefViolation) {
      failures.push(`${protectedSharingRouteRelative}: ${hrefViolation} ${target}`);
    }
  }
}

const starlightConfigReference = await readFile(
  path.join(projectRoot, starlightConfigReferenceRelative),
  'utf8'
);
for (const check of starlightProtectedSourceClaims) {
  if (!check.pattern.test(starlightConfigReference)) {
    failures.push(`${starlightConfigReferenceRelative}: missing ${check.label}`);
  }
}

const roadmapRelative = 'src/pages/roadmap.astro';
const roadmap = await readFile(path.join(projectRoot, roadmapRelative), 'utf8');
for (const [label, pattern] of [
  ['solo-project public-roadmap statement', /solo project[\s\S]{0,160}public roadmap/iu],
  ['public bug report link', /href=\{buildIssueUrl\('bug'\)\}/u],
  ['public feature request link', /href=\{buildIssueUrl\('feature'\)\}/u],
  ['public discussion link', /href="https:\/\/github\.com\/cybersader\/cynario\/discussions"/u],
]) {
  if (!pattern.test(roadmap)) failures.push(`${roadmapRelative}: missing ${label}`);
}

const submissionForm =
  'https://github.com/cybersader/cynario/issues/new?template=scenario_submission.yml';
// Verify the actual participation links and disclosures, not navigation links or commented copy.
for (const page of ['index.html', 'roadmap/index.html']) {
  const html = await readFile(path.join(nativeDistRoot, page), 'utf8');
  const main = JSDOM.fragment(html).querySelector('main');
  const guide = 'https://github.com/cybersader/cynario/blob/main/CONTRIBUTING.md';
  const section = main?.querySelector(`a[href="${guide}"]`)?.closest('section');
  if (!section) {
    failures.push(`${page}: missing contributor guide in main content`);
    continue;
  }
  const text = section.textContent.replace(/\s+/gu, ' ');
  if (!section.querySelector('a[href="/marketplace"], a[href="/marketplace/"]'))
    failures.push(`${page}: missing Marketplace link in participation section`);
  if (!/posts and attachments are public immediately/iu.test(text))
    failures.push(`${page}: missing immediate GitHub disclosure`);
  if (!/maintainers review[^.]{0,90}before listing/iu.test(text))
    failures.push(`${page}: missing review before listing`);
  if (page === 'roadmap/index.html') {
    if (!section.querySelector(`a[href="${submissionForm}"]`))
      failures.push(`${page}: missing public Scenario review form`);
    if (!/no GitHub account.{0,140}Feedback.{0,100}public link/iu.test(text))
      failures.push(`${page}: missing no-account public link instructions`);
  }
}

for (const relative of [
  'docs/current-status.md',
  currentFocusRelative,
  'docs-site/src/content/docs/roadmap.mdx',
]) {
  const source = await readFile(path.join(projectRoot, relative), 'utf8');
  if (!source.slice(0, 1000).includes(version))
    failures.push(`${relative}: missing current app version ${version} in introduction`);
  if (!sourceLinkTargets(source).includes(publicRoadmap))
    failures.push(`${relative}: missing public roadmap link`);
}

for (const surface of roadmapReleaseSurfaces) {
  const source = await readFile(path.join(projectRoot, surface.relative), 'utf8');
  // A historical receipt must not satisfy a current product claim, or vice versa.
  const [current, history = ''] = surface.historical
    ? source.split(/^## Historical release evidence$/mu)
    : [source];
  for (const [label, pattern] of surface.historical ?? []) {
    if (!pattern.test(history)) failures.push(`${surface.relative}: missing historical ${label}`);
  }
  for (const [label, pattern] of surface.required) {
    if (!pattern.test(current)) failures.push(`${surface.relative}: missing ${label}`);
  }
  for (const [label, pattern] of surface.forbidden) {
    if (pattern.test(current)) failures.push(`${surface.relative}: ${label}`);
  }
}

for (const relative of currentProtectedFlowFiles) {
  const source = await readFile(path.join(projectRoot, relative), 'utf8');
  if (/in-app[\s\S]{0,160}catalog[- ]v2/iu.test(source)) {
    failures.push(`${relative}: current in-app protected flow still says catalog v2`);
  }
}

for (const relative of lifecycleReleaseStatusFiles) {
  const source = await readFile(path.join(projectRoot, relative), 'utf8');
  for (const check of staleLifecycleReleasePatterns) {
    if (check.pattern.test(source)) failures.push(`${relative}: ${check.label}`);
  }
}

const currentFocus = await readFile(path.join(projectRoot, currentFocusRelative), 'utf8');
for (const check of currentFocusRequiredClaims) {
  if (!check.pattern.test(currentFocus))
    failures.push(`${currentFocusRelative}: missing ${check.label}`);
}
for (const check of staleCurrentFocusPatterns) {
  if (check.pattern.test(currentFocus)) failures.push(`${currentFocusRelative}: ${check.label}`);
}

const marketplaceGuide = await readFile(path.join(projectRoot, marketplaceGuideRelative), 'utf8');
for (const check of marketplaceRevisionClaims) {
  if (!check.pattern.test(marketplaceGuide)) {
    failures.push(`${marketplaceGuideRelative}: missing ${check.label}`);
  }
}
if (!marketplaceGuide.includes(`](${submissionForm})`)) {
  failures.push(`${marketplaceGuideRelative}: missing public Scenario review form`);
}
for (const [label, pattern] of [
  ['immediate public disclosure', /posts and attachments are public immediately/iu],
  ['maintainer review', /maintainers review each submission before listing it/iu],
  ['license on acceptance', /if accepted, your original content[\s\S]{0,60}CC BY 4\.0/iu],
  ['separate self-hosting', /Sign for self-hosting[\s\S]{0,130}does not submit/iu],
]) {
  if (!pattern.test(marketplaceGuide))
    failures.push(`${marketplaceGuideRelative}: missing ${label}`);
}

const enterpriseDistribution = await readFile(
  path.join(projectRoot, enterpriseDistributionRelative),
  'utf8'
);
for (const check of enterpriseRevisionClaims) {
  if (!check.pattern.test(enterpriseDistribution)) {
    failures.push(`${enterpriseDistributionRelative}: missing ${check.label}`);
  }
}

for (const relative of identityTruthFiles) {
  const source = await readFile(path.join(projectRoot, relative), 'utf8');
  for (const check of retiredIdentityClaims) {
    if (check.pattern.test(source)) failures.push(`${relative}: ${check.label}`);
  }
}

for (const relative of canonicalTier2Files) {
  const source = await readFile(path.join(projectRoot, relative), 'utf8');
  if (/443\s*:\s*4180/iu.test(source)) {
    failures.push(`${relative}: direct HTTPS host mapping to oauth2-proxy`);
  }

  const pinnedImages = new Set();
  for (const match of source.matchAll(canonicalProxyImage)) {
    const [, image, version] = match;
    pinnedImages.add(image);
    if (!version || !exactImageVersion.test(version)) {
      failures.push(
        `${relative}: floating canonical proxy image ${image}${version ? `:${version}` : ''}`
      );
    }
  }
  for (const requiredImage of ['caddy', 'quay.io/oauth2-proxy/oauth2-proxy']) {
    if (!pinnedImages.has(requiredImage)) {
      failures.push(`${relative}: missing pinned canonical proxy image ${requiredImage}`);
    }
  }
}

const homepagePath = path.join(projectRoot, 'src', 'pages', 'index.astro');
const homepage = await readFile(homepagePath, 'utf8');
if (
  !/import\s+\{\s*cases\b[^}]*\}\s+from\s+['"]@\/components\/usecase\/cases['"]/u.test(homepage)
) {
  failures.push('src/pages/index.astro: homepage does not import the canonical use-case catalog');
}
if (/\bconst\s+useCases\s*=\s*\[/u.test(homepage)) {
  failures.push('src/pages/index.astro: duplicate homepage use-case array');
}
if (/['"]choices['"]\s*:/u.test(homepage)) {
  failures.push('src/pages/index.astro: legacy choices[] sample');
}

const useCaseCatalogPath = path.join(projectRoot, 'src', 'components', 'usecase', 'cases.ts');
const useCaseCatalog = await readFile(useCaseCatalogPath, 'utf8');
for (const check of retiredUseCaseClaims) {
  if (check.pattern.test(useCaseCatalog)) {
    failures.push(`src/components/usecase/cases.ts: ${check.label}`);
  }
}

await assertMissing(
  path.join(projectRoot, 'src', 'components', 'usecase', 'ComingSoonUseCase.astro'),
  'retired ComingSoonUseCase shell'
);

for (const file of htmlFiles) {
  const relative = path.relative(distRoot, file).split(path.sep).join('/');
  const html = await readFile(file, 'utf8');

  for (const check of forbiddenPublicText) {
    if (check.pattern.test(html)) failures.push(`${relative}: ${check.label}`);
  }
  for (const check of forbiddenPrivateSourceInstructions) {
    if (check.pattern.test(html)) failures.push(`${relative}: ${check.label}`);
  }
  if (
    relative.startsWith('open-trail/') ||
    relative === 'guides/self-hosting/production-deployment/index.html'
  ) {
    for (const check of forbiddenOpenTrailText) {
      if (check.pattern.test(html)) failures.push(`${relative}: ${check.label}`);
    }
  }

  for (const href of html.matchAll(/href=["']([^"']+)["']/giu)) {
    const target = href[1];
    const hrefViolation = publicationHrefViolation(target);
    if (hrefViolation) failures.push(`${relative}: ${hrefViolation} ${target}`);
    const publicPathname = target.split(/[?#]/u, 1)[0];

    if (/^\/(?:open-trail|notes)(?:\/|$)/u.test(publicPathname)) {
      failures.push(`${relative}: internal docs route omits ${basePath} base ${target}`);
    }
    if (publicPathname.startsWith(`${basePath}notes/`)) {
      failures.push(`${relative}: forbidden legacy notes route ${target}`);
    }
    if (publicPathname.startsWith(`${basePath}open-trail/`)) {
      const normalizedOpenTrailPath = publicPathname.endsWith('/')
        ? publicPathname
        : `${publicPathname}/`;
      if (!expectedPublicOpenTrailPaths.has(normalizedOpenTrailPath)) {
        failures.push(`${relative}: open-trail link is not allowlisted ${target}`);
      }
    }

    if (!target.startsWith(basePath) || target.startsWith(`${basePath}_astro/`)) continue;
    const pathname = target.slice(basePath.length).split(/[?#]/u, 1)[0];
    if (!pathname || hasFileExtension(pathname)) continue;
    const destination = path.join(distRoot, pathname, 'index.html');
    if (!(await exists(destination))) failures.push(`${relative}: broken internal route ${target}`);
  }
}

if (failures.length > 0) {
  throw new Error(
    `public docs validation failed:\n- ${[...new Set(failures)].sort().join('\n- ')}`
  );
}

console.log(
  `Validated ${htmlFiles.length} public docs pages and ${actualOpenTrailRoutes.size} curated open-trail routes.`
);

async function listFiles(root, include) {
  const output = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const absolute = path.join(root, entry.name);
    if (entry.isDirectory()) output.push(...(await listFiles(absolute, include)));
    else if (entry.isFile() && include(absolute)) output.push(absolute);
  }
  return output;
}

async function exists(file) {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

async function assertMissing(target, label) {
  try {
    await stat(target);
    throw new Error(`${label} still exists`);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
}

function assertSameSet(actual, expected, label) {
  const missing = [...expected].filter((item) => !actual.has(item));
  const extra = [...actual].filter((item) => !expected.has(item));
  if (missing.length || extra.length) {
    throw new Error(
      `${label} do not match the curated manifest; missing=${missing.join(', ') || 'none'}; extra=${extra.join(', ') || 'none'}`
    );
  }
}

function sourceLinkTargets(source) {
  const targets = [];
  for (const match of source.matchAll(/href\s*=\s*["']([^"']+)["']/giu)) {
    targets.push(match[1]);
  }
  for (const match of source.matchAll(/\]\(\s*([^\s)]+)(?:\s+["'][^)]*["'])?\s*\)/gu)) {
    targets.push(match[1]);
  }
  return targets;
}

function hasFileExtension(value) {
  return /\.[a-z0-9]+$/iu.test(value);
}
