/**
 * BuilderSettings — the Lab "State-aware preview (Lens)" row (R4 hybrid,
 * dd-2026-07-03). Pins that the row exists, mirrors the shipped
 * "Nested condition groups" idiom, and actually flips `$settings.lensPreview`
 * (the flag the Lens presentation in PreviewSection.svelte reads).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { get } from 'svelte/store';
import { resetSettings, settings } from '@/stores/settingsStore';
import BuilderSettings from './BuilderSettings.svelte';
import PreviewSection from './scene-editor/airy/PreviewSection.svelte';
import { currentScenario } from '@/stores/scenarioStore';
import type { Scenario } from '@/types/scenario';

type Mounted = { target: HTMLElement; cleanup: () => void };
let mounted: Mounted | null = null;

function mountSettings(): Mounted {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const comp = mount(BuilderSettings as never, { target, props: {} });
  mounted = {
    target,
    cleanup: () => {
      unmount(comp);
      target.remove();
    },
  };
  flushSync();
  return mounted;
}

function settingsRow(target: HTMLElement, label: string): HTMLLabelElement {
  const rows = Array.from(target.querySelectorAll('label')).filter((row) =>
    row.textContent?.includes(label)
  );
  if (rows.length !== 1) throw new Error(`expected one ${label} row, found ${rows.length}`);
  return rows[0] as HTMLLabelElement;
}

function lensRow(target: HTMLElement): HTMLLabelElement {
  return settingsRow(target, 'State-aware preview (Lens)');
}

function sectionHeading(row: Element): string {
  return row.closest('section')?.querySelector('p')?.textContent?.trim() ?? '';
}

function chipOverflowControl(target: HTMLElement): HTMLElement {
  const label = Array.from(target.querySelectorAll('span')).find(
    (span) => span.textContent?.trim() === 'Narrow outcome chips'
  );
  const control = label?.parentElement?.querySelector<HTMLElement>('[role="radiogroup"]');
  if (!control) throw new Error('chip overflow control not found');
  return control;
}

afterEach(() => {
  mounted?.cleanup();
  mounted = null;
  resetSettings();
});

describe('BuilderSettings — graduated editor settings and experimental Lens', () => {
  it('renders graduated features once under Editor while Lens remains under Lab', () => {
    resetSettings();
    const { target } = mountSettings();

    const groups = settingsRow(target, 'Nested condition groups');
    const livePreview = settingsRow(target, 'Live preview');
    expect(sectionHeading(groups)).toBe('Editor');
    expect(sectionHeading(livePreview)).toBe('Editor');
    expect((groups.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(true);
    expect((livePreview.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(
      true
    );
    expect(target.querySelector('#setting-connection-mode')).toBeNull();
    expect(sectionHeading(lensRow(target))).toContain('Lab');
  });

  it('renders the narrow outcome-chip A/B and changes the persisted setting', () => {
    settings.update((s) => ({ ...s, chipOverflowMode: 'truncate' }));
    const { target } = mountSettings();
    const control = chipOverflowControl(target);
    expect(control.textContent).toContain('Middle truncate');
    expect(control.textContent).toContain('Two lines');

    const wrap = Array.from(control.querySelectorAll<HTMLButtonElement>('button')).find((button) =>
      button.textContent?.includes('Two lines')
    );
    wrap?.click();
    flushSync();
    expect(get(settings).chipOverflowMode).toBe('wrap');
  });

  it('renders Lens under Lab, reflecting the current (default OFF) flag', () => {
    settings.update((s) => ({ ...s, lensPreview: false }));
    const { target } = mountSettings();
    const row = lensRow(target);
    const input = row.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(input.checked).toBe(false);
  });

  it('toggling the switch flips $settings.lensPreview', () => {
    settings.update((s) => ({ ...s, lensPreview: false }));
    const { target } = mountSettings();
    const input = lensRow(target).querySelector('input[type="checkbox"]') as HTMLInputElement;
    input.click();
    flushSync();
    expect(get(settings).lensPreview).toBe(true);
    expect(input.checked).toBe(true);
    expect(JSON.parse(localStorage.getItem('cynario_settings') ?? '{}').lensPreview).toBe(true);
  });

  it('the Settings toggle persists both ways and reactively gates the mounted Lens', () => {
    resetSettings();
    const scenario: Scenario = {
      id: 'lens-settings',
      version: '2',
      meta: {
        title: 'Lens toggle',
        created: '2026-09-30T00:00:00Z',
        modified: '2026-09-30T00:00:00Z',
      },
      nodes: [
        {
          id: 'start',
          type: 'start',
          position: { x: 0, y: 0 },
          data: {
            title: 'Start',
            content: '',
            outputs: [{ id: 'choice', type: 'button', label: 'Continue' }],
          },
        },
      ],
      edges: [
        {
          id: 'edge',
          source: 'start',
          sourceHandle: 'choice',
          target: 'start',
          data: {
            logic: { visibility: { gate: 'show', condition: { '>': [{ var: 'score' }, 10] } } },
          },
        },
      ],
      variables: [{ id: 'score', label: 'Score', type: 'number', initial: 7 }],
    };
    currentScenario.set(scenario);
    const { target } = mountSettings();
    const previewTarget = document.createElement('div');
    document.body.appendChild(previewTarget);
    const preview = mount(PreviewSection as never, {
      target: previewTarget,
      props: { node: scenario.nodes[0] },
    });
    try {
      flushSync();
      const input = lensRow(target).querySelector('input[type="checkbox"]') as HTMLInputElement;
      expect(previewTarget.querySelector('[data-lens-result]')).toBeNull();
      input.click();
      flushSync();
      expect(previewTarget.querySelector('[data-lens-result]')?.textContent).toBe('false');
      expect(previewTarget.textContent).toContain('Set score above 10 to reveal it.');
      expect(JSON.parse(localStorage.getItem('cynario_settings') ?? '{}').lensPreview).toBe(true);
      input.click();
      flushSync();
      expect(previewTarget.querySelector('[data-lens-result]')).toBeNull();
      expect(previewTarget.textContent).not.toContain('At start');
      expect(JSON.parse(localStorage.getItem('cynario_settings') ?? '{}').lensPreview).toBe(false);
    } finally {
      unmount(preview);
      previewTarget.remove();
      currentScenario.set(null);
    }
  });
});
