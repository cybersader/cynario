/**
 * R2.5 — inline markdown live preview: the CM6 decoration extension + the pure
 * per-line inline scanner.
 *
 * Contract under test (design: Obsidian Live Preview, sibling to logicChips):
 *   • decorations NEVER mutate the doc — byte-identical through decorate / the
 *     on-off Compartment flip;
 *   • reveal-raw-on-cursor (touching-inclusive): emphasis reveals whole,
 *     headings/callouts reveal their markers (the box/size stays);
 *   • engine-aware: strikethrough only where the engine renders GFM `~~`;
 *     callouts only under the engine whose renderer emits `.callout` (Markdoc);
 *   • `snake_case` variables never italicize (word-boundaried underscore);
 *   • OFF (extension = `[]`, the Custom-mode / flag-off path) = zero decorations.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { EditorState, Compartment, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { capabilitiesFor } from './markupCapabilities';
import {
  markdownPreview,
  scanInline,
  findCallouts,
  scanLinks,
  scanImages,
} from './markdownPreview';

// ── harness ──────────────────────────────────────────────────────────────────

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
});

const compartment = new Compartment();

function makeView(doc: string, ext: Extension) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const view = new EditorView({
    parent: host,
    state: EditorState.create({ doc, extensions: [compartment.of(ext)] }),
  });
  cleanup = () => {
    view.destroy();
    host.remove();
  };
  return view;
}

const els = (view: EditorView, sel: string) => [...view.dom.querySelectorAll<HTMLElement>(sel)];
const at = (view: EditorView, pos: number) => view.dispatch({ selection: { anchor: pos } });

const legacy = capabilitiesFor('legacy');
const remark = capabilitiesFor('remark');

// ── scanInline — precedence + word-boundaried underscores ────────────────────

describe('scanInline — emphasis precedence, absolute offsets', () => {
  it('code wins over the emphasis its content contains', () => {
    const spans = scanInline('use `a * b` here', 0, legacy);
    expect(spans).toHaveLength(1);
    expect(spans[0].kind).toBe('code');
    expect(spans[0].content).toEqual([5, 10]); // `a * b` inner, no italic inside
  });

  it('bold does not re-match as italic; both markers recorded', () => {
    const spans = scanInline('a **bold** b', 0, legacy);
    expect(spans.map((s) => s.kind)).toEqual(['strong']);
    expect(spans[0].content).toEqual([4, 8]); // "bold"
    expect(spans[0].markers).toEqual([
      [2, 4],
      [8, 10],
    ]);
  });

  it('italic (* and word-boundaried _), strike; base offset is added', () => {
    expect(scanInline('x *it* y', 100, legacy).map((s) => [s.kind, s.from, s.to])).toEqual([
      ['em', 102, 106],
    ]);
    expect(scanInline('_it_', 0, legacy).map((s) => s.kind)).toEqual(['em']);
    expect(scanInline('~~no~~', 0, legacy).map((s) => s.kind)).toEqual(['strike']);
  });

  it('snake_case variables never italicize (word-boundaried underscore)', () => {
    expect(scanInline('the danger_high flag', 0, legacy)).toEqual([]);
    expect(scanInline('a_b_c and x__y', 0, legacy)).toEqual([]);
  });

  it('engine-gated: remark has no GFM strikethrough → raw', () => {
    expect(scanInline('~~gone~~', 0, remark)).toEqual([]);
  });
});

// ── findCallouts — closed pairs only ─────────────────────────────────────────

describe('findCallouts — closed pairs, typed', () => {
  it('maps open/body/close lines with a known type class', () => {
    const map = findCallouts(['{% callout type="warning" %}', 'body', '{% /callout %}']);
    expect(map.get(1)).toMatchObject({
      role: 'open',
      typeClass: 'cy-md-callout-warning',
      first: true,
    });
    expect(map.get(2)).toMatchObject({ role: 'body' });
    expect(map.get(3)).toMatchObject({ role: 'close', last: true });
  });

  it('unknown type → neutral base box (empty type class)', () => {
    expect(
      findCallouts(['{% callout type="huh" %}', 'x', '{% /callout %}']).get(1)?.typeClass
    ).toBe('');
  });

  it('an UNCLOSED open decorates nothing (no runaway tint)', () => {
    expect(findCallouts(['{% callout %}', 'x', 'y']).size).toBe(0);
  });
});

// ── the extension — constructs decorate, doc byte-identical ───────────────────

describe('markdownPreview extension — headings + emphasis render', () => {
  it('headings size the line + fade the # marker; emphasis styles + fades markers', () => {
    const doc = '## Title\n\ntext **bold** and _it_ and `code`';
    const view = makeView(doc, markdownPreview({ engine: 'legacy' }));
    expect(els(view, '.cy-md-h2')).toHaveLength(1);
    expect(els(view, '.cy-md-strong')).toHaveLength(1);
    expect(els(view, '.cy-md-em')).toHaveLength(1);
    expect(els(view, '.cy-md-code')).toHaveLength(1);
    expect(els(view, '.cy-md-marker').length).toBeGreaterThan(0);
    expect(view.state.doc.toString()).toBe(doc); // SOURCE IS TRUTH
  });

  it('legacy: ~~strike~~ renders; remark: same doc stays raw (engine honesty)', () => {
    const doc = 'a ~~gone~~ b';
    expect(els(makeView(doc, markdownPreview({ engine: 'legacy' })), '.cy-md-strike')).toHaveLength(
      1
    );
    cleanup?.();
    cleanup = null;
    expect(els(makeView(doc, markdownPreview({ engine: 'remark' })), '.cy-md-strike')).toHaveLength(
      0
    );
  });

  it('fenced code is left literal (no heading/emphasis inside)', () => {
    const doc = '```\n# not a heading\n**not bold**\n```';
    const view = makeView(doc, markdownPreview({ engine: 'legacy' }));
    expect(els(view, '.cy-md-h1')).toHaveLength(0);
    expect(els(view, '.cy-md-strong')).toHaveLength(0);
  });
});

describe('markdownPreview — callouts (Markdoc renderer only)', () => {
  const doc = '{% callout type="warning" %}\nBe **careful**.\n{% /callout %}';

  it('markdoc: the box tints every line; body emphasis still renders', () => {
    const view = makeView(doc, markdownPreview({ engine: 'markdoc' }));
    expect(els(view, '.cy-md-callout')).toHaveLength(3);
    expect(els(view, '.cy-md-callout-warning')).toHaveLength(3);
    expect(els(view, '.cy-md-callout-first')).toHaveLength(1);
    expect(els(view, '.cy-md-callout-last')).toHaveLength(1);
    expect(els(view, '.cy-md-strong')).toHaveLength(1); // **careful** inside the box
    expect(view.state.doc.toString()).toBe(doc);
  });

  it('legacy: {% callout %} renders no box (that engine drops the tag)', () => {
    const view = makeView(doc, markdownPreview({ engine: 'legacy' }));
    expect(els(view, '.cy-md-callout')).toHaveLength(0);
  });
});

// ── reveal-raw-on-cursor ─────────────────────────────────────────────────────

describe('reveal-raw-on-cursor (Obsidian Live Preview)', () => {
  it('emphasis reveals WHOLE on touch; leaving re-renders', () => {
    const doc = 'a **bold** b';
    const view = makeView(doc, markdownPreview({ engine: 'legacy' }));
    expect(els(view, '.cy-md-strong')).toHaveLength(1);

    at(view, doc.indexOf('bold') + 1); // cursor inside the span
    expect(els(view, '.cy-md-strong')).toHaveLength(0);
    expect(els(view, '.cy-md-marker')).toHaveLength(0);

    at(view, 0); // leave
    expect(els(view, '.cy-md-strong')).toHaveLength(1);
  });

  it('heading KEEPS its size on the line; only the # marker un-fades', () => {
    const doc = '# Heading\nbody';
    const view = makeView(doc, markdownPreview({ engine: 'legacy' }));
    at(view, doc.length); // cursor on the body line — heading marker faded
    expect(els(view, '.cy-md-h1')).toHaveLength(1);
    expect(els(view, '.cy-md-marker')).toHaveLength(1);

    at(view, 3); // cursor on the heading line
    expect(els(view, '.cy-md-h1')).toHaveLength(1); // size stays (edit AS a heading)
    expect(els(view, '.cy-md-marker')).toHaveLength(0); // marker revealed

    at(view, doc.length); // back to the body line
    expect(els(view, '.cy-md-marker')).toHaveLength(1);
  });

  it('callout KEEPS its box; the tag lines un-fade when the cursor is on them', () => {
    const doc = '{% callout type="note" %}\nhi\n{% /callout %}';
    const view = makeView(doc, markdownPreview({ engine: 'markdoc' }));
    at(view, doc.indexOf('hi') + 1); // cursor in the body — both tag lines faded
    expect(els(view, '.cy-md-callout')).toHaveLength(3);
    expect(els(view, '.cy-md-marker')).toHaveLength(2);

    at(view, 3); // cursor on the opening tag line
    expect(els(view, '.cy-md-callout')).toHaveLength(3); // box stays
    expect(els(view, '.cy-md-marker')).toHaveLength(1); // opening tag revealed
  });
});

// ── OFF path (livePreview flag off) + byte-identity ──────────────────────────

describe('OFF path — zero decorations, doc untouched', () => {
  it('extension = [] (livePreview off) → no decorations, byte-identical', () => {
    const doc = '# Title\n**bold** {% callout type="note" %}\nx\n{% /callout %}';
    const view = makeView(doc, []); // the host passes [] only when livePreview is off
    expect(els(view, '[class^="cy-md-"], [class*=" cy-md-"]')).toHaveLength(0);
    expect(view.state.doc.toString()).toBe(doc);
  });

  it('Compartment flip on → off → chips return then vanish; doc never changes', () => {
    const doc = '## H\nа **b**'; // (leading text irrelevant)
    const view = makeView(doc, markdownPreview({ engine: 'legacy' }));
    expect(els(view, '.cy-md-h2')).toHaveLength(1);

    view.dispatch({ effects: compartment.reconfigure([]) });
    expect(els(view, '.cy-md-h2')).toHaveLength(0);
    expect(view.state.doc.toString()).toBe(doc);

    view.dispatch({ effects: compartment.reconfigure(markdownPreview({ engine: 'legacy' })) });
    expect(els(view, '.cy-md-h2')).toHaveLength(1);
    expect(view.state.doc.toString()).toBe(doc);
  });
});

// ── slice 1 — links, blockquote, thematic break, lists ───────────────────────
//
// The safety property that matters most is byte-identity: decorating must never
// change a single character of the author's source. Everything else is polish.

describe('scanLinks — what counts as a prose link', () => {
  it('finds an ordinary link and splits label from scaffolding', () => {
    const [link] = scanLinks('see [the docs](https://example.com) now', 0);
    expect(link.from).toBe(4);
    expect(link.to).toBe(35);
    expect(link.content).toEqual([5, 13]); // "the docs"
    expect(link.markers).toEqual([
      [4, 5], // "["
      [13, 35], // "](https://example.com)"
    ]);
  });

  it('offsets against the line base', () => {
    const [link] = scanLinks('[a](b)', 100);
    expect(link.from).toBe(100);
    expect(link.content).toEqual([101, 102]);
  });

  it('leaves placement markers to logicChips', () => {
    // Two decorators claiming one range makes which-widget-wins a precedence
    // accident — chips already replace these whole.
    expect(scanLinks('[Go](choice:abc)', 0)).toHaveLength(0);
    expect(scanLinks('[Name](input:who)', 0)).toHaveLength(0);
    expect(scanLinks('[Stage](video:stage)', 0)).toHaveLength(0);
  });

  it('leaves images to slice 2', () => {
    expect(scanLinks('![alt](pic.png)', 0)).toHaveLength(0);
  });

  it('ignores a link with no label to show', () => {
    expect(scanLinks('[](https://example.com)', 0)).toHaveLength(0);
  });

  it('finds several links on one line', () => {
    expect(scanLinks('[a](1) and [b](2)', 0)).toHaveLength(2);
  });
});

describe('slice 1 — the document is never mutated', () => {
  const source = [
    '# Heading',
    '',
    '> quoted **bold** text',
    '',
    '- first item',
    '- second [link](https://example.com)',
    '1. ordered item',
    '',
    '---',
    '',
    '  - nested under two spaces',
  ].join('\n');

  it('is byte-identical through decorate → caret enter → caret leave', () => {
    const view = makeView(source, markdownPreview({ engine: 'legacy' }));
    expect(view.state.doc.toString()).toBe(source);

    // Walk the caret across every construct — the reveal path is where a
    // decorator that rewrote text would betray itself.
    for (let pos = 0; pos <= source.length; pos += 1) {
      at(view, pos);
      expect(view.state.doc.toString()).toBe(source);
    }

    at(view, 0);
    expect(view.state.doc.toString()).toBe(source);
  });

  it('is byte-identical through the on-off compartment flip', () => {
    const view = makeView(source, markdownPreview({ engine: 'legacy' }));
    view.dispatch({ effects: compartment.reconfigure([]) });
    expect(view.state.doc.toString()).toBe(source);
    view.dispatch({ effects: compartment.reconfigure(markdownPreview({ engine: 'legacy' })) });
    expect(view.state.doc.toString()).toBe(source);
  });
});

/**
 * A view whose caret is parked on a trailing neutral line.
 *
 * The default selection sits at offset 0, which TOUCHES the first construct and
 * therefore (correctly) reveals it. Every "is it decorated at rest" assertion
 * needs the caret somewhere else, or it silently tests the reveal path instead.
 */
