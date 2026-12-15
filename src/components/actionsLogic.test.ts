import { describe, it, expect } from 'vitest';
import {
  VERBS,
  isCard,
  needsValue,
  makeAction,
  changeVerb,
  changeVar,
  changeValue,
  changeRange,
  move,
  summarize,
} from './actionsLogic';
import type { Action } from '@/lib/logic/types';
import type { ScenarioVariable } from '@/types/scenario';

const vars: ScenarioVariable[] = [
  { id: 'score', label: 'Score', type: 'number' },
  { id: 'name', label: 'Name', type: 'string' },
  { id: 'loot', label: 'Loot', type: 'list' },
  { id: 'hp', label: 'HP', type: 'number' },
];

describe('actionsLogic — verb table', () => {
  it('exposes the 10 author-facing verbs and excludes capture', () => {
    const types = VERBS.map((v) => v.type).sort();
    expect(types).toEqual(
      [
        'add',
        'clamp',
        'clearFlag',
        'dec',
        'inc',
        'remove',
        'roll',
        'set',
        'setFlag',
        'toggle',
      ].sort()
    );
    expect(types).not.toContain('capture');
  });

  it('marks only clamp/roll (multi-field) as form-cards', () => {
    expect(
      VERBS.filter((v) => v.card)
        .map((v) => v.type)
        .sort()
    ).toEqual(['clamp', 'roll']);
    expect(isCard('clamp')).toBe(true);
    expect(isCard('roll')).toBe(true);
    for (const t of [
      'set',
      'inc',
      'dec',
      'add',
      'remove',
      'toggle',
      'setFlag',
      'clearFlag',
    ] as const) {
      expect(isCard(t)).toBe(false);
    }
  });

  it('flags single-value verbs as needing a value, flag verbs as not', () => {
    for (const t of ['set', 'inc', 'dec', 'add', 'remove'] as const)
      expect(needsValue(t)).toBe(true);
    for (const t of ['toggle', 'setFlag', 'clearFlag', 'clamp', 'roll'] as const)
      expect(needsValue(t)).toBe(false);
  });
});

describe('actionsLogic — emit exact Action shapes', () => {
  it('add → {type,var,value} seeded by var type', () => {
    expect(makeAction(vars, 'add', 'loot')).toEqual({ type: 'add', var: 'loot', value: 0 });
    expect(makeAction(vars, 'set', 'name')).toEqual({ type: 'set', var: 'name', value: '' });
  });
  it('remove → {type,var,value}', () => {
    expect(makeAction(vars, 'remove', 'loot')).toEqual({ type: 'remove', var: 'loot', value: 0 });
  });
  it('clamp → {type,var,min,max}', () => {
    expect(makeAction(vars, 'clamp', 'score')).toEqual({
      type: 'clamp',
      var: 'score',
      min: 0,
      max: 0,
    });
  });
  it('roll → {type,var,min,max,id} defaulting to a 1..6 die with a unique record key', () => {
    const a = makeAction(vars, 'roll', 'score');
    expect(a).toMatchObject({ type: 'roll', var: 'score', min: 1, max: 6 });
    // record-once: a fresh unique `id` so two rolls never collide in one step's
    // record map (replay-log contract §2 / P3).
    const id = (a as { id?: unknown }).id;
    expect(typeof id).toBe('string');
    expect((id as string).length).toBeGreaterThan(0);
  });
  it('two roll effects get DISTINCT record keys (no collision in one step)', () => {
    const a = makeAction(vars, 'roll', 'score') as { id: string };
    const b = makeAction(vars, 'roll', 'score') as { id: string };
    expect(a.id).not.toBe(b.id);
  });
  it('clamp carries no record key (deterministic — only roll/capture record)', () => {
    expect(makeAction(vars, 'clamp', 'score')).not.toHaveProperty('id');
  });
  it('flag verbs → {type,var} only', () => {
    expect(makeAction(vars, 'setFlag', 'score')).toEqual({ type: 'setFlag', var: 'score' });
  });
});

describe('actionsLogic — changeVerb preserves operands across compatible shapes', () => {
  it('carries value between value-shaped verbs', () => {
    const a: Action = { type: 'inc', var: 'score', value: { '+': [{ var: 'hp' }, 5] } };
    expect(changeVerb(vars, a, 'set')).toEqual({
      type: 'set',
      var: 'score',
      value: { '+': [{ var: 'hp' }, 5] },
    });
  });
  it('carries min/max between range verbs (clamp ↔ roll) and mints a roll record key', () => {
    const a: Action = { type: 'clamp', var: 'score', min: 2, max: 12 };
    const r = changeVerb(vars, a, 'roll');
    expect(r).toMatchObject({ type: 'roll', var: 'score', min: 2, max: 12 });
    expect(typeof (r as { id?: unknown }).id).toBe('string');
  });
  it('switching roll → clamp drops the record key (clamp is deterministic)', () => {
    const a: Action = { type: 'roll', var: 'score', min: 2, max: 12, id: 'rec-x' };
    expect(changeVerb(vars, a, 'clamp')).toEqual({ type: 'clamp', var: 'score', min: 2, max: 12 });
  });
  it('seeds defaults when crossing shapes (value → range) and mints a roll record key', () => {
    const a: Action = { type: 'inc', var: 'score', value: 5 };
    const r = changeVerb(vars, a, 'roll');
    expect(r).toMatchObject({ type: 'roll', var: 'score', min: 1, max: 6 });
    expect(typeof (r as { id?: unknown }).id).toBe('string');
  });
  it('drops operands switching to a flag verb', () => {
    const a: Action = { type: 'inc', var: 'score', value: 5 };
    expect(changeVerb(vars, a, 'toggle')).toEqual({ type: 'toggle', var: 'score' });
  });
});

