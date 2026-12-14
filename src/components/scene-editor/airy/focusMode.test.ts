/**
 * Focus mode — the Lab axis for the cramped deep-work space.
 *
 * Owner report: "Deep-work space is CRAMPED — a logic block with a lot in it +
 * the player-preview below forces scroll-WITHIN the logic block; the only ways
 * to get room are the drag-resize handle or collapse-to-side."
 *
 * How much should vanish is a taste question under real work, so the shapes
 * ship side by side (owner, 2026-08-19: "do both of those as experimental
 * options"). What is pinned here is the setting contract and the safety rules
 * that make a panel-hiding mode safe to try: it is opt-in, it never writes to
 * the panel stores, and it is always one keystroke from over.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { get } from 'svelte/store';
import {
  FOCUS_MODES,
  focusModeLabels,
  normalizeFocusMode,
  settings,
  resetSettings,
} from '@/stores/settingsStore';
import { inspectorPanel, explorerPanel } from '@/stores/panelStore';

beforeEach(() => {
  localStorage.clear();
  resetSettings();
});
afterEach(() => {
  localStorage.clear();
  resetSettings();
});

describe('the setting', () => {
  it('offers every shape and defaults to off, so nothing changes unopted', () => {
    expect([...FOCUS_MODES]).toEqual(['off', 'hide-rails', 'centre-only']);
    expect(normalizeFocusMode(undefined)).toBe('off');
    expect(get(settings).focusMode).toBe('off');
  });

  it('rejects anything that is not a shape it knows', () => {
    for (const bad of ['fullscreen', 3, null, {}, 'OFF']) {
      expect(normalizeFocusMode(bad)).toBe('off');
    }
  });

  it('names each shape by what it clears away, not by a code word', () => {
    // The author picks this from the label alone, so the label has to carry the
    // whole difference.
    expect(focusModeLabels['hide-rails']).toContain('rails');
    expect(focusModeLabels['centre-only']).toContain('preview');
    expect(focusModeLabels.off).toContain('default');
  });

  it('persists the author’s choice', () => {
    settings.update((s) => ({ ...s, focusMode: 'centre-only' }));
    expect(JSON.parse(localStorage.getItem('cynario_settings') ?? '{}').focusMode).toBe(
      'centre-only'
    );
  });
});

describe('the safety rule that makes it try-able', () => {
  it('leaves the author’s own collapse state alone', () => {
    // Focus is DISPLAY-only: it must never write through to the panel stores,
    // or leaving focus would "restore" rails the author had deliberately
    // collapsed — and widening the window would strand them collapsed.
    inspectorPanel.setCollapsed(true);
    explorerPanel.setCollapsed(false);

    settings.update((s) => ({ ...s, focusMode: 'hide-rails' }));

    expect(get(inspectorPanel).collapsed).toBe(true);
    expect(get(explorerPanel).collapsed).toBe(false);
  });
});

// The engaged behaviour itself (rails step aside, preview hides for
// centre-only, Escape leaves, the header button appears only when opted in)
// lives in AiryEditor and is covered by its render suite — mounting the whole
// editor here would test the harness more than the rule.
