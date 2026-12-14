import { describe, expect, it } from 'vitest';
import { renderMarkup, type MarkupParserId } from './markup/parser';
import {
  renderMarkdownSafe,
  sanitizeHtml,
  sanitizeSlideHtml,
  sanitizeStandaloneSvg,
} from './sanitize';
import { SVG_COLOR_EXAMPLE } from './scenarioChanges/authoringContext';

const svg = `<svg viewBox="0 0 48 48" role="img" aria-label="Sample graphic">
  <title>Sample graphic</title>
  <defs>
    <linearGradient id="ink" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#2563eb"/><stop offset="1" stop-color="currentColor"/>
    </linearGradient>
    <linearGradient id="ink2" xlink:href="#ink"/>
  </defs>
  <g transform="translate(2 2)">
    <path d="M1 1 L4 4" stroke="url(#ink)" fill="none"/>
    <text x="6" y="7" fill="rgb(3 4 5)"><tspan>Label</tspan></text>
  </g>
</svg>`;

function fragment(html: string): DocumentFragment {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content;
}

function expectGraphic(html: string): void {
  const graphic = fragment(html).querySelector('svg');
  expect(graphic?.namespaceURI).toBe('http://www.w3.org/2000/svg');
  expect(graphic?.getAttribute('viewBox')).toBe('0 0 48 48');
  expect(graphic?.getAttribute('aria-label')).toBe('Sample graphic');
  expect(graphic?.querySelector('g')?.getAttribute('transform')).toBe('translate(2 2)');
  const ink = graphic?.querySelector('[id$="-ink"]');
  const ink2 = graphic?.querySelector('[id$="-ink2"]');
  expect(ink?.id).toMatch(/^s[0-9a-f]{8}-ink$/);
  expect(graphic?.querySelector('path')?.getAttribute('stroke')).toBe(`url(#${ink?.id})`);
  expect(ink?.getAttribute('gradientUnits')).toBe('userSpaceOnUse');
  expect(ink2?.getAttribute('xlink:href')).toBe(`#${ink?.id}`);
  expect(graphic?.querySelector('tspan')?.textContent).toBe('Label');
}

const sceneEngines = ['markdoc', 'remark', 'legacy'] as const satisfies readonly MarkupParserId[];

describe('static inline SVG rendering', () => {
  it.each(sceneEngines)('admits a standalone authored block in %s scenes', (engine) => {
    const html = renderMarkup(engine, `# Before\n\n${svg}\n\nAfter`, { vars: {} });
    expectGraphic(html);
    expect(fragment(html).querySelector('h1')?.textContent).toBe('Before');
    expect(fragment(html).querySelector('p')?.textContent).toBe('After');
  });

  it.each(sceneEngines)('keeps a fenced example inert in %s scenes', (engine) => {
    const html = renderMarkup(engine, `\`\`\`html\n${svg}\n\`\`\``, { vars: {} });
    expect(fragment(html).querySelector('svg')).toBeNull();
    expect(fragment(html).querySelector('code')?.textContent).toContain('<svg viewBox=');
  });

  it.each(sceneEngines)('honors Scene conditionals around an SVG in %s', (engine) => {
    const source = `{% if show %}\n\n${svg}\n\n{% endif %}\n\nAfter`;
    const hidden = fragment(renderMarkup(engine, source, { vars: { show: false } }));
    expect(hidden.querySelector('svg')).toBeNull();
    expect(hidden.textContent).toContain('After');
    expectGraphic(renderMarkup(engine, source, { vars: { show: true } }));
  });

  it.each(sceneEngines)('does not turn a runtime value into SVG in %s', (engine) => {
    const binding = engine === 'markdoc' ? '{% $payload %}' : '{{ payload }}';
    const html = renderMarkup(engine, binding, { vars: { payload: svg } });
    expect(fragment(html).querySelector('svg')).toBeNull();
    expect(fragment(html).textContent).toContain('<svg viewBox=');
  });

  it.each(['markdoc', 'remark'] as const)('does not enable ordinary raw HTML in %s', (engine) => {
    const source = `<div id="raw-html">Ordinary raw HTML</div>\n\n${svg}`;
    const html = renderMarkup(engine, source, { vars: {} });
    expectGraphic(html);
    expect(fragment(html).querySelector('#raw-html')).toBeNull();
  });

  it('preserves the graphic when sanitized again and leaves ordinary links alone', () => {
    const html = renderMarkdownSafe(`${svg}\n\n[Reference](https://example.com)`);
    expect(sanitizeHtml(html)).toBe(html);
    expect(fragment(html).querySelector('a')?.getAttribute('href')).toBe('https://example.com');
    expectGraphic(html);
  });
});