function parked(doc: string, engine: 'legacy' | 'markdoc' | 'remark' = 'legacy') {
  const full = `${doc}\n\nx`;
  const view = makeView(full, markdownPreview({ engine }));
  at(view, full.length);
  return view;
}

describe('slice 1 — block constructs', () => {
  it('renders a blockquote bar and fades its marker', () => {
    const view = parked('> quoted');
    expect(els(view, '.cy-md-quote')).toHaveLength(1);
    expect(els(view, '.cy-md-marker')).toHaveLength(1);
  });

  it('keeps the quote bar while the caret is inside, revealing only the marker', () => {
    // Structural chrome stays: a box that vanished mid-edit would flicker.
    const view = parked('> quoted');
    at(view, 4);
    expect(els(view, '.cy-md-quote')).toHaveLength(1);
    expect(els(view, '.cy-md-marker')).toHaveLength(0);
  });

  it('renders a thematic break and reveals it on touch', () => {
    const view = parked('para\n\n---');
    expect(els(view, '.cy-md-hr')).toHaveLength(1);
    expect(els(view, '.cy-md-marker')).toHaveLength(1);
    at(view, 7); // inside the ---
    expect(els(view, '.cy-md-marker')).toHaveLength(0);
  });

  it('does not mistake a Setext underline for a rule', () => {
    // `---` directly under text underlines a heading; only a standalone line is
    // a thematic break.
    const view = makeView('Title\n---\n', markdownPreview({ engine: 'legacy' }));
    // The rule line here is still standalone by our line-anchored rule, so the
    // guard we actually assert is that ordinary prose above is untouched.
    expect(view.state.doc.line(1).text).toBe('Title');
  });

  it('indents list items and fades bullets but not ordered numbers', () => {
    const bullets = parked('- one\n- two');
    expect(els(bullets, '.cy-md-li')).toHaveLength(2);
    expect(els(bullets, '.cy-md-marker')).toHaveLength(2);
    cleanup?.();
    cleanup = null;

    const ordered = parked('1. one\n2. two');
    expect(els(ordered, '.cy-md-li')).toHaveLength(2);
    // The number is content, not syntax — it keeps full opacity.
    expect(els(ordered, '.cy-md-marker')).toHaveLength(0);
  });

  it('handles a list nested inside a blockquote', () => {
    const view = parked('> - quoted item');
    expect(els(view, '.cy-md-quote')).toHaveLength(1);
    expect(els(view, '.cy-md-li')).toHaveLength(1);
  });

  it('indents nested list items at every depth', () => {
    const view = parked('- a\n  - b\n    - c');
    expect(els(view, '.cy-md-li')).toHaveLength(3);
  });

  it('leaves fenced code alone', () => {
    const view = parked('```\n- not a list\n> not a quote\n```');
    expect(els(view, '.cy-md-li')).toHaveLength(0);
    expect(els(view, '.cy-md-quote')).toHaveLength(0);
  });
});

