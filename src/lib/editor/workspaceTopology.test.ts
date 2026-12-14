import { describe, it, expect } from 'vitest';
import {
  railsCollapseFor,
  resolveWorkspaceTopology,
  widthClassFor,
  isMediaMode,
  isCenterStage,
  isTabbedRail,
  isDefaultPolicy,
  GLOBAL_DEFAULT_TOPOLOGY,
  MEDIA_MODE_TOPOLOGY,
  type WidthClass,
} from './workspaceTopology';
import type { DesktopLayout } from '@/stores/settingsStore';
import type { SceneModeId } from '@/components/scene-editor/airy/modes';

describe('width classes', () => {
  it('bands the viewport at the points where the layout can no longer fit', () => {
    expect(widthClassFor(1920)).toBe('wide');
    expect(widthClassFor(1280)).toBe('wide');
    expect(widthClassFor(1279)).toBe('laptop');
    expect(widthClassFor(1024)).toBe('laptop');
    // Tailwind's lg boundary — below it the editor collapses to tabs.
    expect(widthClassFor(1023)).toBe('tablet');
    expect(widthClassFor(768)).toBe('tablet');
    expect(widthClassFor(767)).toBe('narrow');
    expect(widthClassFor(375)).toBe('narrow');
  });
});

describe('media modes', () => {
  it('treats exactly Image and Video as media', () => {
    expect(isMediaMode('image')).toBe(true);
    expect(isMediaMode('video')).toBe(true);
    for (const mode of ['decision', 'slides', 'quiz', 'custom'] as SceneModeId[]) {
      expect(isMediaMode(mode)).toBe(false);
    }
    expect(isMediaMode(null)).toBe(false);
    expect(isMediaMode(undefined)).toBe(false);
  });
});

describe('topology precedence', () => {
  const widths: WidthClass[] = ['wide', 'laptop'];

  it('defaults prose Modes to the tabbed rail', () => {
    for (const w of widths) {
      for (const mode of ['decision', 'slides', 'quiz', 'custom'] as SceneModeId[]) {
        expect(resolveWorkspaceTopology({ setting: null, mode, widthClass: w })).toBe(
          GLOBAL_DEFAULT_TOPOLOGY
        );
      }
    }
  });

  it('defaults Image and Video to the centre stage', () => {
    for (const w of widths) {
      for (const mode of ['image', 'video'] as SceneModeId[]) {
        expect(resolveWorkspaceTopology({ setting: null, mode, widthClass: w })).toBe(
          MEDIA_MODE_TOPOLOGY
        );
      }
    }
  });

  it('lets a deliberate override beat the per-Mode default', () => {
    // panes/split/center-stage are real choices and apply to every Mode.
    expect(resolveWorkspaceTopology({ setting: 'panes', mode: 'video', widthClass: 'wide' })).toBe(
      'panes'
    );
    expect(resolveWorkspaceTopology({ setting: 'split', mode: 'image', widthClass: 'wide' })).toBe(
      'split'
    );
  });

  it('treats the default value as the default POLICY, not a bare arrangement', () => {
    // The settings store always holds a concrete value, so "preview-tab" cannot
    // be distinguished from "never chose" — and the owner's decision is that the
    // default IS the pairing: tab for prose, centre stage for media.
    expect(
      resolveWorkspaceTopology({ setting: 'preview-tab', mode: 'image', widthClass: 'wide' })
    ).toBe('center-stage');
    expect(
      resolveWorkspaceTopology({ setting: 'preview-tab', mode: 'decision', widthClass: 'wide' })
    ).toBe('preview-tab');
  });

  it('lets an explicit choice beat the global default for prose', () => {
    expect(
      resolveWorkspaceTopology({ setting: 'center-stage', mode: 'decision', widthClass: 'wide' })
    ).toBe('center-stage');
  });

  it('falls back to the global default when the Mode is unknown', () => {
    expect(resolveWorkspaceTopology({ setting: null, mode: null, widthClass: 'wide' })).toBe(
      GLOBAL_DEFAULT_TOPOLOGY
    );
    expect(resolveWorkspaceTopology({ setting: null, mode: undefined, widthClass: 'laptop' })).toBe(
      GLOBAL_DEFAULT_TOPOLOGY
    );
  });
});

