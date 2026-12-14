/**
 * ConditionBuilder render tests — nested groups are the graduated default while
 * the prior flat builder remains available through settings.conditionGroups.
 *
 *   • flag OFF: the FLAT all/any UI remains available — the group box
 *     joiner pill shows, and there is NO "+ Group" footer (flat can't nest),
 *   • flag ON: the recursive group UI renders — the "+ Group" footer appears,
 *     and a nested OR-inside-AND guard draws BOTH joiner pills (recursion),
 *   • a complex nested guard opened with the flag OFF does not crash — flat
 *     can't represent it, so it falls to the raw-JSON hatch losslessly.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import type { LogicNode } from '@/lib/logic/types';
import type { ScenarioVariable } from '@/types/scenario';
import ConditionBuilder from './ConditionBuilder.svelte';
import { resetSettings, updateSetting } from '@/stores/settingsStore';

const variables: ScenarioVariable[] = [
  { id: 'score', label: 'Score', type: 'number', initial: 0 },
  { id: 'a', label: 'Alarm', type: 'boolean', initial: false },
  { id: 'b', label: 'Backup', type: 'boolean', initial: false },
  {
    id: 'severity',
    label: 'Severity',
    type: 'enum',
    enumValues: ['Low', 'Medium', 'High', 'Critical'],
    initial: 'High',
  },
];

// depth-1 (flat-representable) guard
const FLAT: LogicNode = { and: [{ '>': [{ var: 'score' }, 10] }, { '==': [{ var: 'a' }, true] }] };
// nested guard the flat builder cannot represent (OR inside AND)
const NESTED: LogicNode = {
  and: [
    { '>': [{ var: 'score' }, 10] },
    { or: [{ '==': [{ var: 'a' }, true] }, { '==': [{ var: 'b' }, true] }] },
  ],
};

let cleanup: (() => void) | null = null;

function mountBuilder(value: LogicNode | undefined, seedWhenEmpty = false) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const emitted: (LogicNode | undefined)[] = [];
  const props = $state({
    value,
    variables,
    computed: [],
    seedWhenEmpty,
    onchange: (n: LogicNode | undefined) => {
      emitted.push(n);
      props.value = n;
    },
  });
  const comp = mount(ConditionBuilder as never, { target: host, props });
  flushSync();
  // A second pass: the init effect can seed a clause, and that state change
  // needs its own render before the DOM reflects it.
  flushSync();
  cleanup = () => {
    unmount(comp);
    host.remove();
  };
  return { host, emitted };
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  resetSettings();
});

const buttonsText = (host: HTMLElement) =>
  [...host.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim());
const hasGroupButton = (host: HTMLElement) => buttonsText(host).some((t) => t === 'Group');
const joinerPills = (host: HTMLElement) =>
  buttonsText(host).filter((t) => t === 'ALL (AND)' || t === 'ANY (OR)');

describe('ConditionBuilder — flag OFF (flat fallback)', () => {
  it('renders the flat all/any UI with NO "+ Group" footer', () => {
    updateSetting('conditionGroups', false);
    const { host } = mountBuilder(FLAT);
    expect(joinerPills(host)).toContain('ALL (AND)'); // flat group box header
    expect(hasGroupButton(host)).toBe(false); // flat can't nest — no "+ Group"
    expect(buttonsText(host)).toContain('Condition');
    expect(host.querySelector('.cm-editor')).toBeNull(); // representable → not raw
  });

  it('falls to the raw-JSON hatch (no crash, no loss) for a nested guard', () => {
    updateSetting('conditionGroups', false);
    const { host } = mountBuilder(NESTED);
    // raw hatch = the CodeMirror JSON editor (replaced the old textarea)
    expect(host.querySelector('.cm-editor')).not.toBeNull();
    // the whole nested AST is preserved in the raw hatch
    const raw = host.querySelector('.cm-content')?.textContent ?? '';
    expect(raw).toContain('"and"');
    expect(raw).toContain('"or"');
    expect(hasGroupButton(host)).toBe(false);
  });
});

describe('ConditionBuilder — flag ON (graduated nested groups)', () => {
  it('renders the recursive group UI with a "+ Group" footer', () => {
    updateSetting('conditionGroups', true);
    const { host } = mountBuilder(FLAT);
    expect(hasGroupButton(host)).toBe(true);
    expect(host.querySelector('.cm-editor')).toBeNull();
  });

  it('draws BOTH joiner pills for an OR-inside-AND guard (recursion)', () => {
    updateSetting('conditionGroups', true);
    const { host } = mountBuilder(NESTED);
    const pills = joinerPills(host);
    expect(pills).toContain('ALL (AND)'); // root group
    expect(pills).toContain('ANY (OR)'); // nested subgroup
    expect(hasGroupButton(host)).toBe(true);
    expect(host.querySelector('.cm-editor')).toBeNull(); // nested parse succeeds — not raw
  });

  it('starts an empty guard as an empty root group (no crash)', () => {
    updateSetting('conditionGroups', true);
    const { host } = mountBuilder(undefined);
    expect(hasGroupButton(host)).toBe(true);
    expect(joinerPills(host)).toContain('ALL (AND)');
  });
});

describe('ConditionBuilder — `in` membership set editor', () => {
  const IN: LogicNode = { in: [{ var: 'severity' }, ['High', 'Critical']] };

  it('renders an `in` guard visually as removable chips (not the raw hatch)', () => {
    updateSetting('conditionGroups', false);
    const { host } = mountBuilder(IN);
    expect(host.querySelector('.cm-editor')).toBeNull(); // now representable, not raw
    expect(host.querySelector('[aria-label="Remove High"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Remove Critical"]')).not.toBeNull();
  });

  it('removing a chip emits the narrowed membership set', () => {
    updateSetting('conditionGroups', false);
    const { host, emitted } = mountBuilder(IN);
    (host.querySelector('[aria-label="Remove High"]') as HTMLButtonElement).click();
    flushSync();
    expect(emitted.at(-1)).toEqual({ in: [{ var: 'severity' }, ['Critical']] });
  });
});

describe('ConditionBuilder — live setting flip never destroys authored logic (repair 2026-08-10)', () => {
  // The models used to initialise ONCE: toggling grouping OFF over a nested AST
  // rendered an EMPTY flat builder whose next addition emitted from empty —
  // silently replacing the authored logic.
  const nestedGuard: LogicNode = {
    and: [{ '>': [{ var: 'score' }, 10] }, { or: [{ var: 'a' }, { var: 'b' }] }],
  } as never;

  it('toggling groups OFF over a nested AST falls to the raw hatch, not an empty model', () => {
    updateSetting('conditionGroups', true);
    const { host, emitted } = mountBuilder(nestedGuard);
    expect(hasGroupButton(host)).toBe(true);

    updateSetting('conditionGroups', false);
    flushSync();
    // Flat cannot represent the nesting: the raw lossless hatch must open —
    // an empty flat clause list would let one click replace the AST.
    expect(host.querySelector('.cm-editor')).not.toBeNull();
    const rawContent = host.querySelector('.cm-content')?.textContent ?? '';
    expect(rawContent).toContain('"or"');
    // Nothing was emitted by the flip itself — the authored AST is untouched.
    expect(emitted).toHaveLength(0);
  });

  it('toggling back ON re-syncs the group model from the current value', () => {
    updateSetting('conditionGroups', true);
    const { host } = mountBuilder(nestedGuard);
    updateSetting('conditionGroups', false);
    flushSync();
    updateSetting('conditionGroups', true);
    flushSync();
    // The nested editor is back, showing BOTH joiner pills for the recursion.
    expect(hasGroupButton(host)).toBe(true);
    expect(joinerPills(host).length).toBeGreaterThanOrEqual(2);
    expect(host.querySelector('.cm-editor')).toBeNull();
  });

  it('a FLAT guard survives the flip in both directions unchanged', () => {
    const flatGuard: LogicNode = { and: [{ '>': [{ var: 'score' }, 10] }] } as never;
    updateSetting('conditionGroups', true);
    const { host, emitted } = mountBuilder(flatGuard);
    updateSetting('conditionGroups', false);
    flushSync();
    expect(host.querySelector('.cm-editor')).toBeNull(); // representable: no hatch
    updateSetting('conditionGroups', true);
    flushSync();
    expect(emitted).toHaveLength(0); // flips alone never rewrite the AST
  });
});

// ── the raw hatch waits for something to edit ────────────────────────────────

describe('Edit as JSON is offered only once a condition exists', () => {
  const hasJsonHatch = (host: HTMLElement) => buttonsText(host).includes('Edit as JSON');

  it('is absent on an empty condition, in the flat builder', () => {
    // Owner report 2026-08-16: clicking "+ Condition" appeared to make an
    // unexplained developer control pop up. There is no AST to hand-edit yet.
    updateSetting('conditionGroups', false);
    const { host } = mountBuilder(undefined);
    expect(hasJsonHatch(host)).toBe(false);
  });

  it('is absent on an empty condition, in the group builder', () => {
    updateSetting('conditionGroups', true);
    const { host } = mountBuilder(undefined);
    expect(hasJsonHatch(host)).toBe(false);
  });

  it('appears once the condition actually has a clause', () => {
    updateSetting('conditionGroups', false);
    const { host } = mountBuilder(FLAT);
    expect(hasJsonHatch(host)).toBe(true);
  });

  it('appears for a nested condition in the group builder', () => {
    updateSetting('conditionGroups', true);
    const { host } = mountBuilder(NESTED);
    expect(hasJsonHatch(host)).toBe(true);
  });
});

// ── "+ Condition" adds a condition ───────────────────────────────────────────

describe('seedWhenEmpty', () => {
  // A clause row is rendered as buttons (variable picker, operator), not
  // selects — so presence of the first variable's name is the honest signal.
  const hasClauseRow = (host: HTMLElement) => buttonsText(host).includes('score');

  it('stays empty by default, so merely rendering never writes a guard', () => {
    updateSetting('conditionGroups', false);
    const { host, emitted } = mountBuilder(undefined);
    expect(hasClauseRow(host)).toBe(false);
    expect(emitted).toEqual([]);
  });

  it('starts one clause when opened from a "+ Condition" action', () => {
    // Otherwise the click only opens a builder that shows another
    // "+ Condition" — the button would not do what it says.
    updateSetting('conditionGroups', false);
    const { host, emitted } = mountBuilder(undefined, true);
    expect(hasClauseRow(host)).toBe(true);
    expect(emitted.length).toBe(1);
  });

  it('seeds the grouped builder too', () => {
    updateSetting('conditionGroups', true);
    const { host, emitted } = mountBuilder(undefined, true);
    expect(hasClauseRow(host)).toBe(true);
    expect(emitted.length).toBe(1);
  });

  it('leaves an existing condition alone', () => {
    updateSetting('conditionGroups', false);
    const { emitted } = mountBuilder(FLAT, true);
    expect(emitted).toEqual([]);
  });
});
