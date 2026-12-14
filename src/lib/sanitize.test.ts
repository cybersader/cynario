import { describe, it, expect, afterEach, vi } from 'vitest';
import { renderMarkdownSafe, sanitizeHtml } from './sanitize';

describe('sanitizeHtml — XSS is neutralized', () => {
  it('strips <script>', () => {
    const out = sanitizeHtml('<p>ok</p><script>alert(1)</script>');
    expect(out).toContain('<p>ok</p>');
    expect(out.toLowerCase()).not.toContain('<script');
  });

  it('strips inline event handlers (onerror)', () => {
    const out = sanitizeHtml('<img src="x" onerror="alert(1)">');
    expect(out.toLowerCase()).not.toContain('onerror');
  });

  it('strips javascript: URLs', () => {
    const out = sanitizeHtml('<a href="javascript:alert(1)">x</a>');
    expect(out.toLowerCase()).not.toContain('javascript:');
  });

  it('drops style attributes/tags', () => {
    const out = sanitizeHtml('<p style="x:expression(1)">a</p><style>b{}</style>');
    expect(out.toLowerCase()).not.toContain('<style');
    expect(out.toLowerCase()).not.toContain('style=');
  });
});

describe('renderMarkdownSafe — markdown still works, XSS in content is neutralized', () => {
  it('renders ordinary markdown', () => {
    const out = renderMarkdownSafe('# Title\n\n**bold** and a [link](https://example.com)');
    expect(out).toContain('<h1');
    expect(out).toContain('<strong>bold</strong>');
    expect(out).toContain('href="https://example.com"');
  });

  it('neutralizes raw HTML XSS embedded in markdown', () => {
    const out = renderMarkdownSafe('Hello <img src=x onerror="steal()"> world');
    expect(out.toLowerCase()).not.toContain('onerror');
  });

  it('empty content is empty', () => {
    expect(renderMarkdownSafe('')).toBe('');
  });
});

describe('sanitizeHtml — beacon / auto-fetch (exfil) guard (uponSanitizeAttribute)', () => {
  // Attributes the browser FETCHES with zero clicks are the exfiltration vector.
  // Remote targets on those attrs MUST be dropped; inline/local stay usable.
  it('drops a REMOTE <img src> (silent beacon)', () => {
    const out = sanitizeHtml('<img src="https://evil.example/beacon.png">');
    expect(out.toLowerCase()).not.toContain('evil.example');
    expect(out.toLowerCase()).toContain('<img'); // tag kept, fetch attr stripped
  });

  it('drops a protocol-relative <img src> (//host)', () => {
    const out = sanitizeHtml('<img src="//evil.example/x.png">');
    expect(out.toLowerCase()).not.toContain('evil.example');
  });

  it('rejects mixed separators where only local paths are allowed', () => {
    const path = '/\\example.test/photo.png';
    const out = sanitizeHtml(`<img src="${path}"><a href="${path}">photo</a>`);
    expect(out).not.toContain('example.test');
    expect(out).toContain('photo</a>');
  });

  it('drops a REMOTE srcset (multi-candidate beacon)', () => {
    const out = sanitizeHtml('<img srcset="https://evil.example/x 1x, https://evil.example/y 2x">');
    expect(out.toLowerCase()).not.toContain('evil.example');
  });

  it('drops a REMOTE poster (media beacon)', () => {
    const out = sanitizeHtml('<video poster="https://evil.example/p.jpg"></video>');
    expect(out.toLowerCase()).not.toContain('evil.example');
  });

  it('drops a REMOTE background attr', () => {
    const out = sanitizeHtml(
      '<table background="https://evil.example/x"><tr><td>x</td></tr></table>'
    );
    expect(out.toLowerCase()).not.toContain('evil.example');
  });

  it('KEEPS an inline data: image (no remote fetch)', () => {
    const out = sanitizeHtml('<img src="data:image/png;base64,iVBORw0KGgo=">');
    expect(out).toContain('data:image/png');
  });

  it('KEEPS a same-origin relative <img src>', () => {
    const out = sanitizeHtml('<img src="/assets/a.png">');
    expect(out).toContain('/assets/a.png');
  });

  it('KEEPS a remote https HREF — a link needs a click, so it is not a beacon', () => {
    const out = sanitizeHtml('<a href="https://example.com/page">x</a>');
    expect(out).toContain('https://example.com/page');
  });

  it('KEEPS mailto: / tel: / fragment / relative hrefs', () => {
    expect(sanitizeHtml('<a href="mailto:a@b.com">x</a>')).toContain('mailto:');
    expect(sanitizeHtml('<a href="tel:+15550100">x</a>')).toContain('tel:');
    expect(sanitizeHtml('<a href="#sec">x</a>')).toContain('#sec');
    expect(sanitizeHtml('<a href="./next">x</a>')).toContain('./next');
  });

  it('drops javascript: and data:text/html on href (not in the link allow-list)', () => {
    expect(sanitizeHtml('<a href="javascript:alert(1)">x</a>').toLowerCase()).not.toContain(
      'javascript:'
    );
    expect(sanitizeHtml('<a href="data:text/html,<b>x</b>">x</a>').toLowerCase()).not.toContain(
      'data:text/html'
    );
  });
});

describe('sanitizeHtml — fail-closed when no DOM is available', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('strips ALL tags (never emits unsanitized HTML) without a document', () => {
    // Simulate an unexpected SSR / no-DOM call. DOMPurify can't run, so the sink
    // must strip every tag rather than pass HTML through unsanitized.
    vi.stubGlobal('window', undefined);
    vi.stubGlobal('document', undefined);
    const out = sanitizeHtml('<b>hi</b><script>alert(1)</script><img src=x onerror=alert(1)>');
    expect(out).not.toContain('<');
    expect(out.toLowerCase()).not.toContain('<script');
    expect(out.toLowerCase()).not.toContain('<img');
    expect(out).toContain('hi'); // text survives; only tags are removed
  });

  it('empty input stays empty in the no-DOM path', () => {
    vi.stubGlobal('window', undefined);
    vi.stubGlobal('document', undefined);
    expect(sanitizeHtml('')).toBe('');
  });
});
