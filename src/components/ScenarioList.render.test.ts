import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('My Scenarios action hierarchy', () => {
  it('exposes one public Playground path instead of the internal fixture taxonomy', () => {
    const source = readFileSync(resolve('src/components/ScenarioList.svelte'), 'utf8');

    expect(source.match(/Open playground/g)).toHaveLength(2);
    expect(source).toContain('ensurePlaygroundScenario');
    expect(source).toContain('A newer Playground is available');
    expect(source).toContain('Update and open');
    expect(source).toContain('Open current copy');
    expect(source).toContain('Open my copy');
    expect(source).toContain('Replace with latest');
    expect(source).toContain('role="status"');
    expect(source).toContain('aria-live="polite"');
    expect(source).not.toMatch(
      /Load sample|Load logic sample|Load demo scenario|Load test harness|handleLoadSample|handleLoadLogicSample|handleLoadDemo|handleLoadMarkupSample/
    );
  });

  it('names the facilitator discovery action Review result files', () => {
    const source = readFileSync(resolve('src/components/ScenarioList.svelte'), 'utf8');

    expect(source.match(/Review result files/g)).toHaveLength(2);
    expect(source).not.toContain('Review results');
  });

  it('keeps Protect & share as quiet as the neighboring icon actions at rest', () => {
    const source = readFileSync(resolve('src/components/ScenarioList.svelte'), 'utf8');
    const start = source.indexOf('href={`/protect?scenario=');
    const end = source.indexOf('</a>', start);
    const protectAction = source.slice(start, end);

    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(protectAction).toContain('text-fg-faint');
    expect(protectAction).toContain('hover:text-fg');
    expect(protectAction).not.toContain('text-fg-muted');
    expect(protectAction).not.toContain('text-accent');
  });

  it('keeps Marketplace, My scenarios, and Add source directly cross-linked', () => {
    const scenariosPage = readFileSync(resolve('src/pages/scenarios.astro'), 'utf8');
    const marketplacePage = readFileSync(resolve('src/pages/marketplace.astro'), 'utf8');
    const sourcesPage = readFileSync(resolve('src/pages/marketplace/sources.astro'), 'utf8');

    expect(scenariosPage).toContain('href="/marketplace"');
    expect(scenariosPage).toContain('Browse Marketplace');
    expect(scenariosPage).toContain('href="/marketplace/sources"');
    expect(scenariosPage).toContain('Add source');
    expect(marketplacePage).toContain('href="/scenarios"');
    expect(marketplacePage).toContain('My scenarios');
    expect(marketplacePage).toContain('href="/marketplace/sources"');
    expect(marketplacePage).toContain('Add source');
    expect(sourcesPage).toContain('href="/scenarios"');
    expect(sourcesPage).toContain('My scenarios');
  });
});
