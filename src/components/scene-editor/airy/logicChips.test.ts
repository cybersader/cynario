/**
 * R2 — inline logic-block chips: the CM6 decoration extension + the pure
 * chip-click edit round-trip (classify / pair-scan / prefill / plan).
 *
 * Contract under test (design: 3-editor-synthesis + dd-2026-06-28 outcome):
 *   • decorations NEVER mutate the doc — byte-identical through typing, undo,
 *     external whole-doc replacement, and the on/off Compartment flip;
 *   • reveal-raw-on-cursor (touching-inclusive) + re-chip on leave;
 *   • engine-aware chips: legacy/remark vs Markdoc forms, each honest to what
 *     the ACTIVE engine actually renders;
 *   • chip click re-derives the token span at click time and hands it up;
 *   • save-time planning verifies the token against the live doc (stale =
 *     abort with NO change) and never deletes inner content.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { EditorState, Compartment, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { history, undo } from '@codemirror/commands';
import { capabilitiesFor } from './markupCapabilities';
import {
  classifyToken,
  scanTokens,
  scanChoiceMarkers,
  findCondPair,
  chipEditFor,
  planLogicBlockEdit,
  logicChips,
  type ChipClick,
  type ChoiceClick,
  type ChoiceResolution,
  type LogicBlockSave,
} from './logicChips';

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
    state: EditorState.create({ doc, extensions: [history(), compartment.of(ext)] }),
  });
  cleanup = () => {
    view.destroy();
    host.remove();
  };
  return view;
}

const chipEls = (view: EditorView) => [...view.dom.querySelectorAll<HTMLElement>('.cy-chip')];
const chipFaces = (view: EditorView) => chipEls(view).map((el) => el.textContent);
const at = (view: EditorView, pos: number) => view.dispatch({ selection: { anchor: pos } });

const mkClick = (doc: string, token: string): ChipClick => {
  const from = doc.indexOf(token);
  if (from < 0) throw new Error(`token not in doc: ${token}`);
  return { from, to: from + token.length, token };
};

/** Apply planned changes to a string (descending so offsets stay valid). */
function applied(doc: string, changes: { from: number; to: number; insert: string }[]): string {
  let out = doc;
  for (const c of [...changes].sort((a, b) => b.from - a.from)) {
    out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  }
  return out;
}

const legacy = capabilitiesFor('legacy');
const markdoc = capabilitiesFor('markdoc');

// ── classifyToken — engine-aware, mirrors what each engine renders ───────────

describe('classifyToken — legacy/remark forms', () => {
  it('bindings chip with filters preserved on the face (B2)', () => {
    expect(classifyToken('{{ score }}', 'legacy')).toMatchObject({ kind: 'value', label: 'score' });
    expect(classifyToken('{{ max | round }}', 'remark')).toMatchObject({
      kind: 'value',
      label: 'max | round',
    });
  });

  it('if/unless open, elsif/else mid, endif/endunless close — per-tag chips', () => {
    expect(classifyToken('{% if danger %}', 'legacy')).toMatchObject({
      kind: 'cond',
      label: 'if danger',
      opens: true,
    });
    expect(classifyToken('{% unless alarm %}', 'legacy')).toMatchObject({
      kind: 'cond',
      label: 'unless alarm',
      opens: true,
    });
    expect(classifyToken('{% elsif fallback %}', 'legacy')).toMatchObject({
      kind: 'cond',
      label: 'elsif fallback',
    });
    expect(classifyToken('{% else %}', 'legacy')).toMatchObject({ kind: 'cond', label: 'else' });
    expect(classifyToken('{% endif %}', 'legacy')).toMatchObject({ kind: 'condEnd', label: '/if' });
    expect(classifyToken('{% endunless %}', 'legacy')).toMatchObject({
      kind: 'condEnd',
      label: '/unless',
    });
  });

  it('Markdoc-only forms stay RAW under legacy (they render as dropped tags)', () => {
    expect(classifyToken('{% $hp %}', 'legacy')).toBeNull();
    expect(classifyToken('{% /if %}', 'legacy')).toBeNull();
  });

  it('unknown tags stay raw', () => {
    expect(classifyToken('{% callout type="note" %}', 'legacy')).toBeNull();
    expect(classifyToken('{% set x = 1 %}', 'legacy')).toBeNull();
  });
});

