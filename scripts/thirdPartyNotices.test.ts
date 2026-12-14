// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { elkNotices, reviewLicense } from './thirdPartyNotices.mjs';
import supplements from './third-party-licenses.json';

const review = (name: string, version: string, license?: string, files: string[] = []) =>
  reviewLicense({ name, version, license }, files);

describe('license review evidence', () => {
  it('requires the reviewed version and declaration, preferring installed notices', () => {
    expect(review('dfa', '1.2.0', 'MIT').supplement).toMatchObject({
      author: 'Devon Govett',
      text: expect.stringContaining('The above copyright notice'),
    });
    expect(review('dfa', '1.2.1', 'MIT').supplement).toBeUndefined();
    expect(review('dfa', '1.2.0', 'ISC').supplement).toBeUndefined();
    expect(review('dfa', '1.2.0', 'MIT', ['LICENSE.md']).supplement).toBeUndefined();
  });

  it('maps each supplement to its source and the generated text, including build-only packages', () => {
    const output = readFileSync('THIRD-PARTY-NOTICES.md', 'utf8');
    for (const [id, entry] of Object.entries(supplements.packages)) {
      const at = id.lastIndexOf('@');
      const { supplement } = review(id.slice(0, at), id.slice(at + 1), entry.spdx);
      expect(entry.source).toMatch(/^https:\/\//);
      expect(output).toContain(`- ${id} ([source](${entry.source})`);
      expect(output).toContain(supplement.text);
      if (supplement.additionalNotice) expect(output).toContain(supplement.additionalNotice);
    }
  });

  it.each(['MIT-0', 'CC-BY-4.0', 'Python-2.0'])(
    'records obligations for %s only on exact matches',
    (id) => {
      expect(review('sample', '1', id).note).toBeTruthy();
      expect(review('sample', '1', `${id} OR Other`).status).toContain('unreviewed');
    }
  );

  it('elects Apache only for the reviewed DOMPurify release and LICENSE', () => {
    const expression = '(MPL-2.0 OR Apache-2.0)';
    const files = ['node_modules/dompurify/LICENSE'];
    expect(review('dompurify', '3.5.1', expression, files)).toMatchObject({
      spdx: 'Apache-2.0',
      note: expect.stringContaining('NOTICE'),
    });
    expect(review('dompurify', '3.4.11', expression, files).status).toContain('dual-license');
    expect(review('dompurify', '3.5.1', 'MPL-2.0', files).status).toContain('copyleft');
    expect(() =>
      review('dompurify', '3.5.1', expression, ['node_modules/zod-to-ts/LICENSE'])
    ).toThrow('Recheck');
  });

  it('identifies the pinned zod-to-ts LICENSE without accepting other undeclared packages', () => {
    const files = ['node_modules/zod-to-ts/LICENSE'];
    expect(review('zod-to-ts', '1.2.0', undefined, files).spdx).toBe('MIT');
    expect(() => review('zod-to-ts', '1.2.0')).toThrow('Recheck');
    expect(review('other', '1.2.0', undefined, files).status).toContain('UNKNOWN');
  });

  it('preserves the elkjs source links, license and headers with a specific Java revision flag', () => {
    const headers = elkNotices('node_modules/elkjs/package.json');
    expect(headers).toContain('2017 Kiel University');
    expect(headers).toContain('2021 Kiel University');
    const output = readFileSync('THIRD-PARTY-NOTICES.md', 'utf8');
    // Markdown formatting removes a trailing space on a blank comment line.
    expect(output).toContain(headers.replace(/[ \t]+$/gm, ''));
    expect(output).toContain('https://github.com/kieler/elkjs/tree/0.11.1');
    expect(output).toContain('https://github.com/eclipse/elk');
    expect(output).toContain(readFileSync('node_modules/elkjs/LICENSE.md', 'utf8').trim());
    expect(review('elkjs', '0.11.1', 'EPL-2.0').status).toContain(
      'Java revision remains unverified'
    );
    expect(review('elkjs', '0.11.2', 'EPL-2.0').status).toContain('copyleft');
  });

  it('keeps the two build-only libvips reviews open', () => {
    for (const platform of ['linux', 'linuxmusl']) {
      const result = review(`@img/sharp-libvips-${platform}-x64`, '1.2.4', 'LGPL-3.0-or-later');
      expect(result.status).toContain('relinking');
      expect(result.supplement.text).toContain('GNU LESSER GENERAL PUBLIC LICENSE');
      expect(result.supplement.text).toContain('GNU GENERAL PUBLIC LICENSE');
    }
  });
});
