/**
 * CaptureRules round-trip (SLICE-3, dd-2026-07-10 capture split). The capture's
 * BEHAVIOUR — its bound variable, validation, options — is authored in the Rules
 * lens as a capture-EFFECT ("DO capture → var"). These pin that the config edits
 * round-trip through the store on the live capture output, and that renaming the
 * bound var keeps the capture Action in the Scene onExit in lockstep (never a
 * doubled or orphaned capture).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario } from '@/stores/scenarioStore';
import { clearHistory } from '@/stores/historyStore';
import type { Scenario, ScenarioNode, Output } from '@/types/scenario';
import CaptureRules from './CaptureRules.svelte';

function baseScenario(nodes: ScenarioNode[]): Scenario {
  return {
    id: 'scn-caprules',
    version: '2',
    meta: { title: 'cap', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes,
    edges: [],
  };
}
const sceneNode = (id: string, outputs: Output[] = [], onExit: unknown[] = []): ScenarioNode => ({
  id,
  type: 'node',
  position: { x: 0, y: 0 },
  data: { title: `Scene ${id}`, content: '', outputs, logic: { onExit } as never },
});

let cleanup: (() => void) | null = null;
function mountRules(nodeId = 'n1') {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const comp = mount(CaptureRules as never, { target, props: { nodeId } });
  cleanup = () => {
    unmount(comp);
    target.remove();
  };
  flushSync();
  return { target };
}
afterEach(() => {
  cleanup?.();
  cleanup = null;
  currentScenario.set(null);
  clearHistory();
});

const node = () => get(currentScenario)!.nodes.find((n) => n.id === 'n1')!;
const output = (id: string) => node().data.outputs!.find((o) => o.id === id)!;
const onExit = () => node().data.logic?.onExit ?? [];

describe('CaptureRules — capture-effect config round-trip', () => {
  it('renders a "DO capture → var" card per capture', () => {
    currentScenario.set(
      baseScenario([
        sceneNode(
          'n1',
          [{ id: 'i1', type: 'text', label: 'Your name', order: 0, input: { var: 'name' } }],
          [{ type: 'capture', var: 'name', from: 'eventValue' }]
        ),
      ])
    );
    const { target } = mountRules();
    expect(target.textContent).toContain('Captures');
    expect(target.textContent).toContain('capture');
    expect(target.textContent).toContain('Your name');
    const varField = target.querySelector<HTMLInputElement>('input[placeholder="variable"]');
    expect(varField?.value).toBe('name');
  });

  it('renaming the bound var updates the output AND the onExit capture in lockstep', () => {
    currentScenario.set(
      baseScenario([
        sceneNode(
          'n1',
          [{ id: 'i1', type: 'text', label: 'Your name', order: 0, input: { var: 'name' } }],
          [{ type: 'capture', var: 'name', from: 'eventValue' }]
        ),
      ])
    );
    const { target } = mountRules();
    const varField = target.querySelector<HTMLInputElement>('input[placeholder="variable"]')!;
    varField.value = 'severity';
    varField.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();

    expect(output('i1').input?.var).toBe('severity');
    // the capture Action follows the rename — exactly one, pointing at the new var
    const captures = onExit().filter((a) => (a as { type?: string }).type === 'capture');
    expect(captures).toHaveLength(1);
    expect(captures[0]).toMatchObject({ var: 'severity' });
  });

  it('toggling "required" round-trips onto the capture config', () => {
    currentScenario.set(
      baseScenario([
        sceneNode('n1', [
          { id: 'i1', type: 'text', label: 'Name', order: 0, input: { var: 'name' } },
        ]),
      ])
    );
    const { target } = mountRules();
    const required = target.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(required.checked).toBe(false);
    required.click();
    flushSync();
    expect(output('i1').input?.required).toBe(true);
  });

  it('renaming an enum option round-trips onto the capture config', () => {
    currentScenario.set(
      baseScenario([
        sceneNode('n1', [
          {
            id: 'i1',
            type: 'enum',
            label: 'Severity',
            order: 0,
            input: { var: 'sev', options: ['Low', 'High'] },
          },
        ]),
      ])
    );
    const { target } = mountRules();
    const opts = [...target.querySelectorAll<HTMLInputElement>('input[placeholder^="Option"]')];
    expect(opts.map((o) => o.value)).toEqual(['Low', 'High']);
    opts[0].value = 'Critical';
    opts[0].dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();
    expect(output('i1').input?.options).toEqual(['Critical', 'High']);
  });
});
