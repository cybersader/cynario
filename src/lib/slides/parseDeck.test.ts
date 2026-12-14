import { describe, expect, it } from 'vitest';
import type { EvalContext } from '@/lib/logic/types';
import { resolveTextBindingSurfaces, resolveTextBindings } from '@/lib/markup/parser';
import { flattenSlides } from './presenterAdapter';
import { parseDeck, parseDeckTemplate, resolveDeckTemplate } from './parseDeck';
import { renderDeckHtml } from './renderDeck';

function positions(markdown: string) {
  return flattenSlides(parseDeck(markdown)).map(({ position }) => position);
}

function resolved(authored: string, values: Readonly<Record<string, string>>) {
  const template = parseDeckTemplate(authored);
  return resolveDeckTemplate(template, (source) => {
    let result = source;
    for (const [key, value] of Object.entries(values)) {
      result = result.replaceAll(`{{${key}}}`, value);
    }
    return result;
  });
}

function runtimeResolved(
  engine: 'legacy' | 'remark' | 'markdoc',
  authored: string,
  vars: EvalContext['vars']
) {
  const template = parseDeckTemplate(authored);
  const ctx: EvalContext = { vars };
  return resolveDeckTemplate(
    template,
    (source) => resolveTextBindings(engine, source, ctx),
    (surfaces) => resolveTextBindingSurfaces(engine, surfaces, ctx)
  );
}

function conditionallyResolved(
  engine: 'legacy' | 'remark',
  authored: string,
  vars: EvalContext['vars']
) {
  return runtimeResolved(engine, authored, vars);
}

describe('authored Slides deck templates', () => {
  it('parses mixed horizontal and vertical topology once and retains raw authored chunks', () => {
    const authored = `---
theme: night
transition: fade
---
# H0 V0

--

## H0 V1

<!-- notes: vertical note -->

---

# H1 V0`;
    const template = parseDeckTemplate(authored);

    expect(template.head).toEqual({ theme: 'night', transition: 'fade' });
    expect(template.slides.map((slide) => slide.stack.length)).toEqual([2, 1]);
    expect(template.slides[0].stack[1].source).toContain('<!-- notes: vertical note -->');
    expect(positions(authored)).toEqual([
      { horizontal: 0, vertical: 0 },
      { horizontal: 0, vertical: 1 },
      { horizontal: 1, vertical: 0 },
    ]);
  });

  it('keeps exact runtime horizontal and vertical separator lines inside their authored surface', () => {
    const deck = resolved(
      `# First

{{value}}

--

## Vertical

---

# Last`,
      {
        value: 'before\n---\nmiddle\n--\nafter',
      }
    );

    expect(deck.slides.map((slide) => slide.stack.length)).toEqual([2, 1]);
    expect(deck.slides[0].stack[0].content).toContain('before\n---\nmiddle\n--\nafter');
    expect(flattenSlides(deck).map(({ position }) => position)).toEqual([
      { horizontal: 0, vertical: 0 },
      { horizontal: 0, vertical: 1 },
      { horizontal: 1, vertical: 0 },
    ]);
  });

  it('retains authored coordinates when resolution is empty, refused, malformed, or note-free', () => {
    const deck = resolved(
      `{{empty}}

---

{{refused}}

---

{{malformed}}

---

{{noteBlock}}`,
      {
        empty: '',
        refused: 'Rendered content is unavailable.',
        malformed: '<div><strong>unterminated',
        noteBlock: '',
      }
    );

    expect(deck.slides).toHaveLength(4);
    expect(deck.slides.map((slide) => slide.stack[0].content)).toEqual([
      '',
      'Rendered content is unavailable.',
      '<div><strong>unterminated',
      '',
    ]);
    expect(deck.slides.every((slide) => slide.stack[0].note === undefined)).toBe(true);
  });

  it('resolves frontmatter values independently without creating keys or delimiters', () => {
    const deck = resolved(
      `---
theme: {{theme}}
transition: {{transition}}
---
# Surface`,
      {
        theme: 'night\ninjected: yes\n---',
        transition: 'zoom\n--',
      }
    );

    expect(Object.keys(deck.head)).toEqual(['theme', 'transition']);
    expect(deck.head.theme).toBe('night\ninjected: yes\n---');
    expect(deck.head.transition).toBe('zoom\n--');
    expect(deck.slides).toHaveLength(1);
  });

  it('resolves and extracts notes only within their original authored surface', () => {
    const deck = resolved(
      `# First

{{firstNote}}

---

# Second

<!-- notes: {{secondNote}} -->`,
      {
        firstNote: '<!-- notes: Resolved first\n---\n-- -->',
        secondNote: 'Resolved second with **markup**',
      }
    );

    expect(deck.slides).toHaveLength(2);
    expect(deck.slides[0].stack[0]).toEqual({
      content: '# First',
      note: 'Resolved first\n---\n--',
    });
    expect(deck.slides[1].stack[0]).toEqual({
      content: '# Second',
      note: 'Resolved second with **markup**',
    });
  });

  it('keeps fragments and media markup as content-only runtime material', () => {
    const deck = resolved(
      `# Surface

{{runtime}}`,
      {
        runtime:
          '<span class="fragment">Later</span>\n\n![Image](asset:diagram)\n\n<video src="asset:clip"></video>',
      }
    );

    expect(flattenSlides(deck)).toHaveLength(1);
    expect(deck.slides[0].stack[0].content).toContain('class="fragment"');
    expect(deck.slides[0].stack[0].content).toContain('asset:diagram');
    expect(deck.slides[0].stack[0].content).toContain('asset:clip');
  });

  it('keeps coordinate count and order stable across oversized and boundary runtime values', () => {
    const huge = `${'界'.repeat(80_000)}\n---\n${'x'.repeat(80_000)}\n--\nend`;
    const deck = resolved(
      `# First {{huge}}

--

# Middle {{boundary}}

---

# Last`,
      {
        huge,
        boundary: '-'.repeat(3),
      }
    );

    expect(flattenSlides(deck).map(({ position }) => position)).toEqual([
      { horizontal: 0, vertical: 0 },
      { horizontal: 0, vertical: 1 },
      { horizontal: 1, vertical: 0 },
    ]);
    expect(deck.slides[0].stack[0].content).toContain(huge);
    expect(deck.slides[0].stack[1].content).toContain('---');
  });
});