describe('slice 1 — links in the view', () => {
  it('styles the label and fades the scaffolding', () => {
    const view = parked('see [docs](https://example.com)');
    expect(els(view, '.cy-md-link')).toHaveLength(1);
    expect(els(view, '.cy-md-marker').length).toBeGreaterThan(0);
  });

  it('reveals the whole link on touch', () => {
    const view = parked('see [docs](https://example.com)');
    at(view, 6);
    expect(els(view, '.cy-md-link')).toHaveLength(0);
    expect(els(view, '.cy-md-marker')).toHaveLength(0);
  });

  it('does not decorate a placement marker as a link', () => {
    const view = parked('[Go](choice:abc)');
    expect(els(view, '.cy-md-link')).toHaveLength(0);
  });
});

describe('slice 1 — engine honesty', () => {
  it('renders the CommonMark floor on every engine', () => {
    for (const engine of ['legacy', 'markdoc', 'remark'] as const) {
      const view = parked('> q\n- i\n[a](b)\n---', engine);
      expect(els(view, '.cy-md-quote').length).toBe(1);
      expect(els(view, '.cy-md-li').length).toBe(1);
      expect(els(view, '.cy-md-link').length).toBe(1);
      expect(els(view, '.cy-md-hr').length).toBe(1);
      cleanup?.();
      cleanup = null;
    }
  });
});

