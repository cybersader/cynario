import { describe, it, expect } from 'vitest';
import {
  normalizeDesktopLayout,
  isDesktopLayout,
  desktopLayoutLabels,
  DESKTOP_LAYOUTS,
  WORKSPACE_POLICY_VERSION,
  DEFAULT_DESKTOP_LAYOUT,
  normalizeLivePreview,
  LIVE_PREVIEW_POLICY_VERSION,
  type DesktopLayout,
} from './settingsStore';

const CURRENT = WORKSPACE_POLICY_VERSION;

describe('desktop layout normalization', () => {
  it('keeps every shipped topology when the policy version is current', () => {
    for (const layout of DESKTOP_LAYOUTS) {
      expect(normalizeDesktopLayout(layout, CURRENT)).toBe(layout);
    }
  });

  it('falls back to the default for unrecognised or malformed values', () => {
    for (const bad of [undefined, null, '', 'not-a-layout', 42, { desktopLayout: 'split' }]) {
      expect(normalizeDesktopLayout(bad, CURRENT)).toBe(DEFAULT_DESKTOP_LAYOUT);
    }
  });

  it('defaults to the tabbed rail', () => {
    // The owner's 2026-08-15 decision; Image/Video deviate via the resolver,
    // not via this setting.
    expect(DEFAULT_DESKTOP_LAYOUT).toBe('preview-tab');
  });
});

describe('the one-time workspace-policy migration', () => {
  it('discards a layout stored under an older policy', () => {
    // Every existing session has 'panes' persisted, so without this nobody
    // would ever reach the decided default.
    expect(normalizeDesktopLayout('panes', undefined)).toBe('preview-tab');
    expect(normalizeDesktopLayout('panes', 0)).toBe('preview-tab');
    expect(normalizeDesktopLayout('split', CURRENT - 1)).toBe('preview-tab');
  });

  it('respects the author choice once it was made under the current policy', () => {
    // After the one-time move, picking a layout must stick.
    for (const layout of DESKTOP_LAYOUTS) {
      expect(normalizeDesktopLayout(layout, CURRENT)).toBe(layout);
    }
  });

  it('ignores a malformed policy version rather than trusting it', () => {
    expect(normalizeDesktopLayout('panes', 'two')).toBe('preview-tab');
    expect(normalizeDesktopLayout('panes', null)).toBe('preview-tab');
  });
});

describe('layout identification and labels', () => {
  it('identifies exactly the shipped topologies', () => {
    for (const layout of DESKTOP_LAYOUTS) expect(isDesktopLayout(layout)).toBe(true);
    for (const bad of ['prototype', '', undefined, null, 7]) {
      expect(isDesktopLayout(bad)).toBe(false);
    }
  });

  it('labels every layout, with no leftover prototype wording', () => {
    expect(Object.keys(desktopLayoutLabels).sort()).toEqual([...DESKTOP_LAYOUTS].sort());
    for (const label of Object.values(desktopLayoutLabels)) {
      expect(label).not.toMatch(/prototype/i);
    }
  });

  it('offers the default first in the picker', () => {
    const first = Object.keys(desktopLayoutLabels)[0] as DesktopLayout;
    expect(first).toBe(DEFAULT_DESKTOP_LAYOUT);
  });
});

// ── live preview's one-time graduation ───────────────────────────────────────

describe('the live-preview policy migration', () => {
  it('adopts the shipped default for a session from the Lab-flag era', () => {
    // Live preview launched as a Lab flag that was default OFF, so those
    // sessions carry `false` on disk and would never see the graduated feature.
    expect(normalizeLivePreview(false, undefined)).toBe(true);
    expect(normalizeLivePreview(false, 0)).toBe(true);
  });

  it('respects a choice made under the current policy — including off', () => {
    // The migration fires once; after it, turning live preview off must stick.
    expect(normalizeLivePreview(false, LIVE_PREVIEW_POLICY_VERSION)).toBe(false);
    expect(normalizeLivePreview(true, LIVE_PREVIEW_POLICY_VERSION)).toBe(true);
  });

  it('falls back to the default for a malformed value', () => {
    expect(normalizeLivePreview('yes', LIVE_PREVIEW_POLICY_VERSION)).toBe(true);
    expect(normalizeLivePreview(undefined, LIVE_PREVIEW_POLICY_VERSION)).toBe(true);
    expect(normalizeLivePreview(null, LIVE_PREVIEW_POLICY_VERSION)).toBe(true);
  });
});
