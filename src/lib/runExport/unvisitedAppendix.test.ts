// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Scenario } from '@/types/scenario';
import { unvisitedPages } from './unvisitedAppendix';
import { MAX_AUTHORED_PDF_SURFACES } from '@/lib/scenarioHome/authoredPages';

const scene = (id: string, title: string, content: string, sceneMode = 'decision') => ({
  id,
  type: 'decision',
  position: { x: 0, y: 0 },
  data: { title, content, sceneMode, outputs: [] },
});
const scenario = (nodes: ReturnType<typeof scene>[]) =>
  ({
    id: 's',
    version: '3.0',
    meta: { title: 'T', created: '', modified: '' },
    nodes,
    edges: [],
  }) as unknown as Scenario;

describe('unvisited scene appendix', () => {
  it('renders ordinary prose with the saved engine and omits visited scenes', () => {
    const pages = unvisitedPages(
      scenario([
        scene('seen', 'Visited', 'VISITED-BODY'),
        scene('skip', 'Skipped', 'Paragraph **prose** stays.\n\nSecond paragraph.'),
      ]),
      new Set(['seen']),
      'markdoc'
    )();
    expect(Array.isArray(pages)).toBe(true);
    const html = (pages as readonly { html: string }[]).map((p) => p.html).join('');
    expect(html).toContain('<strong>prose</strong>');
    expect(html).toContain('Second paragraph');
    expect(html).not.toContain('VISITED-BODY');
  });
  it('renders nothing until asked and caches the result', () => {
    let reads = 0;
    const nodes = [scene('a', 'A', 'Body')];
    const tracked = new Proxy(scenario(nodes), {
      get(target, key) {
        if (key === 'nodes') reads++;
        return Reflect.get(target, key);
      },
    });
    const lazy = unvisitedPages(tracked, new Set(), 'markdoc');
    expect(reads).toBe(0);
    expect(lazy()).toBe(lazy());
  });
  it('falls back to titles when the engine is unknown or the appendix is too large', () => {
    expect(unvisitedPages(scenario([scene('a', 'A', 'Body')]), new Set(), null)()).toBe(
      'unavailable'
    );
    const deck = Array.from({ length: MAX_AUTHORED_PDF_SURFACES + 1 }, (_, i) => `# S${i}`).join(
      '\n---\n'
    );
    expect(
      unvisitedPages(scenario([scene('d', 'Deck', deck, 'slides')]), new Set(), 'markdoc')()
    ).toBe('too-large');
  });
});