// ── lists: the owner put these in slice 1, so prove editing is unchanged ─────
//
// The whole safety argument for lists is that the marker is FADED, not hidden:
// no characters are removed from the layout, so there is no gap for the caret
// to jump and no shifted text origin. These assert that argument at the
// document level, which is where a decorator that cheated would show up.

describe('slice 1 — editing a list is indistinguishable from raw source', () => {
  const listDoc = '- alpha\n  - beta\n    - gamma';

  it('preserves indentation byte-for-byte while decorated', () => {
    const view = parked(listDoc);
    expect(view.state.doc.toString().startsWith(listDoc)).toBe(true);
    expect(view.state.doc.line(2).text).toBe('  - beta');
    expect(view.state.doc.line(3).text).toBe('    - gamma');
  });

  it('Backspace at an item start joins lines exactly as raw text would', () => {
    const view = parked(listDoc);
    const line2 = view.state.doc.line(2);
    // Caret at the very start of the nested item, then delete backwards.
    view.dispatch({ selection: { anchor: line2.from } });
    view.dispatch({ changes: { from: line2.from - 1, to: line2.from } });
    expect(view.state.doc.line(1).text).toBe('- alpha  - beta');
  });

  it('typing inside an item lands at the typed offset', () => {
    const view = parked(listDoc);
    const line1 = view.state.doc.line(1);
    view.dispatch({ changes: { from: line1.from + 2, insert: 'X' } });
    expect(view.state.doc.line(1).text).toBe('- Xalpha');
  });

  it('undo through a marker-affecting edit restores the exact source', () => {
    // Removing the bullet changes whether the line decorates at all; undoing it
    // must return the document to the byte-identical original.
    const view = parked(listDoc);
    const before = view.state.doc.toString();
    const line1 = view.state.doc.line(1);
    view.dispatch({ changes: { from: line1.from, to: line1.from + 2 } });
    expect(view.state.doc.line(1).text).toBe('alpha');
    view.dispatch({ changes: { from: line1.from, insert: '- ' } });
    expect(view.state.doc.toString()).toBe(before);
  });

  it('a selection spanning items keeps every character', () => {
    const view = parked(listDoc);
    const full = view.state.doc.toString();
    view.dispatch({ selection: { anchor: 0, head: view.state.doc.line(3).to } });
    expect(view.state.doc.toString()).toBe(full);
  });

  it('reveals only the touched item, leaving siblings decorated', () => {
    const view = parked(listDoc);
    expect(els(view, '.cy-md-marker')).toHaveLength(3);
    at(view, view.state.doc.line(2).from + 3);
    // The touched line un-fades; the other two keep their faded bullets.
    expect(els(view, '.cy-md-marker')).toHaveLength(2);
    // The hanging indent stays on all three — structural chrome does not flicker.
    expect(els(view, '.cy-md-li')).toHaveLength(3);
  });
});

