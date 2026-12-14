import { describe, it, expect } from 'vitest';
import {
  addInput,
  adoptInput,
  removeInput,
  setInputVar,
  setInputType,
  patchInputConfig,
  addOption,
  renameOption,
  removeOption,
  moveOption,
  uniqueInputVar,
  uniqueOutputLabel,
  isInputOutput,
} from './inputsLogic';
import type { Output } from '@/types/scenario';
import type { Action } from '@/lib/logic/types';

// The "+ Ask for input" gesture round-trip. The invariant under test: an
// input-Output's value lands in `input.var` via EXACTLY ONE `capture` Action on
// the Scene's onExit — never doubled, never orphaned (dd-2026-06-28 §Q3).

const captures = (onExit: Action[]) => onExit.filter((a) => a.type === 'capture');

describe('inputsLogic — capture wiring stays in lockstep', () => {
  it('addInput creates a text input-Output + one capture for its var', () => {
    const { outputs, onExit } = addInput([], []);
    expect(outputs).toHaveLength(1);
    const out = outputs[0];
    expect(out.type).toBe('text');
    expect(isInputOutput(out)).toBe(true);
    expect(out.input?.var).toBe('input1');
    expect(captures(onExit)).toEqual([{ type: 'capture', var: 'input1', from: 'eventValue' }]);
  });

  it('adoptInput honors the marker id + label and wires the caller-minted var', () => {
    const { outputs, onExit } = adoptInput([], [], {
      id: 'team',
      label: 'Your team',
      var: 'input1',
    });
    expect(outputs).toHaveLength(1);
    const out = outputs[0];
    expect(out.id).toBe('team'); // marker id, NOT a fresh uuid
    expect(out.type).toBe('text');
    expect(out.label).toBe('Your team');
    expect(out.input?.var).toBe('input1');
    expect(captures(onExit)).toEqual([{ type: 'capture', var: 'input1', from: 'eventValue' }]);
  });

  it('adoptInput defaults a blank label and never double-captures', () => {
    const seed: Action[] = [{ type: 'capture', var: 'input1', from: 'eventValue' }];
    const { outputs, onExit } = adoptInput([], seed, { id: 'x', label: '', var: 'input1' });
    expect(outputs[0].label).toBe('Your answer'); // blank marker label → sensible default
    expect(captures(onExit)).toHaveLength(1); // existing capture reused, not doubled
  });

  it('mints unique var names alongside existing inputs', () => {
    const one = addInput([], []);
    const two = addInput(one.outputs, one.onExit);
    expect(uniqueInputVar(two.outputs)).toBe('input3');
    expect(two.outputs.map((o) => o.input?.var)).toEqual(['input1', 'input2']);
    // two distinct captures, no duplication
    expect(captures(two.onExit).map((c) => c.type === 'capture' && c.var)).toEqual([
      'input1',
      'input2',
    ]);
  });

  it('a second default capture is disambiguated so labels never collide', () => {
    // The B2 case: two captures added back-to-back must not both read "Your answer".
    const one = addInput([], []);
    expect(one.outputs[0].label).toBe('Your answer');
    const two = addInput(one.outputs, one.onExit);
    expect(two.outputs[1].label).toBe('Your answer 2');
    // …and a third keeps counting up, past the suffixed one.
    const three = addInput(two.outputs, two.onExit);
    expect(three.outputs[2].label).toBe('Your answer 3');
  });

  it('a one-click block seed label is also disambiguated on collision', () => {
    const first = addInput([], [], { type: 'enum', label: 'Choose one', options: ['A'] });
    expect(first.outputs[0].label).toBe('Choose one');
    const second = addInput(first.outputs, first.onExit, {
      type: 'enum',
      label: 'Choose one',
      options: ['A'],
    });
    expect(second.outputs[1].label).toBe('Choose one 2');
  });

  it('uniqueOutputLabel leaves a free base untouched and never rewrites saved data', () => {
    expect(uniqueOutputLabel([], 'Your answer')).toBe('Your answer');
    const outputs: Output[] = [
      { id: 'a', type: 'text', label: 'Your answer' },
      { id: 'b', type: 'text', label: 'Your answer 2' },
    ];
    // skips the taken suffix rather than reusing it
    expect(uniqueOutputLabel(outputs, 'Your answer')).toBe('Your answer 3');
    // existing outputs are not mutated by the query
    expect(outputs.map((o) => o.label)).toEqual(['Your answer', 'Your answer 2']);
  });

  it('setInputVar renames the bound var AND its capture (no orphan, no dup)', () => {
    const a = addInput([], []);
    const b = setInputVar(a.outputs, a.onExit, a.outputs[0].id, 'severity');
    expect(b.outputs[0].input?.var).toBe('severity');
    expect(captures(b.onExit)).toEqual([{ type: 'capture', var: 'severity', from: 'eventValue' }]);
  });

  it('removeInput drops the Output and its capture together', () => {
    const a = addInput([], []);
    const b = removeInput(a.outputs, a.onExit, a.outputs[0].id);
    expect(b.outputs).toHaveLength(0);
    expect(captures(b.onExit)).toHaveLength(0);
  });

  it('does not disturb unrelated captures / actions on onExit', () => {
    const seed: Action[] = [
      { type: 'inc', var: 'score', value: 1 },
      { type: 'capture', var: 'keep', from: 'eventValue' },
    ];
    const a = addInput([], seed);
    const b = removeInput(a.outputs, a.onExit, a.outputs[0].id);
    expect(b.onExit).toEqual(seed);
  });
});

