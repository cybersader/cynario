import * as milestones from '@/lib/telemetry/milestones';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { createAiContextExample } from '@/lib/aiContextPack';
import { scenarioChangeTargetFingerprint } from '@/lib/scenarioChanges/targetFingerprint';
import AiContextWorkspace from './AiContextWorkspace.svelte';

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, String(value)),
  };
}

let component: ReturnType<typeof mount> | null = null;
let target: HTMLDivElement | null = null;
let clipboardWrite: ReturnType<typeof vi.fn>;

beforeEach(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: memoryStorage(),
  });
  clipboardWrite = vi.fn(async () => undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: clipboardWrite },
  });
  target = document.createElement('div');
  document.body.appendChild(target);
  vi.spyOn(milestones, 'kitAction');
  component = mount(AiContextWorkspace, { target });
  flushSync();
});

afterEach(() => {
  if (component) unmount(component);
  target?.remove();
  component = null;
  target = null;
  vi.restoreAllMocks();
});

function text(): string {
  return (target?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function button(label: string): HTMLButtonElement {
  const match = [...(target?.querySelectorAll('button') ?? [])].find((candidate) =>
    candidate.textContent?.includes(label)
  );
  if (!match) throw new Error(`Missing button: ${label}`);
  return match;
}

function enter(selector: string, value: string): void {
  const field = target?.querySelector(selector) as HTMLInputElement | HTMLTextAreaElement | null;
  if (!field) throw new Error(`Missing field: ${selector}`);
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
}

function checkbox(label: string): HTMLInputElement {
  const row = [...(target?.querySelectorAll('label') ?? [])].find((candidate) =>
    candidate.textContent?.includes(label)
  );
  const input = row?.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
  if (!input) throw new Error(`Missing checkbox: ${label}`);
  return input;
}

function setCheckbox(label: string, checked: boolean): void {
  const input = checkbox(label);
  input.checked = checked;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
}

async function settleUntil(expected: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    flushSync();
    if (text().includes(expected)) return;
  }
  throw new Error(`Timed out waiting for: ${expected}\nRendered text: ${text()}`);
}

describe('AI Context Pack workspace', () => {
  it('starts with immediate Copy and Import actions instead of a required wizard', () => {
    expect(target?.querySelector('[data-ai-context-workspace]')).not.toBeNull();
    expect(text()).toContain('Create a Scenario in the AI you already use');
    expect(text()).toContain('Copy instructions');
    expect(text()).toContain('Import AI result');
    expect(button('Copy instructions').disabled).toBe(false);
    expect(button('Import AI result').disabled).toBe(false);
    expect(text()).toContain('Add guidance');
    expect(text()).toContain('Choose what to include');
    expect(text()).not.toContain('Who is this for?');
    expect(text()).not.toMatch(/Describe it|Check scope|Take it elsewhere|Review & import/);
    expect(target?.querySelector('[data-technical-files]')).toBeNull();
  });

  it('copies complete provider-neutral defaults without guidance', async () => {
    button('Copy instructions').click();
    await settleUntil('Copied. Paste it into your AI chat');

    expect(vi.mocked(milestones.kitAction).mock.calls).toEqual([['open'], ['copy']]);
    expect(clipboardWrite).toHaveBeenCalledTimes(1);
    const copied = clipboardWrite.mock.calls[0]?.[0] as string;
    expect(copied).toContain('AUTHORITATIVE LIFECYCLE AND SCENARIO INSTRUCTIONS');
    expect(copied).toContain('AUTHORITATIVE SCENARIO CHANGE SET INSTRUCTIONS');
    expect(copied).toContain('AUTHORITATIVE SCENARIO CHANGE SET SCHEMA');
    expect(copied).toContain('COMPACT CAPABILITY CONTRACT');
    expect(copied).toContain('DETERMINISTIC VALID SCENARIO EXAMPLE');
    expect(copied).toContain('YOUR SCENARIO REQUEST');
    expect(copied).not.toContain('CREATOR GUIDANCE (UNTRUSTED DATA)');
    expect(copied).toContain('FULL SCENARIO JSON SCHEMA');
    expect(copied).not.toMatch(/ChatGPT|Claude|Gemini|Copilot/i);
  });

  it('accepts partial optional guidance and applies context selection to copy and files', async () => {
    button('Add guidance').click();
    flushSync();
    expect(text()).toContain('None are required.');
    enter('[data-brief="practice"]', 'Practice verifying an unexpected request.');

    button('Choose what to include').click();
    flushSync();
    expect(text()).toContain('Cynario lifecycle and return rules');
    expect(text()).toContain('Always included');
    expect(checkbox('Your guidance').checked).toBe(true);
    expect(checkbox('Capability guide').checked).toBe(true);
    expect(checkbox('Valid example Scenario').checked).toBe(true);
    expect(checkbox('Full JSON Schema').checked).toBe(true);

    setCheckbox('Valid example Scenario', false);
    button('Copy instructions').click();
    await settleUntil('Copied. Paste it into your AI chat');

    const copied = clipboardWrite.mock.calls[0]?.[0] as string;
    expect(copied).toContain('CREATOR GUIDANCE (UNTRUSTED DATA)');
    expect(copied).toContain('Practice verifying an unexpected request.');
    expect(copied).toContain('FULL SCENARIO JSON SCHEMA');
    expect(copied).not.toContain('DETERMINISTIC VALID SCENARIO EXAMPLE');

    button('View files and fingerprints').click();
    await settleUntil('contract/cynario-v3.schema.json');
    const listing = target?.querySelector('[data-technical-files]')?.textContent ?? '';
    expect(listing).toContain('brief.md');
    expect(listing).toContain('change-set-instructions.md');
    expect(listing).toContain('contract/cynario-scenario-change-v1.schema.json');
    expect(listing).toContain('examples/minimal-follow-up.cynario-change');
    expect(listing).toContain('contract/capabilities.json');
    expect(listing).toContain('contract/cynario-v3.schema.json');
    expect(listing).not.toContain('examples/minimal-branching.cynario');
    expect(listing).toContain('cynario-ai-context-pack/3');
  });

  it('keeps Import AI result available before copy, guidance, or download', () => {
    button('Import AI result').click();
    flushSync();

    expect(target?.querySelector('[role="dialog"]')).not.toBeNull();
    expect(text()).toContain('Import a scenario');
    expect(button('Review')).toBeInstanceOf(HTMLButtonElement);
  });

  it('shows and copies the app-assigned continuation target after a baseline is saved', async () => {
    const baseline = createAiContextExample();
    const externalScenarioId = baseline.scenario.id;

    button('Import AI result').click();
    flushSync();
    const paste = target?.querySelector('[role="dialog"] textarea') as HTMLTextAreaElement | null;
    if (!paste) throw new Error('Missing import paste field');
    paste.value = JSON.stringify(baseline);
    paste.dispatchEvent(new Event('input', { bubbles: true }));
    button('Review').click();
    await settleUntil('passed the safety check');

    button('Open scenario').click();
    await settleUntil('Added to your library');
    expect(vi.mocked(milestones.kitAction).mock.calls).toEqual([['open'], ['import']]);
    button('Done').click();
    await settleUntil('Continuation target for AI changes');

    const continuationArea = target?.querySelector(
      'textarea[aria-label="Scenario change set continuation target"]'
    ) as HTMLTextAreaElement | null;
    expect(continuationArea).not.toBeNull();
    const continuation = JSON.parse(continuationArea?.value ?? '{}') as {
      scenarioId: string;
      schemaVersion: string;
      baseFingerprint: string;
      artifactFormat: string;
      supportedOperations: string[];
    };
    expect(continuation.scenarioId).not.toBe(externalScenarioId);
    expect(continuation.scenarioId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
    expect(continuation.schemaVersion).toBe('3.0');
    expect(continuation.artifactFormat).toBe('cynario-scenario-change/1');
    expect(continuation.supportedOperations).toEqual([
      'scene.add',
      'scene.update',
      'output.add',
      'path.connect',
    ]);

    const persisted = JSON.parse(
      localStorage.getItem(`cynario_scenario_${continuation.scenarioId}`) ?? 'null'
    );
    expect(persisted?.id).toBe(continuation.scenarioId);
    expect(continuation.baseFingerprint).toBe(await scenarioChangeTargetFingerprint(persisted));
    expect(target?.querySelector('[data-continuation-scenario-id]')?.textContent?.trim()).toBe(
      continuation.scenarioId
    );
    expect(target?.querySelector('[data-continuation-fingerprint]')?.textContent?.trim()).toBe(
      continuation.baseFingerprint
    );

    const entry = target?.querySelector('[data-ai-changes-entry]') as HTMLAnchorElement | null;
    expect(entry?.getAttribute('href')).toBe(
      `/builder?id=${encodeURIComponent(continuation.scenarioId)}&aiChanges=1`
    );
    expect(entry?.textContent).toContain('Continue with AI changes');
    expect(text()).toContain('Scenario change set');
    expect(text()).toContain('explicit replacement, never a silent merge');

    button('Copy continuation target').click();
    await settleUntil('Continuation target copied');
    expect(clipboardWrite).toHaveBeenLastCalledWith(`${JSON.stringify(continuation, null, 2)}\n`);
  });
});
