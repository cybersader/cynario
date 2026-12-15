import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

const CAPABILITY = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

vi.mock('@/lib/liveInvite', () => ({
  parseLiveCapability: vi.fn((fragment: string) =>
    fragment.replace(/^#/, '') === CAPABILITY
      ? { ok: true, capability: CAPABILITY }
      : { ok: false, reason: 'malformed', message: 'Malformed live invite.' }
  ),
}));

vi.mock('@/lib/p2p/liveSession', async () => {
  const { writable } = await import('svelte/store');
  return {
    bootstrapLiveSession: vi.fn(() => new Promise(() => undefined)),
    endLiveSession: vi.fn(),
    liveSessionError: writable(null),
    liveSessionPeerCount: writable(0),
    liveSessionStatus: writable('idle'),
  };
});

import LiveSessionReceiver from './LiveSessionReceiver.svelte';
import { bootstrapLiveSession } from '@/lib/p2p/liveSession';

let component: ReturnType<typeof mount> | null = null;
let target: HTMLElement | null = null;

afterEach(() => {
  if (component) unmount(component);
  target?.remove();
  component = null;
  target = null;
  vi.clearAllMocks();
  delete (window as Window & { __cynarioLiveFragment?: string }).__cynarioLiveFragment;
  history.replaceState(null, '', '/');
});

function render(hash: string) {
  history.replaceState(null, '', `/live${hash}`);
  target = document.createElement('div');
  document.body.appendChild(target);
  component = mount(LiveSessionReceiver, { target });
  flushSync();
  return target;
}

describe('compact live invite receiver', () => {
  it('consumes a capability captured and stripped by the early page bootstrap', async () => {
    (window as Window & { __cynarioLiveFragment?: string }).__cynarioLiveFragment =
      `#${CAPABILITY}`;
    const root = render('');

    await vi.waitFor(() => expect(root.textContent).toContain('Join this Scenario live'));
    expect(window.location.hash).toBe('');
    expect(
      (window as Window & { __cynarioLiveFragment?: string }).__cynarioLiveFragment
    ).toBeUndefined();
    expect(bootstrapLiveSession).not.toHaveBeenCalled();
  });

  it('strips the capability immediately and makes no connection before Join', async () => {
    const root = render(`#${CAPABILITY}`);

    await vi.waitFor(() => {
      expect(root.textContent).toContain('Join this Scenario live');
    });
    expect(window.location.hash).toBe('');
    expect(bootstrapLiveSession).not.toHaveBeenCalled();

    const join = [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Join live session')
    );
    expect(join).toBeTruthy();
    join!.click();
    await vi.waitFor(() => expect(bootstrapLiveSession).toHaveBeenCalledWith(CAPABILITY));
  });

  it('fails closed on a malformed invite without connecting', async () => {
    const root = render('#cut-off');

    await vi.waitFor(() => expect(root.textContent).toContain("couldn't be joined"));
    expect(root.textContent).toContain('Malformed live invite.');
    expect(window.location.hash).toBe('');
    expect(bootstrapLiveSession).not.toHaveBeenCalled();
  });
});