describe('classifyToken — Markdoc forms', () => {
  it('{% $var %} binding + $-sigil conditional + {% /if %} closer', () => {
    expect(classifyToken('{% $hp %}', 'markdoc')).toMatchObject({ kind: 'value', label: 'hp' });
    expect(classifyToken('{% if $danger %}', 'markdoc')).toMatchObject({
      kind: 'cond',
      label: 'if danger', // sigil stripped on the face, like the mockup
      opens: true,
    });
    expect(classifyToken('{% else /%}', 'markdoc')).toMatchObject({ kind: 'cond', label: 'else' });
    expect(classifyToken('{% /if %}', 'markdoc')).toMatchObject({ kind: 'condEnd', label: '/if' });
  });

  it('a FILTER call chips as a value (markdoc renders it — so the editor shows it)', () => {
    // markdoc's form of `{{ score | round }}`. This function's honesty rule is
    // "a form the active engine renders as literal text is NOT chipped" — the
    // call form renders now, so it chips now. The face is the author's own text
    // with the `$` sigil stripped, like the plain `{% $hp %}` value chip above.
    expect(classifyToken('{% round($score) %}', 'markdoc')).toMatchObject({
      kind: 'value',
      label: 'round(score)',
    });
    // A name outside the closed FILTER_NAMES list is not a filter → stays raw
    // (markdoc renders it as visible literal text, and raw is that honestly).
    expect(classifyToken('{% shout($score) %}', 'markdoc')).toBeNull();
    // …and the pipe form is not markdoc grammar, so it stays raw there.
    expect(classifyToken('{{ score | round }}', 'markdoc')).toBeNull();
  });

  it('the legacy `{% endif %}` closer ALSO chips under Markdoc (structure over dialect)', () => {
    // The editor chip shows the author's conditional STRUCTURE — chipping the
    // native `/if` but leaving the legacy `endif` raw reads as broken.
    expect(classifyToken('{% endif %}', 'markdoc')).toMatchObject({
      kind: 'condEnd',
      label: '/if',
    });
    expect(classifyToken('{% endunless %}', 'markdoc')).toMatchObject({
      kind: 'condEnd',
      label: '/if',
    });
  });

  it('legacy binding forms stay RAW under Markdoc ({{ }} is literal text there)', () => {
    expect(classifyToken('{{ score }}', 'markdoc')).toBeNull();
    expect(classifyToken('{% unless x %}', 'markdoc')).toBeNull();
  });

  it('structural tags stay raw', () => {
    expect(classifyToken('{% callout type="note" %}', 'markdoc')).toBeNull();
    expect(classifyToken('{% /callout %}', 'markdoc')).toBeNull();
  });
});

// ── the extension — chips render, doc untouched, engine-aware ────────────────

describe('logicChips extension — tokens become chips, doc byte-identical', () => {
  it('legacy: value/filter/if/else/end chips render; the doc never changes', () => {
    const doc =
      'Score {{ score }} of {{ max | round }}. {% if danger %}hot{% else %}calm{% endif %}';
    const view = makeView(doc, logicChips({ engine: 'legacy' }));
    expect(chipFaces(view)).toEqual(['score', 'max | round', 'if danger', 'else', '↩']);
    expect(view.dom.querySelectorAll('.cy-chip-condEnd').length).toBe(1);
    expect(view.state.doc.toString()).toBe(doc);
  });

  it('markdoc: {% $var %} + $-sigil if + {% /if %} chip; {{ }} stays raw', () => {
    const doc = 'HP {% $hp %} and {{ literal }} — {% if $danger %}run{% /if %}';
    const view = makeView(doc, logicChips({ engine: 'markdoc' }));
    expect(chipFaces(view)).toEqual(['hp', 'if danger', '↩']);
    expect(view.state.doc.toString()).toBe(doc);
  });

  it('nested conditionals are flat per-tag sibling chips; end-chips name their opener', () => {
    const doc = 'x {% if a %}Hello {{ v }} {% if b %}deep{% endif %}{% endif %}';
    const view = makeView(doc, logicChips({ engine: 'legacy' }));
    const els = chipEls(view);
    expect(els.map((e) => e.getAttribute('aria-label'))).toEqual([
      'Logic block: if a',
      'Logic block: v',
      'Logic block: if b',
      'Logic block: /if',
      'Logic block: /if',
    ]);
    // the mockup's `title="closes: …"` pairing — inner closes b, outer closes a
    expect(els[3].title).toBe('closes: if b');
    expect(els[4].title).toBe('closes: if a');
    expect(view.state.doc.toString()).toBe(doc);
  });
});

