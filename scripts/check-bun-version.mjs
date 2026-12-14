/* global console, process, URL */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function pinnedBunVersion(packageManager) {
  const match = /^bun@(\d+\.\d+\.\d+)$/.exec(packageManager ?? '');
  if (!match) throw new Error('package.json must pin packageManager to bun@<major.minor.patch>');
  return match[1];
}

export function compareBunVersion(expected, actual, ci) {
  const version = actual?.trim();
  if (version === expected) return { exitCode: 0, message: null };
  const message = `Bun version mismatch: expected ${expected} from package.json, running ${version || 'unavailable'}; install Bun ${expected} before release checks.`;
  return { exitCode: ci ? 1 : 0, message: `${ci ? 'Error' : 'Warning'}: ${message}` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const expected = pinnedBunVersion(pkg.packageManager);
  const bun = spawnSync('bun', ['--version'], { encoding: 'utf8' });
  const result = compareBunVersion(expected, bun.status === 0 ? bun.stdout : '', process.env.CI);
  if (result.message) console.error(result.message);
  process.exitCode = result.exitCode;
}
