/**
 * Multi-field form (OutputType 'submit') — player render + e2e pins.
 *
 * A Scene with several input fields plus exactly one `submit` Output renders ONE
 * form: every field and ONE button labelled with the submit Output's label. The
 * submit validates every field fail-closed (existing per-field messages), then
 * captures every var and routes via the submit Output. Without a submit Output
 * each field keeps its own generic Submit (unchanged).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { currentScenario } from '@/stores/scenarioStore';
import { updateSetting } from '@/stores/settingsStore';
import { saveScenario } from '@/lib/storage';
import { loadLog, resumeSession } from '@/lib/runtime/playLog';
import type { Scenario, Output } from '@/types/scenario';
import ScenarioPlayer from './ScenarioPlayer.svelte';

let mounted: { target: HTMLElement; cleanup: () => void } | null = null;

function mountPlayerFor(s: Scenario) {
  saveScenario(s);
  window.history.replaceState(null, '', `/player?id=${s.id}`);
  const target = document.createElement('div');
  document.body.appendChild(target);
  const comp = mount(ScenarioPlayer as never, { target, props: {} });
  flushSync();
  mounted = {
    target,
    cleanup: () => {
      unmount(comp);
      target.remove();
    },
  };
  return mounted;
}

afterEach(() => {
  mounted?.cleanup();
  mounted = null;
  currentScenario.set(null);
  localStorage.clear();
  updateSetting('markupParser', 'legacy');
  window.history.replaceState(null, '', '/');
});

const nameField: Output = {
  id: 'f-name',
  type: 'text',
  label: 'Name',
  order: 0,
  input: { var: 'name', required: true },
};
const ageField: Output = {
  id: 'f-age',
  type: 'number',
  label: 'Age',
  order: 1,
  input: { var: 'age', min: 0, max: 120 },
};
const submit: Output = { id: 'f-submit', type: 'submit', label: 'Send report', order: 2 };

function formScenario(opts: { withSubmit?: boolean; fields?: Output[] } = {}): Scenario {
  const { withSubmit = true, fields = [nameField, ageField] } = opts;
  const outputs = withSubmit ? [...fields, submit] : fields;
  return {
    id: 'scn-form',
    version: '2',
    startNodeId: 'n1',
    meta: { title: 'Form', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes: [
      {
        id: 'n1',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'The Report',
          content: 'Fill in the report.',
          outputs,
          logic: {
            onExit: fields.map((f) => ({
              type: 'capture' as const,
              var: f.input!.var,
              from: 'eventValue' as const,
            })),
          },
        },
      },
      {
        id: 'n2',
        type: 'node',
        position: { x: 0, y: 200 },
        data: {
          title: 'Result',
          content: 'Filed by {% $name %} aged {% $age %}.',
          outputs: [],
        },
      },
    ],
    edges: withSubmit
      ? [{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'f-submit' }]
      : fields.map((f, i) => ({ id: `e${i}`, source: 'n1', target: 'n2', sourceHandle: f.id })),
  };
}

function strip(root: HTMLElement): HTMLElement {
  return root.querySelector<HTMLElement>('[data-standard-affordance="input"]')!;
}

function typeInto(root: HTMLElement, selector: string, value: string) {
  const input = root.querySelector<HTMLInputElement>(selector)!;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
}

function submitButtons(root: HTMLElement): HTMLButtonElement[] {
  return [...root.querySelectorAll<HTMLButtonElement>('button[type="submit"]')];
}

describe('multi-field form — one form, one labelled submit', () => {
  it('renders every field inside ONE form with ONE button carrying the submit label', () => {
    const { target } = mountPlayerFor(formScenario());
    const band = strip(target);
    expect(band.querySelectorAll('form').length).toBe(1);
    expect(band.querySelector('#input-f-name')).toBeTruthy();
    expect(band.querySelector('#input-f-age')).toBeTruthy();
    const buttons = submitButtons(band);
    expect(buttons.length).toBe(1);
    expect(buttons[0].textContent?.trim()).toBe('Send report');
    // no generic per-field Submit, and the submit output is not a choice button
    expect(band.textContent).not.toMatch(/\bSubmit\b/);
    expect(
      [...target.querySelectorAll('button')].filter((b) => b.textContent?.includes('Send report'))
        .length
    ).toBe(1);
  });

  it('an invalid field blocks the submit and routing with its per-field message', () => {
    const { target } = mountPlayerFor(formScenario());
    // name required but empty; age valid
    typeInto(target, '#input-f-age', '30');
    strip(target).querySelector('form')!.requestSubmit();
    flushSync();
    expect(target.querySelector('[role="alert"]')?.textContent).toContain(
      'This field is required.'
    );
    expect(target.textContent).toContain('The Report');
    expect(target.textContent).not.toContain('Result');
    expect(loadLog('scn-form')?.steps[0]?.choice).toBeUndefined();

    // a valid name but a missing age still blocks, with the number field's message
    typeInto(target, '#input-f-name', 'Ada');
    typeInto(target, '#input-f-age', '');
    strip(target).querySelector('form')!.requestSubmit();
    flushSync();
    expect(target.querySelector('[role="alert"]')?.textContent).toContain('Please enter a number.');
    expect(target.textContent).not.toContain('Result');
    expect(loadLog('scn-form')?.steps[0]?.choice).toBeUndefined();
  });

  it('a valid submit captures every var in authored order and routes via the submit output', () => {
    updateSetting('markupParser', 'markdoc');
    const s = formScenario();
    const { target } = mountPlayerFor(s);
    typeInto(target, '#input-f-name', 'Ada');
    typeInto(target, '#input-f-age', '36');
    strip(target).querySelector('form')!.requestSubmit();
    flushSync();

    expect(target.textContent).toContain('Result');
    expect(target.textContent).toContain('Filed by Ada aged 36.');

    const log = loadLog('scn-form')!;
    expect(log.steps[0].choice).toBe('f-submit');
    expect(log.steps[0].payload?.input).toEqual({
      kind: 'form',
      values: { name: 'Ada', age: 36 },
    });
    expect(Object.keys(log.steps[0].payload!.input as { values: object }).length).toBe(2);
    expect(Object.keys((log.steps[0].payload!.input as { values: object }).values)).toEqual([
      'name',
      'age',
    ]);

    // replay from the persisted log reproduces the same state
    const resumed = resumeSession(s, log);
    expect(resumed.nodeId).toBe('n2');
    expect(resumed.state.vars.name).toBe('Ada');
    expect(resumed.state.vars.age).toBe(36);
  });
});

describe('multi-field form — unchanged paths', () => {
  it('without a submit output each field keeps its own generic Submit', () => {
    const { target } = mountPlayerFor(formScenario({ withSubmit: false }));
    const band = strip(target);
    expect(band.querySelectorAll('form').length).toBe(2);
    const buttons = submitButtons(band);
    expect(buttons.length).toBe(2);
    for (const b of buttons) expect(b.textContent?.trim()).toBe('Submit');
  });

  it('a single field without a submit output submits and routes as before', () => {
    updateSetting('markupParser', 'markdoc');
    const { target } = mountPlayerFor(
      formScenario({ withSubmit: false, fields: [{ ...nameField }] })
    );
    const buttons = submitButtons(strip(target));
    expect(buttons.length).toBe(1);
    expect(buttons[0].textContent?.trim()).toBe('Submit');
    typeInto(target, '#input-f-name', 'Solo');
    strip(target).querySelector('form')!.requestSubmit();
    flushSync();
    expect(target.textContent).toContain('Result');
    expect(loadLog('scn-form')!.steps[0].payload?.input).toBe('Solo');
  });

  it('a single field plus one submit output uses the labelled submit', () => {
    const { target } = mountPlayerFor(formScenario({ fields: [{ ...nameField }] }));
    const buttons = submitButtons(strip(target));
    expect(buttons.length).toBe(1);
    expect(buttons[0].textContent?.trim()).toBe('Send report');
  });
});

describe('multi-field form — inline-placed field', () => {
  it('a placed field renders without its own Submit and the strip button captures it', () => {
    updateSetting('markupParser', 'markdoc');
    const s = formScenario();
    s.nodes[0].data.content = 'Reporter: [name](input:f-name) then the rest.';
    const { target } = mountPlayerFor(s);

    // the placed field sits in the prose with no form and no button of its own
    const slot = target.querySelector<HTMLElement>('.my-4')!;
    expect(slot.querySelector('#input-f-name')).toBeTruthy();
    expect(slot.querySelector('form')).toBeNull();
    expect(slot.querySelector('button')).toBeNull();
    // the strip holds the remaining field and the one labelled submit
    const band = strip(target);
    expect(band.querySelector('#input-f-name')).toBeNull();
    expect(band.querySelector('#input-f-age')).toBeTruthy();
    expect(submitButtons(target).map((b) => b.textContent?.trim())).toEqual(['Send report']);

    typeInto(target, '#input-f-name', 'Lin');
    typeInto(target, '#input-f-age', '41');
    band.querySelector('form')!.requestSubmit();
    flushSync();
    expect(target.textContent).toContain('Filed by Lin aged 41.');
  });
});

describe('multi-field form — gate-disabled field fails closed', () => {
  // `age` carries its own edge whose visibility gate is 'disable' with a false
  // condition. In the form it renders read-only with the existing lock reason,
  // is not validated, and its var keeps its prior value (nothing captured).
  function gatedScenario(): Scenario {
    const s = formScenario();
    s.variables = [{ id: 'age', label: 'Age', type: 'number', initial: 7 }];
    s.edges.push({
      id: 'e-age',
      source: 'n1',
      target: 'n2',
      sourceHandle: 'f-age',
      data: {
        logic: {
          visibility: {
            condition: { var: 'unlockAge' },
            gate: 'disable',
            reason: 'Needs the badge scan first',
          },
        },
      },
    });
    return s;
  }

  it('renders the disabled field read-only with its lock reason', () => {
    const { target } = mountPlayerFor(gatedScenario());
    const band = strip(target);
    const age = band.querySelector<HTMLInputElement>('#input-f-age')!;
    expect(age.disabled).toBe(true);
    expect(band.querySelector<HTMLInputElement>('#input-f-name')!.disabled).toBe(false);
    const field = band.querySelector<HTMLElement>('[data-form-field="f-age"]')!;
    expect(field.textContent).toContain('🔒 Needs the badge scan first');
    // the shared submit (its own gate open) stays enabled
    expect(submitButtons(band).map((b) => b.disabled)).toEqual([false]);
  });

  it('submits without validating or capturing the disabled field (var keeps prior value)', () => {
    updateSetting('markupParser', 'markdoc');
    const s = gatedScenario();
    const { target } = mountPlayerFor(s);
    typeInto(target, '#input-f-name', 'Ada');
    // the age field is empty (would fail validation if it were checked)
    strip(target).querySelector('form')!.requestSubmit();
    flushSync();

    expect(target.querySelector('[role="alert"]')).toBeNull();
    expect(target.textContent).toContain('Filed by Ada aged 7.');
    const log = loadLog('scn-form')!;
    expect(log.steps[0].choice).toBe('f-submit');
    expect(log.steps[0].payload?.input).toEqual({ kind: 'form', values: { name: 'Ada' } });
    expect(Object.keys(log.steps[0].payload!.records)).toEqual(['name']);

    const resumed = resumeSession(s, log);
    expect(resumed.nodeId).toBe('n2');
    expect(resumed.state.vars.name).toBe('Ada');
    expect(resumed.state.vars.age).toBe(7);
  });

  it('a gate-hidden field stays hidden and uncaptured', () => {
    updateSetting('markupParser', 'markdoc');
    const s = gatedScenario();
    s.edges[s.edges.length - 1].data!.logic!.visibility!.gate = 'show';
    const { target } = mountPlayerFor(s);
    expect(target.querySelector('#input-f-age')).toBeNull();
    typeInto(target, '#input-f-name', 'Ada');
    strip(target).querySelector('form')!.requestSubmit();
    flushSync();
    expect(target.textContent).toContain('Filed by Ada aged 7.');
    expect(loadLog('scn-form')!.steps[0].payload?.input).toEqual({
      kind: 'form',
      values: { name: 'Ada' },
    });
  });
});
