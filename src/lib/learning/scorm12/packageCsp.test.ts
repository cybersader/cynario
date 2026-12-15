import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTROLLED_REVEAL_SCRIPT } from '@/lib/slides/revealAssets';

const packageEntry = readFileSync(
  path.resolve(process.cwd(), 'src/learning/scorm12/index.html'),
  'utf8'
);
const compiledPackageEntry = readFileSync(
  path.resolve(process.cwd(), 'public/scorm12-runtime/index.html'),
  'utf8'
);

describe('SCORM package CSP', () => {
  it('permits only same-package fetches needed to load descriptors, content, and assets', () => {
    expect(packageEntry).toContain("connect-src 'self'");
    expect(packageEntry).not.toContain("connect-src 'none'");
    expect(packageEntry).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(packageEntry).toContain("object-src 'none'");
    expect(packageEntry).toContain("form-action 'none'");
  });

  it('keeps checked-in package bytes synchronized with the controlled Slides script hash', () => {
    const hash = createHash('sha256').update(CONTROLLED_REVEAL_SCRIPT).digest('base64');
    expect(compiledPackageEntry).toContain(`'sha256-${hash}'`);
    expect(compiledPackageEntry).not.toContain("script-src 'unsafe-inline'");
  });
});
