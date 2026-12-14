/**
 * Desktop-layout picker — cards with diagrams instead of a names-only dropdown
 * (owner, 2026-08-17: "it'd be nice if you had squares that show generally what
 * that even means... rather than just a dropdown with the names", and
 * "use them where it makes sense and names only where it doesn't").
 *
 * Presentation-only by design: no new persisted key, no policy-version bump. A
 * bump would discard the author's saved layout override exactly once, which is a
 * high price for changing how a control LOOKS.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';
import BuilderSettings from './BuilderSettings.svelte';
import { settings, resetSettings, desktopLayoutLabels } from '@/stores/settingsStore';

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

const cards = (t: HTMLElement) => [
  ...t.querySelectorAll<HTMLButtonElement>('[data-desktop-layout]'),
];

describe('the picker', () => {
  it('offers every layout, in the canonical order, each with a diagram and a label', () => {
    const t = mountSettings();
    const found = cards(t);
    expect(found.map((c) => c.dataset.desktopLayout)).toEqual(Object.keys(desktopLayoutLabels));
    for (const card of found) {
      // The drawing is decorative — the card already carries a real text label,
      // so the diagram must not compete with it for a screen reader.
      expect(card.querySelector('[aria-hidden="true"]')).not.toBeNull();
      // Icon-only cards since the Settings workbench: the name is the accessible label.
      expect(card.getAttribute('aria-label')?.trim().length).toBeGreaterThan(0);
    }
  });

  it('names the group so the cards are not four unlabelled buttons', () => {
    const t = mountSettings();
    const group = t.querySelector('#setting-desktop-layout')!;
    expect(group.getAttribute('role')).toBe('group');
    expect(group.getAttribute('aria-label')).toBe('Desktop layout');
  });

  it('marks the current layout as pressed', () => {
    const t = mountSettings();
    const pressed = cards(t).filter((c) => c.getAttribute('aria-pressed') === 'true');
    expect(pressed).toHaveLength(1);
    expect(pressed[0].dataset.desktopLayout).toBe(get(settings).desktopLayout);
  });
});

describe('choosing one', () => {
  it('updates the store and persists, without bumping the policy version', () => {
    const t = mountSettings();
    const before = get(settings).workspacePolicyVersion;
    const target = cards(t).find((c) => c.dataset.desktopLayout === 'panes')!;

    target.click();
    flushSync();

    expect(get(settings).desktopLayout).toBe('panes');
    const stored = JSON.parse(localStorage.getItem('cynario_settings') ?? '{}');
    expect(stored.desktopLayout).toBe('panes');
    // A bump here would silently discard the override the author just made.
    expect(get(settings).workspacePolicyVersion).toBe(before);
  });

  it('moves the pressed state to the chosen card', () => {
    const t = mountSettings();
    cards(t)
      .find((c) => c.dataset.desktopLayout === 'split')!
      .click();
    flushSync();
    const pressed = cards(t).filter((c) => c.getAttribute('aria-pressed') === 'true');
    expect(pressed).toHaveLength(1);
    expect(pressed[0].dataset.desktopLayout).toBe('split');
  });
});

describe('honesty about what the diagrams claim', () => {
  it('says Preview tab is a POLICY, since Image and Video override it', () => {
    // A single diagram for `preview-tab` would over-promise: prose Scenes resolve
    // to it, but Image and Video resolve to centre stage. The copy has to carry
    // what the picture cannot.
    const t = mountSettings();
    // Collapse whitespace: the copy wraps, so raw textContent carries newlines
    // and indentation wherever the source happened to break.
    const text = (t.textContent ?? '').replace(/\s+/g, ' ');
    expect(text).toContain('Image and Video Scenes open on the centre stage regardless');
    expect(text).toContain('policy rather than a single fixed shape');
  });

  it('says the diagrams exclude the Explorer, which this setting does not move', () => {
    const t = mountSettings();
    expect((t.textContent ?? '').replace(/\s+/g, ' ')).toContain(
      'not the Explorer, which this setting does not move'
    );
  });
});
