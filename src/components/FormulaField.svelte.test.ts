/**
 * FormulaField discoverability tests — the Notion/Airtable formula-field
 * pattern:
 *   • focusing an EMPTY field opens the portaled panel in a BROWSE state —
 *     grouped Variables (type badges + muted initial values) / ∑ Computed /
 *     Functions (name + signature) / Operators — the panel IS the teaching,
 *   • an empty focused field is NOT flagged invalid (browse must not fight
 *     the fail-closed validation styling),
 *   • the quiet trailing ƒ affordance toggles the panel (mouse + touch),
 *   • typing narrows to the filtered list seamlessly,
 *   • picking a variable inserts it (and emits the AST); picking a function
 *     inserts `fn(` with the caret inside,
 *   • Escape still closes; the portal machinery stays intact.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync, tick } from 'svelte';
import type { LogicNode } from '@/lib/logic/types';
import type { ScenarioVariable, ComputedValue } from '@/types/scenario';
import FormulaField from './FormulaField.svelte';

const variables: ScenarioVariable[] = [
  { id: 'score', label: 'Score', type: 'number', initial: 0 },
  { id: 'hp', label: 'HP', type: 'number', initial: 10 },
];
const computed: ComputedValue[] = [
  { id: 'dangerHigh', label: 'Danger high', type: 'boolean', expr: { '>': [{ var: 'score' }, 10] } },
];

let cleanup: (() => void) | null = null;

function mountField(over: Record<string, unknown> = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const emitted: (LogicNode | undefined)[] = [];
  // Reactive props (runes — this is a .svelte.test.ts module) so the harness
  // behaves like a real host: onchange echoes the emitted AST back into
  // `value`, keeping the field's value-sync effect from resetting the text.
  const props = $state({
    value: undefined as LogicNode | undefined,
    variables,
    computed,
    onchange: (n: LogicNode | undefined) => {
      emitted.push(n);
      props.value = n;
    },
    ...over,
  });
  const comp = mount(FormulaField as never, { target: host, props });
  flushSync();
  cleanup = () => {
    unmount(comp);
    host.remove();
  };
  const input = host.querySelector<HTMLInputElement>('input')!;
  return { host, input, emitted };
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
});

/** The suggestion list is PORTALED to document.body — locate it there. */
const panel = () => document.querySelector<HTMLElement>('body > [role="listbox"]');

const optionWith = (label: string): HTMLButtonElement | null =>
  [...(panel()?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [])].find((o) =>
    (o.textContent ?? '').includes(label)
  ) ?? null;

const md = (el: Element) =>
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));

describe('FormulaField — browse state on empty focus', () => {
  it('focusing an empty field opens the grouped browse panel (variables w/ badges + fn signatures)', () => {
    const { input } = mountField();
    expect(panel()).toBeNull(); // closed until focus
    input.focus();
    flushSync();

    const p = panel();
    expect(p).toBeTruthy();
    const text = p!.textContent ?? '';

    // group headers — Variables / Computed / Functions / Operators (ops last)
    expect(text).toContain('Variables');
    expect(text).toContain('Computed');
    expect(text).toContain('Functions');
    expect(text).toContain('Operators');
    expect(text.indexOf('Operators')).toBeGreaterThan(text.indexOf('Functions'));

    // a known variable row: LogicPicker vocabulary — type badge + "= initial"
    const score = optionWith('score')!;
    expect(score).toBeTruthy();
    expect(score.textContent).toContain('number'); // type badge
    expect(score.textContent).toContain('= 0'); // muted initial value

    // the computed row carries the ∑ marker + its type badge
    const comp = optionWith('dangerHigh')!;
    expect(comp).toBeTruthy();
    expect(comp.textContent).toContain('∑');
    expect(comp.textContent).toContain('on/off');

    // a function row composes name + signature
    const round = optionWith('round')!;
    expect(round).toBeTruthy();
    expect((round.textContent ?? '').replace(/\s+/g, '')).toContain('round(number,places?)');

    // browse must not fight validation: an empty field is NOT an error
    expect(input.getAttribute('aria-invalid')).toBe('false');
    expect(document.body.textContent).not.toContain('invalid');
  });

  it('Escape closes the browse panel', () => {
    const { input } = mountField();
    input.focus();
    flushSync();
    expect(panel()).toBeTruthy();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    flushSync();
    expect(panel()).toBeNull();
  });
});

describe('FormulaField — the trailing ƒ affordance', () => {
  it('carries an aria-label + title only (no prose) and toggles the panel open/closed', () => {
    const { host } = mountField();
    const fx = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Insert a variable or function"]'
    )!;
    expect(fx).toBeTruthy();
    expect(fx.textContent).toBe('ƒ');
    expect(fx.getAttribute('title')).toBe('Insert a variable or function');

    fx.click();
    flushSync();
    expect(panel()).toBeTruthy();
    expect(fx.getAttribute('aria-expanded')).toBe('true');

    fx.click();
    flushSync();
    expect(panel()).toBeNull();
    expect(fx.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('FormulaField — typing narrows seamlessly', () => {
  it('a typed token filters the list (functions match, unrelated vars + operators drop)', () => {
    const { input } = mountField();
    input.focus();
    flushSync();

    input.value = 'ro';
    input.setSelectionRange(2, 2);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();

    const p = panel()!;
    expect(p).toBeTruthy();
    expect(optionWith('round')).toBeTruthy();
    expect(optionWith('score')).toBeNull();
    expect(p.textContent).not.toContain('Operators'); // ops only on an empty token
  });
});

describe('FormulaField — picking inserts (existing mechanics intact)', () => {
  it('picking a variable from the empty-focus browse inserts it and emits the AST', async () => {
    const { input, emitted } = mountField();
    input.focus();
    flushSync();

    md(optionWith('score')!);
    await tick();
    flushSync();

    expect(input.value).toBe('score');
    expect(emitted.at(-1)).toEqual({ var: 'score' });
    expect(input.getAttribute('aria-invalid')).toBe('false');
  });

  it('picking a function inserts `fn(` with the caret inside — and fails closed until complete', async () => {
    const { input, emitted } = mountField();
    input.focus();
    flushSync();

    md(optionWith('round')!);
    await tick();
    flushSync();

    expect(input.value).toBe('round(');
    expect(input.selectionStart).toBe('round('.length); // caret inside the call
    expect(emitted).toEqual([]); // incomplete formula → nothing emitted (fail closed)
  });
});