describe('reveal-raw-on-cursor (Obsidian Live Preview)', () => {
  const doc = 'A {{ score }} B {% if danger %}x{% endif %}';
  const t1 = doc.indexOf('{{');
  const t2 = doc.indexOf('{% if');

  it('cursor inside a token reveals ONLY that token; leaving re-chips it', () => {
    const view = makeView(doc, logicChips({ engine: 'legacy' }));
    expect(chipEls(view)).toHaveLength(3);

    at(view, t1 + 4); // inside {{ score }}
    expect(chipFaces(view)).toEqual(['if danger', '↩']);

    at(view, 0); // leave (position 0 doesn't touch t1 at index 2)
    expect(chipEls(view)).toHaveLength(3);
  });

  it('a selection spanning two tokens reveals both', () => {
    const view = makeView(doc, logicChips({ engine: 'legacy' }));
    view.dispatch({ selection: { anchor: t1 + 2, head: t2 + 4 } });
    expect(chipFaces(view)).toEqual(['↩']); // only {% endif %} stays a chip
  });
});

describe('doc integrity through edit cycles', () => {
  it('typing inside a revealed token edits raw; re-chips with the NEW label; undo restores', () => {
    const d0 = 'Go {% if flag %}on{% endif %}';
    const view = makeView(d0, logicChips({ engine: 'legacy' }));
    const inside = d0.indexOf('flag') + 4;

    at(view, inside);
    view.dispatch({ changes: { from: inside, to: inside, insert: 'X' } });
    expect(view.state.doc.toString()).toBe('Go {% if flagX %}on{% endif %}');

    at(view, 0);
    expect(chipFaces(view)).toEqual(['if flagX', '↩']);

    undo(view);
    expect(view.state.doc.toString()).toBe(d0);
    at(view, 0);
    expect(chipFaces(view)).toEqual(['if flag', '↩']);
  });

  it('typing around chips shifts them without corruption (mirror-string identical)', () => {
    let mirror = 'a {{ x }} b {{ y }} c';
    const view = makeView(mirror, logicChips({ engine: 'legacy' }));
    for (const [pos, ins] of [
      [0, '>>'],
      [mirror.length + 2, '!!'],
    ] as [number, string][]) {
      view.dispatch({ changes: { from: pos, to: pos, insert: ins } });
      mirror = mirror.slice(0, pos) + ins + mirror.slice(pos);
      expect(view.state.doc.toString()).toBe(mirror);
      expect(chipEls(view)).toHaveLength(2);
    }
  });

  it('whole-doc external replacement (the CodeMirrorEditor value $effect path) rebuilds cleanly', () => {
    const view = makeView('old {{ a }}', logicChips({ engine: 'legacy' }));
    const next = 'new {% if b %}text{% endif %} tail';
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } });
    expect(view.state.doc.toString()).toBe(next);
    expect(chipFaces(view)).toEqual(['if b', '↩']);
  });
});

