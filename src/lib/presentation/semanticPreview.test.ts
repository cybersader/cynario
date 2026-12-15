import { describe, expect, it } from 'vitest';
import {
  renderPresentationMarkdownPreview,
  sanitizePresentationFormattingHtml,
} from './semanticPreview';

const bytes = (value: string) => new TextEncoder().encode(value).byteLength;

function fragment(value: string): HTMLDivElement {
  const root = document.createElement('div');
  root.innerHTML = value;
  return root;
}

describe('presentation semantic preview', () => {
  it('preserves minified definition-list terms and values as separate semantic blocks', () => {
    const source =
      '<dl><dt>People</dt><dd>Two instructors</dd><dt>Devices</dt><dd>Six devices</dd></dl>';
    const html = sanitizePresentationFormattingHtml(source);
    const root = fragment(html);

    expect(
      [...root.querySelector('dl')!.children].map((element) => [
        element.tagName,
        element.textContent,
      ])
    ).toEqual([
      ['DT', 'People'],
      ['DD', 'Two instructors'],
      ['DT', 'Devices'],
      ['DD', 'Six devices'],
    ]);
    expect(sanitizePresentationFormattingHtml(html)).toBe(html);
  });

  it('keeps definition-list associations without admitting authored styling, controls or active media', () => {
    const html = sanitizePresentationFormattingHtml(
      '<dl class="briefing-facts" style="position:fixed" data-secret="hidden"><dt id="people" onclick="alert(1)">People</dt><dd role="button" tabindex="0"><strong>Two instructors</strong><script>ACTIVE-SCRIPT-MARKER</script><style>ACTIVE-STYLE-MARKER</style></dd><dt>Devices</dt><dd><a href="javascript:alert(1)">Six devices</a><img src="https://evil.example/beacon" onerror="alert(1)"><iframe src="https://evil.example/frame"></iframe><form><input value="PRIVATE-INPUT-MARKER"><button>Untrusted action</button></form></dd></dl>'
    );
    const root = fragment(html);

    expect([...root.querySelectorAll('dt')].map((element) => element.textContent)).toEqual([
      'People',
      'Devices',
    ]);
    expect(root.querySelector('dd strong')?.textContent).toBe('Two instructors');
    expect(root.querySelectorAll('dd')[1].textContent).toContain('Six devices');
    expect(root.querySelectorAll('dd')[1].textContent).toContain('[Image omitted]');
    expect(root.querySelectorAll('dd')[1].textContent).toContain('[Embedded content omitted]');
    expect(root.querySelector('script, style, a, img, iframe, form, input, button')).toBeNull();
    expect(
      [...root.querySelectorAll('*')].every((element) => element.attributes.length === 0)
    ).toBe(true);
    expect(html).not.toMatch(
      /evil\.example|javascript:|ACTIVE-SCRIPT-MARKER|ACTIVE-STYLE-MARKER|PRIVATE-INPUT-MARKER/
    );
  });

  it('keeps formatting while removing active semantics, links, controls, and attributes', () => {
    const html = sanitizePresentationFormattingHtml(`
      <h2 id="unsafe">Operational update</h2>
      <p><strong>Priority:</strong> <a href="https://example.com" target="_blank">restore safely</a>.</p>
      <a href="#" data-choice-id="advance" role="button" tabindex="0">Advance response</a>
      <form action="https://evil.example/collect"><input value="secret"><button>Submit</button></form>
      <script>globalThis.__previewXss = true</script>
      <style>.hidden { display: none }</style>
    `);
    const root = fragment(html);

    expect(root.querySelector('h2')?.textContent).toBe('Operational update');
    expect(root.querySelector('strong')?.textContent).toBe('Priority:');
    expect(root.textContent).toContain('restore safely');
    expect(root.textContent).toContain('Advance response');
    expect(root.querySelector('a, form, input, button, script, style')).toBeNull();
    expect(
      root.querySelector('[id], [href], [target], [data-choice-id], [role], [tabindex]')
    ).toBeNull();
    expect(html).not.toContain('evil.example');
  });

  it('renders markdown and replaces every media surface with deterministic inert placeholders', () => {
    const html = renderPresentationMarkdownPreview(
      '# Current surface\n\n![diagram](https://evil.example/image.png)\n\n<video src="https://evil.example/video.mp4" controls></video>\n\n<audio src="/audio.mp3" controls></audio>\n\n<iframe src="blob:frame"></iframe>\n\n<object data="/object.bin"></object>\n\n<embed src="data:text/html,unsafe">\n\n<canvas>fallback</canvas>\n\n<svg><text>vector payload</text></svg>',
      64 * 1024
    );
    const root = fragment(html);

    expect(root.querySelector('h1')?.textContent).toBe('Current surface');
    expect(root.textContent).toContain('[Image omitted]');
    expect(root.textContent).toContain('[Video omitted]');
    expect(root.textContent).toContain('[Audio omitted]');
    expect(root.textContent?.match(/\[Embedded content omitted\]/g)).toHaveLength(5);
    expect(
      root.querySelector(
        'img, picture, video, audio, source, track, iframe, object, embed, canvas, svg'
      )
    ).toBeNull();
    expect(root.querySelector('[src], [srcset], [poster], [data], [controls]')).toBeNull();
    expect(html).not.toMatch(/evil\.example|blob:|data:text|object\.bin|vector payload/);
  });

  it('omits every image source, including inline raster, SVG, blob, local, and remote media', () => {
    const inlinePng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const html = sanitizePresentationFormattingHtml(`
      <img src="${inlinePng}" alt="Resolved participant diagram" width="999" onerror="alert(1)">
      <img src="data:image/svg+xml;base64,PHN2Zy8+" alt="unsafe svg">
      <img src="blob:local-image" alt="blob">
      <img src="/private-image.png" alt="local">
      <img src="https://evil.example/beacon" alt="remote">
    `);
    const root = fragment(html);

    expect(root.querySelector('img')).toBeNull();
    expect(root.textContent?.match(/\[Image omitted\]/g)).toHaveLength(5);
    expect(html).not.toContain('data:image');
    expect(html).not.toContain('evil.example');
    expect(html).not.toContain('blob:');
    expect(html).not.toContain('svg+xml');
    expect(html).not.toContain('private-image');
    expect(html).not.toContain('onerror');
  });

  it('enforces the UTF-8 cap without emitting partial markup or oversized escaped text', () => {
    const html = sanitizePresentationFormattingHtml(`<p>${'&é'.repeat(200)}</p>`, 96);
    const root = fragment(html);

    expect(bytes(html)).toBeLessThanOrEqual(96);
    expect(root.querySelector('p')).not.toBeNull();
    expect(root.innerHTML).toBe(html);
    expect(html.endsWith('…</p>')).toBe(true);
  });

  it('returns an empty preview when the cap cannot hold the bounded fallback', () => {
    expect(sanitizePresentationFormattingHtml('<p>Oversized</p>', 4)).toBe('');
  });
});
