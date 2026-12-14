import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import WalkthroughDemo from './WalkthroughDemo.svelte';

class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
  root = null;
  rootMargin = '0px';
  thresholds = [0.35];
}

let cleanup: (() => void) | null = null;

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', IntersectionObserverStub);
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockReturnValue({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => false,
    })
  );
});

afterEach(() => {
  cleanup?.();
  cleanup = null;
  vi.unstubAllGlobals();
});

describe('WalkthroughDemo homepage illustration', () => {
  it('renders a complete, inset envelope glyph instead of the fragment-prone branch mark', () => {
    const target = document.createElement('div');
    document.body.appendChild(target);
    const component = mount(WalkthroughDemo as never, { target, props: {} });
    flushSync();
    cleanup = () => {
      unmount(component);
      target.remove();
    };

    const icon = target.querySelector<SVGElement>('[data-wt-email-icon]');
    const path = icon?.querySelector('path');

    expect(icon).toBeTruthy();
    expect(target.querySelectorAll('[data-wt-email-icon]')).toHaveLength(1);
    expect(icon?.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(path?.getAttribute('d')).toBe(
      'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 7l9 6 9-6'
    );
    expect(path?.getAttribute('stroke')).toBe('#fff');
    expect(path?.getAttribute('stroke-width')).toBe('2.4');
  });

  it('shows the Builder Scenes rail as three flat peer rows', () => {
    const target = document.createElement('div');
    document.body.appendChild(target);
    const component = mount(WalkthroughDemo as never, { target, props: {} });
    flushSync();
    cleanup = () => {
      unmount(component);
      target.remove();
    };

    const rail = target.querySelector<HTMLElement>('[data-wt-scenes-rail]');
    const rows = [...(rail?.querySelectorAll<HTMLElement>(':scope > [data-wt-scene-row]') ?? [])];

    expect(rail).toBeTruthy();
    expect(rows).toHaveLength(3);
    expect(
      rows.map((row) =>
        row.querySelector<HTMLElement>('[data-wt-scene-title]')?.textContent?.trim()
      )
    ).toEqual(['Suspicious email', 'Reported', 'Funds wired']);
    expect(rail?.textContent).not.toContain('Verify sender');
    const canvas = target.querySelector('.wt-panel-canvas');
    // The canvas stays simple: three unlabeled colored scenes (decision, success, failure).
    const nodes = [...canvas!.querySelectorAll<HTMLElement>('.wt-mini-node')];
    expect(nodes.map((node) => node.textContent?.trim())).toEqual(['', '', '']);
    expect(nodes.map((node) => node.style.background)).toEqual([
      'rgb(var(--graph-decision))',
      'rgb(var(--graph-success))',
      'rgb(var(--graph-failure))',
    ]);
    expect(canvas!.querySelectorAll('.wt-mini-edges path')).toHaveLength(2);
  });

  it('shows the same live scene on both screens and keeps notes on the presenter console', () => {
    let enter!: () => void;
    let nextFrame!: FrameRequestCallback;
    vi.stubGlobal(
      'IntersectionObserver',
      class extends IntersectionObserverStub {
        constructor(
          callback: (entries: Pick<IntersectionObserverEntry, 'isIntersecting'>[]) => void
        ) {
          super();
          enter = () => callback([{ isIntersecting: true }]);
        }
      }
    );
    vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => {
      nextFrame = frame;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const target = document.createElement('div');
    const component = mount(WalkthroughDemo as never, { target });
    cleanup = () => {
      unmount(component);
    };
    flushSync();
    enter();
    const seek = (seconds: number) => flushSync(() => nextFrame(100 + seconds * 1000));
    seek(0);
    seek(31);
    expect(target.querySelector('.wt-title')?.textContent?.trim()).toBe('Make slides');
    for (const [seconds, scene] of [
      [36, 'Suspicious email'],
      [40, 'Transfer stopped'],
    ] as const) {
      seek(seconds);
      expect(target.querySelector('.wt-title')?.textContent?.trim()).toBe(
        'Run it live with a group'
      );
      expect(target.querySelector('.wt-console')?.textContent).toContain(scene);
      expect(target.querySelector('.wt-console')?.textContent).toContain('Private notes');
      expect(target.querySelector('.wt-phone')?.textContent).toContain(scene);
      expect(target.querySelector('.wt-phone')?.textContent).not.toContain('Private notes');
    }
  });

  it('keeps node icons above a readable pixel floor at narrow stage widths', () => {
    const source = readFileSync(resolve('src/components/WalkthroughDemo.svelte'), 'utf8');

    expect(source).toMatch(/width:\s*clamp\(10px, 2\.4cqw, 20px\)/);
    expect(source).toMatch(/height:\s*clamp\(10px, 2\.4cqw, 20px\)/);
    expect(source).toMatch(/\.wt-node-ic\s*\{[^}]*overflow:\s*visible;/s);
  });

  it('describes building playable branching scenarios', () => {
    const source = readFileSync(resolve('src/components/WalkthroughDemo.svelte'), 'utf8');

    expect(source).toContain('Building a branching scenario');
    expect(source).toContain('Build scenarios people can play through');
    expect(source).not.toContain('Build a branching decision');
  });

  it('uses product-native navigation copy for the video hotspot', () => {
    const source = readFileSync(resolve('src/components/WalkthroughDemo.svelte'), 'utf8');

    expect(source).toContain('Next Scene →');
    expect(source).not.toContain('Suspicious link →');
  });
});