describe('whole-document conditional resolution over fixed authored topology', () => {
  for (const engine of ['legacy', 'remark'] as const) {
    describe(engine, () => {
      it.each([
        ['horizontal', '\n\n---\n\n'],
        ['vertical', '\n\n--\n\n'],
      ])('keeps a false conditional closed across a %s separator', (_kind, separator) => {
        const authored = `# First\n\n{% if show %}\nGUARDED FIRST${separator}# Later\n\nGUARDED LATER\n\n<!-- notes: GUARDED NOTE -->\n\n{% endif %}\n\n---\n\n# Tail`;
        const deck = conditionallyResolved(engine, authored, { show: false });
        const flat = flattenSlides(deck);

        expect(flat).toHaveLength(3);
        expect(flat.map(({ position }) => position)).toEqual(
          separator.includes('\n--\n')
            ? [
                { horizontal: 0, vertical: 0 },
                { horizontal: 0, vertical: 1 },
                { horizontal: 1, vertical: 0 },
              ]
            : [
                { horizontal: 0, vertical: 0 },
                { horizontal: 1, vertical: 0 },
                { horizontal: 2, vertical: 0 },
              ]
        );
        expect(flat.map(({ subSlide }) => subSlide.content).join('\n')).not.toContain('GUARDED');
        expect(flat.every(({ subSlide }) => subSlide.note === undefined)).toBe(true);
        expect(flat.at(-1)?.subSlide.content).toContain('Tail');
      });

      it.each([
        ['horizontal', '\n\n---\n\n'],
        ['vertical', '\n\n--\n\n'],
      ])('keeps a true conditional open across a %s separator', (_kind, separator) => {
        const authored = `# First\n\n{% if show %}\nVISIBLE FIRST${separator}# Later\n\nVISIBLE LATER\n\n<!-- notes: VISIBLE NOTE -->\n\n{% endif %}\n\n---\n\n# Tail`;
        const deck = conditionallyResolved(engine, authored, { show: true });
        const flat = flattenSlides(deck);

        expect(flat).toHaveLength(3);
        expect(flat[0]?.subSlide.content).toContain('VISIBLE FIRST');
        expect(flat[1]?.subSlide.content).toContain('VISIBLE LATER');
        expect(flat[1]?.subSlide.note).toBe('VISIBLE NOTE');
        expect(flat.at(-1)?.subSlide.content).toContain('Tail');
      });

      it('retains nested and else branches on the authored surfaces that contain them', () => {
        const authored = `# First\n\n{% if outer %}\nOUTER\n\n---\n\n# Second\n\n{% if inner %}INNER{% else %}INNER ELSE{% endif %}\n\n{% else %}\nOUTER ELSE\n{% endif %}\n\n---\n\n# Tail`;
        const trueDeck = conditionallyResolved(engine, authored, { outer: true, inner: false });
        const falseDeck = conditionallyResolved(engine, authored, { outer: false, inner: true });

        expect(trueDeck.slides[0].stack[0].content).toContain('OUTER');
        expect(trueDeck.slides[1].stack[0].content).toContain('INNER ELSE');
        expect(trueDeck.slides[1].stack[0].content).not.toContain('OUTER ELSE');
        expect(falseDeck.slides[0].stack[0].content).not.toContain('OUTER');
        expect(falseDeck.slides[1].stack[0].content).toContain('OUTER ELSE');
        expect(falseDeck.slides[1].stack[0].content).not.toContain('INNER');
        expect(flattenSlides(falseDeck)).toHaveLength(3);
      });

      it('keeps disjoint valid conditionals independent across authored surfaces', () => {
        const authored = `# First\n\n{% if first %}FIRST{% endif %}\n\n---\n\n# Second\n\n{% unless second %}SECOND{% endunless %}\n\n---\n\n# Tail`;
        const deck = conditionallyResolved(engine, authored, { first: true, second: false });

        expect(flattenSlides(deck).map(({ subSlide }) => subSlide.content)).toEqual([
          '# First\n\nFIRST',
          '# Second\n\nSECOND',
          '# Tail',
        ]);
      });

      it.each([
        ['unclosed block', '# First\n\n{% if show %}\nSECRET\n\n---\n\n# Later'],
        [
          'unsupported expression',
          '# First\n\n{% if show and other %}\nSECRET\n\n---\n\n# Later\n\n{% endif %}',
        ],
        ['empty expression', '# First\n\n{% if %}\nSECRET\n\n---\n\n# Later\n\n{% endif %}'],
        [
          'mismatched closer',
          '# First\n\n{% unless show %}\nSECRET\n\n---\n\n# Later\n\n{% endif %}',
        ],
        [
          'punctuation-glued opener',
          '# First\n\n{% if(show) %}\nSECRET\n\n---\n\n# Later\n\n<!-- notes: GUARDED NOTE -->',
        ],
        [
          'junk-suffixed closer',
          '# First\n\n{% if show %}\nSECRET\n\n---\n\n# Later\n\n<!-- notes: GUARDED NOTE -->\n\n{% endif junk %}',
        ],
        [
          'repeated else',
          '# First\n\n{% if show %}A{% else %}B\n\n---\n\n{% else %}SECRET{% endif %}',
        ],
        ['orphan closer', '# First\n\n{% endif %}\n\n---\n\n# Later'],
      ])('fails closed on an unsupported cross-surface %s', (_kind, authored) => {
        expect(() => conditionallyResolved(engine, authored, { show: false, other: true })).toThrow(
          'Slides surface resolution failed closed.'
        );
      });
    });
  }
});