describe('inline SVG trust boundary', () => {
  it('scopes extra elements to SVG and still excludes HTML title and MathML', () => {
    const html = sanitizeHtml(
      `<p>Before</p><title>Wrong title</title><math><mi>x</mi></math>${svg}`
    );
    expectGraphic(html);
    expect(html).not.toContain('Wrong title');
    expect(fragment(html).querySelector('math')).toBeNull();
  });

  it('enforces SVG limits inside inert template contents too', () => {
    const html = sanitizeHtml(
      `<p>Intro</p><template><svg>${'<circle/>'.repeat(1024)}</svg></template>`
    );
    expect(fragment(html).querySelector('template')?.content.querySelector('svg')).toBeNull();
  });

  it('strips active elements, clone references, handlers and both CSS surfaces', () => {
    const html = sanitizeHtml(`<svg viewBox="0 0 10 10" onload="sentinel()">
      <script>sentinel()</script><style>rect { fill: red }</style>
      <foreignObject><p>Embedded HTML</p></foreignObject>
      <a href="https://example.invalid/" tabindex="0"><text>Clickable</text></a>
      <use href="#square"/><use href="https://example.invalid/shape.svg#square"/>
      <image href="https://example.invalid/test.png"/>
      <animate attributeName="href" values="#square;https://example.invalid/"/>
      <set attributeName="href" to="https://example.invalid/"/>
      <title>Safe title<img src="/example.png" alt="Test"></title>
      <rect id="square" onpointerenter="sentinel()" style="fill: red" class="fragment"
        data-id="fake" width="10" height="10"/>
    </svg>`);
    const graphic = fragment(html).querySelector('svg');
    expect(graphic?.getAttribute('viewBox')).toBe('0 0 10 10');
    expect(graphic?.querySelector('rect')?.getAttributeNames().sort()).toEqual(['height', 'width']);
    expect(graphic?.querySelector('title')?.textContent).toBe('Safe title');
    expect(
      graphic?.querySelector('a, img, image, script, style, foreignObject, use, animate, set')
    ).toBeNull();
    expect(html).not.toMatch(/onload|sentinel|example\.invalid|Embedded HTML/);
  });

  it.each([
    'url(https://example.invalid/paint.svg#ink)',
    'url(//example.invalid/paint.svg#ink)',
    'url(/paint.svg#ink)',
    'url(data:image/svg+xml,example)',
    'url(blob:https://example.invalid/id)',
    'url(&quot;https://example.invalid/&quot;)',
    'u\\72l(https://example.invalid/paint.svg)',
    'url(#missing)',
    'url(#ink) url(https://example.invalid/paint.svg)',
  ])('strips non-local or noncanonical paint references: %s', (value) => {
    const html = sanitizeHtml(`<svg><rect fill="${value}" stroke="${value}"/></svg>`);
    expect(fragment(html).querySelector('rect')?.getAttributeNames()).toEqual([]);
  });

  it('requires gradient href and xlink:href to resolve locally without chains', () => {
    const html = sanitizeHtml(`<svg><defs>
      <linearGradient id="local"><stop offset="0" stop-color="red"/></linearGradient>
      <linearGradient id="remote" href="https://example.invalid/test.svg#local"/>
      <linearGradient id="relative" xlink:href="./test.svg#local"/>
      <linearGradient id="first" href="&#35;local" xml:base="https://example.invalid/"/>
      <linearGradient id="second" xlink:href="#first"/>
      <linearGradient id="not-local" href="#another-svg"/>
    </defs></svg><svg><linearGradient id="another-svg"/></svg>`);
    const doc = fragment(html);
    const first = doc.querySelector('[id$="-first"]');
    expect(first?.getAttribute('href')).toBe(`#${doc.querySelector('[id$="-local"]')?.id}`);
    expect(first?.hasAttribute('xml:base')).toBe(false);
    expect(doc.querySelectorAll('[href], [xlink\\:href]')).toHaveLength(1);
  });

  it('scopes gradient ids per graphic so two graphics never share a definition', () => {
    const graphic = (color: string) =>
      `<svg viewBox="0 0 4 4"><defs><linearGradient id="g"><stop offset="0" stop-color="${color}"/></linearGradient></defs><rect width="4" height="4" fill="url(#g)"/></svg>`;
    const html = sanitizeHtml(graphic('red') + graphic('blue'));
    const [a, b] = Array.from(fragment(html).querySelectorAll('svg'));
    const idA = a.querySelector('linearGradient')!.id;
    const idB = b.querySelector('linearGradient')!.id;
    expect(idA).not.toBe(idB);
    expect(a.querySelector('rect')?.getAttribute('fill')).toBe(`url(#${idA})`);
    expect(b.querySelector('rect')?.getAttribute('fill')).toBe(`url(#${idB})`);
    expect(sanitizeHtml(html)).toBe(html);
  });

  it('does not promote non-SVG content out of a standalone block', () => {
    expect(sanitizeStandaloneSvg('<svg><g><p id="escaped">Not SVG</p></g></svg>')).toBe('');
  });

  it.each([
    { name: 'oversized path', body: `<path d="${'M0 0 '.repeat(15_000)}"/>` },
    { name: 'too many shapes', body: '<rect/>'.repeat(1_024) },
    { name: 'deep groups', body: '<g>'.repeat(50) + '<rect/>' + '</g>'.repeat(50) },
  ])('omits $name but keeps surrounding prose', ({ body }) => {
    const html = sanitizeHtml(`<p>Before</p><svg>${body}</svg><p>After</p>`);
    expect(html).toBe('<p>Before</p><p>After</p>');
  });
  it('keeps the kit color example drawn in currentColor with its fill and opacity attributes', () => {
    const source = fragment(SVG_COLOR_EXAMPLE);
    const kept = fragment(sanitizeSlideHtml(SVG_COLOR_EXAMPLE));
    const paint = ['fill', 'stroke', 'fill-opacity', 'stroke-opacity', 'stroke-width'];
    const read = (root: DocumentFragment) =>
      [...root.querySelectorAll('svg *')].map((el) =>
        Object.fromEntries(paint.map((name) => [name, el.getAttribute(name)]))
      );
    expect(kept.querySelector('svg')?.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(read(kept)).toEqual(read(source));
    expect(read(kept).some((attrs) => attrs.fill === 'none')).toBe(true);
    expect(read(kept).some((attrs) => attrs['fill-opacity'] === '0.12')).toBe(true);
    expect(read(kept).some((attrs) => attrs['stroke-opacity'] === '0.6')).toBe(true);
    expect(SVG_COLOR_EXAMPLE).not.toMatch(/#[\da-f]{3,8}\b|rgba?\(|hsla?\(|[\u2013\u2014\u00b7]/i);
  });
});
