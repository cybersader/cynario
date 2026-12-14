import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { parseDeck, type Deck } from '@/lib/slides/parseDeck';
import type { SlidesPosition } from '@/lib/slides/presenterAdapter';
import { CONTROLLED_REVEAL_SCRIPT } from '@/lib/slides/revealAssets';
import SlidesView from './SlidesView.svelte';
import SlidesViewHarness from './SlidesView.controlled.test-harness.svelte';

const DECK_SOURCE = `# First

--

## Selected vertical

---

# Final`;
const DECK = parseDeck(DECK_SOURCE);

interface Settlement {
  position: SlidesPosition;
  generation: number;
}

interface HarnessApi {
  request(next: { deck?: Deck; position: unknown; generation: unknown }): void;
}

const mounted: Array<{ component: ReturnType<typeof mount>; target: HTMLElement }> = [];

function render(component: unknown, props: Record<string, unknown>) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const instance = mount(component as never, { target, props });
  mounted.push({ component: instance, target });
  flushSync();
  return { target, instance };
}

/** The newest slide document: during an ordinary switch it loads behind the visible one. */
function frame(target: HTMLElement): HTMLIFrameElement {
  const iframe = [...target.querySelectorAll('iframe')].at(-1);
  expect(iframe).toBeTruthy();
  return iframe as HTMLIFrameElement;
}

function slidesMarkup(iframe: HTMLIFrameElement): string {
  const match = iframe.srcdoc.match(
    /<div class="reveal"><div class="slides">([\s\S]*?)<\/div><\/div>\n<script(?:\s|>)/
  );
  expect(match).not.toBeNull();
  return match?.[1] ?? '';
}

async function settleFrame(iframe: HTMLIFrameElement): Promise<void> {
  iframe.dispatchEvent(new Event('load'));
  await tick();
  await Promise.resolve();
}

afterEach(async () => {
  while (mounted.length > 0) {
    const item = mounted.pop()!;
    await unmount(item.component);
    item.target.remove();
  }
});