describe('inputsLogic — type switching + enum options editor', () => {
  it('seeds a starter option when switching to enum, leaving the var/capture intact', () => {
    const a = addInput([], []);
    const id = a.outputs[0].id;
    const outs = setInputType(a.outputs, id, 'enum');
    expect(outs[0].type).toBe('enum');
    expect(outs[0].input?.options).toEqual(['Option 1']);
    expect(outs[0].input?.var).toBe('input1'); // capture binding unchanged
  });

  it('seeds a starter option when switching to multi, and treats it as an input type', () => {
    const a = addInput([], []);
    const id = a.outputs[0].id;
    const outs = setInputType(a.outputs, id, 'multi');
    expect(outs[0].type).toBe('multi');
    expect(outs[0].input?.options).toEqual(['Option 1']);
    expect(outs[0].input?.var).toBe('input1'); // capture binding unchanged
    expect(isInputOutput(outs[0])).toBe(true);
  });

  it('reuses the option CRUD for a multi input', () => {
    const a = addInput([], []);
    const id = a.outputs[0].id;
    let outs = setInputType(a.outputs, id, 'multi');
    outs = addOption(outs, id);
    outs = renameOption(outs, id, 0, 'Firewall');
    outs = renameOption(outs, id, 1, 'IDS');
    expect(outs[0].input?.options).toEqual(['Firewall', 'IDS']);
  });

  it('add / rename / remove / reorder options', () => {
    const a = addInput([], []);
    const id = a.outputs[0].id;
    let outs = setInputType(a.outputs, id, 'enum');
    outs = addOption(outs, id); // -> ['Option 1','Option 2']
    outs = renameOption(outs, id, 0, 'Low');
    outs = renameOption(outs, id, 1, 'High');
    expect(outs[0].input?.options).toEqual(['Low', 'High']);
    outs = moveOption(outs, id, 0, 1);
    expect(outs[0].input?.options).toEqual(['High', 'Low']);
    outs = removeOption(outs, id, 0);
    expect(outs[0].input?.options).toEqual(['Low']);
  });

  it('patchInputConfig sets number bounds / required without losing the var', () => {
    const a = addInput([], []);
    const id = a.outputs[0].id;
    let outs = setInputType(a.outputs, id, 'number');
    outs = patchInputConfig(outs, id, { min: 1, max: 10, required: true });
    expect(outs[0].input).toMatchObject({ var: 'input1', min: 1, max: 10, required: true });
  });
});

describe('isInputOutput', () => {
  it('separates input fields from activate-to-route outputs', () => {
    const button: Output = { id: 'b', type: 'button', label: 'Go' };
    const text: Output = { id: 't', type: 'text', input: { var: 'x' } };
    const bool: Output = { id: 'z', type: 'boolean', input: { var: 'y' } };
    expect(isInputOutput(button)).toBe(false);
    expect(isInputOutput(text)).toBe(true);
    expect(isInputOutput(bool)).toBe(true);
  });
});
