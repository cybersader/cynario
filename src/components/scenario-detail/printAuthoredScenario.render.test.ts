import { afterEach, expect, it, vi } from 'vitest';
import { createScenario } from '@/lib/storage';
import { MAX_AUTHORED_PDF_SURFACES } from '@/lib/scenarioHome/authoredPdf';
import { printAuthoredScenario } from './printAuthoredScenario';

afterEach(() => {
  window.dispatchEvent(new Event('afterprint'));
  vi.restoreAllMocks();
});

it('prints every authored Scene and H/V slide once, strips notes and omits unrelated local records', () => {
  const scenario = createScenario('Synthetic authored pages');
  const start = scenario.nodes[0];
  start.data = {
    title: 'First decision',
    content: '**Decision body**',
    presenterNotes: 'PRIVATE-NOTES',
    perspectiveContext: 'PRIVATE-PERSPECTIVE',
    aiGuidance: 'PRIVATE-GUIDANCE',
    outputs: [
      { id: 'a', label: 'Choose A' },
      { id: 'b', label: '<img src="https://invalid.example/b">' },
    ],
  };
  scenario.nodes.push({
    ...start,
    id: 'unvisited',
    data: {
      title: 'Unvisited deck',
      sceneMode: 'slides',
      content:
        '---\ntheme: PRIVATE-THEME\n---\n# One\n<!-- notes: PRIVATE-SLIDE-NOTE -->\n--\n## Two\n---\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 80"><text x="10" y="32">Signal</text></svg>',
      outputs: [{ id: 'c', label: 'Finish deck' }],
    },
  });
  const stranger = document.createElement('div');
  stranger.textContent = 'PRIVATE-RUN-HISTORY';
  document.body.append(stranger);
  const print = vi.spyOn(window, 'print').mockImplementation(() => {
    window.dispatchEvent(new Event('beforeprint'));
  });
  try {
    printAuthoredScenario(scenario);
    const root = document.querySelector('.authored-pdf-job')!;
    const pages = [...root.querySelectorAll('article')];
    expect(pages.map((page) => page.querySelector('.location')?.textContent)).toEqual([
      'Scene 1',
      'Scene 2, Slide 1.1',
      'Scene 2, Slide 1.2',
      'Scene 2, Slide 2',
    ]);
    expect(pages[0].querySelector('strong')?.textContent).toBe('Decision body');
    expect(pages[1].querySelector('.static-report-visual h1')?.textContent).toBe('One');
    expect(pages[2].querySelector('.static-report-visual h2')?.textContent).toBe('Two');
    expect(pages[3].querySelector('svg text')?.textContent).toBe('Signal');
    expect(pages.filter((p) => p.textContent?.includes('Finish deck'))).toEqual([pages[3]]);
    expect(root.textContent).not.toContain('PRIVATE-');
    expect(root.querySelector('img,script,iframe,video')).toBeNull();
    expect(print).toHaveBeenCalledOnce();
    window.dispatchEvent(new Event('beforeprint'));
    expect(root.isConnected).toBe(false);
  } finally {
    stranger.remove();
  }
});

it('refuses oversize decks without printing a partial document', () => {
  const scenario = createScenario('Synthetic oversized deck');
  scenario.nodes[0].data.sceneMode = 'slides';
  scenario.nodes[0].data.content = Array(MAX_AUTHORED_PDF_SURFACES + 1)
    .fill('Page')
    .join('\n---\n');
  const print = vi.spyOn(window, 'print').mockImplementation(() => {});
  expect(printAuthoredScenario(scenario)).toEqual({
    message: expect.stringContaining('Nothing was printed.'),
  });
  expect(print).not.toHaveBeenCalled();
  expect(document.querySelector('.authored-pdf-job')).toBeNull();
});

it('restores the page and removes all print content when the browser refuses to print', () => {
  const title = document.title;
  vi.spyOn(window, 'print').mockImplementation(() => {
    throw new Error('Synthetic print failure');
  });
  expect(() => printAuthoredScenario(createScenario('Synthetic print failure'))).toThrow();
  expect(document.title).toBe(title);
  expect(document.body.classList.contains('printing-authored-pdf')).toBe(false);
  expect(document.querySelector('.authored-pdf-job')).toBeNull();
});