describe('Collapsed ⇄ Full raw — one Compartment flip, doc identical', () => {
  it('off → zero chips + raw text back in the DOM; on → chips return', () => {
    const doc = 'x {{ a }} {% if b %}y{% endif %}';
    const view = makeView(doc, logicChips({ engine: 'legacy' }));
    expect(chipEls(view)).toHaveLength(3);

    view.dispatch({ effects: compartment.reconfigure([]) });
    expect(chipEls(view)).toHaveLength(0);
    expect(view.state.doc.toString()).toBe(doc);

    view.dispatch({ effects: compartment.reconfigure(logicChips({ engine: 'legacy' })) });
    expect(chipEls(view)).toHaveLength(3);
    expect(view.state.doc.toString()).toBe(doc);
  });
});

describe('chip click — span re-derived at click time, cursor untouched', () => {
  it('mousedown on a chip reports { from, to, token }; the doc is unchanged', () => {
    const doc = 'Score {{ score }} — {% if danger %}x{% endif %}';
    const onChipClick = vi.fn();
    const view = makeView(doc, logicChips({ engine: 'legacy', onChipClick }));

    chipEls(view)[1].dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    );
    // `intent` is the Lab gesture axis (2026-08-19) resolved in the widget;
    // with no gesture threaded it is the classic reading, so this stays an
    // exact match rather than being loosened to objectContaining.
    expect(onChipClick).toHaveBeenCalledWith({
      from: doc.indexOf('{% if'),
      to: doc.indexOf('{% if') + '{% if danger %}'.length,
      token: '{% if danger %}',
      intent: 'builder',
    });
    expect(view.state.doc.toString()).toBe(doc);
    // reveal did NOT trigger — the click never parked the cursor in the token
    expect(chipEls(view)).toHaveLength(3);
  });

  it('a click AFTER an upstream edit reports the shifted span (no stale positions)', () => {
    const doc = 'A {{ score }}';
    const onChipClick = vi.fn();
    const view = makeView(doc, logicChips({ engine: 'legacy', onChipClick }));
    view.dispatch({ changes: { from: 0, to: 0, insert: '>>>> ' } }); // shift by 5

    chipEls(view)[0].dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    );
    expect(onChipClick).toHaveBeenCalledWith({
      from: 7,
      to: 18,
      token: '{{ score }}',
      intent: 'builder',
    });
  });
});

// ── pair scan ────────────────────────────────────────────────────────────────

describe('findCondPair — forward scan, depth-counted', () => {
  const open = (doc: string) => doc.indexOf('%}') + 2; // end of the FIRST tag

  it('flat if/else/endif', () => {
    const doc = '{% if a %}x{% else %}y{% endif %}';
    const pair = findCondPair(doc, open(doc));
    expect(pair.close?.text).toBe('{% endif %}');
    expect(pair.elseTag?.text).toBe('{% else %}');
    expect(pair.hasElsif).toBe(false);
  });

  it('nested ifs do not steal the closer or the else', () => {
    const doc = '{% if a %}{% if b %}x{% else %}y{% endif %}z{% endif %}';
    const pair = findCondPair(doc, open(doc));
    expect(pair.close?.from).toBe(doc.lastIndexOf('{% endif %}'));
    expect(pair.elseTag).toBeUndefined(); // the else belongs to the INNER if
  });

  it('elsif at the same depth is flagged; Markdoc /if closes; unclosed = no close', () => {
    expect(findCondPair('{% if a %}x{% elsif b %}y{% endif %}', 10).hasElsif).toBe(true);
    expect(findCondPair('{% if $a %}x{% /if %}', 11).close?.text).toBe('{% /if %}');
    expect(findCondPair('{% if a %}x', 10).close).toBeUndefined();
  });
});

// ── chip-click → builder prefill ─────────────────────────────────────────────

