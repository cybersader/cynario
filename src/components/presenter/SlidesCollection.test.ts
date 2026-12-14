import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { createClassComponent } from 'svelte/legacy';
import type {
  SlidesPresenterCollection,
  SlidesPresenterCollectionItem,
} from '@/lib/slides/presenterCollection';
import type { SlidesPosition } from '@/lib/slides/presenterAdapter';
import SlidesCollection from './SlidesCollection.svelte';

const VIEW_PREFERENCE_KEY = 'cynario.presenter.slides.collection-view';
const COMPONENT_SOURCE = readFileSync('src/components/presenter/SlidesCollection.svelte', 'utf8');

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = [];

  readonly observed = new Set<Element>();
  readonly root: Element | Document | null;
  readonly rootMargin: string;
  readonly thresholds: ReadonlyArray<number>;
  readonly disconnect = vi.fn(() => this.observed.clear());
  readonly observe = vi.fn((target: Element) => this.observed.add(target));
  readonly unobserve = vi.fn((target: Element) => this.observed.delete(target));
  readonly takeRecords = vi.fn(() => [] as IntersectionObserverEntry[]);

  constructor(
    private readonly callback: IntersectionObserverCallback,
    options: IntersectionObserverInit = {}
  ) {
    this.root = options.root ?? null;
    this.rootMargin = options.rootMargin ?? '0px';
    this.thresholds = Array.isArray(options.threshold)
      ? options.threshold
      : [options.threshold ?? 0];
    MockIntersectionObserver.instances.push(this);
  }

  trigger(targets: readonly Element[], isIntersecting = true): void {
    const entries = targets.map(
      (target) =>
        ({
          target,
          isIntersecting,
          intersectionRatio: isIntersecting ? 1 : 0,
          time: 0,
          boundingClientRect: target.getBoundingClientRect(),
          intersectionRect: target.getBoundingClientRect(),
          rootBounds: null,
        }) as IntersectionObserverEntry
    );
    this.callback(entries, this as unknown as IntersectionObserver);
  }
}

interface SlidesCollectionProps {
  collection: SlidesPresenterCollection;
  confirmedPosition: SlidesPosition | null;
  confirmedNextPosition: SlidesPosition | null;
  disabled: boolean;
  onSelect: (position: SlidesPosition) => void;
}

interface MountedView {
  component: ReturnType<typeof createClassComponent>;
  target: HTMLElement;
  props: SlidesCollectionProps;
}

const mounted: MountedView[] = [];

function collectionItem(
  ordinal: number,
  horizontal: number,
  vertical: number,
  title: string
): SlidesPresenterCollectionItem {
  return {
    key: `h${horizontal}-v${vertical}`,
    position: { horizontal, vertical },
    ordinal,
    title,
    content: `# ${title}\n\nAuthored body ${ordinal}`,
  };
}

function smallCollection(): SlidesPresenterCollection {
  return {
    theme: 'night',
    total: 4,
    items: [
      collectionItem(1, 0, 0, 'Opening context'),
      collectionItem(2, 0, 1, 'Vertical response options'),
      collectionItem(3, 1, 0, 'A deliberately long title that may wrap onto another line'),
      collectionItem(4, 2, 0, 'Closing decision'),
    ],
  };
}

function largeCollection(count = 20): SlidesPresenterCollection {
  return {
    theme: 'black',
    total: count,
    items: Array.from({ length: count }, (_, index) =>
      collectionItem(index + 1, index, 0, `Authored slide ${index + 1}`)
    ),
  };
}

function render(
  overrides: Partial<SlidesCollectionProps> = {},
  collection = smallCollection()
): MountedView {
  const target = document.createElement('div');
  document.body.append(target);
  const props: SlidesCollectionProps = {
    collection,
    confirmedPosition: collection.items[0] ? { ...collection.items[0].position } : null,
    confirmedNextPosition: collection.items[1] ? { ...collection.items[1].position } : null,
    disabled: false,
    onSelect: vi.fn<(position: SlidesPosition) => void>(),
    ...overrides,
  };
  const component = createClassComponent({
    component: SlidesCollection as never,
    target,
    props,
  });
  const result = { component, target, props };
  mounted.push(result);
  flushSync();
  return result;
}

function buttonFor(view: MountedView, key: string): HTMLButtonElement {
  const button = view.target.querySelector<HTMLButtonElement>(`button[data-slide-select="${key}"]`);
  if (!button) throw new Error(`Missing slide button ${key}`);
  return button;
}

function cardFor(view: MountedView, key: string): HTMLElement {
  const card = view.target.querySelector<HTMLElement>(`[data-slide-key="${key}"]`);
  if (!card) throw new Error(`Missing slide card ${key}`);
  return card;
}