describe('actionsLogic — a roll record key stays STABLE across operand edits', () => {
  // The record key must not change when the author tweaks the var/range, or a
  // mid-authoring edit would change the replay identity of the effect.
  const roll: Action = { type: 'roll', var: 'score', min: 1, max: 6, id: 'rec-stable' };
  it('changeVar keeps the id', () => {
    expect((changeVar(roll, 'hp') as { id?: unknown }).id).toBe('rec-stable');
  });
  it('changeRange keeps the id', () => {
    expect((changeRange(roll, 'max', { var: 'hp' }) as { id?: unknown }).id).toBe('rec-stable');
  });
});

describe('actionsLogic — operand edits round-trip', () => {
  it('changeValue swaps in a formula AST', () => {
    const a: Action = { type: 'inc', var: 'score', value: 1 };
    expect(changeValue(vars, a, { fn: 'min', args: [{ var: 'hp' }, 10] })).toEqual({
      type: 'inc',
      var: 'score',
      value: { fn: 'min', args: [{ var: 'hp' }, 10] },
    });
  });
  it('changeValue falls back to a typed literal when cleared', () => {
    expect(changeValue(vars, { type: 'inc', var: 'score', value: 1 }, undefined)).toEqual({
      type: 'inc',
      var: 'score',
      value: 0,
    });
    expect(changeValue(vars, { type: 'set', var: 'name', value: 'x' }, undefined)).toEqual({
      type: 'set',
      var: 'name',
      value: '',
    });
  });
  it('changeRange edits min/max independently', () => {
    const a: Action = { type: 'roll', var: 'score', min: 1, max: 6 };
    expect(changeRange(a, 'max', { var: 'hp' })).toEqual({
      type: 'roll',
      var: 'score',
      min: 1,
      max: { var: 'hp' },
    });
  });
  it('clearing a range field leaves it UNSET, never coerced to 0', () => {
    // Regression: `?? 0` locked a cleared roll to [1,1] (always 1) / clamped toward 0.
    const a: Action = { type: 'roll', var: 'score', min: 1, max: 6 };
    const cleared = changeRange(a, 'max', undefined);
    expect((cleared as { max?: unknown }).max).toBeUndefined();
    // undefined-valued key serializes away → engine falls back to its default range.
    expect(JSON.parse(JSON.stringify(cleared))).toEqual({ type: 'roll', var: 'score', min: 1 });
  });
  it('changeVar keeps verb + operands', () => {
    const a: Action = { type: 'clamp', var: 'score', min: 0, max: 10 };
    expect(changeVar(a, 'hp')).toEqual({ type: 'clamp', var: 'hp', min: 0, max: 10 });
  });
});

describe('actionsLogic — reorder', () => {
  const list = ['a', 'b', 'c', 'd'];
  it('moves an item down', () => expect(move(list, 0, 2)).toEqual(['b', 'c', 'a', 'd']));
  it('moves an item up', () => expect(move(list, 3, 1)).toEqual(['a', 'd', 'b', 'c']));
  it('is a no-op for same / out-of-range index', () => {
    expect(move(list, 1, 1)).toBe(list);
    expect(move(list, -1, 2)).toBe(list);
    expect(move(list, 0, 9)).toBe(list);
  });
});

describe('actionsLogic — pill sentences', () => {
  it('reads each verb as a one-line sentence', () => {
    expect(summarize({ type: 'inc', var: 'score', value: 1 })).toBe('add 1 to score');
    expect(summarize({ type: 'dec', var: 'hp', value: 2 })).toBe('subtract 2 from hp');
    expect(summarize({ type: 'set', var: 'name', value: 'Ada' })).toBe('set name to "Ada"');
    expect(summarize({ type: 'add', var: 'loot', value: 'gem' })).toBe('add "gem" to list loot');
    expect(summarize({ type: 'remove', var: 'loot', value: 'gem' })).toBe(
      'remove "gem" from list loot'
    );
    expect(summarize({ type: 'toggle', var: 'flag' } as Action)).toBe('toggle flag');
    expect(summarize({ type: 'setFlag', var: 'flag' } as Action)).toBe('turn on flag');
    expect(summarize({ type: 'clearFlag', var: 'flag' } as Action)).toBe('turn off flag');
    expect(summarize({ type: 'clamp', var: 'score', min: 0, max: 100 })).toBe(
      'clamp score between 0 and 100'
    );
    expect(summarize({ type: 'roll', var: 'loot', min: 1, max: 6 })).toBe('roll 1 to 6 → loot');
  });
});
