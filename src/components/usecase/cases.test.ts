import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canRun, getExamplesCatalog } from '@/lib/marketplace';
import { LOGIC_SAMPLE_SCENARIO_ID, SAMPLE_SCENARIO_ID } from '@/lib/sampleScenario';
import { cases, getAvailabilityLabel, getCase, getStarterCoordinate } from './cases';

const root = `${process.cwd()}/`;
const readProjectFile = (path: string) => readFileSync(`${root}${path}`, 'utf8');

const preservedSlugs = [
  'tabletop',
  'security-drills',
  'onboarding',
  'teaching',
  'compliance',
  'demos',
  'support',
  'safety',
  'games',
  'gamified-learning',
];

const routeAvailability = new Map([
  ['tabletop', 'buildable-now'],
  ['security-drills', 'playable-starter'],
  ['onboarding', 'buildable-now'],
  ['teaching', 'buildable-now'],
  ['compliance', 'buildable-now'],
  ['demos', 'buildable-now'],
  ['support', 'buildable-now'],
  ['safety', 'buildable-now'],
  ['games', 'buildable-now'],
  ['gamified-learning', 'playable-starter'],
]);

const routeEvidence = new Map([
  [
    'tabletop',
    {
      supports: [
        'Branching injections',
        'Facilitator-selected responses',
        'Replay',
        'Editable paths',
      ],
      limitations: [
        'No built-in team voting',
        'No attendance tracking',
        'No exercise timing suite',
        'No formal after-action reporting',
      ],
    },
  ],
  [
    'security-drills',
    {
      supports: [
        'Decisions',
        'Conditional paths',
        'State',
        'Scoring',
        'Replay',
        'Two verified phishing starters across the public catalog',
      ],
      limitations: [
        'Not a live security control',
        'Not an authoritative procedure',
        'Sharing can expose ordinary network metadata',
      ],
    },
  ],
  [
    'onboarding',
    {
      supports: ['Role-selected routes', 'Instructions', 'Media', 'Links', 'Branching orientation'],
      limitations: [
        'No identity verification',
        'No account provisioning',
        'No approval workflow',
        'No personnel record',
        'No completion certification',
      ],
    },
  ],
  [
    'teaching',
    {
      supports: ['Branching cases', 'Feedback', 'Replay', 'Stateful outcomes'],
      limitations: [
        'No roster',
        'No gradebook',
        'No assignment administration',
        'No managed LMS progression',
      ],
    },
  ],
  [
    'compliance',
    {
      supports: ['Fictional judgment calls', 'Policy-linked explanation', 'Alternate paths'],
      limitations: [
        'Not legal advice',
        'Not authoritative policy',
        'No identity proof',
        'No certification',
        'No compliance-grade completion evidence',
      ],
    },
  ],
  [
    'demos',
    {
      supports: [
        'Role-selected routes',
        'Problem-selected routes',
        'Prose',
        'Slides',
        'Video',
        'Images',
        'Decisions',
      ],
      limitations: [
        'No visitor identity',
        'No CRM synchronization',
        'No automatic engagement analytics',
      ],
    },
  ],
  [
    'support',
    {
      supports: [
        'Branching diagnostic questions',
        'Explicit escalation paths',
        'Editable troubleshooting logic',
      ],
      limitations: [
        'No customer identity',
        'No ticket-system record',
        'No help-desk synchronization',
        'No aggregate support reporting',
      ],
    },
  ],
  [
    'safety',
    {
      supports: ['Low-stakes procedural discussion', 'Fictional emergency choices', 'Replay'],
      limitations: [
        'Does not replace site-specific instruction',
        'Does not validate routes',
        'Does not replace equipment practice',
        'Does not replace physical drills',
      ],
    },
  ],
  [
    'games',
    {
      supports: [
        'Branching fiction',
        'State',
        'Conditional paths',
        'Multiple endings',
        'Local export',
      ],
      limitations: [
        'No hosted matchmaking',
        'No account-backed multiplayer',
        'No managed distribution service',
      ],
    },
  ],
  [
    'gamified-learning',
    {
      supports: [
        'Number variables',
        'Actions',
        'Gated paths',
        'Outcome rules',
        'Replay',
        'Verified logic starter',
      ],
      limitations: [
        'No leaderboard',
        'No cohort management',
        'No identity',
        'No gradebook',
        'No course progression',
      ],
    },
  ],
]);

