#!/usr/bin/env node
/* global console */
/**
 * `bun run help`: a described, grouped list of Cynario's commands.
 *
 * This is the single source of truth for "what does each command do": package.json
 * is JSON and can't carry inline comments, so the descriptions live here. Keep this in
 * sync when you add or rename a script.
 */

const groups = [
  [
    'Develop',
    [
      ['dev', 'Start the app dev server (Astro) on :4321'],
      ['build', 'Type-check + production build'],
      ['preview', 'Preview the production build'],
      ['test', 'Run the unit tests (vitest, once)'],
      ['test:watch', 'Run the unit tests in watch mode'],
      [
        'test:presenter',
        'Run the two-window Presenter browser gate (--url, --keep-server, --headed)',
      ],
      ['lint', 'Lint src/'],
      ['lint:fix', 'Lint src/ and auto-fix'],
      ['format', 'Prettier-format src/'],
    ],
  ],
  [
    'Serve: static files, :8090 (Tailscale-first)',
    [
      ['serve', 'Serve the whole project on :8090 (reachable Level 0 over the tailnet)'],
      ['serve:mockups', 'Serve local mockups on :8090 when available'],
      ['serve:dist', 'Serve the built app (dist/) on :8090'],
      ['serve:tailscale', 'Serve files + HTTPS mount -> https://<host>/cynario (Level 1)'],
      ['serve:unmount', 'Remove the /cynario HTTPS mount'],
    ],
  ],
  [
    'Share: dev app & mockups, :4321 / :8080',
    [
      ['share', 'Interactive menu (dev / mockups / docs, local or Tailscale)'],
      [
        'share:tailscale',
        'Share the dev app over Tailscale (root serve: takes over / while active)',
      ],
      ['share:mockups', 'Serve the mockups locally on :8080'],
      ['share:cloudflare', 'Share the dev app via a public Cloudflare tunnel'],
    ],
  ],
  [
    'Docs: Starlight site, :4322',
    [
      ['docs', 'Serve docs on :4322 (Level 0 tailnet; HTTPS skipped: base fights --set-path)'],
      ['docs:build', 'Build the docs site'],
    ],
  ],
  [
    'Design catalog: mockups gallery, :8090',
    [
      ['catalog', 'Build the gallery index, then serve the catalog + element picker (local)'],
      ['catalog:build', 'Just rebuild the gallery index'],
      ['catalog:share', 'Catalog over Tailscale -> https://<host>/catalog (Level 1, own mount)'],
      ['catalog:unmount', 'Remove the /catalog HTTPS mount'],
    ],
  ],
];

const legend = [
  '',
  'Tailscale reachability:',
  '  Level 0  raw port over the tailnet   http://<host>.<tailnet>.ts.net:PORT/   (no setup, no padlock)',
  '  Level 1  HTTPS path-mount            serve.mjs files at /cynario (padlock; leaves the root / proxy alone)',
  '  Note: share:tailscale (app) and docs use root serve / Level 0: apps with absolute',
  '        asset URLs need root, so HTTPS path-mounts are reserved for the file server.',
  '',
  'Mockup and catalog commands require the corresponding local design files.',
  '',
];

const PAD = 18;
const lines = ['', '  Cynario commands   (run with:  bun run <name>)'];
for (const [title, items] of groups) {
  lines.push('', `  ${title}`);
  for (const [name, desc] of items) lines.push(`    ${name.padEnd(PAD)} ${desc}`);
}
for (const l of legend) lines.push(l ? `  ${l}` : '');
console.log(lines.join('\n'));
