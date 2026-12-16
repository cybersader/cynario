import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  privateSourceInstructionPatterns,
  publicationHrefViolation,
  publicationTextViolations,
} from '../../scripts/docs-publication-policy.mjs';

const git = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ default: { execFileSync: git }, execFileSync: git }));

describe('docs publication policy', () => {
  const sourceRepository = ['example', ['project', 'private'].join('-')].join('/');

  afterEach(() => {
    vi.unstubAllEnvs();
    git.mockReset();
  });

  it.each([
    `https://github.com/${sourceRepository}.git`,
    `git@github.com:${sourceRepository}.git`,
    `ssh://git@github.com/${sourceRepository}`,
  ])('checks issue and edit links against local origin %s', async (remote) => {
    vi.stubEnv('CYNARIO_PRIVATE_REPOSITORY', undefined);
    vi.stubEnv('GITHUB_REPOSITORY', undefined);
    git.mockReturnValue(`${remote}\n`);
    vi.resetModules();
    const policy = await import('../../scripts/docs-publication-policy.mjs');
    for (const action of ['issues', 'edit/main/README.md']) {
      expect(
        policy.publicationHrefViolation(`https://github.com/${sourceRepository}/${action}`)
      ).toBe('private-repository GitHub issue/edit affordance');
    }
    expect(git).toHaveBeenCalledWith('git', ['remote', 'get-url', 'origin'], expect.any(Object));
    expect(git).toHaveBeenCalledTimes(1);
  });

  it('stays neutral without a configured source or origin', () => {
    vi.stubEnv('CYNARIO_PRIVATE_REPOSITORY', undefined);
    vi.stubEnv('GITHUB_REPOSITORY', undefined);
    git.mockImplementation(() => {
      throw new Error('No origin');
    });
    expect(
      publicationHrefViolation(`https://github.com/${sourceRepository}/issues`)
    ).toBeUndefined();
    expect(git).toHaveBeenCalledOnce();
  });

  it('uses the hosted source or an explicit override before local Git', () => {
    const href = `https://github.com/${sourceRepository}/issues`;
    vi.stubEnv('CYNARIO_PRIVATE_REPOSITORY', undefined);
    vi.stubEnv('GITHUB_REPOSITORY', sourceRepository.toUpperCase());
    expect(publicationHrefViolation(href)).toBe('private-repository GitHub issue/edit affordance');
    vi.stubEnv('CYNARIO_PRIVATE_REPOSITORY', 'other/source');
    expect(publicationHrefViolation(href)).toBeUndefined();
    expect(git).not.toHaveBeenCalled();
  });

  it('allows accurate explanatory copy outside the public roadmap', () => {
    expect(
      publicationTextViolations(
        'docs-site/src/content/docs/guides/contributing.mdx',
        'Public issue intake is closed; do not open an issue.'
      )
    ).toEqual([]);
    expect(
      publicationTextViolations(
        'docs-site/src/content/docs/architecture/publication.mdx',
        'Cynario is not built in the open; only a curated roadmap is public.'
      )
    ).toEqual([]);
  });

  it.each(['src/pages/index.astro', 'src/pages/roadmap.astro'])(
    'rejects pre-launch participation copy on %s',
    (page) => {
      for (const text of [
        'The roadmap will list future ways to contribute code and example scenarios.',
        'Ways to contribute code and example scenarios\n  will open later.',
      ]) {
        expect(publicationTextViolations(page, text)).toContain('obsolete deferred contributions');
      }
      expect(publicationTextViolations(page, 'Submit a fictional Scenario for review.')).toEqual(
        []
      );
    }
  );

  it('distinguishes eligible SCORM packages from universal export', () => {
    const page = 'src/pages/roadmap.astro';
    expect(publicationTextViolations(page, 'Any scenario can export as one module.')).toContain(
      'universal SCORM export'
    );
    expect(publicationTextViolations(page, 'Export eligible Scenarios as SCORM 1.2.')).toEqual([]);
  });

  it('keeps legacy roadmap CTA wording scoped to the roadmap source', () => {
    expect(
      publicationTextViolations(
        'src/pages/roadmap.astro',
        'Email me, open an issue, or star and watch the repository.'
      )
    ).toEqual(['roadmap email CTA', 'public issue CTA', 'GitHub star/watch CTA']);
  });

  it.each([
    ['mailto:hello@cynar.io', 'public mail link'],
    [
      '/cynario/guides/marketplace/#protect--share-password-capability-sources',
      'stale protected-sharing anchor link',
    ],
    [
      'https://cybersader.github.io/cynario/guides/marketplace/#protect--share-password-capability-sources',
      'stale protected-sharing anchor link',
    ],
    [
      `https://github.com/${sourceRepository}/issues/new`,
      'private-repository GitHub issue/edit affordance',
    ],
    [
      `https://github.com/${sourceRepository}/edit/main/README.md`,
      'private-repository GitHub issue/edit affordance',
    ],
    [
      'https://docs.example/guides/marketplace/index.html#protect--share-password-capability-sources',
      'stale protected-sharing anchor link',
    ],
  ])('rejects the structural publication affordance %s', (href, expected) => {
    expect(publicationHrefViolation(href, sourceRepository)).toBe(expected);
  });

  it('allows the public destination even when running in that repository', () => {
    expect(
      publicationHrefViolation('https://github.com/cybersader/cynario/issues', 'cybersader/cynario')
    ).toBeUndefined();
  });

  it.each([
    'https://github.com/ipfs/helia/issues/255',
    'https://github.com/cybersader/cynario/issues/new/choose',
    'https://github.com/cybersader/cynario/issues/new?template=bug_report.yml&version=0.9.0-alpha.1+%28abc1234%29',
    'https://github.com/cybersader/cynario/blob/main/README.md',
    '/cynario/roadmap/',
    '#protect--share-password-capability-sources',
    '/docs/protected-sharing',
  ])('allows non-actionable or unrelated href %s', (href) => {
    expect(publicationHrefViolation(href, sourceRepository)).toBeUndefined();
  });

  it('blocks anonymous clone and raw URLs for a private source repo while allowing the public repo', () => {
    const patterns = privateSourceInstructionPatterns(sourceRepository);
    expect(patterns.map((p) => p.label)).toEqual([
      'anonymous private-repository clone command',
      'inaccessible private raw-GitHub instruction',
    ]);
    expect(
      patterns.some((p) => p.pattern.test(`git clone https://github.com/${sourceRepository}.git`))
    ).toBe(true);
    expect(
      patterns.some((p) =>
        p.pattern.test(`https://raw.githubusercontent.com/${sourceRepository}/main/README.md`)
      )
    ).toBe(true);
    expect(
      patterns.some((p) => p.pattern.test('git clone https://github.com/cybersader/cynario.git'))
    ).toBe(false);
    expect(privateSourceInstructionPatterns('cybersader/cynario')).toEqual([]);
  });
});