const retiredClaims = [
  'Supported now',
  'Example available',
  'Future direction',
  'Browse examples',
  'Find one close, and make it yours',
  'Start from a ready-made scenario',
  'Remixing is one click',
  'Lead use case',
];

const previewOnlyIds = [
  'ex-onboarding-day-one',
  'ex-evac-floor-3',
  'ex-data-request',
  'ex-difficult-conversation',
];

describe('canonical use-case catalog', () => {
  it('preserves the exact ten public slugs uniquely and keeps tabletop first', () => {
    expect(cases.map((useCase) => useCase.slug)).toEqual(preservedSlugs);
    expect(new Set(cases.map((useCase) => useCase.slug)).size).toBe(10);
    for (const slug of preservedSlugs) expect(getCase(slug)?.slug).toBe(slug);
  });

  it('makes tabletop the sole lead and labels it Start here in public components', () => {
    expect(cases[0]).toMatchObject({
      slug: 'tabletop',
      prominence: 'lead',
      availability: { kind: 'buildable-now' },
      example: { title: 'Vendor breach tabletop', availability: { kind: 'scenario-idea' } },
    });
    expect(cases.filter((useCase) => useCase.prominence === 'lead')).toHaveLength(1);
    expect(cases[0].example).toBe(cases[0].detail.shapes.items[0]);
    expect(readProjectFile('src/components/usecase/UseCaseCard.astro')).toContain('Start here');
    expect(readProjectFile('src/components/usecase/UseCaseHero.astro')).toContain('Start here');
  });

  it('matches the frozen route-level availability mapping', () => {
    for (const useCase of cases) {
      expect(useCase.availability.kind, useCase.slug).toBe(routeAvailability.get(useCase.slug));
    }
    expect(
      cases
        .filter((useCase) => useCase.availability.kind === 'playable-starter')
        .map((useCase) => useCase.slug)
    ).toEqual(['security-drills', 'gamified-learning']);
  });

  it('keeps coordinates only on playable records', () => {
    for (const useCase of cases) {
      if (useCase.availability.kind === 'playable-starter') {
        expect(useCase.availability.starter, useCase.slug).toBeDefined();
      } else {
        expect(useCase.availability.starter, useCase.slug).toBeUndefined();
      }
      for (const item of useCase.detail.shapes.items) {
        if (item.availability.kind === 'playable-starter') {
          expect(item.availability.starter, item.title).toBeDefined();
        } else {
          expect(item.availability.starter, item.title).toBeUndefined();
        }
      }
    }
  });

  it('references exactly the two verified, runnable bundled coordinates', () => {
    const coordinates = cases
      .flatMap((useCase) => [
        useCase.availability,
        ...useCase.detail.shapes.items.map((i) => i.availability),
      ])
      .filter((availability) => availability.kind === 'playable-starter')
      .map((availability) => availability.starter!)
      .filter(
        (coordinate, index, all) =>
          all.findIndex(
            (candidate) =>
              candidate.sourceId === coordinate.sourceId && candidate.entryId === coordinate.entryId
          ) === index
      );

    expect(coordinates).toEqual([
      { sourceId: 'examples', entryId: SAMPLE_SCENARIO_ID },
      { sourceId: 'examples', entryId: LOGIC_SAMPLE_SCENARIO_ID },
    ]);

    const catalog = getExamplesCatalog();
    const expectedTitles = new Map([
      [SAMPLE_SCENARIO_ID, 'Spot the Phish'],
      [LOGIC_SAMPLE_SCENARIO_ID, 'Phishing Triage: The Monday Inbox'],
    ]);
    for (const coordinate of coordinates) {
      const matches = catalog.filter(
        (entry) => entry.source === coordinate.sourceId && entry.id === coordinate.entryId
      );
      expect(matches, JSON.stringify(coordinate)).toHaveLength(1);
      expect(matches[0].source).toBe(coordinate.sourceId);
      expect(matches[0].id).toBe(coordinate.entryId);
      expect(matches[0].title).toBe(expectedTitles.get(coordinate.entryId));
      expect(canRun(matches[0])).toBe(true);
      expect(Boolean(matches[0].content || matches[0].contentUrl)).toBe(true);
    }
  });

  it('keeps each playable route, hero example, and first shape on the same coordinate', () => {
    for (const useCase of cases.filter(
      (candidate) => candidate.availability.kind === 'playable-starter'
    )) {
      expect(useCase.example).toBe(useCase.detail.shapes.items[0]);
      expect(getStarterCoordinate(useCase.example.availability)).toEqual(
        getStarterCoordinate(useCase.availability)
      );
    }
  });

  it('never promotes display-only preview IDs to route or shape starters', () => {
    const starterIds = JSON.stringify(
      cases.flatMap((useCase) => [
        useCase.availability.starter,
        ...useCase.detail.shapes.items.map((item) => item.availability.starter),
      ])
    );
    for (const id of previewOnlyIds) expect(starterIds).not.toContain(id);
  });

  it('gives every route named audience/shape records plus support and limitation evidence', () => {
    for (const useCase of cases) {
      expect(useCase.example).toBe(useCase.detail.shapes.items[0]);
      expect(useCase.detail.audience.items).toHaveLength(3);
      expect(useCase.detail.shapes.items).toHaveLength(3);
      expect(useCase.detail.fit.supports.length, `${useCase.slug} supports`).toBeGreaterThan(0);
      expect(useCase.detail.fit.limitations.length, `${useCase.slug} limitations`).toBeGreaterThan(
        0
      );
      for (const item of useCase.detail.audience.items) {
        expect(item.title.trim()).not.toBe('');
        expect(item.description.trim()).not.toBe('');
      }
      for (const item of useCase.detail.shapes.items) {
        expect(item.title.trim()).not.toBe('');
        expect(item.description.trim()).not.toBe('');
      }
    }
  });

  it('preserves the frozen support and limitation evidence for every route', () => {
    for (const useCase of cases) {
      const expected = routeEvidence.get(useCase.slug);
      expect(expected, useCase.slug).toBeDefined();
      expect(useCase.detail.fit.supports, `${useCase.slug} supports`).toEqual(expected!.supports);
      expect(useCase.detail.fit.limitations, `${useCase.slug} limitations`).toEqual(
        expected!.limitations
      );
    }
  });

  it('exposes only the approved availability vocabulary', () => {
    expect(getAvailabilityLabel('playable-starter')).toBe('Playable starter');
    expect(getAvailabilityLabel('buildable-now')).toBe('Buildable now');
    expect(getAvailabilityLabel('scenario-idea')).toBe('Scenario idea');
  });
});

