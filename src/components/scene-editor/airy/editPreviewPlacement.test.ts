/**
 * Edit/Preview placement — several placements behind a Lab setting (owner,
 * 2026-08-17: "have as many different behaviors as possible and differentiate
 * them in experimental part of settings").
 *
 * The complaint underneath: the switch sits far right, "not sure where somebody
 * would mentally model that normally being".
 *
 * The constraint that shapes the whole thing: `PreviewSection` is shared by FOUR
 * topologies, so the control must arrive as PROPS from the centre-stage call
 * site. Read the setting inside the component and heading behaviour leaks into
 * preview-tab, panes and split.
 */
import { describe, it, expect, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { EDIT_PREVIEW_PLACEMENTS, normalizeEditPreviewPlacement } from '@/stores/settingsStore';
import EditPreviewSwitch from './EditPreviewSwitch.svelte';

function mountSwitch(props: Record<string, unknown>) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const c = mount(EditPreviewSwitch as never, { target, props });
  flushSync();
  return {
    target,
    destroy: () => {
      unmount(c);
      target.remove();
    },
  };
}

describe('the setting', () => {
  it('defaults to today’s position, so nothing moves without opting in', () => {
    expect(normalizeEditPreviewPlacement(undefined)).toBe('mode-bar');
  });

  it('offers every placement and rejects anything else', () => {
    expect([...EDIT_PREVIEW_PLACEMENTS]).toEqual([
      'mode-bar',
      'surface-header',
      'heading-control',
      'keyboard-only',
    ]);
    for (const bad of ['nope', 7, null, {}, 'MODE-BAR']) {
      expect(normalizeEditPreviewPlacement(bad)).toBe('mode-bar');
    }
  });
});

describe('the shared switch', () => {
  it('is one control reused by every placement, not a copy per placement', () => {
    const { target, destroy } = mountSwitch({ view: 'edit', onchange: () => {} });
    const group = target.querySelector('[role="group"]')!;
    expect(group.getAttribute('aria-label')).toBe('Centre stage');
    expect([...group.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual([
      'Edit',
      'Preview',
    ]);
    destroy();
  });

  it('reports which surface is showing', () => {
    const { target, destroy } = mountSwitch({ view: 'preview', onchange: () => {} });
    const pressed = [...target.querySelectorAll('button')].filter(
      (b) => b.getAttribute('aria-pressed') === 'true'
    );
    expect(pressed).toHaveLength(1);
    expect(pressed[0].textContent?.trim()).toBe('Preview');
    destroy();
  });

  it('asks the host to change rather than owning the state', () => {
    const onchange = vi.fn();
    const { target, destroy } = mountSwitch({ view: 'edit', onchange });
    [...target.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Preview')!
      .click();
    flushSync();
    expect(onchange).toHaveBeenCalledWith('preview');
    destroy();
  });
});

// ── the leak guard ──────────────────────────────────────────────────────────

import PreviewSection from './PreviewSection.svelte';
import type { ScenarioNode } from '@/types/scenario';

const NODE = {
  id: 'n1',
  type: 'node',
  position: { x: 0, y: 0 },
  data: { title: 'Scene', content: 'Hello' },
} as ScenarioNode;

function mountPreview(props: Record<string, unknown> = {}) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const c = mount(PreviewSection as never, {
    target,
    props: { node: NODE, mode: 'decision', view: 'preview', ...props },
  });
  flushSync();
  return {
    target,
    destroy: () => {
      unmount(c);
      target.remove();
    },
  };
}

const heading = (t: HTMLElement) =>
  [...t.querySelectorAll('span,button')].find((n) => n.textContent?.trim() === 'Player preview')!;

describe('placement cannot leak into the topologies that share PreviewSection', () => {
  it('a WRAPPER call site gets a plain heading, whatever the placement says', () => {
    // PreviewTabRail / InspectPreview / RightRailSplit render PreviewSection
    // without the control props. Even asking for heading-control here must do
    // nothing, because those topologies have no centre stage to switch.
    const { target, destroy } = mountPreview({ placement: 'heading-control' });
    const h = heading(target);
    expect(h.tagName).toBe('SPAN');
    expect(target.querySelector('[aria-label="Centre stage"]')).toBeNull();
    destroy();
  });

  it('surface-header renders nothing extra without a centre view', () => {
    const { target, destroy } = mountPreview({ placement: 'surface-header' });
    expect(target.querySelector('[aria-label="Centre stage"]')).toBeNull();
    destroy();
  });
});

describe('the centre-stage call site gets the variants', () => {
  it('heading-control turns the heading into a real button', () => {
    const onCenterView = vi.fn();
    const { target, destroy } = mountPreview({
      placement: 'heading-control',
      centerView: 'preview',
      onCenterView,
    });
    const h = heading(target) as HTMLButtonElement;
    expect(h.tagName).toBe('BUTTON');
    expect(h.getAttribute('title')).toMatch(/Switch between/);
    h.click();
    flushSync();
    // showing Preview → clicking the heading asks for Edit
    expect(onCenterView).toHaveBeenCalledWith('edit');
    destroy();
  });

  it('surface-header puts the switch beside the heading, leaving it a label', () => {
    const { target, destroy } = mountPreview({
      placement: 'surface-header',
      centerView: 'edit',
      onCenterView: () => {},
    });
    expect(heading(target).tagName).toBe('SPAN');
    expect(target.querySelector('[aria-label="Centre stage"]')).not.toBeNull();
    destroy();
  });

  it('mode-bar and keyboard-only leave the header alone', () => {
    for (const placement of ['mode-bar', 'keyboard-only'] as const) {
      const { target, destroy } = mountPreview({
        placement,
        centerView: 'edit',
        onCenterView: () => {},
      });
      expect(heading(target).tagName).toBe('SPAN');
      expect(target.querySelector('[aria-label="Centre stage"]')).toBeNull();
      destroy();
    }
  });
});
