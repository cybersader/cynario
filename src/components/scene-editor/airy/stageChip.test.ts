/**
 * The `[label](video:stage)` chip — jump from the marker to the stage that
 * edits it (owner, 2026-08-17: "if you're hovering over the video markup, if you
 * could hit a button that automatically brings up the preview where you'd
 * actually edit it").
 */
import { describe, it, expect, vi } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { get } from 'svelte/store';
import { scanStageMarkers, logicChips } from './logicChips';
import {
  previewStage,
  previewRevealRequest,
  resetPreviewStage,
  requestPreviewReveal,
} from './previewStage';

function makeView(doc: string, ext: unknown) {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  return new EditorView({
    state: EditorState.create({ doc, extensions: [ext as never] }),
    parent,
  });
}

describe('scanStageMarkers — the singleton stage marker', () => {
  it('finds the marker and reports its span', () => {
    const doc = 'Intro.\n\n[Video](video:stage)\n\nOutro.';
    const found = scanStageMarkers(doc);
    expect(found).toHaveLength(1);
    expect(found[0].label).toBe('Video');
    expect(doc.slice(found[0].from, found[0].to)).toBe('[Video](video:stage)');
  });

  it('fails CLOSED on any other video target — a Scene has one stage', () => {
    expect(scanStageMarkers('[x](video:zzz)')).toEqual([]);
    expect(scanStageMarkers('[x](video:stage2)')).toEqual([]);
    expect(scanStageMarkers('[x](video:)')).toEqual([]);
  });

  it('is cheap when the document has no video marker at all', () => {
    expect(scanStageMarkers('plain prose, no markers')).toEqual([]);
  });
});

describe('the chip', () => {
  it('replaces the marker with a clickable chip, leaving the doc byte-identical', () => {
    const doc = 'Watch [Video](video:stage) now.';
    const view = makeView(doc, logicChips({ engine: 'markdoc' }));
    const chip = view.dom.querySelector('.cy-chip-stage');
    expect(chip).toBeTruthy();
    expect(chip!.textContent).toContain('Video');
    expect(view.state.doc.toString()).toBe(doc);
    view.destroy();
  });

  it('calls back on click', () => {
    const onStageClick = vi.fn();
    // Prose before the marker: a caret parked at offset 0 TOUCHES a marker that
    // starts there, and reveal-raw-on-cursor correctly un-chips it.
    const view = makeView(
      'Watch [Video](video:stage)',
      logicChips({ engine: 'markdoc', onStageClick })
    );
    const chip = view.dom.querySelector('.cy-chip-stage')!;
    chip.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(onStageClick).toHaveBeenCalledTimes(1);
    view.destroy();
  });
});

describe('what the click does', () => {
  it('lands on the AUTHORING rung and asks for the stage to be revealed', () => {
    resetPreviewStage();
    previewStage.set('clean');

    // The wiring SceneSource performs.
    previewStage.set('authoring');
    const before = get(previewRevealRequest)?.nonce ?? 0;
    requestPreviewReveal('video:stage', 'navigation');

    expect(get(previewStage)).toBe('authoring');
    const req = get(previewRevealRequest);
    expect(req?.targetId).toBe('video:stage');
    // Navigation intent is what stops it landing on a hidden surface.
    expect(req?.intent).toBe('navigation');
    expect(req!.nonce).toBeGreaterThan(before);
    resetPreviewStage();
  });
});
