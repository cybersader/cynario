import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const staging = path.join(root, 'dist-scorm12');
const output = path.join(root, 'public', 'scorm12-runtime');
const sourceIndex = path.join(staging, 'index.html');

execFileSync(process.execPath, [path.join(root, 'scripts/generate-reveal-assets.mjs')], {
  cwd: root,
  stdio: 'inherit',
});

execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'),
    'build',
    '--config',
    path.join(root, 'vite.scorm12.config.ts'),
  ],
  {
    cwd: root,
    stdio: 'inherit',
  }
);

const runtimeDir = path.join(staging, 'runtime');
const slidesDir = path.join(root, 'public', 'runtime');
for (const name of await readdir(slidesDir)) {
  if (/^slides-[A-Za-z0-9_-]+\.(?:js|css)$/.test(name)) {
    await cp(path.join(slidesDir, name), path.join(runtimeDir, name));
  }
}
const runtimeNames = (await readdir(runtimeDir)).sort();
if (
  !runtimeNames.some((name) => name.endsWith('.js')) ||
  !runtimeNames.some((name) => name.endsWith('.css'))
) {
  throw new Error('SCORM runtime build did not produce both JavaScript and CSS members.');
}
const index = await readFile(sourceIndex, 'utf8');
if (/\b(?:src|href)=["']\//.test(index) || /\/fonts\//.test(index)) {
  throw new Error('SCORM runtime index contains a root-relative dependency.');
}
if (!/script-src[^;]*'sha256-[A-Za-z0-9+/]+=*'/.test(index)) {
  throw new Error('SCORM runtime index does not authorize the generated controlled Slides script.');
}
for (const name of runtimeNames.filter((candidate) => candidate.endsWith('.css'))) {
  const content = await readFile(path.join(runtimeDir, name), 'utf8');
  if (/url\(\s*["']?\//.test(content)) {
    throw new Error(`SCORM runtime member runtime/${name} contains a root-relative URL.`);
  }
}
for (const name of runtimeNames.filter((candidate) => candidate.endsWith('.js'))) {
  const content = await readFile(path.join(runtimeDir, name), 'utf8');
  if (content.includes("url('/fonts/") || content.includes('url("/fonts/')) {
    throw new Error(`SCORM runtime member runtime/${name} contains root-relative slide font CSS.`);
  }
}

const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
await rm(output, { recursive: true, force: true });
await mkdir(path.join(output, 'runtime'), { recursive: true });
await cp(sourceIndex, path.join(output, 'index.html'));
for (const name of runtimeNames) {
  await cp(path.join(runtimeDir, name), path.join(output, 'runtime', name));
}
await writeFile(
  path.join(output, 'resources.json'),
  `${JSON.stringify(
    {
      format: 'cynario-scorm12-runtime/1',
      runtimeVersion: pkg.version,
      index: 'index.html',
      runtime: runtimeNames.map((name) => `runtime/${name}`),
    },
    null,
    2
  )}\n`
);
