import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compareBunVersion, pinnedBunVersion } from '../../scripts/check-bun-version.mjs';

const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8'));

describe('Bun toolchain pin', () => {
  it('accepts only an exact stable packageManager pin', () => {
    expect(pinnedBunVersion('bun@1.4.5')).toBe('1.4.5');
    expect(pinnedBunVersion(pkg.packageManager)).toMatch(/^\d+\.\d+\.\d+$/);
    for (const invalid of [
      undefined,
      '',
      'npm@1.4.5',
      'bun@latest',
      'bun@1',
      'bun@^1.4.5',
      'bun@1.4.5-canary',
    ]) {
      expect(() => pinnedBunVersion(invalid)).toThrow('package.json must pin packageManager');
    }
  });

  it.each([undefined, '', 'true', '1', 'false'])('accepts a matching version with CI=%s', (ci) => {
    expect(compareBunVersion('1.4.5', '1.4.5\n', ci)).toEqual({ exitCode: 0, message: null });
  });

  it.each(['1.3.14', '1.4.6', '1.4.5-canary', '1.4.5+revision', 'v1.4.5', '', undefined])(
    'warns locally but rejects drift in CI for %s',
    (actual) => {
      const local = compareBunVersion('1.4.5', actual, undefined);
      expect(local.exitCode).toBe(0);
      expect(local.message).toMatch(/^Warning: Bun version mismatch: expected 1\.4\.5/);
      for (const ci of ['true', '1', 'false']) {
        const hosted = compareBunVersion('1.4.5', actual, ci);
        expect(hosted.exitCode).toBe(1);
        expect(hosted.message).toMatch(/^Error: Bun version mismatch:/);
      }
    }
  );

  it('runs the version guard from the schema check already used by core CI', () => {
    expect(pkg.scripts['check:schema']).toMatch(/^node scripts\/check-bun-version\.mjs && /);
  });

  it('keeps both immutable Docker image pins in sync with packageManager', () => {
    const expected = pinnedBunVersion(pkg.packageManager);
    const images = ['Dockerfile', 'test-rig/fabric/Dockerfile'].map((path) => {
      const dockerfile = readFileSync(resolve(path), 'utf8');
      const match = /^FROM oven\/bun:(\d+\.\d+\.\d+)@sha256:([a-f0-9]{64}) AS builder$/m.exec(
        dockerfile
      );
      expect(match, path).not.toBeNull();
      expect(match?.[1], path).toBe(expected);
      return match?.[0];
    });
    expect(images[0]).toBe(images[1]);
  });

  it.skipIf(process.platform === 'win32')(
    'warns locally and fails in CI through the real CLI',
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'bun-version-'));
      try {
        const bun = join(dir, 'bun');
        writeFileSync(bun, '#!/bin/sh\nprintf "0.0.0\\n"\n');
        chmodSync(bun, 0o700);
        const run = (ci?: string) =>
          spawnSync(process.execPath, [resolve('scripts/check-bun-version.mjs')], {
            encoding: 'utf8',
            env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, CI: ci },
          });
        const local = run();
        expect(local.status).toBe(0);
        expect(local.stderr.trim().split('\n')).toHaveLength(1);
        expect(local.stderr).toContain(
          `Warning: Bun version mismatch: expected ${pinnedBunVersion(pkg.packageManager)}`
        );
        const hosted = run('true');
        expect(hosted.status).toBe(1);
        expect(hosted.stderr).toContain('Error: Bun version mismatch:');
        writeFileSync(bun, `#!/bin/sh\nprintf "${pinnedBunVersion(pkg.packageManager)}\\n"\n`);
        expect(run('true')).toMatchObject({ status: 0, stderr: '' });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  );
});
