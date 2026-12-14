// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { sanitizeSlideHtml } from '@/lib/sanitize';
import {
  renderAudienceSlideBody,
  validateAudienceSlideHtml,
} from '@/lib/presentation/audience/surface';
import { compileStepPlan } from './stepPlan';
import { slideFormattingPreview } from '@/lib/presentation/semanticPreview';
import { BUILD_EXAMPLE, SVG_BUILD_EXAMPLE, SUPPORTED_EFFECTS } from './marks';
import { markupShape, projectSlideMarkup, slideStepMarkup } from './steps';

const diagram =
  '<svg viewBox="0 0 100 40" role="img" aria-label="Route"><g data-build="draw"><g><text>Depot</text></g><g><text>Summit</text></g></g></svg>';
const htmlFor = (attrs: string) =>
  `<div ${attrs}>Visible</div><svg><g ${attrs}><text>Diagram</text></g></svg>`;
const parse = (value: string) => {
  const t = document.createElement('template');
  t.innerHTML = value;
  return t.content;
};

describe('motion mark registry and runtime admission', () => {
  it.each(['', ...SUPPORTED_EFFECTS, 'zoom'])(
    'normalizes build hint %j to a supported build on HTML and SVG',
    (mode) => {
      const dom = parse(sanitizeSlideHtml(htmlFor(`data-build="${mode}" data-step="99"`)));
      expect(
        dom.querySelectorAll(
          `[data-build="${SUPPORTED_EFFECTS.includes(mode) ? mode : ''}"][data-step="99"]`
        )
      ).toHaveLength(2);
    }
  );
  it.each(['0', '100', '-2', '1.5', '01', ' 1 ', '1e2', '', 'url(https://example.invalid)'])(
    'ignores invalid step %j without dropping its content',
    (value) => {
      const html = sanitizeSlideHtml(
        htmlFor(
          `data-step="${value}" data-pace="100ms" data-extra="test" onclick="bad()" style="display:none"`
        )
      );
      expect(html).not.toMatch(/data-|onclick|style=/);
      expect(html).toContain('Visible');
      expect(html).toContain('Diagram');
    }
  );
  it.each([
    'Fade',
    'fadeIn',
    'fade 300ms',
    'step-2',
    ' draw ',
    'url(https://example.invalid)',
    'draw; color:red',
  ])('discards unknown hint %j but preserves the click build', (value) => {
    const source = `<div data-build="${value}"><p>Depot</p><p>Summit</p></div>`;
    const html = sanitizeSlideHtml(htmlFor(`data-build="${value}"`));
    expect(parse(html).querySelectorAll('[data-build=""]')).toHaveLength(2);
    expect(html).not.toContain(value);
    expect(projectSlideMarkup(source, 0)).toEqual({ html: '<div></div>', count: 2 });
    expect(renderAudienceSlideBody(source, 1)).toBe('<div><p>Depot</p></div>');
  });
  it('projects only this entrance and drops forged or unknown render markers', () => {
    const raw =
      '<div data-build="rise" data-pace="fast"><p>Old</p><p data-motion="pop">New</p></div><p data-cynario-enter="pulse">Static</p>';
    for (const project of [
      projectSlideMarkup,
      (s: string, n: number, a: boolean) => ({ html: renderAudienceSlideBody(s, n, a)! }),
    ]) {
      const { html } = project(raw, 2, true);
      expect(html).toContain('<p data-cynario-enter="pop" data-cynario-pace="fast">New');
      expect(html).toContain('<p>Old</p>');
      expect(html).toContain('<p>Static</p>');
      expect(project(raw, 1, false).html).not.toContain('data-cynario-');
    }
    expect(validateAudienceSlideHtml('<p data-cynario-enter="future">Static</p>')).toBeNull();
    const svg = renderAudienceSlideBody(SVG_BUILD_EXAMPLE, 1, true)!;
    expect(svg).toContain('data-cynario-enter="draw"');
    expect(svg).toContain('pathLength="1"');
    expect(validateAudienceSlideHtml(svg)).toBe(svg);
  });
  it('preserves the opening slide and both clicks across an ordinary source comment', () => {
    const raw = slideStepMarkup(`# Title\n\n<!-- todo -->\n\n${BUILD_EXAMPLE}`);
    const initial = projectSlideMarkup(raw, 0);
    expect(initial.count).toBe(2);
    expect(initial.html).toContain('<h1>Title</h1>');
    expect(initial.html).not.toMatch(/todo|Survey the site|Choose a route/);
    expect(projectSlideMarkup(raw, 1).html).toContain('Survey the site');
    expect(projectSlideMarkup(raw, 1).html).not.toContain('Choose a route');
  });
  it.each([
    `<p title=Tom's class="fragment">First<div>Later block</div></p>`,
    `<v-clicks>\n<p title=Tom's>First<div>Later block</div></p>\n</v-clicks>`,
  ])('withholds the whole slide when a fragment opener cannot be tokenized', (source) => {
    const raw = slideStepMarkup(source);
    expect(projectSlideMarkup(raw, 0)).toEqual({ html: '', count: 1 });
    expect(projectSlideMarkup(raw, 1).html).toContain('Later block');
    expect(renderAudienceSlideBody(source, 0) ?? '').not.toContain('Later block');
  });
  it('builds rows after a separate Markdown table with an explicit tbody', () => {
    const source =
      '| Header |\n| --- |\n| Always visible |\n\n<table data-build><tr><td>Depot</td></tr><tr><td>Summit</td></tr></table>';
    const raw = slideStepMarkup(source);
    expect(projectSlideMarkup(raw, 0).count).toBe(2);
    for (const step of [0, 1, 2]) {
      for (const html of [
        projectSlideMarkup(raw, step).html,
        renderAudienceSlideBody(source, step),
      ]) {
        expect(html).toContain('Always visible');
        expect(html!.includes('Depot')).toBe(step >= 1);
        expect(html!.includes('Summit')).toBe(step >= 2);
      }
    }
  });
  it('does not disclose a marked element for an invalid requested click', () => {
    expect(projectSlideMarkup('<p data-step="1">Future</p>', NaN).html).not.toContain('Future');
  });
  it('starts nested automatic children after their parent', () => {
    const raw = '<div data-step="2" data-build><p>Later</p></div>';
    expect(projectSlideMarkup(raw, 1)).toEqual({ html: '<div></div>', count: 2 });
    expect(projectSlideMarkup(raw, 2).html).toContain('Later');
  });
  it('ignores future instructions in the render copy only', () => {
    const raw = '<div data-build="future" data-build-trigger="tap"><p>Visible</p></div>';
    expect(projectSlideMarkup(raw, 0)).toEqual({ html: '<div></div>', count: 1 });
    expect(renderAudienceSlideBody(raw, 0)).toBe('<div></div>');
    expect(renderAudienceSlideBody(raw, 1)).toBe('<div><p>Visible</p></div>');
    expect(raw).toContain('future');
  });
  it('compiles the shared list example and the SVG into reversible, absent-before-click steps', () => {
    for (const [src, first, last] of [
      [BUILD_EXAMPLE, 'Survey the site', 'Choose a route'],
      [diagram, 'Depot', 'Summit'],
    ]) {
      const raw = slideStepMarkup(src);
      for (const step of [0, 1, 2, 1, 0]) {
        const view = projectSlideMarkup(raw, step);
        expect(view.count).toBe(2);
        const audience = renderAudienceSlideBody(src, step);
        expect(audience).not.toBeNull();
        for (const html of [view.html, audience!, slideFormattingPreview(view.html, 8000)]) {
          expect(html.includes(first)).toBe(step >= 1);
          expect(html.includes(last)).toBe(step === 2);
          expect(html).not.toMatch(/data-build|data-step/);
        }
        expect(validateAudienceSlideHtml(audience)).toBe(audience);
      }
    }
  });
  it('keeps local gradient references canonical on the audience wire at each step', () => {
    const raw =
      '<svg><defs><linearGradient id="ink"><stop stop-color="blue"/></linearGradient></defs><g data-build><rect fill="url(#ink)"/></g></svg>';
    for (const step of [0, 1]) {
      const html = renderAudienceSlideBody(raw, step)!;
      expect(html).not.toBeNull();
      expect(validateAudienceSlideHtml(html)).toBe(html);
      const dom = parse(html);
      expect(dom.querySelectorAll('rect')).toHaveLength(step);
      if (step)
        expect(dom.querySelector('rect')!.getAttribute('fill')).toBe(
          `url(#${dom.querySelector('linearGradient')!.id})`
        );
    }
  });
  it('compacts click order keys, including groups spanning SVG and HTML', () => {
    const raw =
      '<svg data-build><title>Route</title><desc>Path</desc><defs></defs><circle/><g data-step="2"><text>Summit</text></g></svg><p data-step="2">Finish</p>';
    const one = projectSlideMarkup(raw, 1);
    expect(one.count).toBe(2);
    expect(one.html).toContain('circle');
    expect(one.html).not.toMatch(/Summit|Finish/);
    expect(projectSlideMarkup(raw, 2).html).toMatch(/Summit.*Finish/);
    expect(projectSlideMarkup('<p data-step="99">Last</p>', 1)).toEqual({
      count: 1,
      html: '<p>Last</p>',
    });
  });
  it('compiles dense per-element entrance records and ignores invalid order keys', () => {
    const plan = compileStepPlan(
      parse('<p data-step="1">A</p><p data-step="NaN">B</p><p data-step="3">C</p>')
    );
    expect(plan.entries.map(({ element, enter }) => [element.textContent, enter])).toEqual([
      ['A', 1],
      ['C', 2],
    ]);
    expect(plan.count).toBe(2);
  });
  it.each([
    '<tbody><tr><td>A</td></tr><tr><td>B</td></tr></tbody>',
    '<tr><td>A</td></tr><tr><td>B</td></tr>',
  ])('reveals individual table rows: %s', (rows) => {
    const raw = `<table data-build><caption>Route</caption>${rows}</table>`;
    expect(projectSlideMarkup(raw, 1).count).toBe(2);
    for (const step of [0, 1, 2]) {
      for (const html of [projectSlideMarkup(raw, step).html, renderAudienceSlideBody(raw, step)]) {
        expect(html).not.toBeNull();
        expect(parse(html!).querySelectorAll('tbody tr')).toHaveLength(step);
      }
    }
  });
  it('skips line breaks and strips unknown data parameters from source admission, never the stored slide', () => {
    const raw = '<div data-build><p data-trigger="tap">A</p><br><wbr><p>B</p></div>';
    expect(projectSlideMarkup(raw, 1).count).toBe(2);
    expect(renderAudienceSlideBody(raw, 1)).toBe('<div><p>A</p><br><wbr></div>');
    expect(validateAudienceSlideHtml('<p data-trigger="tap">A</p>')).toBeNull();
  });
  it.each([
    BUILD_EXAMPLE,
    '<v-click>Survey the site</v-click>\n\n<v-click>Choose a route</v-click>',
  ])('compares decoded text without confusing examples with markup', (src) => {
    const intro = `# Don't panic\n\nHe said "ready".\n\n<p>A &rarr; B &#8594; C &mdash; D > E</p>\n\n\`\`\`html\n<p title="examples">It's text</p>\n\`\`\``;
    const source = `${intro}\n\n${src}`;
    const raw = slideStepMarkup(source);
    expect(projectSlideMarkup(raw, 0).count).toBe(2);
    for (const step of [0, 1, 2])
      for (const html of [
        projectSlideMarkup(raw, step).html,
        renderAudienceSlideBody(source, step),
      ]) {
        expect(html).not.toBeNull();
        expect(parse(html!).textContent).toContain("Don't panic");
        expect(html!.includes('Survey the site')).toBe(step >= 1);
        expect(html!.includes('Choose a route')).toBe(step >= 2);
      }
    expect(markupShape('&lt;p&gt;')).not.toBe(markupShape('<p>'));
  });
  it('keeps apostrophes and entity references in a stepped SVG label', () => {
    const source = SVG_BUILD_EXAMPLE.replace('Depot', "Tom's PC &rarr; depot");
    const participant = projectSlideMarkup(slideStepMarkup(source), 1);
    expect(participant.count).toBe(2);
    for (const html of [participant.html, renderAudienceSlideBody(source, 1)]) {
      expect(html).toContain("Tom's PC → depot");
      expect(html).not.toContain('Summit');
    }
  });
  it('admits a marked HTML figure in Slides while omitting its unrevealed caption', () => {
    const raw =
      '<figure><svg><text>Map</text></svg><figcaption data-step="1">Ridge</figcaption></figure>';
    expect(renderAudienceSlideBody(raw, 0)).not.toContain('Ridge');
    expect(renderAudienceSlideBody(raw, 1)).toContain('<figcaption>Ridge</figcaption>');
  });
  it('never leaks when a mark is unwrapped or repaired by the parser', () => {
    for (const raw of [
      '<p data-step="1"><div>Future</div></p>',
      '<unknown data-step="1">Future</unknown>',
      '<tr data-step="1"><td>Future</td></tr>',
      '<table data-build><tr><td>Future</td></tr></table>',
    ]) {
      expect(markupShape(raw)).not.toBe(markupShape(sanitizeSlideHtml(raw)));
      expect(projectSlideMarkup(raw, 0).html).not.toContain('Future');
      expect(projectSlideMarkup(raw, 1).html).toContain('Future');
      expect(renderAudienceSlideBody(raw, 0) ?? '').not.toContain('Future');
    }
  });
  // Fixed authoring prompts with one compact answer apiece. Exercise each literal answer
  // through the real sanitizer/projection, not a mocked vocabulary or a provider call.
  it.each([
    ['Reveal two checklist items in order.', BUILD_EXAMPLE, ['Survey the site', 'Choose a route']],
    ['Reveal two labelled stops in a single SVG.', diagram, ['Depot', 'Summit']],
    [
      'Reveal an SVG label and its HTML caption together.',
      '<svg><text data-step="1">Ridge</text></svg>\n\n<p data-step="1">Rest point</p>',
      ['Ridge', 'Rest point'],
    ],
  ] as const)('authoring fixture: %s', (_, answer, labels) => {
    const raw = slideStepMarkup(answer);
    const initial = projectSlideMarkup(raw, 0);
    const final = projectSlideMarkup(raw, initial.count);
    for (const label of labels) {
      expect(initial.html).not.toContain(label);
      expect(final.html).toContain(label);
      expect(renderAudienceSlideBody(answer, initial.count)).toContain(label);
    }
  });
  it('admits no control marks, malformed SVG namespace, references to a remote target or active content on the wire', () => {
    for (const raw of [
      diagram,
      '<g><text>Text</text></g>',
      '<svg><style>bad</style></svg>',
      '<svg><path fill="url(https://example.invalid/x)"/></svg>',
      '<svg><g onload="bad()"></g></svg>',
      '<svg><foreignObject><p>Text</p></foreignObject></svg>',
    ])
      expect(validateAudienceSlideHtml(raw)).toBeNull();
  });
});

