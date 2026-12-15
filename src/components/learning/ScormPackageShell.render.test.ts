import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import type { LearningHostAdapter } from '@/lib/learning/contract';
import type { Scenario } from '@/types/scenario';
import ScormPackageShell from './ScormPackageShell.svelte';

let cleanup: (() => void) | null = null;

const scenario: Scenario = {
  id: 'shell-scenario',
  version: '2.1',
  startNodeId: 'start',
  meta: {
    title: 'Shell scenario',
    created: '2026-01-01T00:00:00.000Z',
    modified: '2026-01-01T00:00:00.000Z',
  },
  nodes: [
    {
      id: 'start',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Start',
        content: 'Packaged content',
        outputs: [{ id: 'finish', label: 'Finish' }],
      },
    },
    {
      id: 'done',
      type: 'outcome',
      position: { x: 100, y: 0 },
      data: { title: 'Done', content: 'Complete', outputs: [] },
    },
  ],
  edges: [{ id: 'edge', source: 'start', sourceHandle: 'finish', target: 'done' }],
};

const descriptor = {
  format: 'cynario-learning-package/1',
  hostProfile: 'scorm-1.2',
  adapterVersion: 1,
  resumeCodecVersion: 1,
  runtime: { kind: 'cynario-player', version: '0.9.0-alpha.1' },
  content: {
    kind: 'scenario',
    id: scenario.id,
    version: scenario.version,
    title: scenario.meta.title,
    fingerprint: `sha256-${'a'.repeat(64)}`,
    entry: 'content/scenario.json',
  },
  assetsManifest: 'content/asset-manifest.json',
  host: { scorePolicy: { kind: 'none' } },
} as const;

function adapter(init: boolean | LearningHostAdapter['initialize'] = true): LearningHostAdapter {
  return {
    initialize: vi.fn(
      typeof init === 'function'
        ? init
        : () =>
            init
              ? { ok: true as const, value: { entry: 'ab-initio' as const } }
              : {
                  ok: false as const,
                  error: { code: 'api-unavailable', message: 'No SCORM API.', recoverable: false },
                }
    ),
    checkpoint: vi.fn(() => ({ ok: true as const, value: undefined })),
    suspend: vi.fn(() => ({ ok: true as const, value: undefined })),
    complete: vi.fn(() => ({ ok: true as const, value: undefined })),
    finish: vi.fn(() => ({ ok: true as const, value: undefined })),
    diagnostics: vi.fn(() => []),
  };
}

async function render(props: Record<string, unknown>) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ScormPackageShell as never, { target, props });
  flushSync();
  await tick();
  flushSync();
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  return target;
}

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup?.();
  cleanup = null;
  localStorage.clear();
  document.body.replaceChildren();
});

