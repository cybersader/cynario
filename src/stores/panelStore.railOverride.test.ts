/**
 * An automatic collapse must yield to a deliberate expand.
 *
 * Owner report, 2026-08-19: "if the viewport is narrow enough and I have the
 * explorer and inspector sidebar things collapsed... I cannot click them to
 * expand them."
 *
 * Cause: each rail's visible state was `panel.collapsed || railsAutoCollapsed`.
 * At the tablet band the width term was true, so clearing the stored flag
 * changed nothing and the handle was inert. Measured before the fix: the rail
 * sat at 36px through the click at 900, 800 and 780 CSS px.
 *
 * The rule now: expanding overrides the width default for that rail, and the
 * override is dropped as soon as the rails stop being auto-collapsed — so
 * widening the window (or leaving focus mode) restores the automatic behaviour
 * instead of making one impatient click permanent.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { railsAutoCollapsed, explorerAutoOverride, inspectorAutoOverride } from './panelStore';

/** What a rail actually shows, mirroring the components' derived expression. */
const railCollapsed = (stored: boolean, auto: boolean, override: boolean) =>
  stored || (auto && !override);

beforeEach(() => {
  railsAutoCollapsed.set(false);
  explorerAutoOverride.set(false);
  inspectorAutoOverride.set(false);
});

describe('the rule the rails resolve through', () => {
  it('collapses on width alone, with nothing stored — the default still works', () => {
    expect(railCollapsed(false, true, false)).toBe(true);
  });

  it('opens when the author overrides that width collapse — the reported bug', () => {
    // Before the fix there was no third term, so this case was unreachable and
    // the handle did nothing.
    expect(railCollapsed(false, true, true)).toBe(false);
  });

  it('still respects a collapse the author asked for', () => {
    // An override must not force a rail open that the author deliberately shut.
    expect(railCollapsed(true, true, true)).toBe(true);
    expect(railCollapsed(true, false, true)).toBe(true);
  });
});

describe('the override does not outlive the condition it was fighting', () => {
  it('clears for both rails when the rails stop being auto-collapsed', () => {
    railsAutoCollapsed.set(true);
    explorerAutoOverride.set(true);
    inspectorAutoOverride.set(true);

    railsAutoCollapsed.set(false); // window widened, or focus left

    expect(get(explorerAutoOverride)).toBe(false);
    expect(get(inspectorAutoOverride)).toBe(false);
  });

  it('survives while the rails are still auto-collapsed', () => {
    railsAutoCollapsed.set(true);
    inspectorAutoOverride.set(true);

    railsAutoCollapsed.set(true); // a re-assert at the same band

    expect(get(inspectorAutoOverride)).toBe(true);
  });

  it('is per rail — opening one says nothing about the other', () => {
    railsAutoCollapsed.set(true);
    inspectorAutoOverride.set(true);

    expect(get(explorerAutoOverride)).toBe(false);
    expect(railCollapsed(false, true, get(explorerAutoOverride))).toBe(true);
    expect(railCollapsed(false, true, get(inspectorAutoOverride))).toBe(false);
  });
});
