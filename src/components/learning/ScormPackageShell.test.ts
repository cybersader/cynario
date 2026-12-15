import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Scenario } from '@/types/scenario';
import type { LearningHostAdapter } from '@/lib/learning/contract';
import { hostFailure, hostSuccess } from '@/lib/learning/contract';
import ScormPackageShell from './ScormPackageShell.svelte';

const scenario: Scenario = {
  id: 'scenario-1',
  version: '2',
  startNodeId: 'start',
  meta: {
    title: 'Packaged scenario',
    created: '2026-01-01T00:00:00.000Z',
    modified: '2026-01-01T00:00:00.000Z',
  },
  nodes: [
    {
      id: 'start',
      type: 'start',
      position: { x: 0, y: 0 },
      data: { title: 'Start', content: 'Begin.', outputs: [{ id: 'go', label: 'Finish' }] },
    },
    {
      id: 'done',
      type: 'outcome',
      position: { x: 100, y: 0 },
      data: { title: 'Done', content: 'Complete.', outputs: [], outcome: { type: 'success' } },
    },
  ],
  edges: [{ id: 'edge', source: 'start', sourceHandle: 'go', target: 'done' }],
};

const descriptor = {
  format: 'cynario-learning-package/1' as const,
  hostProfile: 'scorm-1.2' as const,
  adapterVersion: 1 as const,
  resumeCodecVersion: 1 as const,
  runtime: { kind: 'cynario-player' as const, version: 'test' },
  content: {
    kind: 'scenario' as const,
    id: scenario.id,
    version: scenario.version,
    title: scenario.meta.title,
    fingerprint: `sha256-${'a'.repeat(64)}` as const,
    entry: 'content/scenario.json' as const,
  },
  assetsManifest: 'content/asset-manifest.json' as const,
  host: { scorePolicy: { kind: 'none' as const } },
};

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
  localStorage.clear();
});

function render(adapter: LearningHostAdapter) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ScormPackageShell as never, {
    target,
    props: {
      adapter,
      descriptor,
      scenario,
      assetManifest: { format: 'cynario-assets/1', assets: [] },
    },
  });
  flushSync();
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  return target;
}

function adapter(initialize: LearningHostAdapter['initialize']): LearningHostAdapter {
  return {
    initialize,
    checkpoint: vi.fn(() => hostSuccess(undefined)),
    suspend: vi.fn(() => hostSuccess(undefined)),
    complete: vi.fn(() => hostSuccess(undefined)),
    finish: vi.fn(() => hostSuccess(undefined)),
    diagnostics: () => [],
  };
}

describe('ScormPackageShell', () => {
  it('blocks visibly when strict SCORM initialization fails', () => {
    const target = render(
      adapter(() => hostFailure('api-unavailable', 'No valid SCORM API was found.', false))
    );
    expect(target.textContent).toContain('Unable to start this activity');
    expect(target.textContent).toContain('No valid SCORM API was found.');
    expect(target.querySelector('[data-scorm-package-shell]')).toBeTruthy();
  });

  it('mounts the existing embedded Player from the packaged in-memory Scenario', () => {
    const target = render(adapter(() => hostSuccess({ entry: 'ab-initio' })));
    // The learner header carries the activity, not the packaging format: the
    // standard/version eyebrow was removed deliberately. The manifest and the
    // adapter's own protocol identifiers are unaffected.
    expect(target.textContent).not.toContain('SCORM 1.2');
    expect(target.textContent).toContain('Packaged scenario');
    expect(target.textContent).toContain('Begin.');
    expect(target.textContent).toContain('Save and exit');
    expect(target.textContent).not.toContain('Back to Home');
    expect(target.textContent).not.toContain('Export result');
  });
});
