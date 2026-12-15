import { describe, expect, it, vi } from 'vitest';
import { authoredItems, notesPages, paperPlayPages, type PageSettings } from './pdfPages';

const settings: PageSettings = {
  w: 794,
  h: 1123,
  margin: 48,
  ratio: 16 / 9,
  build: 'final',
  summary: false,
  notes: false,
  unvisited: false,
  title: 'Synthetic exercise',
  scope: 'Authored scenario',
  footLeft: '',
  header: '',
  footer: '',
  extras: [],
};

describe('authored print pagination', () => {
  it('reserves the footer number line before measuring the page body', () => {
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const height =
          this.classList.contains('run-main') &&
          this.parentElement?.classList.contains('paged-sheet')
            ? this.parentElement.querySelector('.page-no')?.textContent
              ? 100
              : 120
            : this.classList.contains('paper-scene-head')
              ? 30
              : this.classList.contains('paper-choice')
                ? 40
                : 0;
        return {
          x: 0,
          y: 0,
          top: 0,
          right: 700,
          bottom: height,
          left: 0,
          width: 700,
          height,
          toJSON: () => ({}),
        };
      });
    try {
      const result = paperPlayPages(
        document,
        [
          {
            id: 'a',
            title: 'Start',
            unreachable: false,
            terminal: false,
            pages: [],
            choices: [
              { label: 'First', target: 'a', condition: null },
              { label: 'Second', target: 'a', condition: null },
            ],
          },
        ],
        settings
      );
      expect(result.sheets).toHaveLength(2);
      expect(result.sheets[1].textContent).toContain('Second');
      expect(result.sheets[1].textContent).toContain('Page 2 of 2');
    } finally {
      rect.mockRestore();
    }
  });
  it('keeps prose out of reveal stages and carries authored deck themes', () => {
    const article = document.createElement('article');
    article.innerHTML =
      '<h2>Prose</h2><div class="static-report-visual"><p>Readable words</p></div>';
    const prose = authoredItems([article]);
    expect(prose[0].theme).toBeNull();
    const result = notesPages(document, { items: prose, notes: null }, settings);
    expect(result.sheets[0].querySelector('.stage')).toBeNull();
    expect(result.sheets[0].querySelector('.paper-prose')?.textContent).toContain('Readable words');
    article.dataset.slideTheme = 'night';
    expect(authoredItems([article])[0].theme).toBe('night');
  });
});
