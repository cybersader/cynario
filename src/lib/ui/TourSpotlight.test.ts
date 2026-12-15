import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import TourSpotlight from './TourSpotlight.svelte';
import { EMPTY_TOUR_CONTEXT, type Tour } from '@/lib/tours/tourRegistry';
import { resetTourRunState, startTour } from '@/stores/tourStore';

const anchoredTour: Tour = {
  id: 'spotlight-test',
  version: 1,
  steps: [
    {
      id: 'late-anchor',
      anchor: 'late-control',
      copy: 'Use the real control.',
      advanceWhen: () => false,
    },
  ],
};

function makeRect(x: number, y: number, width: number, height: number): DOMRect {
  return {
    x,
    y,
    top: y,
    left: x,
    width,
    height,
    right: x + width,
    bottom: y + height,
    toJSON: () => ({}),
  } as DOMRect;
}

let component: ReturnType<typeof mount> | null = null;
let host: HTMLDivElement;

function render(onreveal = vi.fn()) {
  host = document.createElement('div');
  document.body.appendChild(host);
  component = mount(TourSpotlight as never, {
    target: host,
    props: { ctx: EMPTY_TOUR_CONTEXT, onreveal },
  });
  return { host, onreveal };
}

async function settleFrame(): Promise<void> {
  await vi.advanceTimersByTimeAsync(20);
  flushSync();
  await tick();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'requestAnimationFrame',
    (callback: FrameRequestCallback) =>
      setTimeout(() => callback(performance.now()), 16) as unknown as number
  );
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
  resetTourRunState();
});

afterEach(() => {
  if (component) unmount(component);
  component = null;
  resetTourRunState();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('TourSpotlight target recovery', () => {
  it('waits for a lazy target instead of leaving a dead dim screen', async () => {
    startTour(anchoredTour);
    const { host } = render();
    flushSync();
    await settleFrame();

    expect(host.textContent).toContain('Bringing that control into view');
    expect(host.querySelector('.ring-accent')).toBeNull();

    const button = document.createElement('button');
    button.dataset.tour = 'late-control';
    button.textContent = 'Late control';
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(makeRect(120, 180, 96, 36));
    document.body.appendChild(button);
    window.dispatchEvent(new Event('resize'));
    await settleFrame();

    expect(host.textContent).not.toContain('Bringing that control into view');
    expect(host.querySelector('.ring-accent')).not.toBeNull();
  });

  it('offers a real retry when a target never appears', async () => {
    startTour(anchoredTour);
    const { host, onreveal } = render();
    flushSync();
    await settleFrame();
    await vi.advanceTimersByTimeAsync(1800);
    flushSync();

    const retry = [...host.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Show this step'
    );
    expect(retry).toBeDefined();
    expect(host.textContent).toContain('That control is not visible yet');

    retry!.click();
    flushSync();
    expect(onreveal).toHaveBeenCalledWith('late-control');
    expect(host.textContent).toContain('Bringing that control into view');
  });

  it('scrolls a rendered off-screen target into view before spotlighting it', async () => {
    const button = document.createElement('button');
    button.dataset.tour = 'late-control';
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(makeRect(120, 1200, 96, 36));
    const scrollIntoView = vi.fn();
    button.scrollIntoView = scrollIntoView;
    document.body.appendChild(button);

    startTour(anchoredTour);
    render();
    flushSync();
    await settleFrame();

    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', inline: 'nearest' });
  });
});
