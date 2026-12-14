/**
 * Multi-field form submit (OutputType 'submit') — play-log pins.
 *
 * A Scene with several input fields and exactly one `submit` Output records ONE
 * step payload `{ kind: 'form', values }`. Each field's `capture` action takes
 * its own var from that payload, the records stamp once per var, and the log
 * replays to the same state. Older scalar/list payloads are unaffected.
 */
import { describe, it, expect } from 'vitest';
import type { Scenario, ScenarioNode, ScenarioEdge, Output } from '../../types/scenario';
import {
  startSession,
  recordChoice,
  rebuildStateFromLog,
  resumeSession,
  serializeLog,
  deserializeLog,
  inspectSerializedLogStrict,
  undo,
  validatePlayLogAgainstScenario,
} from './playLog';
import { captureValueFor, formCapturePayload, isFormCapturePayload } from '../logic/formCapture';

function node(id: string, data: Partial<ScenarioNode['data']> = {}): ScenarioNode {
  return { id, type: 'node', position: { x: 0, y: 0 }, data: { title: id, content: '', ...data } };
}
function edge(id: string, source: string, target: string, sourceHandle?: string): ScenarioEdge {
  return { id, source, target, ...(sourceHandle ? { sourceHandle } : {}) };
}

const nameField: Output = { id: 'f-name', type: 'text', label: 'Name', input: { var: 'name' } };
const ageField: Output = { id: 'f-age', type: 'number', label: 'Age', input: { var: 'age' } };
const submit: Output = { id: 'f-submit', type: 'submit', label: 'Send report' };

function formScenario(): Scenario {
  return {
    id: 'sc-form-submit',
    version: '2.0',
    meta: {
      title: 'form submit',
      created: '2026-01-01T00:00:00Z',
      modified: '2026-01-01T00:00:00Z',
    },
    startNodeId: 'start',
    settings: { undoModel: 'linear' },
    variables: [
      { id: 'name', label: 'Name', type: 'string' },
      { id: 'age', label: 'Age', type: 'number' },
    ],
    nodes: [
      node('start', {
        title: 'Report',
        outputs: [nameField, ageField, submit],
        logic: {
          onExit: [
            { type: 'capture', var: 'name', from: 'eventValue' },
            { type: 'capture', var: 'age', from: 'eventValue' },
          ],
        },
      }),
      node('done', { title: 'Done' }),
    ],
    edges: [edge('e', 'start', 'done', 'f-submit')],
  } as Scenario;
}

describe('play log — batched form capture', () => {
  it('captures every field var from one form payload and routes via the submit output', () => {
    const scenario = formScenario();
    let s = startSession(scenario, { seed: 1 });
    s = recordChoice(
      scenario,
      s,
      submit,
      formCapturePayload([
        ['name', 'Ada'],
        ['age', 36],
      ])
    );
    expect(s.nodeId).toBe('done');
    expect(s.state.vars.name).toBe('Ada');
    expect(s.state.vars.age).toBe(36);

    const closed = s.log.steps[0];
    expect(closed.choice).toBe('f-submit');
    expect(closed.payload?.input).toEqual({ kind: 'form', values: { name: 'Ada', age: 36 } });
    // one existing-shape capture record per var, in capture order
    expect(Object.keys(closed.payload!.records)).toEqual(['name', 'age']);
    expect(closed.payload!.records.name).toMatchObject({ kind: 'capture', value: 'Ada' });
    expect(closed.payload!.records.age).toMatchObject({ kind: 'capture', value: 36 });
  });

  it('replay reproduces the same state through JSON, rebuild, resume and strict validation', () => {
    const scenario = formScenario();
    let s = startSession(scenario, { seed: 1 });
    s = recordChoice(
      scenario,
      s,
      submit,
      formCapturePayload([
        ['name', 'Grace'],
        ['age', 45],
      ])
    );
    const raw = serializeLog(s.log);
    expect(inspectSerializedLogStrict(raw).status).toBe('ok');
    const reloaded = deserializeLog(raw)!;
    expect(reloaded).toEqual(s.log);

    const rebuilt = rebuildStateFromLog(scenario, reloaded);
    expect(rebuilt.vars).toEqual(s.state.vars);
    expect(rebuilt.path).toEqual(s.state.path);

    const resumed = resumeSession(scenario, reloaded);
    expect(resumed.nodeId).toBe('done');
    expect(resumed.state.vars).toEqual(s.state.vars);

    expect(validatePlayLogAgainstScenario(scenario, reloaded)).toBe(true);
  });

  it('strict validation rejects a record that disagrees with the form payload', () => {
    const scenario = formScenario();
    let s = startSession(scenario, { seed: 1 });
    s = recordChoice(
      scenario,
      s,
      submit,
      formCapturePayload([
        ['name', 'Ada'],
        ['age', 36],
      ])
    );
    const tampered = structuredClone(s.log);
    tampered.steps[0].payload!.records.age.value = 99;
    expect(validatePlayLogAgainstScenario(scenario, tampered)).toBe(false);
  });

  it('a var the form did not carry is left untouched (fail closed, no record)', () => {
    const scenario = formScenario();
    let s = startSession(scenario, { seed: 1 });
    s = recordChoice(scenario, s, submit, formCapturePayload([['name', 'Ada']]));
    expect(s.state.vars.name).toBe('Ada');
    expect(s.state.vars.age).not.toBe('Ada');
    expect(Object.keys(s.log.steps[0].payload!.records)).toEqual(['name']);
    expect(validatePlayLogAgainstScenario(scenario, s.log)).toBe(true);
  });

  it('undo drops the form payload and its captures', () => {
    const scenario = formScenario();
    let s = startSession(scenario, { seed: 1 });
    const before = s.state.vars;
    s = recordChoice(
      scenario,
      s,
      submit,
      formCapturePayload([
        ['name', 'Ada'],
        ['age', 36],
      ])
    );
    s = undo(scenario, s);
    expect(s.nodeId).toBe('start');
    expect(s.state.vars).toEqual(before);
    expect(s.log.steps[0].payload?.input).toBeUndefined();
  });

  it('a scalar single-field payload keeps today’s behavior (every capture takes it)', () => {
    const scenario = formScenario();
    let s = startSession(scenario, { seed: 1 });
    s = recordChoice(scenario, s, nameField, 'Solo');
    expect(s.state.vars.name).toBe('Solo');
    expect(s.state.vars.age).toBe('Solo');
    expect(rebuildStateFromLog(scenario, s.log).vars).toEqual(s.state.vars);
  });
});

