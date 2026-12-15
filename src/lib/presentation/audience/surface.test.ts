// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { audienceTextValid, renderAudienceSlideBody, validateAudienceHtml } from './surface';
import { validateAudienceView } from './codec';
import { buildAudienceSlideDocument } from './document';
afterEach(() => vi.unstubAllGlobals());
describe('audience disclosure-safe surface', () => {
  it('preserves native semantic diagrams and labels without source/note fields', () => {
    const selected =
      '<div class="briefing-flow"><div class="briefing-flow-inputs"><div class="briefing-entity"><h3>Source</h3><p>Visible input</p></div></div><div class="briefing-flow-hub"><p class="briefing-link">Supports →</p></div><div class="briefing-flow-outputs"><p>Outcome</p></div></div>';
    const body = renderAudienceSlideBody(selected);
    expect(body).toContain('briefing-flow-inputs');
    expect(body).toContain('Supports →');
    expect(body).not.toMatch(/notes|sourceMarkdown|scenarioId|runId/u);
    const localSubSlide = {
      content: '# Current',
      note: 'FORBIDDEN_NOTES',
      next: 'FORBIDDEN_FUTURE',
    };
    expect(renderAudienceSlideBody(localSubSlide.content)).toBe('<h1>Current</h1>\n');
  });
  it('uses exact class/element pairings, not arbitrary class preservation', () => {
    expect(validateAudienceHtml('<strong class="briefing-time">10:30</strong>')).not.toBeNull();
    expect(validateAudienceHtml('<p class="briefing-time">10:30</p>')).toBeNull();
    expect(validateAudienceHtml('<div class="briefing-card">Unproven class</div>')).toBeNull();
    expect(
      validateAudienceHtml('<aside class="briefing-callout briefing-accent--blue">Visible</aside>')
    ).toBe('<aside class="briefing-accent--blue briefing-callout">Visible</aside>');
  });
  it.each([
    '<img src="https://example.invalid/private">',
    '<svg><text>SVG</text></svg>',
    '<math><mi>x</mi></math>',
    '<details><summary>Future</summary>Hidden</details>',
    '<p class="fragment">Future</p>',
    '<aside class="notes">FORBIDDEN_NOTES</aside>',
    '<div data-hidden="secret">Text</div>',
    '<p style="background:url(https://example.invalid/x)">Text</p>',
    '<p aria-label="secret">Text</p>',
    '<p role="button">Text</p>',
    '<p tabindex="0">Text</p>',
    '<p id="secret">Text</p>',
    '<p onclick="alert(1)">Text</p>',
    '<script>alert(1)</script>',
    '<iframe srcdoc="secret"></iframe>',
    '<!-- FORBIDDEN_COMMENT -->',
    '<html><p>Repaired wrapper</p></html>',
    '<p class="briefing-lead" class="fragment">Duplicate</p>',
    '<p class="briefing\\2d lead">Escape</p>',
    '<p class="briefing-lead briefing-lead">Duplicate token</p>',
    '<a href="choice:id" data-choice-id="id">Interactive</a>',
  ])('refuses unsupported content rather than silently sanitizing %s', (html) => {
    expect(validateAudienceHtml(html, true)).toBeNull();
  });
  it('converts ordinary links to visible read-only text and never sends targets', () => {
    const html = validateAudienceHtml(
      '<p><a href="https://example.invalid/FORBIDDEN_TARGET" title="FORBIDDEN_TOOLTIP"><strong>Visible label</strong></a></p>',
      true
    );
    expect(html).toBe('<p><span><strong>Visible label</strong></span></p>');
    expect(validateAudienceHtml('<a href="https://example.invalid/x">Label</a>')).toBeNull();
    expect(
      renderAudienceSlideBody('[Visible label](https://example.invalid/FORBIDDEN_TARGET)')
    ).toBe('<p><span>Visible label</span></p>\n');
  });
  it('bounds depth, nodes and UTF-8 strings without truncation', () => {
    expect(validateAudienceHtml('<div>'.repeat(33) + 'x' + '</div>'.repeat(33))).toBeNull();
    expect(validateAudienceHtml('<br>'.repeat(4097))).toBeNull();
    expect(audienceTextValid('\ud800', 20)).toBe(false);
    expect(audienceTextValid('é', 1)).toBe(false);
    expect(
      validateAudienceView({
        version: 1,
        kind: 'slides',
        sceneTitle: 'Visible',
        bodyHtml: '<p>Body</p>',
        theme: 'briefing-v1',
        logicalWidthPx: 127,
        logicalHeightPx: 720,
      })
    ).toBeNull();
  });
  it('builds a request-denying trusted document without inert readable content', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const doc = await buildAudienceSlideDocument({
      version: 1,
      kind: 'slides',
      sceneTitle: 'Outer title',
      bodyHtml: '<p>Only current body</p>',
      theme: 'briefing-v1',
      logicalWidthPx: 960,
      logicalHeightPx: 720,
    });
    expect(doc).toContain("default-src 'none'");
    expect(doc).toMatch(/script-src 'sha256-[A-Za-z0-9+/]+=+'/u);
    expect(doc).toContain("connect-src 'none'");
    expect(doc).toContain("font-src 'none'");
    expect(doc).toContain('data-slide-scroll tabindex="0" role="region"');
    expect(doc).not.toContain('data-slide-content inert');
    expect(doc).not.toContain('Outer title');
    expect(doc).toContain('<div data-slide-content><p>Only current body</p></div>');
  });
});
