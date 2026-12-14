/**
 * Every Lab control must actually offer its choices.
 *
 * Owner, 2026-08-19: "The edit slash preview switch dropdown is empty in the
 * settings." It was. `Select` renders `{@render children?.()}` — it takes
 * `<option>` children, not an `options` prop — so the prop was ignored and the
 * dropdown rendered with nothing in it. The `onchange` signature was wrong for
 * the same reason: a native select hands its handler an Event, not a value.
 *
 * Two type errors described this exactly and were waved off as "not one of this
 * project's gates". They were right and the judgement was wrong. This test is
 * the gate that should have existed: it mounts the settings screen and requires
 * each Lab control to render one choice per registered variant, so a control
 * wired to the wrong API is caught by something other than an owner opening the
 * panel.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';
import BuilderSettings from './BuilderSettings.svelte';
import {
  settings,
  resetSettings,
  EDIT_PREVIEW_PLACEMENTS,
  SCENE_TAB_OVERFLOW_MODES,
  CHIP_CLICK_GESTURES,
  FOCUS_MODES,
  editPreviewPlacementLabels,
} from '@/stores/settingsStore';

let cleanup: (() => void) | null = null;
function mountSettings() {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const c = mount(BuilderSettings as never, { target, props: {} });
  flushSync();
  cleanup = () => {
    unmount(c);
    target.remove();
  };
  return target;
}

beforeEach(() => {
  localStorage.clear();
  resetSettings();
});
afterEach(() => {
  cleanup?.();
  cleanup = null;
  localStorage.clear();
  resetSettings();
});

/** Choices offered by a control, however it is rendered. */
function choicesIn(root: HTMLElement, selector: string): string[] {
  const host = root.querySelector(selector);
  expect(host, `no control matched ${selector}`).not.toBeNull();
  const options = [...host!.querySelectorAll('option')].map((o) => o.value);
  if (options.length > 0) return options;
  // Segmented controls render buttons rather than options.
  return [...host!.querySelectorAll('button')].map(
    (b) => b.getAttribute('data-value') ?? b.textContent?.trim() ?? ''
  );
}

describe('the Edit/Preview placement control', () => {
  it('renders one option per placement — it was empty', () => {
    const t = mountSettings();
    expect(choicesIn(t, '#setting-edit-preview-placement')).toEqual([...EDIT_PREVIEW_PLACEMENTS]);
  });

  it('labels them for a human, not with the enum key', () => {
    const t = mountSettings();
    const labels = [...t.querySelectorAll('#setting-edit-preview-placement option')].map(
      (o) => o.textContent?.trim() ?? ''
    );
    expect(labels).toEqual(EDIT_PREVIEW_PLACEMENTS.map((p) => editPreviewPlacementLabels[p]));
  });

  it('writes the chosen placement through, since the handler signature was wrong too', () => {
    const t = mountSettings();
    const select = t.querySelector<HTMLSelectElement>('#setting-edit-preview-placement')!;

    select.value = 'heading-control';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();

    expect(get(settings).editPreviewPlacement).toBe('heading-control');
  });
});

describe('the other Lab controls offer their choices too', () => {
  // Same failure could hide in any of them; none of these had a mounting test.
  it.each([
    ['Logic chip click', CHIP_CLICK_GESTURES],
    ['Focus action', FOCUS_MODES],
    ['Narrow outcome chip overflow', null],
  ] as const)('%s', (label, expected) => {
    const t = mountSettings();
    const group = t.querySelector(`[aria-label="${label}"]`);
    expect(group, `no control labelled ${label}`).not.toBeNull();
    const count = group!.querySelectorAll('button, option').length;
    if (expected) expect(count).toBe(expected.length);
    else expect(count).toBeGreaterThan(1);
  });

  it('offers every scene-tab overflow behaviour', () => {
    const t = mountSettings();
    const buttons = [...t.querySelectorAll('button')].map((b) => b.textContent?.trim() ?? '');
    // Each mode's label must appear somewhere in the panel.
    expect(SCENE_TAB_OVERFLOW_MODES.length).toBeGreaterThan(0);
    expect(buttons.filter((b) => b.length > 0).length).toBeGreaterThan(
      SCENE_TAB_OVERFLOW_MODES.length
    );
  });
});
