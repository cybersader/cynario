/**
 * Diagrams for the other two spatial settings (owner, 2026-08-17: "use them
 * where it makes sense and names only where it doesn't", and "the settings could
 * probably be made to be wider").
 *
 * Where it makes sense: **Layout direction** — both option names literally
 * describe a picture — and **Mobile layout**, where the whole difference between
 * the three is the shape of the phone's bottom edge.
 *
 * Where it doesn't: **Layout engine** (ELK vs Dagre) is an algorithm choice with
 * no shape to draw, so it stays a named Select. A test below pins that, because
 * "add thumbnails everywhere" is the easy wrong reading of the ask.
 *
 * Presentation-only: no new persisted key, no policy-version bump.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';
import BuilderSettings from './BuilderSettings.svelte';
import { settings, resetSettings, mobileLayoutLabels } from '@/stores/settingsStore';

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

const cards = (t: HTMLElement, attr: string) => [
  ...t.querySelectorAll<HTMLButtonElement>(`[${attr}]`),
];

describe('layout direction', () => {
  it('offers both directions as diagrams in a named group', () => {
    const t = mountSettings();
    const found = cards(t, 'data-layout-direction');
    expect(found.map((c) => c.dataset.layoutDirection)).toEqual(['TB', 'LR']);
    for (const card of found) {
      expect(card.querySelector('[aria-hidden="true"]')).not.toBeNull();
      // Icon-only cards since the Settings workbench: the name is the accessible label.
      expect(card.getAttribute('aria-label')?.trim().length).toBeGreaterThan(0);
    }
    const group = t.querySelector('[aria-label="Layout direction"]')!;
    expect(group.getAttribute('role')).toBe('group');
  });

  it('marks the current direction and switches on click, without a policy bump', () => {
    const t = mountSettings();
    const before = get(settings).workspacePolicyVersion;
    expect(
      cards(t, 'data-layout-direction').filter((c) => c.getAttribute('aria-pressed') === 'true')
    ).toHaveLength(1);

    cards(t, 'data-layout-direction')
      .find((c) => c.dataset.layoutDirection === 'LR')!
      .click();
    flushSync();

    expect(get(settings).layoutDirection).toBe('LR');
    expect(JSON.parse(localStorage.getItem('cynario_settings') ?? '{}').layoutDirection).toBe('LR');
    expect(get(settings).workspacePolicyVersion).toBe(before);
  });
});

describe('mobile layout', () => {
  it('offers every layout as a diagram, in the canonical order', () => {
    const t = mountSettings();
    const found = cards(t, 'data-mobile-layout');
    expect(found.map((c) => c.dataset.mobileLayout)).toEqual(Object.keys(mobileLayoutLabels));
    for (const card of found) {
      expect(card.querySelector('[aria-hidden="true"]')).not.toBeNull();
    }
    expect(t.querySelector('[aria-label="Mobile layout"]')?.getAttribute('role')).toBe('group');
  });

  it('switches on click and persists', () => {
    const t = mountSettings();
    cards(t, 'data-mobile-layout')
      .find((c) => c.dataset.mobileLayout === 'dock')!
      .click();
    flushSync();

    expect(get(settings).mobileLayout).toBe('dock');
    expect(JSON.parse(localStorage.getItem('cynario_settings') ?? '{}').mobileLayout).toBe('dock');
  });
});

describe('names only where a diagram would not help', () => {
  it('leaves the layout ENGINE as a named control — an algorithm has no shape', () => {
    const t = mountSettings();
    // Still a real form control, not a card grid.
    expect(t.querySelector('#setting-layout-engine')?.tagName).toBe('SELECT');
    expect(t.querySelector('[data-layout-engine]')).toBeNull();
  });
});