describe('generated routes and shared public projections', () => {
  it('keeps one canonical dynamic generator and no hard-coded slug files', () => {
    const generatedRoute = readProjectFile('src/pages/use-cases/[slug].astro');
    expect(generatedRoute).toContain('getStaticPaths');
    expect(generatedRoute).toContain('cases.map');
    expect(generatedRoute).toContain('<UseCasePage {useCase} />');

    for (const slug of preservedSlugs) {
      expect(existsSync(`${root}src/pages/use-cases/${slug}.astro`), slug).toBe(false);
    }
  });

  it('uses the shared UseCaseCard on the homepage and hub', () => {
    const home = readProjectFile('src/pages/index.astro');
    const hub = readProjectFile('src/pages/use-cases.astro');
    expect(home).toContain("import UseCaseCard from '@/components/usecase/UseCaseCard.astro'");
    expect(hub).toContain("import UseCaseCard from '@/components/usecase/UseCaseCard.astro'");
    expect(home).toContain('<UseCaseCard {useCase} variant="home" />');
    expect(hub).toContain('<UseCaseCard {useCase} variant="hub" />');
    expect(home).not.toContain('const useCases:');
    expect(hub).not.toContain('flagship');
  });

  it('keeps the explicit home Marketplace CTA without fictional remix cards', () => {
    const home = readProjectFile('src/pages/index.astro');
    const hub = readProjectFile('src/pages/use-cases.astro');
    const detail = readProjectFile('src/components/usecase/UseCasePage.astro');

    expect(home).not.toContain('remixCards');
    expect(home).not.toContain('Remixing is one click');
    const marketplaceLinks = home.match(/<a\s[^>]*href="\/marketplace"[^>]*>[\s\S]*?<\/a>/g) ?? [];
    expect(marketplaceLinks).toHaveLength(2);
    expect(marketplaceLinks[0]).toContain('data-home-hero-action="marketplace"');
    expect(marketplaceLinks[0]).toContain('Browse marketplace');
    const involvement = home
      .split('aria-labelledby="involvement-heading"')[1]
      ?.split('</section>')[0];
    expect(involvement).toContain(marketplaceLinks[1]);
    expect(marketplaceLinks[1]).toContain('>Marketplace</a>');
    expect(hub).not.toContain('Browse examples');
    expect(detail).not.toContain('href="/marketplace"');
  });

  it('retires misleading status, library, and effectiveness claims from public sources', () => {
    const publicCopy = [
      readProjectFile('src/components/usecase/cases.ts'),
      readProjectFile('src/components/usecase/UseCaseCard.astro'),
      readProjectFile('src/components/usecase/UseCaseHero.astro'),
      readProjectFile('src/components/usecase/UseCasePage.astro'),
      readProjectFile('src/pages/index.astro'),
      readProjectFile('src/pages/use-cases.astro'),
    ].join('\n');
    for (const claim of retiredClaims) expect(publicCopy, claim).not.toContain(claim);
    expect(publicCopy).not.toMatch(
      /actually remember|so it sticks|proven learning|guaranteed outcomes/i
    );
  });

  it('guards starter actions and detail links by availability kind, not an optional coordinate alone', () => {
    const malformedBuildable = {
      kind: 'buildable-now',
      starter: { sourceId: 'examples', entryId: SAMPLE_SCENARIO_ID },
    } as const;
    expect(getStarterCoordinate(malformedBuildable)).toBeUndefined();
    expect(getStarterCoordinate({ kind: 'scenario-idea' })).toBeUndefined();
    expect(
      getStarterCoordinate({
        kind: 'playable-starter',
        starter: { sourceId: 'examples', entryId: SAMPLE_SCENARIO_ID },
      })
    ).toEqual({ sourceId: 'examples', entryId: SAMPLE_SCENARIO_ID });

    const shapes = readProjectFile('src/components/usecase/ShapesSection.astro');
    const actions = readProjectFile('src/components/usecase/StarterActions.svelte');
    expect(shapes).toContain('getStarterCoordinate(item.availability)');
    expect(actions).toContain('getStarterCoordinate(availability)');
  });

  it('keeps the permanent public-page gate wired into package scripts', () => {
    const packageJson = JSON.parse(readProjectFile('package.json')) as {
      scripts?: Record<string, string>;
    };
    expect(packageJson.scripts?.['test:public-pages']).toBe('bun scripts/public-pages-e2e.ts');
  });

  it('keeps README and public docs aligned with the built-in Marketplace boundary', () => {
    const docs = [
      readProjectFile('README.md'),
      readProjectFile('docs/overview.md'),
      readProjectFile('docs/current-status.md'),
      readProjectFile('docs-site/src/content/docs/guides/marketplace/index.mdx'),
    ].join('\n');
    expect(docs).toContain('three playable bundled starters plus four display-only previews');
    expect(docs).toContain('exactly three playable bundled starters');
    expect(docs).toContain('examples/sample-phishing-demo');
    expect(docs).toContain('examples/sample-phishing-logic');
    expect(docs).toContain('Playable starter');
    expect(docs).toContain('Buildable now');
    expect(docs).toContain('Scenario idea');
  });

  it('uses the bundled scenario graph for the home excerpt rather than authored mock outcomes', () => {
    const excerpt = readProjectFile('src/components/home/PhishDecision.astro');
    expect(excerpt).toContain('createSampleScenario()');
    expect(excerpt).toContain('getNodeOutputs(entry)');
    expect(excerpt).toContain('edge.sourceHandle === output.id');
    expect(excerpt).toContain('scene.data.content');
  });
});
