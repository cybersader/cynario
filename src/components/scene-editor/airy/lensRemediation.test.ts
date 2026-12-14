import { describe, it, expect } from 'vitest';
import type { LogicNode } from '@/lib/logic/types';
import type { LensVerdict, TraceInput } from '@/lib/runtime/lensTrace';
import { remediationFor } from './lensRemediation';

const inp = (node: LogicNode, truthy: boolean, expr = 'expr'): TraceInput => ({
  expr,
  value: null,
  display: '',
  truthy,
  vars: [],
  node,
});
const choice = (over: Partial<LensVerdict>): LensVerdict => ({
  id: 'o',
  kind: 'choice',
  label: 'X',
  visible: true,
  enabled: true,
  inputs: [],
  ...over,
});
const branch = (over: Partial<LensVerdict>): LensVerdict => choice({ kind: 'branch', ...over });

describe('lensRemediation — remediationFor', () => {
  it('returns null when nothing is blocked (visible + enabled)', () => {
    expect(remediationFor(choice({ inputs: [inp({ var: 'passed' }, true)] }))).toBeNull();
  });

  it('scalar comparison → "Set X <word> N" with the op-word map + reveal tail', () => {
    const mk = (op: string) =>
      remediationFor(
        choice({
          visible: false,
          inputs: [inp({ [op]: [{ var: 'score' }, 10] } as LogicNode, false)],
        })
      );
    expect(mk('>')).toBe('Set score above 10 to reveal it.');
    expect(mk('>=')).toBe('Set score at least 10 to reveal it.');
    expect(mk('<')).toBe('Set score below 10 to reveal it.');
    expect(mk('<=')).toBe('Set score at most 10 to reveal it.');
    expect(mk('==')).toBe('Set score to 10 to reveal it.');
  });

  it('bare boolean → "Turn X on"; negation → "Turn X off"', () => {
    expect(
      remediationFor(choice({ visible: false, inputs: [inp({ var: 'passed' }, false)] }))
    ).toBe('Turn passed on to reveal it.');
    expect(
      remediationFor(choice({ visible: false, inputs: [inp({ not: [{ var: 'locked' }] }, false)] }))
    ).toBe('Turn locked off to reveal it.');
  });

  it('`== true/false` boolean comparison → on/off', () => {
    expect(
      remediationFor(
        choice({ visible: false, inputs: [inp({ '==': [{ var: 'passed' }, true] }, false)] })
      )
    ).toBe('Turn passed on to reveal it.');
    expect(
      remediationFor(
        choice({ visible: false, inputs: [inp({ '==': [{ var: 'flag' }, false] }, false)] })
      )
    ).toBe('Turn flag off to reveal it.');
  });

  it('membership `in` → "Set X to one of …"', () => {
    expect(
      remediationFor(
        choice({
          visible: false,
          inputs: [inp({ in: [{ var: 'severity' }, ['High', 'Critical']] }, false)],
        })
      )
    ).toBe('Set severity to one of High, Critical to reveal it.');
    expect(
      remediationFor(
        choice({ visible: false, inputs: [inp({ in: [{ var: 'sev' }, ['High']] }, false)] })
      )
    ).toBe('Set sev to High to reveal it.');
  });

  it('disabled choice WITH an author reason → the reason verbatim (no synthesis)', () => {
    expect(
      remediationFor(
        choice({
          enabled: false,
          reason: 'Finish the briefing first.',
          inputs: [inp({ var: 'briefed' }, false)],
        })
      )
    ).toBe('Finish the briefing first.');
  });

  it('disabled choice WITHOUT a reason → synthesised fix + "to enable it"', () => {
    expect(
      remediationFor(
        choice({ enabled: false, inputs: [inp({ '>': [{ var: 'score' }, 10] }, false)] })
      )
    ).toBe('Set score above 10 to enable it.');
  });

  it('branch not-taken → "… to take this branch"', () => {
    expect(
      remediationFor(
        branch({ enabled: false, inputs: [inp({ '>': [{ var: 'score' }, 10] }, false)] })
      )
    ).toBe('Set score above 10 to take this branch.');
  });

  it('AND: synthesises from the FIRST falsy operand (skips the passing one)', () => {
    const v = choice({
      visible: false,
      inputs: [inp({ '>': [{ var: 'score' }, 10] }, true), inp({ var: 'passed' }, false)],
    });
    expect(remediationFor(v)).toBe('Turn passed on to reveal it.');
  });

  it('fails soft to "Change <expr>" for an unmappable operand (expression LHS)', () => {
    const v = choice({
      visible: false,
      inputs: [inp({ '>': [{ '+': [{ var: 'score' }, 5] }, 10] }, false, 'score + 5 > 10')],
    });
    expect(remediationFor(v)).toBe('Change score + 5 > 10 to reveal it.');
  });

  it('fails soft to the whole condition when there is no operand breakdown', () => {
    expect(remediationFor(choice({ visible: false, condition: 'mystery', inputs: [] }))).toBe(
      'Change mystery to reveal it.'
    );
    // ...and null when there is truly nothing to point at
    expect(remediationFor(choice({ visible: false, inputs: [] }))).toBeNull();
  });
});
