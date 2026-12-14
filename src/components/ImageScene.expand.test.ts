/**
 * Image stage Expand — the Mode-local half of option C (owner, 2026-08-17).
 *
 * Removing the global `Full` rung only pays off if the thing it half-did lives
 * somewhere honest. Video already had this toggle; Image did not, so without
 * this the decision would have left Image strictly worse off.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import ImageScene from './ImageScene.svelte';

let cleanup: (() => void) | null = null;
function mountScene(props: Record<string, unknown>) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const c = mount(ImageScene as never, { target, props });
  flushSync();
  cleanup = () => {
    unmount(c);
    target.remove();
  };
  return target;
}
afterEach(() => {
  cleanup?.();
  cleanup = null;
});

const editProps = (extra: Record<string, unknown> = {}) => ({
  mode: 'edit',
  config: null,
  resolved: null,
  hotspots: [],
  authoringViewportWidth: 900,
  authoringViewportHeight: 500,
  ...extra,
});

const toggle = (t: HTMLElement) => t.querySelector<HTMLButtonElement>('[data-image-stage-toggle]');
const sizeMode = (t: HTMLElement) =>
  t.querySelector<HTMLElement>('[data-image-stage-size]')?.dataset.imageStageSize;

describe('Image stage Expand', () => {
  it('offers the toggle in the authoring toolbar, where sizing is looked for', () => {
    const t = mountScene(editProps());
    const b = toggle(t);
    expect(b).toBeTruthy();
    expect(b!.getAttribute('aria-label')).toBe('Expand image stage');
  });

  it('starts fitted and toggles to expanded and back', () => {
    const t = mountScene(editProps());
    expect(sizeMode(t)).toBe('fit');
    toggle(t)!.click();
    flushSync();
    expect(sizeMode(t)).toBe('expanded');
    expect(toggle(t)!.getAttribute('aria-label')).toBe('Fit image stage');
    toggle(t)!.click();
    flushSync();
    expect(sizeMode(t)).toBe('fit');
  });

  it('is authoring-only — a reader never sees a stage-sizing control', () => {
    const t = mountScene(editProps({ mode: 'play' }));
    expect(toggle(t)).toBeNull();
  });
});