describe('chipEditFor — parseable tokens prefill the builder', () => {
  it('{{ name }} → value; {{ name | f }} → format (known single filter only)', () => {
    const doc = 'a {{ score }} b {{ max | round }}';
    expect(chipEditFor(doc, mkClick(doc, '{{ score }}'), 'legacy')).toMatchObject({
      kind: 'value',
      varId: 'score',
      filter: '',
    });
    expect(chipEditFor(doc, mkClick(doc, '{{ max | round }}'), 'legacy')).toMatchObject({
      kind: 'format',
      varId: 'max',
      filter: 'round',
    });
  });

  it('when → var + withElse from the PAIR (never from one token)', () => {
    const withElse = '{% if danger %}x{% else %}y{% endif %}';
    const noElse = 'p {% if calm %}z{% endif %}';
    expect(chipEditFor(withElse, mkClick(withElse, '{% if danger %}'), 'legacy')).toMatchObject({
      kind: 'when',
      varId: 'danger',
      withElse: true,
    });
    expect(chipEditFor(noElse, mkClick(noElse, '{% if calm %}'), 'legacy')).toMatchObject({
      kind: 'when',
      varId: 'calm',
      withElse: false,
    });
  });

  it('markdoc: {% $x %} → value; {% if $x %} → when (sigil stripped)', () => {
    const doc = '{% $hp %} {% if $danger %}x{% /if %}';
    expect(chipEditFor(doc, mkClick(doc, '{% $hp %}'), 'markdoc')).toMatchObject({
      kind: 'value',
      varId: 'hp',
    });
    expect(chipEditFor(doc, mkClick(doc, '{% if $danger %}'), 'markdoc')).toMatchObject({
      kind: 'when',
      varId: 'danger',
      withElse: false,
    });
  });

  it('markdoc: {% filter($x) %} → format (the round-trip of what the builder emits)', () => {
    const doc = 'x {% round($score) %} y';
    expect(chipEditFor(doc, mkClick(doc, '{% round($score) %}'), 'markdoc')).toMatchObject({
      kind: 'format',
      varId: 'score',
      filter: 'round',
    });
    // …and the SAVE emits markdoc's call form back, never the legacy pipe.
    const e = chipEditFor(doc, mkClick(doc, '{% round($score) %}'), 'markdoc')!;
    const plan = planLogicBlockEdit(
      doc,
      e,
      { kind: 'format', varId: 'score', filter: 'upper' } as LogicBlockSave,
      markdoc
    )!;
    expect(plan[0].insert).toBe('{% upper($score) %}');
  });

  it('tokens the thin builder cannot hold → null (host falls back to reveal-raw)', () => {
    const cases: [string, string][] = [
      ['{{ a | round | upper }}', 'legacy'], // multi-pipe
      ['{{ a | truncate:30 }}', 'legacy'], // filter arg
      ['{{ a | nope }}', 'legacy'], // unknown filter
      ['{% unless alarm %}x{% endunless %}', 'legacy'], // builder emits if only
      ['{% else %}', 'legacy'],
      ['{% endif %}', 'legacy'],
      ['{% if $danger %}x{% /if %}', 'legacy'], // dialect mismatch vs active engine
      ['{% if danger %}x{% /if %}', 'markdoc'], // bare token is no Markdoc var
      ['{% truncate($t, 20) %}', 'markdoc'], // filter ARG — no field for it
      ['{% shout($t) %}', 'markdoc'], // outside the closed FILTER_NAMES list
      ['{{ 1 + 2 }}', 'legacy'], // non-ident path
    ];
    for (const [doc, engine] of cases) {
      const token = doc.startsWith('{')
        ? doc.slice(
            0,
            doc.indexOf('%}') > 0 && doc.startsWith('{%')
              ? doc.indexOf('%}') + 2
              : doc.indexOf('}}') + 2
          )
        : doc;
      expect(chipEditFor(doc, { from: 0, to: token.length, token }, engine as 'legacy')).toBeNull();
    }
  });

  it('an if-pair carrying a same-depth elsif → null (structure the builder cannot hold)', () => {
    const doc = '{% if a %}x{% elsif b %}y{% endif %}';
    expect(chipEditFor(doc, mkClick(doc, '{% if a %}'), 'legacy')).toBeNull();
  });
});

// ── save → the in-place rewrite plan ─────────────────────────────────────────