function viewToggle(view: MountedView, label: 'Slide grid' | 'Slide list'): HTMLButtonElement {
  const button = [...view.target.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => candidate.textContent?.trim() === label
  );
  if (!button) throw new Error(`Missing ${label} toggle`);
  return button;
}

function updateProps(view: MountedView, next: Partial<SlidesCollectionProps>): void {
  Object.assign(view.props, next);
  view.component.$set(next);
  flushSync();
}

beforeEach(() => {
  localStorage.clear();
  // Lifecycle tests exercise the explicitly selected grid, not the default workspace.
  localStorage.setItem(VIEW_PREFERENCE_KEY, 'grid');
  MockIntersectionObserver.instances = [];
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
});

afterEach(() => {
  while (mounted.length > 0) {
    const view = mounted.pop()!;
    view.component.$destroy();
    view.target.remove();
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('SlidesCollection chrome and authored index', () => {
  it('defaults to Slide list without thumbnail work and safely persists the direct Grid/List preference', () => {
    localStorage.removeItem(VIEW_PREFERENCE_KEY);
    const view = render();
    const grid = viewToggle(view, 'Slide grid');
    const list = viewToggle(view, 'Slide list');

    expect(grid.getAttribute('aria-pressed')).toBe('false');
    expect(list.getAttribute('aria-pressed')).toBe('true');
    expect(view.target.querySelector('[data-view="list"]')).not.toBeNull();
    expect(view.target.querySelector('iframe')).toBeNull();
    expect(MockIntersectionObserver.instances).toHaveLength(0);
    expect(localStorage.getItem(VIEW_PREFERENCE_KEY)).toBeNull();

    grid.click();
    flushSync();
    list.focus();
    list.click();
    flushSync();
    expect(document.activeElement).toBe(list);
    expect(localStorage.getItem(VIEW_PREFERENCE_KEY)).toBe('list');
    expect([...Array(localStorage.length)].map((_, index) => localStorage.key(index))).toEqual([
      VIEW_PREFERENCE_KEY,
    ]);
    expect(view.target.querySelector('[data-view="list"]')).not.toBeNull();

    grid.focus();
    grid.click();
    flushSync();
    expect(document.activeElement).toBe(grid);
    expect(localStorage.getItem(VIEW_PREFERENCE_KEY)).toBe('grid');
  });

  it('keeps both view toggles at least 44px high in the 390px-wide presenter geometry', () => {
    vi.stubGlobal('innerWidth', 390);
    const view = render();
    const toggles = [viewToggle(view, 'Slide grid'), viewToggle(view, 'Slide list')];

    expect(window.innerWidth).toBe(390);
    for (const toggle of toggles) {
      expect(toggle.classList).toContain('min-h-11');
      toggle.getBoundingClientRect = () =>
        ({
          top: 0,
          bottom: 44,
          left: 0,
          right: 120,
          width: 120,
          height: toggle.classList.contains('min-h-11') ? 44 : 0,
        }) as DOMRect;
      expect(toggle.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    }
  });

  it('restores valid preferences and falls back to List for corrupt or unavailable storage', () => {
    localStorage.setItem(VIEW_PREFERENCE_KEY, 'list');
    const restored = render();
    expect(viewToggle(restored, 'Slide list').getAttribute('aria-pressed')).toBe('true');
    expect(restored.target.querySelector('[data-view="list"]')).not.toBeNull();

    localStorage.setItem(VIEW_PREFERENCE_KEY, '{corrupt');
    const corrupt = render();
    expect(viewToggle(corrupt, 'Slide list').getAttribute('aria-pressed')).toBe('true');
    expect(corrupt.target.querySelector('[data-view="list"]')).not.toBeNull();

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked');
    });
    const unavailable = render();
    expect(viewToggle(unavailable, 'Slide list').getAttribute('aria-pressed')).toBe('true');

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked');
    });
    expect(() => viewToggle(unavailable, 'Slide grid').click()).not.toThrow();
    flushSync();
    expect(unavailable.target.querySelector('[data-view="grid"]')).not.toBeNull();
  });

  it('uses a saved List preference before the first browser render builds Grid work', async () => {
    localStorage.setItem(VIEW_PREFERENCE_KEY, 'list');
    const collection = smallCollection();
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(SlidesCollection as never, {
      target,
      props: {
        collection,
        confirmedPosition: { ...collection.items[0].position },
        confirmedNextPosition: { ...collection.items[1].position },
        disabled: false,
        onSelect: vi.fn(),
      },
    });

    expect(target.querySelector('[data-view="list"]')).not.toBeNull();
    expect(target.querySelector('[data-view="grid"]')).toBeNull();
    expect(target.querySelector('iframe')).toBeNull();
    expect(MockIntersectionObserver.instances).toHaveLength(0);

    await unmount(component);
    target.remove();
  });

  it('labels multiple collection instances without duplicate heading ids', () => {
    const first = render();
    const second = render();
    const sections = [
      first.target.querySelector('section'),
      second.target.querySelector('section'),
    ];

    expect(document.querySelectorAll('#slides-title')).toHaveLength(0);
    expect(sections.every((section) => section?.getAttribute('aria-label') === 'Slides')).toBe(
      true
    );
    expect(document.querySelectorAll('h2').length).toBeGreaterThanOrEqual(2);
  });

  it('includes every H/V entry in authored order with wrapping titles in Grid and List', () => {
    const view = render();
    const expectedKeys = ['h0-v0', 'h0-v1', 'h1-v0', 'h2-v0'];
    const expectedTitles = smallCollection().items.map((item) => item.title);

    expect(
      [
        ...view.target.querySelectorAll<HTMLButtonElement>('[data-view="grid"] [data-slide-key]'),
      ].map((button) => button.dataset.slideKey)
    ).toEqual(expectedKeys);
    expect(
      [
        ...view.target.querySelectorAll<HTMLButtonElement>('[data-view="grid"] [data-slide-key]'),
      ].map((button) => expectedTitles.find((title) => button.textContent?.includes(title)))
    ).toEqual(expectedTitles);

    viewToggle(view, 'Slide list').click();
    flushSync();
    const rows = [
      ...view.target.querySelectorAll<HTMLButtonElement>('[data-view="list"] [data-slide-key]'),
    ];
    expect(rows.map((row) => row.dataset.slideKey)).toEqual(expectedKeys);
    expect(rows.map((row) => row.textContent)).toEqual(
      expect.arrayContaining(expectedTitles.map((title) => expect.stringContaining(title)))
    );
    expect(rows.every((row) => row.classList.contains('min-w-0'))).toBe(true);
  });

  it('shows participant-confirmed progress plus exactly one Current and at most one Next without Past', () => {
    const view = render({
      confirmedPosition: { horizontal: 0, vertical: 1 },
      confirmedNextPosition: { horizontal: 2, vertical: 0 },
    });

    expect(view.target.querySelector('[data-slide-progress]')?.textContent).toContain(
      'Slide 2 of 4'
    );
    const current = view.target.querySelectorAll('[data-current="true"]');
    const next = view.target.querySelectorAll('[data-next="true"]');
    expect(current).toHaveLength(1);
    expect(next).toHaveLength(1);
    expect(current[0].getAttribute('aria-current')).toBe('step');
    expect(current[0].textContent).toContain('Current');
    expect(next[0].getAttribute('aria-current')).toBeNull();
    expect(next[0].textContent).toContain('Next');
    expect(view.target.textContent).not.toContain('Past');
    expect(view.target.textContent).toContain('Authored slide overview');
    expect(view.target.textContent).toContain('participant-confirmed');
  });

  it('renders a bounded unavailable state without observers or iframes for an empty collection', () => {
    const empty: SlidesPresenterCollection = { theme: 'black', total: 0, items: [] };
    const view = render(
      {
        confirmedPosition: null,
        confirmedNextPosition: null,
      },
      empty
    );

    expect(view.target.textContent).toContain('Slide overview unavailable');
    expect(view.target.textContent).toContain('no authored slides');
    expect(view.target.querySelector('[data-slides-scroller]')).toBeNull();
    expect(view.target.querySelector('iframe')).toBeNull();
    expect(MockIntersectionObserver.instances).toHaveLength(0);
  });
});