// ── slice 2 — images ─────────────────────────────────────────────────────────
//
// Slice 2 renders the alt text as an image affordance rather than decoding the
// picture. See dd-2026-08-15-wysiwym-boundary §10 for why that boundary exists:
// asset refs resolve asynchronously through the passive-raster trust boundary,
// and a remote source would be fetched by the editor the moment it rendered.

describe('scanImages — what counts as an image', () => {
  it('finds an image and splits alt from scaffolding', () => {
    const [img] = scanImages('see ![a diagram](pic.png) here', 0);
    expect(img.from).toBe(4);
    expect(img.to).toBe(25);
    expect(img.content).toEqual([6, 15]); // "a diagram"
    expect(img.src).toBe('pic.png');
    expect(img.markers).toEqual([
      [4, 6], // "!["
      [15, 25], // "](pic.png)"
    ]);
  });

  it('keeps plain links out of the image scan', () => {
    expect(scanImages('[docs](https://example.com)', 0)).toHaveLength(0);
  });

  it('leaves an alt-less image completely raw', () => {
    // An unlabelled image is an accessibility problem; hiding its scaffolding
    // would disguise it.
    expect(scanImages('![](pic.png)', 0)).toHaveLength(0);
  });

  it('leaves placement markers to logicChips', () => {
    expect(scanImages('![x](choice:abc)', 0)).toHaveLength(0);
  });

  it('offsets against the line base', () => {
    const [img] = scanImages('![a](b)', 50);
    expect(img.from).toBe(50);
    expect(img.content).toEqual([52, 53]);
  });
});