const loopingScenario: Scenario = {
  ...scenario,
  settings: { undoModel: 'linear' },
  nodes: [
    {
      ...scenario.nodes[0],
      data: { title: 'First scene', content: '', outputs: [{ id: 'go', label: 'Continue' }] },
    },
    {
      ...scenario.nodes[1],
      type: 'decision',
      data: {
        title: 'Second scene',
        content: '',
        outputs: [{ id: 'repeat', label: 'Repeat scene' }],
      },
    },
  ],
  edges: [
    { id: 'go', source: 'start', sourceHandle: 'go', target: 'done' },
    { id: 'repeat', source: 'done', sourceHandle: 'repeat', target: 'done' },
  ],
};
const findButton = (target: HTMLElement, text: string) =>
  [...target.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!;
async function settle() {
  flushSync();
  await tick();
  flushSync();
}

describe('ScormPackageShell', () => {
  it('focuses and politely announces route, self-loop and Back without stealing initial focus', async () => {
    const sentinel = document.createElement('button');
    document.body.append(sentinel);
    sentinel.focus();
    const scroll = vi.fn();
    vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(scroll);
    const target = await render({
      adapter: adapter(),
      descriptor,
      scenario: loopingScenario,
      assetManifest: { format: 'cynario-assets/1', assets: [] },
    });
    expect(document.activeElement).toBe(sentinel);
    const live = target.querySelector('[data-scene-live]')!;
    expect(live.textContent?.trim()).toBe('');
    expect(live.getAttribute('aria-live')).toBe('polite');
    vi.spyOn(target.querySelector('header')!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 320, 64)
    );
    const advance = findButton(target, 'Continue');
    advance.focus();
    advance.click();
    await settle();
    expect(document.activeElement?.textContent?.trim()).toBe('Second scene');
    expect((document.activeElement as HTMLElement).style.scrollMarginTop).toBe('72px');
    expect(live.textContent).toContain('Second scene');
    const changes: string[] = [];
    const observer = new MutationObserver(() => changes.push(live.textContent ?? ''));
    observer.observe(live, { childList: true, subtree: true, characterData: true });
    const repeat = findButton(target, 'Repeat scene');
    repeat.focus();
    repeat.click();
    await settle();
    observer.disconnect();
    expect(document.activeElement?.textContent?.trim()).toBe('Second scene');
    expect(changes.some((value) => value.trim() === '')).toBe(true);
    expect(live.textContent).toContain('Second scene');
    // Back across the self-loop, then back to the first scene.
    for (let i = 0; i < 2; i += 1) {
      const back = findButton(target, 'Back');
      back.focus();
      back.click();
      await settle();
    }
    expect(document.activeElement?.textContent?.trim()).toBe('First scene');
    expect(live.textContent).toContain('First scene');
    expect(scroll).toHaveBeenCalled();
    // A host-owned control keeps focus when the Player transitions programmatically.
    const save = findButton(target, 'Save and exit');
    save.focus();
    findButton(target, 'Continue').click();
    await settle();
    expect(document.activeElement).toBe(save);
    expect(live.textContent).toContain('Second scene');
  });

  it('announces reporting failure, recovery and successful exit on a stable status surface', async () => {
    const host = adapter();
    const target = await render({
      adapter: host,
      descriptor,
      scenario: loopingScenario,
      assetManifest: { format: 'cynario-assets/1', assets: [] },
    });
    const live = target.querySelector('[data-reporting-live]')!;
    expect(live.getAttribute('role')).toBe('status');
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(live.textContent?.trim()).toBe('');
    vi.mocked(host.checkpoint).mockReturnValueOnce({
      ok: false,
      error: { code: 'commit-failed', message: 'Progress was not saved.', recoverable: true },
    });
    vi.mocked(host.diagnostics).mockReturnValue([
      { code: 'commit-failed', severity: 'error', message: 'Progress was not saved.' },
    ]);
    findButton(target, 'Continue').click();
    await settle();
    expect(live.textContent).toContain('LMS reporting issue. Progress was not saved.');
    const copy = findButton(target, 'Copy diagnostics');
    expect(copy.classList.contains('min-h-11')).toBe(true);
    expect(copy.classList.contains('min-w-11')).toBe(true);
    findButton(target, 'Repeat scene').click();
    await settle();
    expect(live.textContent?.trim()).toBe('Progress saved to LMS.');
    vi.mocked(host.suspend).mockReturnValueOnce({
      ok: false,
      error: { code: 'commit-failed', message: 'Progress was not saved.', recoverable: true },
    });
    findButton(target, 'Save and exit').click();
    await settle();
    expect(live.textContent).toContain('LMS reporting issue. Progress was not saved.');
    expect(host.finish).not.toHaveBeenCalled();
    findButton(target, 'Save and exit').click();
    await settle();
    expect(target.querySelector('[data-reporting-live]')).toBe(live);
    expect(live.textContent?.trim()).toBe('Reported to LMS.');
  });

  it('mounts the existing compact Player with package chrome and explicit suspend', async () => {
    const host = adapter();
    const target = await render({
      adapter: host,
      descriptor,
      scenario,
      assetManifest: { format: 'cynario-assets/1', assets: [] },
    });

    expect(target.querySelector('[data-scorm-package-shell]')).toBeTruthy();
    // No packaging-format eyebrow in the learner header (deliberate removal).
    expect(target.textContent).not.toContain('SCORM 1.2');
    expect(target.textContent).toContain('Packaged content');
    expect(target.querySelector('a[href="/scenarios"]')).toBeNull();

    const save = [...target.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Save and exit')
    )!;
    save.click();
    flushSync();
    expect(host.suspend).toHaveBeenCalled();
    expect(host.finish).toHaveBeenCalledWith('suspend');
    expect(
      Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).filter(
        (key) => key?.startsWith('cynario_presentation_events_')
      )
    ).toEqual([]);
  });

  it('blocks visibly and never mounts Player when SCORM initialization fails', async () => {
    const target = await render({
      adapter: adapter(false),
      descriptor,
      scenario,
      assetManifest: { format: 'cynario-assets/1', assets: [] },
    });

    expect(target.textContent).toContain('Unable to start this activity');
    expect(target.textContent).toContain('No SCORM API');
    expect(target.textContent).not.toContain('Packaged content');
  });

  it('cleans up a corrupt resume launch and offers a permitted restart', async () => {
    const host = adapter(() => ({
      ok: true as const,
      value: { entry: 'resume' as const, resumeData: 'not-json' },
    }));
    const target = await render({
      adapter: host,
      descriptor,
      scenario,
      assetManifest: { format: 'cynario-assets/1', assets: [] },
    });

    expect(host.finish).toHaveBeenCalledWith('error');
    expect(target.textContent).toContain('Restart activity');
  });

  it('does not offer Play again after the package has finished completion', async () => {
    const host = adapter();
    const terminal = {
      ...scenario,
      startNodeId: 'done',
      settings: { ...scenario.settings, allowReplay: true },
      nodes: [scenario.nodes[1]],
      edges: [],
    };
    const terminalDescriptor = {
      ...descriptor,
      content: {
        ...descriptor.content,
        id: terminal.id,
        version: terminal.version,
        title: terminal.meta.title,
      },
    };
    const target = await render({
      adapter: host,
      descriptor: terminalDescriptor,
      scenario: terminal,
      assetManifest: { format: 'cynario-assets/1', assets: [] },
    });

    expect(host.complete).toHaveBeenCalled();
    expect(host.finish).toHaveBeenCalledWith('complete');
    expect(target.textContent).not.toContain('Play again');
  });
});
