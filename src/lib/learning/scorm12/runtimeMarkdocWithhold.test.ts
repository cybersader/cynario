/**
 * The SCORM 1.2 export ships a PREBUILT runtime (public/scorm12-runtime, built
 * by `bun run build:scorm12-runtime`). `bun run build` does not rebuild it, so a
 * renderer fix that is not re-bundled never reaches exported learners.
 *
 * Canary for the Markdoc WITHHOLD + WARN fix (owner decision 2026-09-28): the
 * committed runtime must carry the withhold machinery, not the older
 * visible-skip renderer that printed a malformed tag and its gated body.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const runtimeRoot = path.resolve(process.cwd(), 'public/scorm12-runtime');
const manifest = JSON.parse(readFileSync(path.join(runtimeRoot, 'resources.json'), 'utf8')) as {
  index: string;
  runtime: string[];
};
const entries = manifest.runtime.filter((member) => member.endsWith('.js'));
const bundle = entries
  .map((member) => readFileSync(path.join(runtimeRoot, member), 'utf8'))
  .join('\n');

describe('committed SCORM 1.2 runtime carries the Markdoc withhold', () => {
  it('the manifest and index agree on the runtime members', () => {
    const index = readFileSync(path.join(runtimeRoot, manifest.index), 'utf8');
    expect(entries.length).toBeGreaterThan(0);
    for (const member of manifest.runtime) {
      expect(readFileSync(path.join(runtimeRoot, member)).length).toBeGreaterThan(0);
      if (!member.startsWith('runtime/slides-')) expect(index).toContain(`./${member}`);
    }
  });

  it('bundles the brace marks, the blank-character class, and the text-surface rule', () => {
    // U+FDD0 / U+FDD1: the marks a malformed conditional token's braces become.
    expect(bundle).toMatch(/﷐|\\uFDD0|\\ufdd0/);
    // Invisible class widened with the Braille blank (U+2800).
    expect(bundle).toContain('Default_Ignorable_Code_Point}\\u2800');
    // Code-aware Markdoc text-surface withhold (Slides, titles).
    expect(bundle).toContain('text-surface-condition');
  });
});