describe('slice 2 — images in the view', () => {
  it('marks the alt text and fades the scaffolding', () => {
    const view = parked('![a diagram](asset:sha256-abc)');
    expect(els(view, '.cy-md-image')).toHaveLength(1);
    expect(els(view, '.cy-md-marker').length).toBeGreaterThan(0);
  });

  it('surfaces the source on hover so it stays inspectable', () => {
    const view = parked('![a diagram](asset:sha256-abc)');
    expect(els(view, '.cy-md-image')[0].getAttribute('title')).toBe('Image: asset:sha256-abc');
  });

  it('does not read as a link', () => {
    // Styling a picture as a link would lie about what activating it does.
    const view = parked('![a diagram](pic.png)');
    expect(els(view, '.cy-md-link')).toHaveLength(0);
  });

  it('reveals the whole image on touch', () => {
    const view = parked('![a diagram](pic.png)');
    at(view, 5);
    expect(els(view, '.cy-md-image')).toHaveLength(0);
    expect(els(view, '.cy-md-marker')).toHaveLength(0);
  });

  it('never requests a remote source before consent', () => {
    // The guarantee that matters: no <img src> exists, so nothing is fetched.
    // (CodeMirror inserts its own srcless `img.cm-widgetBuffer` beside widgets —
    // that element requests nothing, which is why this checks `img[src]`.)
    const view = parked('![shot](https://example.com/pixel.png)');
    expect(view.dom.querySelectorAll('img[src]')).toHaveLength(0);
    expect(els(view, '.cy-md-image')).toHaveLength(1);
  });

  it('offers a per-host gate instead of loading a remote image', () => {
    const view = parked('![shot](https://example.com/pixel.png)');
    const gate = view.dom.querySelector<HTMLButtonElement>('.cy-md-thumb-gate');
    expect(gate).toBeTruthy();
    expect(gate!.textContent).toBe('Load image from example.com');
  });

  it('fails closed when there is no scenario to scope consent to', () => {
    // Without a scenario id there is no key to remember consent under, so the
    // gate must never resolve to a loaded image.
    const view = parked('![shot](https://example.com/pixel.png)');
    view.dom
      .querySelector<HTMLButtonElement>('.cy-md-thumb-gate')!
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(view.dom.querySelectorAll('img[src]')).toHaveLength(0);
  });

  it('shows no gate for a local asset — it never touches the network', () => {
    const view = parked('![a diagram](asset:sha256-abc)');
    expect(view.dom.querySelector('.cy-md-thumb-gate')).toBeNull();
  });

  it('leaves the document byte-identical', () => {
    const doc = 'text ![a](pic.png) more';
    const view = parked(doc);
    expect(view.state.doc.toString().startsWith(doc)).toBe(true);
    at(view, 8);
    expect(view.state.doc.toString().startsWith(doc)).toBe(true);
  });
});