describe('play log — gate-disabled form field', () => {
  // `age` has its own edge gated 'disable' (condition false): the form submit
  // omits it, so live play and every replay path leave `age` at its prior value.
  function gatedScenario(): Scenario {
    const s = formScenario();
    s.variables = [
      { id: 'name', label: 'Name', type: 'string' },
      { id: 'age', label: 'Age', type: 'number', initial: 7 },
    ];
    s.edges.push({
      id: 'e-age',
      source: 'start',
      target: 'done',
      sourceHandle: 'f-age',
      data: {
        logic: {
          visibility: { condition: { var: 'unlockAge' }, gate: 'disable', reason: 'Locked' },
        },
      },
    });
    return s;
  }

  it('live and replay agree: the omitted var keeps its prior value, no record', () => {
    const scenario = gatedScenario();
    let s = startSession(scenario, { seed: 1 });
    s = recordChoice(scenario, s, submit, formCapturePayload([['name', 'Ada']]));
    expect(s.nodeId).toBe('done');
    expect(s.state.vars).toMatchObject({ name: 'Ada', age: 7 });
    expect(s.log.steps[0].payload?.input).toEqual({ kind: 'form', values: { name: 'Ada' } });
    expect(Object.keys(s.log.steps[0].payload!.records)).toEqual(['name']);

    const reloaded = deserializeLog(serializeLog(s.log))!;
    expect(rebuildStateFromLog(scenario, reloaded).vars).toEqual(s.state.vars);
    const resumed = resumeSession(scenario, reloaded);
    expect(resumed.nodeId).toBe('done');
    expect(resumed.state.vars).toEqual(s.state.vars);
    expect(validatePlayLogAgainstScenario(scenario, reloaded)).toBe(true);
  });

  it('strict validation rejects a forged capture record for the omitted var', () => {
    const scenario = gatedScenario();
    let s = startSession(scenario, { seed: 1 });
    s = recordChoice(scenario, s, submit, formCapturePayload([['name', 'Ada']]));
    const forged = structuredClone(s.log);
    forged.steps[0].payload!.records.age = {
      ...forged.steps[0].payload!.records.name,
      value: 99,
    };
    expect(validatePlayLogAgainstScenario(scenario, forged)).toBe(false);
  });
});

describe('formCapture helpers', () => {
  it('keeps authored order, drops unwritable vars, last duplicate wins', () => {
    const p = formCapturePayload([
      ['b', 1],
      ['__proto__', 2],
      ['_reserved', 3],
      ['a', 4],
      ['b', 5],
      ['', 6],
    ]);
    expect(p.kind).toBe('form');
    expect(Object.keys(p.values)).toEqual(['a', 'b']);
    expect(p.values).toEqual({ a: 4, b: 5 });
  });

  it('captureValueFor passes scalar/list payloads through and reads form fields by var', () => {
    expect(captureValueFor('x', 'v')).toBe('x');
    expect(captureValueFor(['a'], 'v')).toEqual(['a']);
    expect(captureValueFor(undefined, 'v')).toBeUndefined();
    const form = formCapturePayload([['v', 7]]);
    expect(captureValueFor(form, 'v')).toBe(7);
    expect(captureValueFor(form, 'w')).toBeUndefined();
    expect(isFormCapturePayload(form)).toBe(true);
    expect(isFormCapturePayload({ kind: 'form', values: {}, extra: 1 })).toBe(false);
    expect(isFormCapturePayload({ kind: 'form', values: [] })).toBe(false);
  });
});