describe('Slides-only literal runtime values', () => {
  for (const engine of ['legacy', 'remark', 'markdoc'] as const) {
    it(`keeps ${engine} values visible but inert while authored Markdown remains active`, () => {
      const binding = engine === 'markdoc' ? '{% $payload %}' : '{{ payload }}';
      const payload = `[Runtime link](https://runtime.invalid/path)
![Remote image](https://runtime.invalid/image.png)
![Relative image](/runtime.png)
# Runtime heading
- Runtime list
*Runtime emphasis*
<script id="runtime-script">alert(1)</script>
<img src="https://runtime.invalid/beacon.png">
line one
line two`;
      const deck = runtimeResolved(
        engine,
        `# Authored heading

**Authored emphasis**

[Authored link](https://example.com)

${binding}

<!-- notes: ${binding} -->`,
        { payload }
      );
      const document = new DOMParser().parseFromString(renderDeckHtml(deck), 'text/html');
      const surface = document.querySelector('.slides > section');
      const note = surface?.querySelector('aside.notes');

      expect(surface?.querySelectorAll('h1')).toHaveLength(1);
      expect(surface?.querySelector('h1')?.textContent).toBe('Authored heading');
      expect(surface?.querySelectorAll('strong')).toHaveLength(1);
      expect(surface?.querySelectorAll('a')).toHaveLength(1);
      expect(surface?.querySelector('a')?.textContent).toBe('Authored link');
      expect(surface?.querySelectorAll('img, ul, ol, em, script')).toHaveLength(0);
      expect(note?.querySelectorAll('a, img, h1, h2, ul, ol, em, script')).toHaveLength(0);
      for (const visible of [
        '[Runtime link](https://runtime.invalid/path)',
        '![Remote image](https://runtime.invalid/image.png)',
        '![Relative image](/runtime.png)',
        '# Runtime heading',
        '- Runtime list',
        '*Runtime emphasis*',
        '<script id="runtime-script">alert(1)</script>',
        '<img src="https://runtime.invalid/beacon.png">',
        'line one',
        'line two',
      ]) {
        expect(surface?.textContent).toContain(visible);
        expect(note?.textContent).toContain(visible);
      }
      expect(document.querySelectorAll('script')).toHaveLength(2);
    });

    it(`round-trips exact ${engine} whitespace, Unicode, and filtered text without structure`, () => {
      const binding = engine === 'markdoc' ? '{% upper($payload) %}' : '{{ payload | upper }}';
      const payload = `    leading  spaces\tand tabs

[link](https://runtime.invalid) ![image](/runtime.png)
# heading
- list
*em* <script>x</script>
é 😀 trailing   `;
      const expected = payload.toUpperCase();
      const deck = runtimeResolved(engine, `${binding}\n\n<!-- notes: ${binding} -->`, { payload });
      const document = new DOMParser().parseFromString(renderDeckHtml(deck), 'text/html');
      const surface = document.querySelector('.slides > section');
      const body = surface?.querySelector(':scope > p');
      const note = surface?.querySelector('aside.notes > p');

      expect(body?.textContent).toBe(expected);
      expect(note?.textContent).toBe(expected);
      expect(
        surface?.querySelectorAll('pre, code, a, img, h1, h2, ul, ol, em, script')
      ).toHaveLength(0);
    });
  }
});

