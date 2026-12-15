import { describe, expect, it } from 'vitest';
import {
  renderStaticReportSource,
  renderStaticScenarioBody,
  fitReportGraphics,
} from './staticReportVisual';
import { parseDeck } from '@/lib/slides/parseDeck';
import { renderAudienceSlideBody } from '@/lib/presentation/audience/surface';

const page = `Follow the marked route to the paper intake desk.

<svg width="2400" height="1440" role="img" aria-label="West wing floor plan">
<rect width="2400" height="1440" fill="#ebf4f5"/>
<rect width="160" height="160" fill="#bc32a0"/>
<rect x="2240" y="1280" width="160" height="160" fill="#16ac72"/>
<path d="M100 200 H1700 V1000 H2300" fill="none" stroke="#456372" stroke-width="32"/>
<text x="290" y="700" font-size="110" fill="#1b3541">WEST DESK</text>
</svg>`;

describe('static visual report', () => {
  it('fits an oversized diagram without separating it from its prose', () => {
    const slide = parseDeck(page + '\n\n---\n\nLater slide').slides[0].stack[0].content;
    expect(renderAudienceSlideBody(slide)).toContain('WEST DESK');
    const html = renderStaticReportSource(slide);
    expect(html).toContain('<p>Follow the marked route');
    expect(html).toContain('viewBox="0 0 2400 1440"');
    expect(html).not.toContain('Later slide');
  });
  it('prints the completed authored slide, but not future reveals in a recorded opening', () => {
    const source = '<p>Intro</p><div data-build="rise"><p>First</p><p>Final instruction</p></div>';
    expect(renderStaticReportSource(source, true)).toContain('Final instruction');
    expect(renderAudienceSlideBody(source, 0)).not.toContain('Final instruction');
  });
  it('keeps prose beside a fenced SVG without printing path commands as paragraphs', () => {
    const source =
      'Before diagram\n\n```svg\n<svg><path d="M 0 0 ' +
      'L1 2 '.repeat(2000) +
      '"/></svg>\n```\n\nAfter diagram';
    const admitted = renderAudienceSlideBody(source, 0)!;
    for (const html of [fitReportGraphics(admitted), renderStaticReportSource(source)]) {
      expect(html).toContain('Before diagram');
      expect(html).toContain('After diagram');
      expect(html).toContain('Graphic source omitted');
      expect(html.length).toBeLessThan(500);
    }
  });
  it('renders ordinary decision markup but never guesses the outcome of a stateful branch', () => {
    const render = (source: string) => renderStaticScenarioBody(source, 'markdoc', new Set());
    expect(render('Head to **intake**')).toContain('<strong>intake</strong>');
    const gated = render('{% if $approved %}Private approval{% /if %}');
    expect(gated).toContain('unavailable');
    expect(gated).not.toMatch(/Private approval|{%/);
  });
  it('never embeds remote or executable content or oversized source dumps', () => {
    for (const source of [
      '<iframe src="https://invalid.test"></iframe>',
      '<img src="https://invalid.test" onerror="alert(1)">',
      '<svg>' + 'x'.repeat(300000) + '</svg>',
    ]) {
      const html = renderStaticReportSource(source);
      expect(html).toContain('unavailable');
      expect(html).not.toMatch(/iframe|<img|invalid.test|onerror|x{100}/i);
    }
  });
});