describe('Fit all size hints', () => {
  const hinted = (value: string) =>
    `<div data-fit="${value}"><p>Header</p></div>\n\n<svg data-fit="${value}" viewBox="0 0 100 40" role="img" aria-label="Logo"><rect width="100" height="40"/></svg>`;

  it.each(['keep', 'first'])('admits data-fit=%j in source and projects it for the frame', (v) => {
    const source = sanitizeSlideHtml(hinted(v));
    expect(parse(source).querySelectorAll(`[data-fit="${v}"]`)).toHaveLength(2);
    const { html, count } = projectSlideMarkup(slideStepMarkup(hinted(v)), 0);
    expect(count).toBe(0);
    const dom = parse(html);
    expect(dom.querySelectorAll('[data-fit]')).toHaveLength(0);
    expect(dom.querySelectorAll(`[data-cynario-fit="${v}"]`)).toHaveLength(2);
    // A size hint never turns a graphic into a group or adds a step.
    expect(dom.querySelector('svg')?.getAttribute('role')).toBe('img');
  });

  it.each(['', 'KEEP', 'shrink', 'keep first', 'none', '1'])(
    'drops data-fit=%j everywhere',
    (v) => {
      expect(sanitizeSlideHtml(hinted(v))).not.toContain('data-fit');
      const { html } = projectSlideMarkup(slideStepMarkup(hinted(v)), 0);
      expect(html).not.toContain('data-fit');
      expect(html).not.toContain('data-cynario-fit');
      const body = renderAudienceSlideBody(hinted(v));
      expect(body).not.toBeNull();
      expect(body).not.toContain('fit');
    }
  );

  it('never admits the render-only projection from source', () => {
    const source =
      '<p data-cynario-fit="keep">Text</p><svg viewBox="0 0 10 10" data-cynario-fit="keep"></svg>';
    expect(sanitizeSlideHtml(source)).not.toContain('data-cynario-fit');
  });

  it.each(['keep', 'first'])('carries data-fit=%j across the audience surface', (v) => {
    const body = renderAudienceSlideBody(hinted(v));
    expect(body).not.toBeNull();
    expect(parse(body!).querySelectorAll(`[data-cynario-fit="${v}"]`)).toHaveLength(2);
    expect(validateAudienceSlideHtml(body)).toBe(body);
  });

  it('rejects any other projected size value on the wire', () => {
    expect(validateAudienceSlideHtml('<p data-cynario-fit="keep">A</p>')).not.toBeNull();
    expect(validateAudienceSlideHtml('<p data-cynario-fit="shrink">A</p>')).toBeNull();
    expect(validateAudienceSlideHtml('<p data-fit="keep">A</p>')).toBeNull();
  });

  it('keeps step plans unchanged next to a size hint', () => {
    const slide = `<div data-fit="keep"><p>Logo</p></div>\n\n${BUILD_EXAMPLE}`;
    const raw = slideStepMarkup(slide);
    expect(projectSlideMarkup(raw, 0).count).toBe(2);
    const step1 = parse(projectSlideMarkup(raw, 1).html);
    expect(step1.querySelectorAll('li')).toHaveLength(1);
    expect(step1.querySelector('[data-cynario-fit="keep"]')).not.toBeNull();
  });
});
