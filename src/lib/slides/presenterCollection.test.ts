import { describe, expect, it, vi } from 'vitest';
import { parseDeckTemplate, resolveDeckTemplate } from './parseDeck';
import { flattenSlides } from './presenterAdapter';
import {
  SLIDES_TITLE_MAX_BYTES,
  SLIDES_TITLE_MAX_SCAN_BYTES,
  buildSlidesPresenterCollection,
  extractAuthoredSlideTitle,
  isSlidesCollectionItemCurrent,
  isSlidesCollectionItemNext,
  renderStaticSlideThumbnailHtml,
  slidesCoordinateKey,
} from './presenterCollection';

const COLLECTION_DECK = `---
theme: night
---
# First horizontal

--

Intro before the title

## Vertical title

---

#### Plain-text fallback

---

<!-- notes: note-only surface -->`;

function availableHtml(content: string, theme?: string): string {
  const result = renderStaticSlideThumbnailHtml(content, { theme });
  expect(result.status).toBe('available');
  return result.html;
}

describe('Slides Presenter authored collection', () => {
  it('flattens every H/V surface in deterministic playback order with stable metadata', () => {
    const collection = buildSlidesPresenterCollection(COLLECTION_DECK);

    expect(collection.theme).toBe('night');
    expect(collection.total).toBe(4);
    expect(
      collection.items.map(({ key, position, ordinal, title }) => ({
        key,
        position,
        ordinal,
        title,
      }))
    ).toEqual([
      {
        key: 'h0-v0',
        position: { horizontal: 0, vertical: 0 },
        ordinal: 1,
        title: 'First horizontal',
      },
      {
        key: 'h0-v1',
        position: { horizontal: 0, vertical: 1 },
        ordinal: 2,
        title: 'Vertical title',
      },
      {
        key: 'h1-v0',
        position: { horizontal: 1, vertical: 0 },
        ordinal: 3,
        title: 'Plain-text fallback',
      },
      {
        key: 'h2-v0',
        position: { horizontal: 2, vertical: 0 },
        ordinal: 4,
        title: 'Untitled slide',
      },
    ]);
    expect(collection.items[1].content).toContain('Intro before the title');
    expect(collection.items[1].content).toContain('## Vertical title');
  });

  it('extracts the first H1-H3 before falling back to the first plain-text line', () => {
    expect(extractAuthoredSlideTitle('Opening line\n\n### Preferred heading')).toBe(
      'Preferred heading'
    );
    expect(extractAuthoredSlideTitle('\n\n- **First plain line**\n\nSecond')).toBe(
      'First plain line'
    );
    expect(extractAuthoredSlideTitle('![media](https://example.test/image.png)')).toBe(
      'Untitled slide'
    );
    expect(extractAuthoredSlideTitle('<!-- comment only -->')).toBe('Untitled slide');
  });

  it('ignores tokenized media and redacts remote URL text before accepting a title', () => {
    const nestedRemoteImage =
      '![diagram](https://media.example.test/path_(nested)/status_(final).png)';

    expect(extractAuthoredSlideTitle(nestedRemoteImage)).toBe('Untitled slide');
    expect(extractAuthoredSlideTitle(`***${nestedRemoteImage}***`)).toBe('Untitled slide');
    expect(extractAuthoredSlideTitle(`# ${nestedRemoteImage}`)).toBe('Untitled slide');
    expect(
      extractAuthoredSlideTitle(`# ${nestedRemoteImage}\n\n## Participant-visible heading`)
    ).toBe('Participant-visible heading');
    expect(extractAuthoredSlideTitle(`${nestedRemoteImage}\n\n\`Code title\``)).toBe('Code title');
    expect(
      extractAuthoredSlideTitle(
        '<picture><img src="https://media.example.test/a_(b).png"></picture>'
      )
    ).toBe('Untitled slide');
    expect(extractAuthoredSlideTitle('<svg><text>Vector-only label</text></svg>')).toBe(
      'Untitled slide'
    );
    expect(
      extractAuthoredSlideTitle('Status https://remote.example.test/path_(nested)/detail ready')
    ).toBe('Status [External URL omitted] ready');
    expect(extractAuthoredSlideTitle(`# **Status** ${nestedRemoteImage} remains visible`)).toBe(
      'Status remains visible'
    );
  });

  it('does not expose media fallback text when quoted attributes contain closing-tag strings', () => {
    const adversarialMedia = [
      '<video title="</video>">PRIVATE FALLBACK</video>',
      "<picture title='</picture>'><img src='/local.png'>PRIVATE FALLBACK</picture>",
      '<audio title="</audio>">PRIVATE FALLBACK</audio>',
      "<iframe title='</iframe>'>PRIVATE FALLBACK</iframe>",
    ];

    for (const media of adversarialMedia) {
      expect(extractAuthoredSlideTitle(media)).toBe('Untitled slide');
      expect(extractAuthoredSlideTitle(`${media}\n\n<p>Visible &amp; safe</p>`)).toBe(
        'Visible & safe'
      );
      expect(extractAuthoredSlideTitle(`${media}\n\n<h2>Visible heading</h2>`)).toBe(
        'Visible heading'
      );
    }
  });

  it('derives raw HTML headings identically without a DOM', () => {
    const source = 'Earlier plain text\n\n<h2>Raw <em>HTML</em> heading</h2>';
    const withDom = extractAuthoredSlideTitle(source);

    vi.stubGlobal('document', undefined);
    try {
      expect(extractAuthoredSlideTitle(source)).toBe('Raw HTML heading');
    } finally {
      vi.unstubAllGlobals();
    }
    expect(withDom).toBe('Raw HTML heading');
  });

  it('bounds title scanning and UTF-8 output with a deterministic ellipsis', () => {
    const hugeHeading = `# ${'界'.repeat(SLIDES_TITLE_MAX_SCAN_BYTES)}`;
    const title = extractAuthoredSlideTitle(hugeHeading);

    expect(new TextEncoder().encode(title).byteLength).toBeLessThanOrEqual(SLIDES_TITLE_MAX_BYTES);
    expect(title).toMatch(/…$/);
    expect(title).not.toContain('�');
  });

  it('replaces invalid numeric entities without throwing and accepts valid scalar values', () => {
    for (const entity of [
      '&#1114112;',
      '&#x110000;',
      '&#55296;',
      '&#999999999999999999999999999999999999999999;',
    ]) {
      expect(() => extractAuthoredSlideTitle(`# ${entity}`)).not.toThrow();
      expect(extractAuthoredSlideTitle(`# ${entity}`)).toBe('�');
    }
    expect(extractAuthoredSlideTitle('# &#128512;')).toBe('😀');
  });

  it('isolates an invalid numeric entity to its slide collection item', () => {
    const collection = buildSlidesPresenterCollection(
      '# First\n\n---\n\n# &#x110000;\n\n---\n\n# Last'
    );

    expect(collection.items.map((item) => item.title)).toEqual(['First', '�', 'Last']);
    expect(collection.items.map((item) => item.key)).toEqual(['h0-v0', 'h1-v0', 'h2-v0']);
  });

  it('matches Current and Next only against exact confirmed H/V coordinates', () => {
    const item = buildSlidesPresenterCollection(COLLECTION_DECK).items[1];

    expect(slidesCoordinateKey(item.position)).toBe(item.key);
    expect(isSlidesCollectionItemCurrent(item, { horizontal: 0, vertical: 1 })).toBe(true);
    expect(isSlidesCollectionItemCurrent(item, { horizontal: 0, vertical: 0 })).toBe(false);
    expect(isSlidesCollectionItemCurrent(item, { horizontal: 0, vertical: 1, fragment: 0 })).toBe(
      false
    );
    expect(isSlidesCollectionItemNext(item, { horizontal: 0, vertical: 1 })).toBe(true);
    expect(isSlidesCollectionItemNext(item, null)).toBe(false);
  });

  it('keeps authored runtime bindings unresolved in collection content and thumbnails', () => {
    const item = buildSlidesPresenterCollection('# Status\n\nOwner: {{ facilitator.name }}')
      .items[0];
    const html = availableHtml(item.content);

    expect(item.content).toContain('{{ facilitator.name }}');
    expect(html).toContain('{{ facilitator.name }}');
  });

  it('keeps collection keys aligned with a runtime deck containing injected separators', () => {
    const authored = '# First {{value}}\n\n--\n\n## Vertical\n\n---\n\n# Last';
    const collection = buildSlidesPresenterCollection(authored);
    const runtime = resolveDeckTemplate(parseDeckTemplate(authored), (source) =>
      source.replace('{{value}}', 'resolved\n---\ninserted\n--\ncontent')
    );

    expect(collection.items.map((item) => item.key)).toEqual(
      flattenSlides(runtime).map(({ position }) => slidesCoordinateKey(position))
    );
    expect(collection.items.map((item) => item.content)).toEqual([
      '# First {{value}}',
      '## Vertical',
      '# Last',
    ]);
    expect(collection.items[0].content).not.toContain('resolved');
  });
});