const editFor = (doc: string, token: string, engine: 'legacy' | 'markdoc' = 'legacy') => {
  const e = chipEditFor(doc, mkClick(doc, token), engine);
  if (!e) throw new Error('expected a parseable edit');
  return e;
};
const save = (over: Partial<LogicBlockSave>): LogicBlockSave => ({
  kind: 'value',
  varId: '',
  filter: '',
  withElse: false,
  ...over,
});

describe('planLogicBlockEdit — verified, content-preserving span rewrites', () => {
  it('value: replaces exactly the token span', () => {
    const doc = 'Score {{ score }} end';
    const plan = planLogicBlockEdit(
      doc,
      editFor(doc, '{{ score }}'),
      save({ varId: 'hp' }),
      legacy
    );
    expect(applied(doc, plan!)).toBe('Score {{ hp }} end');
  });

  it('format: rewrites var + filter; no filter falls back to a plain binding', () => {
    const doc = 'x {{ max | round }} y';
    const e = editFor(doc, '{{ max | round }}');
    expect(
      applied(
        doc,
        planLogicBlockEdit(doc, e, save({ kind: 'format', varId: 'max', filter: 'upper' }), legacy)!
      )
    ).toBe('x {{ max | upper }} y');
    expect(
      applied(doc, planLogicBlockEdit(doc, e, save({ kind: 'format', varId: 'max' }), legacy)!)
    ).toBe('x {{ max }} y');
  });

  it('when: rewrites the OPEN tag only — inner content + closer intact', () => {
    const doc = 'p {% if danger %}RUN {{ speed }}{% endif %} q';
    const plan = planLogicBlockEdit(
      doc,
      editFor(doc, '{% if danger %}'),
      save({ kind: 'when', varId: 'calm' }),
      legacy
    );
    expect(applied(doc, plan!)).toBe('p {% if calm %}RUN {{ speed }}{% endif %} q');
  });

  it('when + else added: the else tag lands just before the closer', () => {
    const doc = '{% if a %}x{% endif %}';
    const plan = planLogicBlockEdit(
      doc,
      editFor(doc, '{% if a %}'),
      save({ kind: 'when', varId: 'a', withElse: true }),
      legacy
    );
    expect(applied(doc, plan!)).toBe('{% if a %}x{% else %}{% endif %}');
  });

  it('when − else removed: a NON-empty branch keeps its prose (tag only removed)', () => {
    const doc = '{% if a %}x{% else %}keep me{% endif %}';
    const plan = planLogicBlockEdit(
      doc,
      editFor(doc, '{% if a %}'),
      save({ kind: 'when', varId: 'a', withElse: false }),
      legacy
    );
    expect(applied(doc, plan!)).toBe('{% if a %}xkeep me{% endif %}');
  });

  it('when − else removed: an EMPTY branch drops the tag and its whitespace', () => {
    const doc = '{% if a %}x{% else %}  \n{% endif %}';
    const plan = planLogicBlockEdit(
      doc,
      editFor(doc, '{% if a %}'),
      save({ kind: 'when', varId: 'a', withElse: false }),
      legacy
    );
    expect(applied(doc, plan!)).toBe('{% if a %}x{% endif %}');
  });

  it('markdoc when: $-sigil open tag rewritten, {% /if %} untouched', () => {
    const doc = '{% if $danger %}x{% /if %}';
    const plan = planLogicBlockEdit(
      doc,
      editFor(doc, '{% if $danger %}', 'markdoc'),
      save({ kind: 'when', varId: 'calm' }),
      markdoc
    );
    expect(applied(doc, plan!)).toBe('{% if $calm %}x{% /if %}');
  });

  it('raw: replaces the clicked token span exactly as written; unchanged raw = no changes', () => {
    const doc = 'a {{ score }} b';
    const e = editFor(doc, '{{ score }}');
    expect(
      applied(doc, planLogicBlockEdit(doc, e, save({ raw: '{{ hp | round }}' }), legacy)!)
    ).toBe('a {{ hp | round }} b');
    expect(planLogicBlockEdit(doc, e, save({ raw: '{{ score }}' }), legacy)).toEqual([]);
  });

  it('STALE token (the doc changed under the builder) → null: abort, never rewrite blind', () => {
    const doc = 'a {{ score }} b';
    const e = editFor(doc, '{{ score }}');
    const shifted = 'XX a {{ score }} b';
    expect(planLogicBlockEdit(shifted, e, save({ varId: 'hp' }), legacy)).toBeNull();
  });

  it('empty varId (nothing picked) → null', () => {
    const doc = 'a {{ score }} b';
    expect(planLogicBlockEdit(doc, editFor(doc, '{{ score }}'), save({}), legacy)).toBeNull();
  });
});