describe('width overrides', () => {
  // Owner, 2026-08-17 (option D): a tablet USED to drop the centre stage to the
  // tabbed rail. That made a media Scene stop being a stage and become markup at
  // 1023px — the same Mode meaning different things at different widths, with
  // nothing explaining the switch. Two COLLAPSED rails cost ~72px and fit, so
  // the stage stays and the rails step aside instead.
  it('KEEPS the centre stage on a tablet — the rails collapse instead', () => {
    expect(resolveWorkspaceTopology({ setting: null, mode: 'image', widthClass: 'tablet' })).toBe(
      'center-stage'
    );
    expect(
      resolveWorkspaceTopology({ setting: 'center-stage', mode: 'decision', widthClass: 'tablet' })
    ).toBe('center-stage');
  });

  it('leaves the other topologies alone on a tablet', () => {
    for (const setting of ['panes', 'split', 'preview-tab'] as DesktopLayout[]) {
      expect(resolveWorkspaceTopology({ setting, mode: 'decision', widthClass: 'tablet' })).toBe(
        setting
      );
    }
  });

  it('is an override, not a re-choice — widening restores the choice', () => {
    const chosen: DesktopLayout = 'center-stage';
    expect(resolveWorkspaceTopology({ setting: chosen, mode: 'image', widthClass: 'tablet' })).toBe(
      'center-stage'
    );
    // The setting itself is untouched, so returning to a wide window resolves
    // back to what the author picked.
    expect(resolveWorkspaceTopology({ setting: chosen, mode: 'image', widthClass: 'wide' })).toBe(
      'center-stage'
    );
  });

  it('returns the resolved topology unchanged at narrow widths', () => {
    // The host's Write/Preview/Inspect tabs own narrow layout for every
    // topology; the resolved value only decides what the Preview tab shows.
    expect(resolveWorkspaceTopology({ setting: null, mode: 'image', widthClass: 'narrow' })).toBe(
      MEDIA_MODE_TOPOLOGY
    );
    expect(
      resolveWorkspaceTopology({ setting: null, mode: 'decision', widthClass: 'narrow' })
    ).toBe(GLOBAL_DEFAULT_TOPOLOGY);
  });
});

describe('default policy detection', () => {
  it('counts null and the default value as the policy', () => {
    expect(isDefaultPolicy(null)).toBe(true);
    expect(isDefaultPolicy('preview-tab')).toBe(true);
    expect(isDefaultPolicy('center-stage')).toBe(false);
    expect(isDefaultPolicy('panes')).toBe(false);
    expect(isDefaultPolicy('split')).toBe(false);
  });
});

describe('topology predicates', () => {
  it('identifies where the Preview lives', () => {
    expect(isCenterStage('center-stage')).toBe(true);
    expect(isCenterStage('preview-tab')).toBe(false);
    expect(isTabbedRail('preview-tab')).toBe(true);
    expect(isTabbedRail('panes')).toBe(false);
  });
});

describe('railsCollapseFor — option D (owner, 2026-08-17)', () => {
  it('collapses both rails only where a centre stage needs the width', () => {
    expect(railsCollapseFor('center-stage', 'tablet')).toBe(true);
  });

  it('leaves the rails alone where the stage already fits', () => {
    expect(railsCollapseFor('center-stage', 'wide')).toBe(false);
    expect(railsCollapseFor('center-stage', 'laptop')).toBe(false);
  });

  it('does not fire below the tablet band — tabs own that width', () => {
    expect(railsCollapseFor('center-stage', 'narrow')).toBe(false);
  });

  // Deliberately topology-INDEPENDENT. Scoping it to center-stage looked
  // tighter but left every other topology's 300px aside minimum in force, which
  // squeezes the centre to ~230px at 768. The band collapses both rails whatever
  // the Mode.
  it('applies at the tablet band in EVERY topology, or the centre is squeezed', () => {
    for (const layout of ['center-stage', 'preview-tab', 'panes', 'split'] as DesktopLayout[]) {
      expect(railsCollapseFor(layout, 'tablet')).toBe(true);
      expect(railsCollapseFor(layout, 'wide')).toBe(false);
    }
  });
});
