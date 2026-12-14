import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Availability } from './cases';

const actionMocks = vi.hoisted(() => ({
  performMarketplaceAction: vi.fn(),
}));

vi.mock('@/components/marketplace/actions.client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/marketplace/actions.client')>()),
  performMarketplaceAction: actionMocks.performMarketplaceAction,
}));

import StarterActions from './StarterActions.svelte';

const playable: Availability = {
  kind: 'playable-starter',
  starter: { sourceId: 'examples', entryId: 'sample-phishing-demo' },
};

let target: HTMLElement;
let mounted: ReturnType<typeof mount> | null = null;

function render(availability: Availability): HTMLElement {
  target = document.createElement('div');
  document.body.appendChild(target);
  mounted = mount(StarterActions as never, { target, props: { availability } });
  flushSync();
  return target;
}

beforeEach(() => {
  actionMocks.performMarketplaceAction.mockReset().mockResolvedValue(null);
});

afterEach(async () => {
  if (mounted) await unmount(mounted);
  mounted = null;
  target?.remove();
});

describe('StarterActions', () => {
  it('renders no controls for a buildable route', () => {
    expect(render({ kind: 'buildable-now' }).querySelector('[data-starter-actions]')).toBeNull();
  });

  it('ignores a malformed coordinate carried by non-playable data', () => {
    expect(
      render({
        kind: 'buildable-now',
        starter: { sourceId: 'examples', entryId: 'sample-phishing-demo' },
      }).querySelector('[data-starter-actions]')
    ).toBeNull();
  });

  it('also renders no controls for a Scenario idea', () => {
    expect(render({ kind: 'scenario-idea' }).textContent).toBe('');
  });

  it('renders keyboard-native 44px-target controls and the source-qualified detail link', () => {
    const host = render(playable);
    const play = host.querySelector<HTMLButtonElement>('[data-starter-play]')!;
    const remix = host.querySelector<HTMLButtonElement>('[data-starter-remix]')!;
    const details = host.querySelector<HTMLAnchorElement>('[data-starter-details]')!;

    expect(play.textContent).toContain('Play starter');
    expect(remix.textContent).toContain('Remix starter');
    expect(play.type).toBe('button');
    expect(remix.type).toBe('button');
    expect(play.className).toContain('min-h-11');
    expect(remix.className).toContain('min-h-11');
    expect(details.className).toContain('min-h-11');
    expect(details.href).toContain('/scenario?source=examples&id=sample-phishing-demo');
    expect(details.getAttribute('tabindex')).not.toBe('-1');
    expect(remix.closest('a[href="/builder"]')).toBeNull();
  });

  it('propagates the exact coordinate and Marketplace-detail Player origin to play', async () => {
    const host = render(playable);
    host.querySelector<HTMLButtonElement>('[data-starter-play]')!.click();

    await vi.waitFor(() => {
      expect(actionMocks.performMarketplaceAction).toHaveBeenCalledWith(
        'play',
        'sample-phishing-demo',
        'examples',
        undefined,
        {
          kind: 'marketplace-detail',
          sourceId: 'examples',
          entryId: 'sample-phishing-demo',
        }
      );
    });
  });

  it('uses the Marketplace fork path for Remix rather than title or a raw Builder link', async () => {
    const host = render(playable);
    host.querySelector<HTMLButtonElement>('[data-starter-remix]')!.click();

    await vi.waitFor(() => {
      expect(actionMocks.performMarketplaceAction).toHaveBeenCalledWith(
        'fork',
        'sample-phishing-demo',
        'examples',
        undefined,
        expect.objectContaining({ kind: 'marketplace-detail' })
      );
    });
    expect(JSON.stringify(actionMocks.performMarketplaceAction.mock.calls)).not.toContain(
      'Spot the Phish'
    );
    expect(host.querySelector('a[href="/builder"]')).toBeNull();
  });

  it('prevents duplicate concurrent work from repeated activation', async () => {
    let release!: () => void;
    actionMocks.performMarketplaceAction.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(null);
        })
    );
    const host = render(playable);
    const play = host.querySelector<HTMLButtonElement>('[data-starter-play]')!;

    play.click();
    flushSync();
    play.click();

    expect(actionMocks.performMarketplaceAction).toHaveBeenCalledTimes(1);
    expect(play.disabled).toBe(true);
    release();
    await vi.waitFor(() => expect(play.disabled).toBe(false));
  });
});
