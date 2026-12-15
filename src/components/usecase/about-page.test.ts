import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const aboutSource = readFileSync(resolve('src/pages/about.astro'), 'utf8');
const siteLayoutSource = readFileSync(resolve('src/layouts/SiteLayout.astro'), 'utf8');
const normalizedCopy = aboutSource.replace(/\s+/g, ' ');

const sectionHeadings = [
  'What changes on the second attempt',
  'An idea I kept returning to',
  'The stories behind the shape',
  'What I am building now',
  'See what a Scenario can make possible',
];

const namedInspirations = [
  'Until Dawn',
  'The Wolf Among Us',
  'The Walking Dead',
  'Steins;Gate',
  'Re:Zero',
];

describe('About founder essay', () => {
  it('leads with the approved thesis before the founder origin', () => {
    const heading = 'Learning through choices, consequences, and another try.';
    const opening =
      'I built Cynario around a simple belief: people can learn by making a choice, seeing what follows, and trying again with a better understanding of the situation.';
    const origin = 'In college, I attempted a much simpler React prototype';

    expect(normalizedCopy).toContain(heading);
    expect(normalizedCopy).toContain(opening);
    expect(normalizedCopy.indexOf(heading)).toBeLessThan(normalizedCopy.indexOf(opening));
    expect(normalizedCopy.indexOf(opening)).toBeLessThan(normalizedCopy.indexOf(origin));

    for (const concept of [
      'Choices open alternate paths.',
      'Consequences make each path visible.',
      'Replay lets someone return',
      'changed understanding',
    ]) {
      expect(normalizedCopy.indexOf(concept), concept).toBeGreaterThan(-1);
      expect(normalizedCopy.indexOf(concept), concept).toBeLessThan(normalizedCopy.indexOf(origin));
    }
  });

  it('uses one H1 and the approved editorial section order', () => {
    expect(aboutSource.match(/<h1\b/g)).toHaveLength(1);
    expect(aboutSource.match(/<h2\b/g)).toHaveLength(sectionHeadings.length);

    let previousIndex = -1;
    for (const heading of sectionHeadings) {
      const index = normalizedCopy.indexOf(heading);
      expect(index, heading).toBeGreaterThan(previousIndex);
      previousIndex = index;
    }
  });

  it('renders the replay loop as a six-step ordered list', () => {
    const orderedList = aboutSource.match(/<ol\b[\s\S]*?<\/ol>/)?.[0] ?? '';

    expect(orderedList).not.toBe('');
    expect(orderedList.match(/<li>/g)).toHaveLength(6);
    expect(orderedList).toContain('Enter a situation.');
    expect(orderedList).toContain('Make a choice.');
    expect(orderedList).toContain('Experience its consequence.');
    expect(orderedList).toContain('Return with knowledge from the first attempt.');
    expect(orderedList).toContain('Try another path.');
    expect(orderedList).toContain('Compare the results and build judgment.');
    expect(normalizedCopy).toContain('you start with what you learned last time');
  });

  it('keeps the founder story within the approved factual boundaries', () => {
    expect(normalizedCopy).toContain('In college, I attempted a much simpler React prototype');
    expect(normalizedCopy).toContain('I was still learning to code');
    expect(normalizedCopy).toContain('limited and heavily simplified');
    expect(normalizedCopy).toContain('The product idea remained important to me');
    expect(normalizedCopy).toContain('the more capable realization of that earlier idea');

    for (const inspiration of namedInspirations) {
      expect(aboutSource, inspiration).not.toContain(inspiration);
    }

    for (const inspiration of ['Choose Your Own Adventure', 'Telltale', 'Groundhog Day']) {
      expect(normalizedCopy).toContain(inspiration);
    }
    expect(aboutSource).not.toMatch(
      /founder(?:'s)? name|university|school|graduated|employer|worked at|born|our team|we founded|my name/i
    );
    expect(aboutSource).not.toMatch(
      /proves? (?:that )?learning|replaces? (?:all|every)|actually remember|so it sticks|guaranteed|clinically|measurably effective/i
    );
  });

  it('keeps founder narration in first person without affiliation or founding-myth copy', () => {
    expect(normalizedCopy).toContain('I built Cynario');
    expect(normalizedCopy).toContain('I attempted a much simpler React prototype');
    expect(normalizedCopy).toContain('I think of the finger you leave between the pages');
    expect(normalizedCopy).toContain('I wanted to share a branching exercise with a class');
    expect(normalizedCopy).not.toMatch(
      /\b(?:we|our|the founder)\b|founded Cynario|in partnership with|affiliated with|endorsed by/i
    );
  });

  it('describes the present product without expanding the product boundary', () => {
    expect(normalizedCopy).toContain(
      'give the class two choices, and link each one to what happens next'
    );
    expect(normalizedCopy).toContain('keep score, track how much daylight the crew has left');
    expect(normalizedCopy).toContain(
      'build and play the whole thing in your browser and keep the file yourself'
    );
    expect(normalizedCopy).toContain('The file format is open');
    expect(normalizedCopy).toContain('ask your own AI assistant to draft a scenario or add a path');

    // Owner, 2026-11-25: the About page now sends readers to the Marketplace examples.
    expect(aboutSource).not.toMatch(/starter pack|generated Scenario|completion certification/i);
  });

  it('provides only the approved closing actions with stable browser selectors', () => {
    expect(aboutSource).toContain('data-about-action="marketplace"');
    expect(aboutSource).toContain('href="/marketplace"');
    expect(aboutSource).toContain('Browse marketplace');
    expect(aboutSource).toContain('data-about-action="builder"');
    expect(aboutSource).toContain('href="/builder"');
    expect(aboutSource).toContain('Open the builder');
    expect(aboutSource).not.toMatch(/Explore use cases|Browse examples|Browse scenarios/);
  });
});

describe('About page semantics and accessibility', () => {
  it('keeps the layout-owned main landmark singular', () => {
    expect(aboutSource.match(/<main\b/g) ?? []).toHaveLength(0);
    expect(siteLayoutSource.match(/<main\b/g)).toHaveLength(1);
    expect(aboutSource).not.toContain('PageStub');
    expect(aboutSource).not.toMatch(/placeholder/i);
  });

  it('labels every essay section and exposes stable page selectors', () => {
    for (const selector of [
      'data-about-page',
      'data-about-hero',
      'data-about-thesis',
      'data-about-loop',
      'data-about-origin',
      'data-about-inspirations',
      'data-about-present',
      'data-about-cta',
    ]) {
      expect(aboutSource).toContain(selector);
    }

    expect(aboutSource.match(/<section\b/g)).toHaveLength(sectionHeadings.length);
    expect(aboutSource.match(/aria-labelledby=/g)).toHaveLength(sectionHeadings.length);
  });

  it('keeps the branching motif decorative, static, and width-safe', () => {
    const motif = aboutSource.match(/<div data-about-motif[\s\S]*?<\/svg>\s*<\/div>/)?.[0] ?? '';

    expect(motif).not.toBe('');
    expect(motif).toContain('aria-hidden="true"');
    expect(motif).toContain('focusable="false"');
    expect(motif).toContain('max-w-full');
    expect(motif).not.toMatch(/<text\b|<animate\b|@keyframes|motion-|animate-/);
    expect(aboutSource).toContain('data-about-page class="overflow-hidden"');
    expect(aboutSource).toContain('class="min-w-0 max-w-[65ch]"');
  });

  it('uses readable semantic text and accessible mobile actions', () => {
    expect(aboutSource).not.toContain('text-fg-faint');
    expect(aboutSource.match(/text-fg-muted/g)?.length ?? 0).toBeGreaterThanOrEqual(10);
    expect(aboutSource.match(/min-h-11/g)).toHaveLength(2);
    expect(aboutSource.match(/focus-visible:ring-2/g)).toHaveLength(2);
    expect(aboutSource).toContain('flex flex-col items-stretch gap-3 sm:flex-row');
  });

  it('uses one restrained thesis callout rather than a card grid', () => {
    expect(aboutSource.match(/data-about-thesis/g)).toHaveLength(1);
    expect(aboutSource).toContain('border-l-[3px] border-accent');
    expect(aboutSource).not.toMatch(/grid-cols-3|rounded-2xl[^\n]*border[^\n]*p-[456]/);
  });
});