describe('SlidesView controlled surface rendering', () => {
  it('uses one host-focused ordinary surface with exact opaque sandbox and H/V keyboard navigation', () => {
    const { target } = render(SlidesView, { deck: DECK });
    const first = frame(target);
    const stage = target.querySelector<HTMLElement>('[data-slides-stage]')!;

    expect(first.getAttribute('style')).toBeNull();
    expect(slidesMarkup(first)).toContain('First');
    expect(slidesMarkup(first)).not.toContain('Selected vertical');
    expect(first.srcdoc).toContain(`<script>${CONTROLLED_REVEAL_SCRIPT}</script>`);
    expect(first.srcdoc).not.toMatch(/<(?:script|link)[^>]+(?:src|href)=/);
    expect(first.getAttribute('sandbox')).toBe('allow-scripts');
    expect(first.getAttribute('sandbox')?.split(/\s+/)).toEqual(['allow-scripts']);
    expect(first.hasAttribute('inert')).toBe(false);
    expect(first.tabIndex).toBe(0);
    expect(first.hasAttribute('data-host-controlled')).toBe(true);
    expect(first.hasAttribute('data-interaction-locked')).toBe(false);
    expect(stage.tabIndex).toBe(0);
    expect(stage.getAttribute('aria-label')).toBe('Slide 1 of 3');

    stage.focus();
    stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    flushSync();
    const vertical = frame(target);
    expect(vertical).not.toBe(first);
    expect(slidesMarkup(vertical)).toContain('Selected vertical');
    expect(stage.getAttribute('aria-label')).toBe('Slide 2 of 3');

    stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    flushSync();
    expect(slidesMarkup(frame(target))).toContain('Final');
    expect(stage.getAttribute('aria-label')).toBe('Slide 3 of 3');
  });

  it('steps the Builder preview diagram without adding a second physical slide', () => {
    const deck = parseDeck(
      '<svg><g data-build="fade"><text>Depot</text><text>Summit</text></g></svg>'
    );
    const { target } = render(SlidesView, { deck });
    const stage = target.querySelector<HTMLElement>('[data-slides-stage]')!;
    expect(slidesMarkup(frame(target))).not.toMatch(/Depot|Summit/);
    stage.focus();
    stage.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    flushSync();
    expect(slidesMarkup(frame(target))).toContain('<text data-cynario-enter="fade">Depot</text>');
    expect(slidesMarkup(frame(target))).not.toContain('Summit');
    expect(stage.getAttribute('aria-label')).toBe('Slide 1 of 1');
  });

  it('names the resolved Appearance when the slide sits on app paint, in every theme', async () => {
    const root = document.documentElement;
    const setAppearance = (theme: string, canvas: string) => {
      root.dataset.appTheme = theme;
      root.style.setProperty('--canvas', canvas);
    };
    try {
      for (const theme of ['briefing-v1', 'night']) {
        const deck = parseDeck(`---\ntheme: ${theme}\n---\n# First\n\n---\n\n# Second`);
        const { target } = render(SlidesView, {
          deck,
          roomSurface: true,
          options: { runtimeDelivery: 'external' },
        });
        const paint = async (color: string) => {
          target.style.backgroundColor = color;
          await Promise.resolve(); // host attribute observer
          await tick();
          return new DOMParser().parseFromString(frame(target).srcdoc, 'text/html');
        };
        setAppearance('soft-light', '232 228 217');
        expect((await paint('rgb(232, 228, 217)')).documentElement.dataset.cynarioRoom).toBe(
          'soft-light'
        );
        expect(frame(target).hasAttribute('data-app-colors')).toBe(true);
        target.querySelectorAll<HTMLButtonElement>('[data-slides-navigation] button')[1]!.click();
        flushSync();
        setAppearance('dusk', '43 48 62');
        const dusk = await paint('rgb(43, 48, 62)');
        expect(dusk.documentElement.dataset.cynarioRoom).toBe('dusk');
        expect(dusk.querySelector('h1')?.textContent).toBe('Second');
        expect(frame(target).getAttribute('sandbox')).toBe('allow-scripts');
        // Use app colors is the viewer's choice: it also wins over a Scenario theme
        // that repaints the page, and the host paints the app canvas behind the slide.
        expect((await paint('rgb(22, 44, 66)')).documentElement.dataset.cynarioRoom).toBe('dusk');
        expect(frame(target).hasAttribute('data-app-colors')).toBe(true);
        expect(frame(target).style.getPropertyValue('--slides-app-backdrop')).toBe(
          'rgb(43, 48, 62)'
        );
        await paint('rgb(43, 48, 62)');
        expect(frame(target).style.getPropertyValue('--slides-app-backdrop')).toBe('');
        const standard = render(SlidesView, { deck }).target;
        standard.style.backgroundColor = 'rgb(43, 48, 62)';
        await tick();
        expect(
          new DOMParser().parseFromString(frame(standard).srcdoc, 'text/html').documentElement
            .dataset.cynarioRoom
        ).toBeUndefined();
      }
    } finally {
      delete root.dataset.appTheme;
      root.style.removeProperty('--canvas');
    }
  });

  it('keeps the unlocked ordinary iframe accessible and interactive for authored links and media controls', () => {
    const interactiveDeck = parseDeck(
      '# Accessible surface\n\n[Open reference](https://example.com/reference)\n\n<video src="data:video/mp4;base64,AAAA" controls></video>'
    );
    const { target } = render(SlidesView, { deck: interactiveDeck });
    const iframe = frame(target);
    const document = new DOMParser().parseFromString(iframe.srcdoc, 'text/html');

    expect(iframe.hasAttribute('inert')).toBe(false);
    expect(iframe.tabIndex).toBe(0);
    expect(iframe.getAttribute('aria-hidden')).toBeNull();
    expect(iframe.hasAttribute('data-interaction-locked')).toBe(false);
    expect(document.querySelector('a')?.getAttribute('href')).toBe('https://example.com/reference');
    expect(document.querySelector('video')?.hasAttribute('controls')).toBe(true);
  });

  it('exposes persistent native Previous/Next controls with 44px minimum touch targets', () => {
    const { target } = render(SlidesView, { deck: DECK });
    const navigation = target.querySelector<HTMLElement>('[data-slides-navigation]')!;
    const buttons = [...navigation.querySelectorAll<HTMLButtonElement>('button')];
    const previous = buttons[0]!;
    const next = buttons[1]!;

    expect(navigation.getAttribute('aria-label')).toBe('Slide navigation');
    expect(previous.textContent?.trim()).toBe('Previous slide');
    expect(next.textContent?.trim()).toBe('Next slide');
    expect(previous.disabled).toBe(true);
    expect(next.disabled).toBe(false);
    expect(previous.classList).toContain('min-h-11');
    expect(previous.classList).toContain('min-w-11');
    expect(next.classList).toContain('min-h-11');
    expect(next.classList).toContain('min-w-11');

    next.focus();
    next.click();
    flushSync();
    expect(document.activeElement).toBe(next);
    expect(slidesMarkup(frame(target))).toContain('Selected vertical');
    expect(navigation.textContent?.replace(/\s+/g, ' ')).toContain('Slide 2 of 3');
    expect(previous.disabled).toBe(false);
  });

  it('keeps the visible slide until the next one has loaded, then swaps without a blank frame', async () => {
    const { target } = render(SlidesView, { deck: DECK });
    const frames = () => [...target.querySelectorAll('iframe')];
    const visible = frames()[0]!;
    target
      .querySelector<HTMLElement>('[data-slides-stage]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    flushSync();
    const [shown, incoming] = frames();
    expect(shown).toBe(visible);
    expect(shown.hasAttribute('data-host-controlled')).toBe(true);
    expect(slidesMarkup(shown)).toContain('First');
    expect(incoming.hasAttribute('data-slide-frame-pending')).toBe(true);
    expect(incoming.hasAttribute('data-host-controlled')).toBe(false);
    // Svelte sets the inert property (jsdom has no reflecting attribute).
    expect(incoming.hasAttribute('inert') || (incoming as { inert?: boolean }).inert).toBe(true);
    expect(incoming.tabIndex).toBe(-1);
    expect(incoming.getAttribute('aria-hidden')).toBe('true');
    expect(incoming.getAttribute('sandbox')).toBe('allow-scripts');
    expect(slidesMarkup(incoming)).toContain('Selected vertical');

    incoming.dispatchEvent(new Event('load'));
    await new Promise((resolve) => setTimeout(resolve, 100)); // two host frames
    flushSync();
    expect(frames()).toEqual([incoming]);
    expect(incoming.hasAttribute('data-slide-frame-pending')).toBe(false);
    expect(incoming.hasAttribute('data-host-controlled')).toBe(true);
    expect(incoming.hasAttribute('inert') || !!(incoming as { inert?: boolean }).inert).toBe(false);
    expect(incoming.tabIndex).toBe(0);
  });

  it('drops a superseded pending slide and never waits forever for a load', async () => {
    vi.useFakeTimers();
    try {
      const { target } = render(SlidesView, { deck: DECK });
      const stage = target.querySelector<HTMLElement>('[data-slides-stage]')!;
      stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      flushSync();
      stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      flushSync();
      const pending = [...target.querySelectorAll('iframe')];
      expect(pending).toHaveLength(2);
      expect(slidesMarkup(pending[0]!)).toContain('First');
      expect(slidesMarkup(pending[1]!)).toContain('Final');
      vi.advanceTimersByTime(1600);
      flushSync();
      const settled = [...target.querySelectorAll('iframe')];
      expect(settled).toHaveLength(1);
      expect(slidesMarkup(settled[0]!)).toContain('Final');
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders only the strict requested surface with the exact opaque sandbox and lock', () => {
    const { target } = render(SlidesView, {
      deck: DECK,
      requestedPosition: { horizontal: 0, vertical: 1 },
      renderGeneration: 7,
      options: { runtimeDelivery: 'external' },
      interactionLocked: true,
    });
    const iframe = frame(target);
    const markup = slidesMarkup(iframe);

    expect(markup).toContain('Selected vertical');
    expect(markup).not.toContain('First');
    expect(markup).not.toContain('Final');
    expect(iframe.srcdoc).toContain(`<script>${CONTROLLED_REVEAL_SCRIPT}</script>`);
    expect(iframe.srcdoc).not.toMatch(/<(?:script|link)[^>]+(?:src|href)=/);
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect(iframe.getAttribute('sandbox')?.split(/\s+/)).toEqual(['allow-scripts']);
    expect(iframe.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(iframe.getAttribute('loading')).toBe('lazy');
    expect(iframe.hasAttribute('inert')).toBe(false);
    expect(iframe.tabIndex).toBe(0);
    const content = new DOMParser().parseFromString(iframe.srcdoc, 'text/html');
    expect(content.querySelector('[data-slide-content]')?.hasAttribute('inert')).toBe(true);
    expect(content.querySelector('[data-slide-scroll]')?.getAttribute('tabindex')).toBe('0');
    expect(target.querySelector('[data-slides-navigation]')).toBeNull();
    expect(iframe.hasAttribute('data-interaction-locked')).toBe(true);
  });

  it('remounts the iframe for exact source, position, and generation changes', () => {
    const { target, instance } = render(SlidesViewHarness, {
      deck: DECK,
      position: { horizontal: 0, vertical: 0 },
      generation: 1,
    });
    const api = instance as unknown as HarnessApi;
    const first = frame(target);

    api.request({ position: { horizontal: 0, vertical: 1 }, generation: 1 });
    flushSync();
    const moved = frame(target);
    expect(moved).not.toBe(first);
    expect(moved.srcdoc).toContain('Selected vertical');

    api.request({ position: { horizontal: 0, vertical: 1 }, generation: 2 });
    flushSync();
    const regenerated = frame(target);
    expect(regenerated).not.toBe(moved);
    expect(regenerated.srcdoc).toBe(moved.srcdoc);

    api.request({
      deck: parseDeck(DECK_SOURCE.replace('Selected vertical', 'Replacement source')),
      position: { horizontal: 0, vertical: 1 },
      generation: 2,
    });
    flushSync();
    const replaced = frame(target);
    expect(replaced).not.toBe(regenerated);
    expect(replaced.srcdoc).toContain('Replacement source');
  });

  it('settles only after parent-observed load plus tick, once, with a cloned position', async () => {
    const requested = { horizontal: 0, vertical: 1 };
    let receivedPosition: SlidesPosition | undefined;
    const onSettled = vi.fn((settlement: Settlement) => {
      receivedPosition = settlement.position;
      settlement.position.horizontal = 99;
    });
    const { target } = render(SlidesView, {
      deck: DECK,
      requestedPosition: requested,
      renderGeneration: 12,
      onSettled,
    });
    const iframe = frame(target);

    iframe.dispatchEvent(new Event('load'));
    iframe.dispatchEvent(new Event('load'));
    expect(onSettled).not.toHaveBeenCalled();

    await tick();
    await Promise.resolve();

    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled.mock.calls[0]?.[0].generation).toBe(12);
    expect(receivedPosition).not.toBe(requested);
    expect(requested).toEqual({ horizontal: 0, vertical: 1 });

    await settleFrame(iframe);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('shows a facilitated long deck without jump controls, advancing only on settlement', async () => {
    const deck = parseDeck(Array.from({ length: 9 }, (_, i) => `# Slide ${i + 1}`).join('\n---\n'));
    const { target, instance } = render(SlidesViewHarness, {
      deck,
      position: { horizontal: 0, vertical: 0 },
      generation: 1,
      interactionLocked: true,
      runtimeViewport: true,
      onSettled: vi.fn(),
    });
    const progress = () => target.querySelector('[data-slides-progress]');
    const current = () => progress()?.querySelector('[data-slide-state="current"]');
    expect(progress()).toBeNull();
    await settleFrame(frame(target));
    await tick();
    expect(current()?.getAttribute('data-slide-cell')).toBe('1');
    expect(progress()?.querySelectorAll('button')).toHaveLength(0);
    expect(target.querySelector('[data-slides-navigation]')).toBeNull();
    (instance as unknown as HarnessApi).request({
      position: { horizontal: 4, vertical: 0 },
      generation: 2,
    });
    flushSync();
    expect(current()?.getAttribute('data-slide-cell')).toBe('1');
    await settleFrame(frame(target));
    await tick();
    expect(current()?.getAttribute('data-slide-cell')).toBe('5');
  });

  it('remounts and settles the exact same generation again when runtime surface content changes', async () => {
    const onSettled = vi.fn<(settlement: Settlement) => void>();
    const { target, instance } = render(SlidesViewHarness, {
      deck: DECK,
      position: { horizontal: 0, vertical: 1 },
      generation: 18,
      onSettled,
    });
    const api = instance as unknown as HarnessApi;
    const first = frame(target);
    await settleFrame(first);
    expect(onSettled).toHaveBeenCalledTimes(1);

    api.request({
      deck: parseDeck(DECK_SOURCE.replace('Selected vertical', 'Resolved runtime replacement')),
      position: { horizontal: 0, vertical: 1 },
      generation: 18,
    });
    flushSync();
    const replacement = frame(target);
    expect(replacement).not.toBe(first);
    expect(replacement.srcdoc).toContain('Resolved runtime replacement');
    await settleFrame(replacement);

    expect(onSettled).toHaveBeenCalledTimes(2);
    expect(onSettled.mock.calls.map(([settlement]) => settlement)).toEqual([
      { position: { horizontal: 0, vertical: 1 }, generation: 18 },
      { position: { horizontal: 0, vertical: 1 }, generation: 18 },
    ]);
  });

  it('rejects stale load and tick completions from replaced iframe elements', async () => {
    const onSettled = vi.fn<(settlement: Settlement) => void>();
    const { target, instance } = render(SlidesViewHarness, {
      deck: DECK,
      position: { horizontal: 0, vertical: 0 },
      generation: 20,
      onSettled,
    });
    const api = instance as unknown as HarnessApi;
    const stale = frame(target);

    stale.dispatchEvent(new Event('load'));
    api.request({ position: { horizontal: 0, vertical: 1 }, generation: 21 });
    flushSync();
    const current = frame(target);
    expect(current).not.toBe(stale);

    await tick();
    await Promise.resolve();
    expect(onSettled).not.toHaveBeenCalled();

    await settleFrame(stale);
    expect(onSettled.mock.calls.some(([settlement]) => settlement.generation === 20)).toBe(false);

    await settleFrame(current);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith({
      position: { horizontal: 0, vertical: 1 },
      generation: 21,
    });
  });

  it('fails closed for malformed, absent, refused, unsafe, or regressed requests', () => {
    const cases: Array<Record<string, unknown>> = [
      {
        deck: DECK,
        requestedPosition: { horizontal: 0, vertical: 0 },
      },
      {
        deck: DECK,
        renderGeneration: 1,
      },
      {
        deck: DECK,
        requestedPosition: { horizontal: 0, vertical: 2 },
        renderGeneration: 1,
      },
      {
        deck: DECK,
        requestedPosition: { horizontal: 0, vertical: 1, fragment: 0 },
        renderGeneration: 1,
      },
      {
        deck: DECK,
        requestedPosition: { horizontal: 0, vertical: 1 },
        renderGeneration: 0.5,
      },
      {
        deck: DECK,
        requestedPosition: { horizontal: 0, vertical: 1 },
        renderGeneration: -1,
      },
      {
        deck: DECK,
        requestedPosition: { horizontal: 0, vertical: 1 },
        renderGeneration: Number.MAX_SAFE_INTEGER + 1,
      },
      {
        deck: parseDeck(''),
        requestedPosition: { horizontal: 0, vertical: 0 },
        renderGeneration: 1,
      },
    ];

    for (const props of cases) {
      const onSettled = vi.fn();
      const { target } = render(SlidesView, { ...props, onSettled });
      expect(target.querySelector('iframe')).toBeNull();
      expect(onSettled).not.toHaveBeenCalled();
    }

    const { target, instance } = render(SlidesViewHarness, {
      deck: DECK,
      position: { horizontal: 0, vertical: 0 },
      generation: 5,
    });
    const api = instance as unknown as HarnessApi;
    expect(frame(target)).toBeTruthy();
    api.request({ position: { horizontal: 0, vertical: 1 }, generation: 4 });
    flushSync();
    expect(target.querySelector('iframe')).toBeNull();
  });
});
