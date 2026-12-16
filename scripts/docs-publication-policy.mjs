/* global process */
import { execFileSync } from 'node:child_process';

const roadmapRelative = 'src/pages/roadmap.astro';

const forbiddenRoadmapActionText = [
  { label: 'roadmap email CTA', pattern: /\bEmail me\b/iu },
  { label: 'public issue CTA', pattern: /\b(?:open|file) an? issue\b/iu },
  { label: 'GitHub star/watch CTA', pattern: /\bstar\s*(?:&|and)\s*watch\b/iu },
  { label: 'feature-vote CTA', pattern: /\bsuggest it or \+1\b/iu },
  { label: 'unqualified built-in-the-open claim', pattern: /\bbuilt in the open\b/iu },
];

export function publicationTextViolations(relative, source) {
  const rules = relative === roadmapRelative ? [...forbiddenRoadmapActionText] : [];
  if (relative === roadmapRelative || relative === 'src/pages/index.astro') {
    rules.push({
      label: 'obsolete deferred contributions',
      pattern:
        /(?:future ways to contribute|contribute code and example scenarios will open later)/iu,
    });
  }
  if (relative === roadmapRelative) {
    rules.push({ label: 'universal SCORM export', pattern: /any scenario can export/iu });
  }
  const text = source.replace(/\s+/gu, ' ');
  return rules.filter(({ pattern }) => pattern.test(text)).map(({ label }) => label);
}

function githubOrigin() {
  try {
    const remote = execFileSync('git', ['remote', 'get-url', 'origin'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const match =
      /^(?:(?:https?|ssh|git):\/\/(?:[^/]+@)?github\.com(?::\d+)?\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/iu.exec(
        remote
      );
    return match?.[1] ?? '';
  } catch {
    // A standalone snapshot may have neither Git nor an origin remote.
    return '';
  }
}

// Look up origin at most once per docs check, only for GitHub actions without a configured source.
let localRepository;

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function resolvePrivateRepository(sourceRepository) {
  const repository = (sourceRepository ?? (localRepository ??= githubOrigin())).toLowerCase();
  return repository && repository !== 'cybersader/cynario' ? repository : '';
}

export function privateSourceInstructionPatterns(
  sourceRepository = process.env.CYNARIO_PRIVATE_REPOSITORY ?? process.env.GITHUB_REPOSITORY
) {
  const repository = resolvePrivateRepository(sourceRepository);
  if (!repository) return [];
  const escaped = escapeRegExp(repository);
  return [
    {
      label: 'anonymous private-repository clone command',
      pattern: new RegExp(
        `git clone\\s+https://github\\.com/${escaped}(?:\\.git)?(?=[\\s"'\`<]|$)`,
        'iu'
      ),
    },
    {
      label: 'inaccessible private raw-GitHub instruction',
      pattern: new RegExp(`https://raw\\.githubusercontent\\.com/${escaped}/`, 'iu'),
    },
  ];
}

export function publicationHrefViolation(
  target,
  sourceRepository = process.env.CYNARIO_PRIVATE_REPOSITORY ?? process.env.GITHUB_REPOSITORY
) {
  if (
    /(?:^|\/)guides\/marketplace\/(?:index\.html)?#protect--share-password-capability-sources(?:$|[?&])/iu.test(
      target
    )
  ) {
    return 'stale protected-sharing anchor link';
  }
  if (/^mailto:/iu.test(target)) return 'public mail link';
  const action = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:issues|edit)(?:\/|$|[?#])/iu.exec(
    target
  );
  if (!action) return undefined;
  const repository = resolvePrivateRepository(sourceRepository);
  if (repository && action[1].toLowerCase() === repository) {
    return 'private-repository GitHub issue/edit affordance';
  }
  return undefined;
}
