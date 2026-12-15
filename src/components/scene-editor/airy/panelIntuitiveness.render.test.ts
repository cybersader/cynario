/**
 * PANEL-INTUITIVENESS render tests — progressive disclosure, plain language
 * first (owner principle):
 *   • the builder's kind cards carry a PLAIN gloss of what the author gets;
 *     the engine-true snippet rides the card's hover `title` only — raw
 *     `{{ }}` / `{% %}` never bakes into the visible card,
 *   • the "otherwise" toggle reads in plain words and binds the picked
 *     variable's name once one is chosen,
 *   • the toolbar's callout menu rows render AS the callout's styled look
 *     (tinted box + left bar) with the `{% callout %}` source on hover only,
 *   • the toolbar's logic-block preset cards gloss in plain words too.
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import type { ScenarioVariable } from '@/types/scenario';
import { updateSetting } from '@/stores/settingsStore';
import InlineLogicBlockBuilder from './InlineLogicBlockBuilder.svelte';
import MarkupToolbar from './MarkupToolbar.svelte';
import { capabilitiesFor, CALLOUT_TYPES } from './markupCapabilities';

const VARIABLES: ScenarioVariable[] = [
  { id: 'danger', label: 'Danger', type: 'boolean', initial: false },
  { id: 'score', label: 'Score', type: 'number', initial: 0 },
];

let cleanup: (() => void) | null = null;

function mountComp(Comp: unknown, props: Record<string, unknown>): HTMLElement {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const comp = mount(Comp as never, { target, props });
  cleanup = () => {
    unmount(comp);
    target.remove();
  };
  return target;
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
});

function mountBuilder(props: Record<string, unknown> = {}): HTMLElement {
  return mountComp(InlineLogicBlockBuilder, {
    kind: 'value',
    selectableKind: true,
    variables: VARIABLES,
    computed: [],
    caps: capabilitiesFor('markdoc'),
    oninsert: () => {},
    oncancel: () => {},
    ...props,
  });
}

const RAW_TOKENS = /\{\{|\{%|%\}|\}\}/;

describe('kind cards — plain gloss visible, engine snippet hover-only', () => {
  it('cards show plain language; the engine-true code lives in the title (markdoc)', () => {
    const target = mountBuilder();
    flushSync();
    const cards = [
      ...target.querySelectorAll<HTMLButtonElement>(
        '[role="group"][aria-label="Logic block kind"] button'
      ),
    ];
    // SUPERSEDED (was `toBe(2)` — "markdoc has no filters → no format card"):
    // markdoc gained filters in its own CALL form, so the format card is offered
    // on all three engines. What matters here is unchanged: the card's face is
    // plain language and the engine-TRUE syntax lives in the title.
    expect(cards.length).toBe(3);

    for (const card of cards) {
      expect(card.textContent ?? '').not.toMatch(RAW_TOKENS); // no baked syntax
      expect(card.getAttribute('title')).toMatch(RAW_TOKENS); // the reveal
    }
    const value = cards.find((c) => (c.textContent ?? '').includes('Show a value'))!;
    expect(value.textContent).toContain('Put a live number or text in the scene');
    expect(value.getAttribute('title')).toBe('{% $score %}');
    const when = cards.find((c) => (c.textContent ?? '').includes('Show text when'))!;
    expect(when.textContent).toContain('Show this text only when something is on');
    // The markdoc card must NOT reveal the legacy pipe — markdoc renders it as
    // literal text, so showing it would teach syntax the engine ignores.
    const format = cards.find((c) => (c.textContent ?? '').includes('Format a value'))!;
    expect(format.getAttribute('title')).toBe('{% round($score) %}');
  });

  it('legacy shows the format card with ITS syntax, glossed plainly, code on hover', () => {
    const target = mountBuilder({ caps: capabilitiesFor('legacy') });
    flushSync();
    const cards = [
      ...target.querySelectorAll<HTMLButtonElement>(
        '[role="group"][aria-label="Logic block kind"] button'
      ),
    ];
    expect(cards.length).toBe(3);
    const format = cards.find((c) => (c.textContent ?? '').includes('Format a value'))!;
    expect(format.textContent).toContain('Show a value rounded, uppercased…');
    expect(format.textContent).not.toMatch(RAW_TOKENS);
    expect(format.getAttribute('title')).toBe('{{ score | round }}');
  });
});

describe('the "otherwise" toggle — plain wording, binds the picked name', () => {
  function pickDanger(target: HTMLElement) {
    target.querySelector<HTMLButtonElement>('button[aria-label="Variable or computed"]')!.click();
    flushSync();
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) =>
      (o.textContent ?? '').includes('danger')
    )!;
    option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    flushSync();
  }

  it('reads generically before a pick, then names the picked variable', () => {
    const target = mountBuilder({
      kind: 'when',
      selectableKind: false,
      caps: capabilitiesFor('legacy'),
    });
    flushSync();
    expect(target.textContent).toContain('Also show different text when it’s off');

    pickDanger(target);
    expect(target.textContent).toContain('Also show different text when “Danger” is off');
    // the existing plain summary line stays
    expect(target.textContent).toContain('Shows this text only when “Danger” is on.');
  });
});

describe('MarkupToolbar — WYSIWYG callout rows + glossed preset cards', () => {
  beforeEach(() => updateSetting('markupParser', 'markdoc'));
  afterEach(() => updateSetting('markupParser', 'legacy'));

  function mountToolbar(): { target: HTMLElement; inserted: string[] } {
    const inserted: string[] = [];
    const target = mountComp(MarkupToolbar, {
      node: undefined,
      oninsert: (s: string) => inserted.push(s),
    });
    flushSync();
    return { target, inserted };
  }

  /** Open the consolidated Insert-block menu (callout/card/logic now live here). */
  function openInsert(target: HTMLElement) {
    [...target.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => (b.textContent ?? '').includes('Insert block'))!
      .click();
    flushSync();
  }

  it('each callout row IS its styled look (tinted + left bar) with the code on hover', () => {
    const { target, inserted } = mountToolbar();
    openInsert(target);

    // CALLOUT_TYPES stays the single data source — one styled row per type
    // (the menu is PORTALED to document.body, so query the document)
    const rows = CALLOUT_TYPES.map(
      (type) =>
        [...document.querySelectorAll<HTMLButtonElement>('button')].find(
          (b) => (b.textContent ?? '').trim() === type
        )!
    );
    expect(rows.every(Boolean)).toBe(true);

    for (const row of rows) {
      expect(row.textContent ?? '').not.toMatch(RAW_TOKENS); // name, not code
      expect(row.getAttribute('title')).toContain('{% callout type='); // the reveal
      expect(row.className).toContain('border-l-'); // the left-bar look
    }
    // tones mirror the rendered callout mapping
    expect(rows[0].className).toContain('bg-info/10'); // note
    expect(rows[1].className).toContain('bg-warning/10'); // warning
    expect(rows[2].className).toContain('bg-success/10'); // success
    expect(rows[3].className).toContain('bg-failure/10'); // error

    // rows still insert the engine-true snippet
    rows[0].click();
    flushSync();
    expect(inserted[0]).toContain('{% callout type="note" %}');
  });

  it('the Card row (second static construct) inserts the {% card %} snippet', () => {
    const { target, inserted } = mountToolbar();
    openInsert(target);

    // the card row lives in the consolidated Insert-block popover (Everywhere group)
    const cardRow = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      (b.getAttribute('title') ?? '').startsWith('{% card')
    )!;
    expect(cardRow).toBeTruthy();
    expect(cardRow.textContent).toContain('Card'); // plain label
    expect(cardRow.textContent ?? '').not.toMatch(RAW_TOKENS); // not code

    cardRow.click();
    flushSync();
    expect(inserted[0]).toBe('{% card tone="plain" %}\n$|\n{% /card %}');
  });

  it('logic-block preset rows gloss plainly; engine code rides the hover title', () => {
    const { target } = mountToolbar();
    openInsert(target);

    // the preset menu is PORTALED to document.body — query the document
    const valueCard = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      (b.textContent ?? '').includes('Show a value')
    )!;
    expect(valueCard.textContent).toContain('shows a live value; does read memory');
    expect(valueCard.textContent).not.toMatch(RAW_TOKENS);
    expect(valueCard.getAttribute('title')).toBe('{% $score %}'); // markdoc binding
  });
});
