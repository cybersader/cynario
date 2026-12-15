import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import {
  previewStage,
  sceneRenderModeFor,
  showsAuthoringChrome,
  requestPreviewReveal,
  consumeRevealRequest,
  previewRevealRequest,
  markPreviewChanged,
  clearPreviewUnseen,
  previewUnseenChanges,
  previewHasUnseenChanges,
  resetPreviewStage,
  type PreviewStageState,
} from './previewStage';

beforeEach(() => {
  resetPreviewStage();
});

describe('the stage ladder', () => {
  it('only edits on the authoring rung', () => {
    expect(sceneRenderModeFor('authoring')).toBe('edit');
    expect(sceneRenderModeFor('clean')).toBe('view');
  });

  it('shows authoring chrome only while authoring', () => {
    expect(showsAuthoringChrome('authoring')).toBe(true);
    expect(showsAuthoringChrome('clean')).toBe(false);
  });

  // Owner, 2026-08-17 (option C): FULL is gone. It suppressed editor chrome, but
  // only in the `center-stage` topology — so in the GLOBAL DEFAULT it changed
  // nothing while promising to "fill the workspace and suppress editor chrome",
  // and it could not hide the Explorer even in principle. Enlarging is now a
  // Mode-local stage control in Image and Video. These pin the removal so a
  // third rung cannot creep back without a decision.
  it('has exactly two rungs — enlarging is not a cleanliness step', () => {
    const rungs: PreviewStageState[] = ['authoring', 'clean'];
    for (const r of rungs) expect(sceneRenderModeFor(r)).toBeTypeOf('string');
    // @ts-expect-error 'full' is no longer part of the ladder
    expect(() => sceneRenderModeFor('full')).not.toThrow();
  });
});

describe('hidden-target reveal policy', () => {
  it('reveals on navigation intent', () => {
    expect(requestPreviewReveal('output-1', 'navigation')).toBe(true);
    expect(get(previewRevealRequest)).toMatchObject({
      targetId: 'output-1',
      intent: 'navigation',
    });
  });

  it('does not steal the surface for ordinary value editing', () => {
    expect(requestPreviewReveal('output-1', 'value')).toBe(false);
  });

  it('defaults to navigation intent', () => {
    expect(requestPreviewReveal('output-1')).toBe(true);
  });

  it('fires again for a repeated request on the same target', () => {
    requestPreviewReveal('output-1');
    const first = get(previewRevealRequest);
    requestPreviewReveal('output-1');
    const second = get(previewRevealRequest);
    expect(second?.nonce).toBeGreaterThan(first?.nonce ?? 0);
  });

  it('consumes the request exactly once', () => {
    requestPreviewReveal('output-1');
    expect(consumeRevealRequest()?.targetId).toBe('output-1');
    expect(consumeRevealRequest()).toBeNull();
    expect(get(previewRevealRequest)).toBeNull();
  });
});

describe('unseen-change badge', () => {
  it('counts changes made while the preview is hidden', () => {
    markPreviewChanged(false);
    markPreviewChanged(false);
    expect(get(previewUnseenChanges)).toBe(2);
    expect(get(previewHasUnseenChanges)).toBe(true);
  });

  it('ignores changes made while the preview is visible', () => {
    markPreviewChanged(true);
    expect(get(previewUnseenChanges)).toBe(0);
    expect(get(previewHasUnseenChanges)).toBe(false);
  });

  it('clears when the preview comes back', () => {
    markPreviewChanged(false);
    clearPreviewUnseen();
    expect(get(previewUnseenChanges)).toBe(0);
  });
});

describe('reset', () => {
  it('returns every edit-time bit to its default', () => {
    previewStage.set('clean');
    requestPreviewReveal('output-1');
    markPreviewChanged(false);

    resetPreviewStage();

    expect(get(previewStage)).toBe('authoring');
    expect(get(previewRevealRequest)).toBeNull();
    expect(get(previewUnseenChanges)).toBe(0);
  });
});
