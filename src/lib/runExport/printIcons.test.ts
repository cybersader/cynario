import { flushSync, mount, unmount, type Component } from 'svelte';
import { describe, expect, it } from 'vitest';
import NarrativeSceneGlyph from '@/components/scenario-map/NarrativeSceneGlyph.svelte';
import type { NarrativeSceneKind } from '@/lib/scenarioTopology';
import { sceneGlyph } from './printIcons';

const shapes = (svg: Element) =>
  [...svg.children].map((c) => [
    c.tagName.toLowerCase(),
    Object.fromEntries([...c.attributes].map((a) => [a.name, a.value])),
  ]);

describe('print scene glyphs', () => {
  it('draw the same shapes as the Narrative Map glyphs', () => {
    for (const kind of ['start', 'decision', 'slides', 'other', 'ending', 'failure'] as const) {
      const target = document.createElement('div');
      const view = mount(
        NarrativeSceneGlyph as unknown as Component<{ kind: NarrativeSceneKind }>,
        {
          target,
          props: { kind },
        }
      );
      flushSync();
      expect(shapes(sceneGlyph(document, kind))).toEqual(shapes(target.querySelector('svg')!));
      void unmount(view);
    }
  });
});