describe('LF and CRLF structural parity', () => {
  it('keeps leading-blank frontmatter, coordinates, content, and output identical', () => {
    const lines = [
      '---',
      'theme: night',
      'transition: fade',
      '---',
      '# First',
      '',
      'First line',
      'Second line',
      '',
      '<!-- notes: Note first',
      'Note second -->',
      '',
      '--',
      '',
      '## Second',
      '',
      '---',
      '',
      '# Final',
    ];
    const lf = lines.join('\n');
    const crlfWithLeadingBlankAndFinalNewline = `\r\n\r\n${lines.join('\r\n')}\r\n`;
    const mixedWithLeadingBlank = `\n\r\n${lines
      .map((line, index) => `${line}${index === lines.length - 1 ? '' : index % 2 ? '\r\n' : '\n'}`)
      .join('')}`;
    const canonical = parseDeck(lf);

    for (const source of [crlfWithLeadingBlankAndFinalNewline, mixedWithLeadingBlank]) {
      const deck = parseDeck(source);
      expect(deck.head).toEqual({ theme: 'night', transition: 'fade' });
      expect(deck.head).toEqual(canonical.head);
      expect(flattenSlides(deck).map(({ position }) => position)).toEqual(
        flattenSlides(canonical).map(({ position }) => position)
      );
      expect(flattenSlides(deck).map(({ subSlide }) => subSlide)).toEqual(
        flattenSlides(canonical).map(({ subSlide }) => subSlide)
      );
      expect(renderDeckHtml(deck)).toBe(renderDeckHtml(canonical));
    }
  });
});