describe('SlidesCollection selection semantics', () => {
  it('uses one native button click path with no custom Enter or Space keydown handling', () => {
    const onSelect = vi.fn<(position: SlidesPosition) => void>();
    const collection = smallCollection();
    const view = render({ onSelect }, collection);
    const target = buttonFor(view, 'h1-v0');

    expect(target.tagName).toBe('BUTTON');
    expect(target.type).toBe('button');
    expect(target.getAttribute('onkeydown')).toBeNull();
    expect(COMPONENT_SOURCE).not.toContain('onkeydown');
    expect(COMPONENT_SOURCE).not.toContain('handleKeydown');
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    target.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
    target.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    target.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
    expect(onSelect).not.toHaveBeenCalled();

    target.click();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith({ horizontal: 1, vertical: 0 });
    expect(onSelect.mock.calls[0][0]).not.toBe(collection.items[2].position);
    expect(buttonFor(view, 'h0-v0').getAttribute('aria-current')).toBe('step');
    expect(target.getAttribute('aria-current')).toBeNull();
    expect(view.target.querySelectorAll('[data-current="true"]')).toHaveLength(1);
  });

  it('blocks mouse and keyboard selection while command-disabled', () => {
    const onSelect = vi.fn<(position: SlidesPosition) => void>();
    const view = render({ disabled: true, onSelect });
    const target = buttonFor(view, 'h1-v0');

    expect(target.disabled).toBe(true);
    expect(cardFor(view, 'h1-v0').classList).toContain('opacity-55');
    target.click();
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    target.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('SlidesCollection thumbnail lifecycle', () => {
  it('mounts Current and Next first with each opaque iframe outside its native selection button', () => {
    const view = render();
    const frames = [...view.target.querySelectorAll<HTMLIFrameElement>('iframe')];

    expect(frames).toHaveLength(2);
    expect(frames.map((frame) => frame.dataset.slideThumbnail).sort()).toEqual(['h0-v0', 'h0-v1']);
    for (const frame of frames) {
      const card = frame.closest<HTMLElement>('[data-slide-key]')!;
      const selectionButton = card.querySelector<HTMLButtonElement>('[data-slide-select]')!;
      expect(frame.closest('button')).toBeNull();
      expect(selectionButton.contains(frame)).toBe(false);
      expect(selectionButton.classList).toContain('absolute');
      expect(selectionButton.classList).toContain('inset-0');
      expect(
        selectionButton.querySelector(
          'iframe, a, input, select, textarea, button, details, summary'
        )
      ).toBeNull();
      expect(frame.getAttribute('sandbox')).toBe('');
      expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
      expect(frame.getAttribute('aria-hidden')).toBe('true');
      expect(frame.getAttribute('tabindex')).toBe('-1');
      expect(frame.getAttribute('loading')).toBe('lazy');
      expect(frame.classList.contains('pointer-events-none')).toBe(true);
      expect(frame.getAttribute('srcdoc')).toContain('<!DOCTYPE html>');
      expect(frame.getAttribute('srcdoc')).not.toMatch(/<script\b/i);
    }
    expect(buttonFor(view, 'h0-v0').getAttribute('aria-label')).toContain('Opening context');
  });

  it('uses the collection scroller with one-viewport preload and caps a large deck at 12 frames', () => {
    const collection = largeCollection();
    const view = render(
      {
        confirmedPosition: { horizontal: 14, vertical: 0 },
        confirmedNextPosition: { horizontal: 15, vertical: 0 },
      },
      collection
    );
    const observer = MockIntersectionObserver.instances.at(-1)!;
    const scroller = view.target.querySelector('[data-slides-scroller]');

    expect(observer.root).toBe(scroller);
    expect(observer.rootMargin).toBe('100% 0px 100% 0px');
    expect(observer.thresholds).toEqual([0.01]);
    expect(view.target.querySelectorAll('iframe')).toHaveLength(2);

    observer.trigger([...view.target.querySelectorAll('[data-slide-key]')]);
    flushSync();
    const mountedKeys = [
      ...view.target.querySelectorAll<HTMLIFrameElement>('[data-slide-thumbnail]'),
    ].map((frame) => frame.dataset.slideThumbnail);
    expect(mountedKeys).toHaveLength(12);
    expect(mountedKeys).toContain('h14-v0');
    expect(mountedKeys).toContain('h15-v0');
  });

  it('disconnects and unmounts all thumbnails in List, then remounts only priorities until observed', () => {
    const view = render();
    const firstObserver = MockIntersectionObserver.instances.at(-1)!;
    firstObserver.trigger([cardFor(view, 'h1-v0'), cardFor(view, 'h2-v0')]);
    flushSync();
    expect(view.target.querySelectorAll('iframe')).toHaveLength(4);

    const list = viewToggle(view, 'Slide list');
    list.focus();
    list.click();
    flushSync();
    expect(document.activeElement).toBe(list);
    expect(firstObserver.disconnect).toHaveBeenCalled();
    expect(view.target.querySelectorAll('iframe')).toHaveLength(0);

    const grid = viewToggle(view, 'Slide grid');
    grid.focus();
    grid.click();
    flushSync();
    expect(document.activeElement).toBe(grid);
    expect(MockIntersectionObserver.instances).toHaveLength(2);
    expect(view.target.querySelectorAll('iframe')).toHaveLength(2);
    expect(
      [...view.target.querySelectorAll<HTMLIFrameElement>('[data-slide-thumbnail]')]
        .map((frame) => frame.dataset.slideThumbnail)
        .sort()
    ).toEqual(['h0-v0', 'h0-v1']);
  });

  it('ignores a queued callback from the disconnected observer after switching to List', () => {
    const view = render();
    const oldObserver = MockIntersectionObserver.instances.at(-1)!;

    viewToggle(view, 'Slide list').click();
    flushSync();
    expect(oldObserver.disconnect).toHaveBeenCalledTimes(1);
    expect(view.target.querySelectorAll('iframe')).toHaveLength(0);

    oldObserver.trigger([cardFor(view, 'h1-v0'), cardFor(view, 'h2-v0')]);
    flushSync();
    expect(view.target.querySelectorAll('iframe')).toHaveLength(0);

    viewToggle(view, 'Slide grid').click();
    flushSync();
    const newObserver = MockIntersectionObserver.instances.at(-1)!;
    expect(newObserver).not.toBe(oldObserver);
    expect(
      [...view.target.querySelectorAll<HTMLIFrameElement>('[data-slide-thumbnail]')]
        .map((frame) => frame.dataset.slideThumbnail)
        .sort()
    ).toEqual(['h0-v0', 'h0-v1']);

    newObserver.trigger([cardFor(view, 'h1-v0')]);
    flushSync();
    expect(
      [...view.target.querySelectorAll<HTMLIFrameElement>('[data-slide-thumbnail]')]
        .map((frame) => frame.dataset.slideThumbnail)
        .sort()
    ).toEqual(['h0-v0', 'h0-v1', 'h1-v0']);
  });

  it('disconnects the observer and clears mounted thumbnail DOM on component cleanup', async () => {
    const view = render();
    const observer = MockIntersectionObserver.instances.at(-1)!;
    expect(observer.observed.size).toBe(4);

    const index = mounted.indexOf(view);
    mounted.splice(index, 1);
    view.component.$destroy();
    view.target.remove();

    expect(observer.disconnect).toHaveBeenCalledTimes(1);
    expect(observer.observed.size).toBe(0);
    expect(document.querySelector('[data-slide-thumbnail]')).toBeNull();
  });
});

describe('SlidesCollection confirmed-position reveal and responsive sizing', () => {
  it('scrolls nearest only for a changed confirmed Current outside the collection viewport', () => {
    const view = render();
    const scroller = view.target.querySelector<HTMLElement>('[data-slides-scroller]')!;
    const second = cardFor(view, 'h0-v1');
    const third = cardFor(view, 'h1-v0');
    const scrollSecond = vi.fn();
    const scrollThird = vi.fn();

    scroller.getBoundingClientRect = () =>
      ({ top: 0, bottom: 300, left: 0, right: 600, width: 600, height: 300 }) as DOMRect;
    second.getBoundingClientRect = () =>
      ({ top: 350, bottom: 450, left: 0, right: 500, width: 500, height: 100 }) as DOMRect;
    third.getBoundingClientRect = () =>
      ({ top: 100, bottom: 200, left: 0, right: 500, width: 500, height: 100 }) as DOMRect;
    second.scrollIntoView = scrollSecond;
    third.scrollIntoView = scrollThird;

    updateProps(view, { confirmedPosition: { horizontal: 0, vertical: 1 } });
    expect(scrollSecond).toHaveBeenCalledTimes(1);
    expect(scrollSecond).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });

    updateProps(view, { confirmedPosition: { horizontal: 0, vertical: 1 } });
    expect(scrollSecond).toHaveBeenCalledTimes(1);

    updateProps(view, { confirmedPosition: { horizontal: 1, vertical: 0 } });
    expect(scrollThird).not.toHaveBeenCalled();
  });

  it('uses responsive 1/2/3-column shells without horizontal fixed sizing', () => {
    const view = render();
    const grid = view.target.querySelector<HTMLElement>('[data-view="grid"]')!;
    const scroller = view.target.querySelector<HTMLElement>('[data-slides-scroller]')!;
    const cards = [...grid.querySelectorAll<HTMLElement>('[data-slide-key]')];

    expect(grid.classList).toContain('grid-cols-1');
    expect(grid.classList).toContain('sm:grid-cols-2');
    expect(grid.classList).toContain('xl:grid-cols-3');
    expect(grid.classList).toContain('min-w-0');
    expect(scroller.classList).toContain('overflow-x-hidden');
    expect(cards.every((card) => card.classList.contains('min-w-0'))).toBe(true);
    expect(cards.every((card) => card.style.width === '' && card.style.minWidth === '')).toBe(true);
  });
});