// ── scanTokens sanity (the shared splitter) ──────────────────────────────────

describe('scanTokens', () => {
  it('finds every token with exact spans, in order', () => {
    const doc = 'a {{ x }} b {% if y %}c{% endif %}';
    expect(scanTokens(doc)).toEqual([
      { from: 2, to: 9, text: '{{ x }}' },
      { from: 12, to: 22, text: '{% if y %}' },
      { from: 23, to: 34, text: '{% endif %}' },
    ]);
    expect(scanTokens('no tokens here')).toEqual([]);
  });
});

// ── guarded paths (Design C, 3b): the `[label](choice:id)` marker scan ───────

describe('scanChoiceMarkers — token-local regex walk (NOT a full-doc parse)', () => {
  it('extracts label + id with exact spans, in document order', () => {
    const doc = 'You could [slip out the back](choice:out-back) or [pull it](choice:out_alarm).';
    expect(scanChoiceMarkers(doc)).toEqual([
      {
        from: doc.indexOf('[slip'),
        to: doc.indexOf('back)') + 'back)'.length,
        label: 'slip out the back',
        id: 'out-back',
        text: '[slip out the back](choice:out-back)',
      },
      {
        from: doc.indexOf('[pull'),
        to: doc.indexOf('alarm)') + 'alarm)'.length,
        label: 'pull it',
        id: 'out_alarm',
        text: '[pull it](choice:out_alarm)',
      },
    ]);
  });

  it('ignores ordinary links, wiki-links, and non-choice schemes', () => {
    expect(scanChoiceMarkers('a [normal](https://x.com) b [[Wiki]] c [x](#frag)')).toEqual([]);
    expect(scanChoiceMarkers('no markers here')).toEqual([]);
    expect(scanChoiceMarkers('')).toEqual([]);
  });

  it('rejects ids outside the engine charset/length cap (dangling detection is the chip layer)', () => {
    // a space, and an over-64 id, are not the engine's `choice:ID` grammar
    expect(scanChoiceMarkers('[x](choice:has space)')).toEqual([]);
    expect(scanChoiceMarkers(`[x](choice:${'a'.repeat(65)})`)).toEqual([]);
    // an empty label is allowed (the chip shows a placeholder face)
    expect(scanChoiceMarkers('[](choice:out1)')).toMatchObject([{ label: '', id: 'out1' }]);
  });
});

// ── the choice chip — atomic single chip, live-resolved face, reveal-raw ─────