describe('Slides Presenter static thumbnail renderer', () => {
  it('renders every supported safe semantic format statically without silent omission or script runtime', () => {
    const html = availableHtml(`# Static heading

Paragraph with **strong**, *emphasis*, ~~strike~~, and \`inline code\`.

- First item
- Second item

1. Ordered item
2. Another item

> Verified quotation.

| Team | State |
| --- | --- |
| Operations | Ready |

\`\`\`text
status = ready
\`\`\`

<span class="fragment" data-fragment-index="2">Later</span>`);
    const body = new DOMParser().parseFromString(html, 'text/html');

    expect(body.querySelector('h1')?.textContent).toBe('Static heading');
    expect(body.querySelector('p')?.textContent).toContain('Paragraph with');
    expect(body.querySelector('strong')?.textContent).toBe('strong');
    expect(body.querySelector('em')?.textContent).toBe('emphasis');
    expect(body.querySelector('del')?.textContent).toBe('strike');
    expect(body.querySelector('p code')?.textContent).toBe('inline code');
    expect(body.querySelectorAll('ul li')).toHaveLength(2);
    expect(body.querySelectorAll('ol li')).toHaveLength(2);
    expect(body.querySelector('blockquote')?.textContent).toContain('Verified quotation');
    expect(body.querySelector('table th')?.textContent).toBe('Team');
    expect(body.querySelector('table td')?.textContent).toBe('Operations');
    expect(body.querySelector('pre code')?.textContent).toContain('status = ready');
    expect(html).toContain('Later');
    expect(html).not.toContain('class="fragment"');
    expect(html).not.toContain('data-fragment-index');
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toContain('Reveal');
    expect(html).not.toContain('fragment-index');
  });

  it('removes active content, remote URLs, event handlers, controls, and telemetry surfaces', () => {
    const html = availableHtml(`# Safe

<script src="https://telemetry.example/script.js">alert(1)</script>
<a href="https://remote.example/path" onclick="alert(2)">Remote label</a>
<form action="https://collect.example/submit"><button type="submit">Send</button><input name="secret"></form>
Plain https://visible.example/path
Split ht<strong>tps://split.example/path</strong>
<div onmouseover="alert(3)">Kept text</div>`);

    const visibleText = new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';
    expect(html).toContain('Remote label');
    expect(html).toContain('Send');
    expect(html).toContain('Kept text');
    expect(html).toContain('[External URL omitted]');
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("connect-src 'none'");
    expect(html).toContain("form-action 'none'");
    expect(html).not.toMatch(/<script\b|<a\b|<form\b|<button\b|<input\b/i);
    expect(html).not.toMatch(/\bon[a-z]+\s*=/i);
    expect(html).not.toMatch(/\b(?:href|action|src)\s*=/i);
    expect(html).not.toMatch(/https?:\/\//i);
    expect(visibleText).not.toMatch(/https?:\/\//i);
    expect(visibleText).not.toContain('split.example');
    expect(html).not.toContain('telemetry.example');
    expect(html).not.toContain('alert(');
  });

  it('replaces every media-bearing surface with deterministic non-loading placeholders', () => {
    const html = availableHtml(`![alt](https://remote.example/image.png)

<picture><source srcset="https://remote.example/a.png"><img src="/local.png"></picture>
<video autoplay poster="https://remote.example/poster.png"><source src="movie.mp4"></video>
<audio controls src="sound.mp3"></audio>
<iframe src="https://provider.example/embed"></iframe>
<embed src="https://provider.example/embed">
<object data="https://provider.example/object"></object>
<div data-background-video="https://provider.example/background.mp4">Background</div>
<div style="background-image:url(https://provider.example/background.png)">Styled background</div>`);

    expect(html.match(/\[Image omitted\]/g)?.length).toBe(2);
    expect(html).toContain('[Video omitted]');
    expect(html).toContain('[Audio omitted]');
    expect(html.match(/\[Embedded content omitted\]/g)?.length).toBe(3);
    expect(html.match(/\[Background media omitted\]/g)?.length).toBe(2);
    expect(html).not.toMatch(
      /<(?:picture|img|video|audio|iframe|embed|object|source|track|canvas|svg)\b/i
    );
    expect(html).not.toMatch(
      /<(?:[^>]+\s)?(?:src|srcset|poster|autoplay|controls|data-background-video)\s*=/i
    );
    expect(html).not.toMatch(/https?:\/\//i);
  });

  it('uses the authored theme safely, supports an override, and falls back to black', () => {
    const collection = buildSlidesPresenterCollection(COLLECTION_DECK);
    const authored = availableHtml(collection.items[0].content, collection.theme);
    const overridden = availableHtml(collection.items[0].content, 'white');
    const unknown = availableHtml(collection.items[0].content, 'not-a-theme');

    expect(authored).toContain('data-cynario-theme="night"');
    expect(overridden).toContain('data-cynario-theme="white"');
    expect(unknown).toContain('data-cynario-theme="black"');
    expect(authored).not.toBe(overridden);
    for (const html of [authored, overridden, unknown]) {
      expect(html).not.toContain('@font-face');
      expect(html).not.toContain('data:font');
      expect(html).not.toMatch(/url\s*\(/i);
    }
  });

  it('fails closed per surface for malformed and independently oversized inputs', () => {
    const malformed = renderStaticSlideThumbnailHtml({ content: '# not a string' });
    const oversized = renderStaticSlideThumbnailHtml('x'.repeat(33), { maxSourceBytes: 32 });
    const bodyTooLarge = renderStaticSlideThumbnailHtml('# Valid', { maxBodyBytes: 4 });
    const documentTooLarge = renderStaticSlideThumbnailHtml('# Valid', {
      maxDocumentBytes: 64,
    });

    expect(malformed).toMatchObject({ status: 'unavailable', reason: 'invalid-surface' });
    expect(oversized).toMatchObject({ status: 'unavailable', reason: 'source-too-large' });
    expect(bodyTooLarge).toMatchObject({ status: 'unavailable', reason: 'body-too-large' });
    expect(documentTooLarge).toMatchObject({
      status: 'unavailable',
      reason: 'document-too-large',
    });

    for (const result of [malformed, oversized, bodyTooLarge, documentTooLarge]) {
      expect(result.html).toContain('Preview unavailable');
      expect(result.html).not.toMatch(/<script\b|https?:\/\//i);
      expect(new TextEncoder().encode(result.html).byteLength).toBeLessThan(1024);
    }
  });

  it('honors every valid maxDocumentBytes cap on unavailable fallbacks', () => {
    const label = 'Preview unavailable';
    for (const maxDocumentBytes of [1, 4, 18, 19, 20, 64, 256]) {
      const result = renderStaticSlideThumbnailHtml('oversized', {
        maxSourceBytes: 1,
        maxDocumentBytes,
      });
      const resultBytes = new TextEncoder().encode(result.html).byteLength;

      expect(result).toMatchObject({ status: 'unavailable', reason: 'source-too-large' });
      expect(resultBytes).toBeLessThanOrEqual(maxDocumentBytes);
      expect(result.html).toBe(label.slice(0, maxDocumentBytes));
      expect(result.html).not.toMatch(/<script\b|https?:\/\//i);
    }
  });

  it('isolates an oversized multibyte slide without breaking the surrounding collection', () => {
    const huge = `# ${'界'.repeat(SLIDES_TITLE_MAX_SCAN_BYTES)}`;
    const collection = buildSlidesPresenterCollection(`# First\n\n---\n\n${huge}\n\n---\n\n# Last`);
    const previews = collection.items.map((item) =>
      renderStaticSlideThumbnailHtml(item.content, { maxSourceBytes: 64 })
    );
    const middleTitle = collection.items[1].title;

    expect(collection.items[0].title).toBe('First');
    expect(collection.items[2].title).toBe('Last');
    expect(new TextEncoder().encode(middleTitle).byteLength).toBeLessThanOrEqual(
      SLIDES_TITLE_MAX_BYTES
    );
    expect(middleTitle).toMatch(/…$/);
    expect(previews.map((preview) => preview.status)).toEqual([
      'available',
      'unavailable',
      'available',
    ]);
    expect(previews[1]).toMatchObject({ reason: 'source-too-large' });
  });
});
