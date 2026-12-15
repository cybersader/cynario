import {
  renderAudienceSlideBody,
  validateAudienceSlideHtml,
  validateAudienceHtml,
} from '@/lib/presentation/audience/surface';
import { renderMarkup, type MarkupParserId } from '@/lib/markup/parser';
import { sanitizeStandaloneSvg } from '@/lib/sanitize';
import { slideStepMarkup, projectSlideMarkup } from '@/lib/slides/steps';
import { printBodyHtml } from './printSlideVisual';
import './staticReportVisual.css';

const unavailable = '<p>Visual preview unavailable for this content.</p>';
export const containsGraphicSource = (text: string) =>
  /(?:<svg\b|&lt;svg\b|data:image\/)/i.test(text);

/** An unvisited scene has no observed page. Keep a short prose description when available,
 * not the markup for an entire unplayed deck. Its full source stays in the evidence. */
export const summarizeUnvisited = (source: string) =>
  source.length > 1200 || /<\/?[a-z][^>]*>|{%|{{|^---\s*$/im.test(source);

/** Input must already be admitted by the display allowlist. Supply missing intrinsic geometry so
 * shrinking the SVG viewport scales its contents too. Do not fetch assets or start a live deck. */
export function fitReportGraphics(admitted: string): string {
  if (!containsGraphicSource(admitted)) return admitted;
  const template = document.createElement('template');
  template.innerHTML = admitted;
  // A code fence is displayable text but may contain thousands of SVG path commands. Keep
  // adjacent report paragraphs; print a notice in place of the source (which stays in evidence).
  for (const block of template.content.querySelectorAll('pre, code')) {
    if (containsGraphicSource(block.textContent ?? ''))
      block.textContent = 'Graphic source omitted from the readable report.';
  }
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (containsGraphicSource(node.textContent ?? ''))
      node.textContent = 'Graphic source omitted from the readable report.';
  }
  for (const svg of template.content.querySelectorAll('svg')) {
    if (!svg.hasAttribute('viewBox')) {
      const dimension = (name: string, fallback: number) => {
        const value = svg.getAttribute(name);
        if (!value || !/^\d+(?:\.\d+)?(?:px)?$/i.test(value)) return fallback;
        const n = parseFloat(value);
        return Number.isFinite(n) && n > 0 ? n : fallback;
      };
      svg.setAttribute('viewBox', `0 0 ${dimension('width', 300)} ${dimension('height', 150)}`);
    }
  }
  return template.innerHTML;
}

/** Authored-only preview, never a way to recover material withheld by the run audience. */
export function renderStaticReportSource(source: string, completeSlide = false): string {
  if (!source.trim()) return '';
  if (typeof document === 'undefined' || source.length > 262144) return unavailable;
  if (/{{|{%/.test(source))
    return '<p>Preview unavailable without the run state for these bindings.</p>';
  let admitted = renderAudienceSlideBody(source);
  // An authored copy can show the completed slide. Historical callers must use the recorded step.
  if (completeSlide && admitted !== null && source.includes('<')) {
    const { count } = projectSlideMarkup(slideStepMarkup(source), 0);
    if (count) admitted = renderAudienceSlideBody(source, count);
  }
  if (admitted?.trim() && (!containsGraphicSource(source) || containsGraphicSource(admitted))) {
    return fitReportGraphics(admitted);
  }
  const svg = sanitizeStandaloneSvg(source);
  return svg ? fitReportGraphics(svg) : unavailable;
}

/** For already evaluated decision bodies. Keep this separate from the wire audience policy. */
export function renderedGraphicBody(html: string): string | null {
  if (!/<svg\b/i.test(html)) return null;
  const admitted = validateAudienceSlideHtml(html);
  return admitted ? fitReportGraphics(admitted) : null;
}

/** Use the declared scene engine for authored prose. No historical state is invented. */
export function renderStaticScenarioBody(
  source: string,
  engine: MarkupParserId,
  outputs: ReadonlySet<string>
): string {
  if (!source.trim()) return '';
  if (typeof document === 'undefined' || source.length > 262144) return unavailable;
  if (/{{|{%[^%]*\$|{%\s*(?:if|unless|else|elsif|for|case)\b/i.test(source))
    return '<p>Preview unavailable without the run state for these bindings.</p>';
  try {
    const html = renderMarkup(engine, source, { vars: {} }, (id) =>
      outputs.has(id) ? 'hidden' : null
    );
    if (html.includes('{%') || html.includes('markup-notice')) return unavailable;
    // Authored and Full facilitator prints only: reduce what the audience vocabulary does not
    // hold (language hints, alignment, images, author classes) rather than drop the page.
    const admitted =
      validateAudienceHtml(html, true) ?? renderedGraphicBody(html) ?? printBodyHtml(html);
    return admitted?.trim() ? fitReportGraphics(admitted) : unavailable;
  } catch {
    return unavailable;
  }
}