describe('logicChips extension — `[label](choice:id)` renders as ONE atomic chip', () => {
  const choiceEls = (view: EditorView) => [
    ...view.dom.querySelectorAll<HTMLElement>('.cy-chip-choice'),
  ];
  const wired: ChoiceResolution = { targetTitle: 'Escape', guarded: false };
  const guarded: ChoiceResolution = { targetTitle: 'Lockdown', guarded: true };

  it('a wired choice shows the label + `→ Target`; the doc is byte-identical', () => {
    const doc = 'You could [slip out the back](choice:out-back) now.';
    const view = makeView(doc, logicChips({ engine: 'legacy', resolveChoice: () => wired }));
    const chip = choiceEls(view)[0];
    expect(chip).toBeTruthy();
    expect(chip.querySelector('.cy-choice-label')?.textContent).toBe('slip out the back');
    expect(chip.querySelector('.cy-choice-target')?.textContent).toBe('→ Escape');
    expect(chip.querySelector('.cy-choice-lock')).toBeNull(); // unguarded → no lock
    // exactly one chip for the whole marker (atomic, not opener+closer)
    expect(view.dom.querySelectorAll('.cy-chip').length).toBe(1);
    expect(view.state.doc.toString()).toBe(doc);
  });

  it('a guarded edge adds the lock glyph', () => {
    const doc = 'Try [use your keycard](choice:out-key)';
    const view = makeView(doc, logicChips({ engine: 'legacy', resolveChoice: () => guarded }));
    const chip = choiceEls(view)[0];
    expect(chip.querySelector('.cy-choice-target')?.textContent).toBe('→ Lockdown');
    expect(chip.querySelector('.cy-choice-lock')?.textContent).toBe('⚿');
  });

  it('a dangling id (resolver → null) degrades to an inert broken chip', () => {
    const doc = 'stale [ghost](choice:gone) marker';
    const view = makeView(doc, logicChips({ engine: 'legacy', resolveChoice: () => null }));
    const chip = choiceEls(view)[0];
    expect(chip.className).toContain('cy-chip-choice-broken');
    expect(chip.querySelector('.cy-choice-note')?.textContent).toBe('not wired up');
    expect(chip.querySelector('.cy-choice-target')).toBeNull();
  });

  it('choice chips coexist with logic-block chips, both in document order', () => {
    const doc = 'HP {{ hp }} — you could [flee](choice:out-flee) {% if calm %}safely{% endif %}';
    const view = makeView(doc, logicChips({ engine: 'legacy', resolveChoice: () => wired }));
    expect([...view.dom.querySelectorAll<HTMLElement>('.cy-chip')].map((c) => c.className)).toEqual(
      [
        expect.stringContaining('cy-chip-value'),
        expect.stringContaining('cy-chip-choice'),
        expect.stringContaining('cy-chip-cond'),
        expect.stringContaining('cy-chip-condEnd'),
      ]
    );
    expect(view.state.doc.toString()).toBe(doc);
  });

  it('reveal-raw-on-cursor: the cursor inside the marker shows raw; leaving re-chips', () => {
    const doc = 'go [flee](choice:out-flee) fast';
    const view = makeView(doc, logicChips({ engine: 'legacy', resolveChoice: () => wired }));
    expect(choiceEls(view)).toHaveLength(1);

    at(view, doc.indexOf('flee') + 1); // inside the marker
    expect(choiceEls(view)).toHaveLength(0);

    at(view, 0); // leave
    expect(choiceEls(view)).toHaveLength(1);
  });

  it('chip click re-derives the span and reports { id, label, broken }; doc unchanged', () => {
    const doc = 'A [flee](choice:out-flee) B';
    const onChoiceClick = vi.fn<(_c: ChoiceClick) => void>();
    const view = makeView(
      doc,
      logicChips({ engine: 'legacy', resolveChoice: () => wired, onChoiceClick })
    );
    choiceEls(view)[0].dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    );
    expect(onChoiceClick).toHaveBeenCalledWith({
      from: doc.indexOf('[flee]'),
      to: doc.indexOf('flee)') + 'flee)'.length,
      id: 'out-flee',
      label: 'flee',
      broken: false,
    });
    expect(view.state.doc.toString()).toBe(doc);
    expect(choiceEls(view)).toHaveLength(1); // click never parked the cursor inside
  });

  it('a click after an upstream edit reports the shifted span (no stale positions)', () => {
    const doc = '[flee](choice:out-flee)';
    const onChoiceClick = vi.fn<(_c: ChoiceClick) => void>();
    const view = makeView(
      doc,
      logicChips({ engine: 'legacy', resolveChoice: () => wired, onChoiceClick })
    );
    view.dispatch({ changes: { from: 0, to: 0, insert: '>>>> ' } }); // shift by 5
    choiceEls(view)[0].dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    );
    expect(onChoiceClick).toHaveBeenCalledWith(
      expect.objectContaining({ from: 5, id: 'out-flee', broken: false })
    );
  });
});
