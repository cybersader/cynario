/**
 * PerspectivePanel landing-lens tests (dd-2026-07-07 §4, L4). A Scene opens on
 * its Mode's `defaultLens`: the active (accent-underlined) tab in the lens strip
 * must be the Mode's declared landing lens. Seeded once per Scene, failing safe
 * to the first strip lens. Decision/Quiz → Paths, Slides/Custom → Rules, and
 * Video/Image → their contributed Regions body.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { currentScenario } from '@/stores/scenarioStore';
import type { Scenario, ScenarioNode } from '@/types/scenario';
import type { SceneModeId } from './modes';
import type { LensId } from './sceneLenses';
import PerspectivePanel from './PerspectivePanel.svelte';

function sceneNode(id: string, sceneMode: SceneModeId): ScenarioNode {
  return {
    id,
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: id, content: '', outputs: [], sceneMode },
  };
}
function scenarioWith(node: ScenarioNode): Scenario {
  return {
    id: 'scn-lens',
    version: '2',
    meta: { title: 'lens', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes: [node],
    edges: [],
  };
}

let cleanup: (() => void) | null = null;
function mountPanel(
  node: ScenarioNode,
  props: { initialLens?: LensId | null; onlenschange?: (lens: LensId) => void } = {}
) {
  currentScenario.set(scenarioWith(node));
  const target = document.createElement('div');
  document.body.appendChild(target);
  const comp = mount(PerspectivePanel as never, { target, props: { node, ...props } });
  cleanup = () => {
    unmount(comp);
    target.remove();
  };
  flushSync();
  return { target };
}
afterEach(() => {
  cleanup?.();
  cleanup = null;
  currentScenario.set(null);
});

/** The label of the accent-underlined (active) base-lens tab. */
function activeLensLabel(target: HTMLElement): string | undefined {
  const active = [
    ...target.querySelectorAll<HTMLButtonElement>('button[aria-current="true"]'),
  ].find(
    (b) => b.querySelector('span.rounded-sm') // base-lens tabs carry a family dot
  );
  return active?.textContent?.replace(/\d+$/, '').trim();
}

describe('PerspectivePanel — lands on the Mode default lens (L4)', () => {
  it('Decision → Paths', () => {
    const { target } = mountPanel(sceneNode('n1', 'decision'));
    expect(activeLensLabel(target)).toBe('Paths');
  });

  it('Quiz → Paths', () => {
    const { target } = mountPanel(sceneNode('n1', 'quiz'));
    expect(activeLensLabel(target)).toBe('Paths');
  });

  it('Slides → Rules', () => {
    const { target } = mountPanel(sceneNode('n1', 'slides'));
    expect(activeLensLabel(target)).toBe('Rules');
  });

  it('Custom → Rules', () => {
    const { target } = mountPanel(sceneNode('n1', 'custom'));
    expect(activeLensLabel(target)).toBe('Rules');
  });

  it('Video → Regions (its contributed, independently contained lens)', () => {
    const { target } = mountPanel(sceneNode('n1', 'video'));
    // the contributed Regions lens is appended AND is the landing tab
    expect(target.textContent).toContain('Regions');
    expect(activeLensLabel(target)).toBe('Regions');
    const scrollport = target.querySelector<HTMLElement>('[data-regions-scrollport="video"]');
    expect(scrollport).toBeTruthy();
    expect(scrollport!.classList.contains('overscroll-contain')).toBe(true);
  });

  it('Image → Regions (the spatial Image body, not Video timeline controls)', () => {
    const { target } = mountPanel(sceneNode('n1', 'image'));
    expect(activeLensLabel(target)).toBe('Regions');
    expect(target.querySelector('[data-regions-scrollport="image"]')).toBeTruthy();
    expect(target.querySelector('[data-image-regions-lens]')).toBeTruthy();
    expect(target.querySelector('[data-video-region-timeline]')).toBeNull();
  });

  it('restores an available persisted lens instead of the Mode default', () => {
    const { target } = mountPanel(sceneNode('n1', 'decision'), { initialLens: 'rules' });
    expect(activeLensLabel(target)).toBe('Rules');
  });

  it('falls back to the Mode default when the persisted lens is unavailable', () => {
    const { target } = mountPanel(sceneNode('n1', 'decision'), { initialLens: 'regions' });
    expect(activeLensLabel(target)).toBe('Paths');
  });

  it('makes the universal Facilitation lens reachable without changing a Mode default', () => {
    const { target } = mountPanel(sceneNode('n1', 'decision'));
    [...target.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Facilitation'))!
      .click();
    flushSync();

    expect(activeLensLabel(target)).toBe('Facilitation');
    expect(target.querySelector('[data-lens="facilitation"]')).toBeTruthy();
  });

  it('reports lens changes from the existing active-lens state', () => {
    const changes: LensId[] = [];
    const { target } = mountPanel(sceneNode('n1', 'decision'), {
      initialLens: 'rules',
      onlenschange: (lens) => changes.push(lens),
    });
    changes.length = 0;

    [...target.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Reads'))!
      .click();
    flushSync();

    expect(changes).toEqual(['reads']);
  });
});
