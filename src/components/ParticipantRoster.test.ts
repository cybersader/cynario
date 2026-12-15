import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Writable } from 'svelte/store';

const liveMocks = vi.hoisted(() => ({
  ignorePeerActivity: vi.fn(),
  resumePeerActivity: vi.fn(),
}));

vi.mock('@/lib/p2p/liveSession', async () => {
  const { writable } = await import('svelte/store');
  const mutedPeerIdsStore = writable<Set<string>>(new Set());
  const peerAdvisoriesStore = writable(new Map());
  liveMocks.ignorePeerActivity.mockImplementation((peerId: string) => {
    mutedPeerIdsStore.update((ids) => new Set(ids).add(peerId));
  });
  liveMocks.resumePeerActivity.mockImplementation((peerId: string) => {
    mutedPeerIdsStore.update((ids) => {
      const next = new Set(ids);
      next.delete(peerId);
      return next;
    });
  });
  return {
    mutedPeerIdsStore,
    peerAdvisoriesStore,
    ignorePeerActivity: liveMocks.ignorePeerActivity,
    resumePeerActivity: liveMocks.resumePeerActivity,
  };
});

import ParticipantRoster from './ParticipantRoster.svelte';
import AvatarStack from './AvatarStack.svelte';
import {
  clearRemoteParticipants,
  upsertParticipant,
  getParticipants,
} from '@/stores/presenceStore';
import { updateSetting } from '@/stores/settingsStore';
import { mutedPeerIdsStore } from '@/lib/p2p/liveSession';

const mounted: Array<ReturnType<typeof mount>> = [];
const targets: HTMLElement[] = [];

function render(component: unknown, props: Record<string, unknown> = {}) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  targets.push(target);
  mounted.push(mount(component as never, { target, props }));
  flushSync();
  return target;
}

beforeEach(() => {
  updateSetting('displayName', 'Alex Rivera');
  clearRemoteParticipants();
  (mutedPeerIdsStore as Writable<Set<string>>).set(new Set());
});

afterEach(() => {
  for (const component of mounted.splice(0)) unmount(component);
  for (const target of targets.splice(0)) target.remove();
  clearRemoteParticipants();
  vi.clearAllMocks();
});

describe('ParticipantRoster', () => {
  it('lists the local participant and every named remote in one scalable roster', () => {
    for (const [index, name] of ['Morgan', 'Taylor', 'Jordan', 'Sam', 'Riley'].entries()) {
      upsertParticipant({
        id: `peer-${index}`,
        displayName: name,
        color: '#0284c7',
      });
    }

    const target = render(ParticipantRoster);
    const list = target.querySelector('[aria-label="Participants in this live session"]');
    expect(list).not.toBeNull();
    expect(list?.querySelectorAll('li')).toHaveLength(6);
    for (const name of ['Alex Rivera', 'Morgan', 'Taylor', 'Jordan', 'Sam', 'Riley']) {
      expect(list?.textContent).toContain(name);
    }
    expect(list?.className).toContain('overflow-y-auto');
  });

  it('never offers Ignore for the local participant and explains the local-only effect', () => {
    upsertParticipant({ id: 'peer-1', displayName: 'Morgan Lee', color: '#0284c7' });
    const target = render(ParticipantRoster);

    expect(
      target.querySelector('button[aria-label="Ignore Alex Rivera\'s activity on this device"]')
    ).toBeNull();
    const ignore = target.querySelector<HTMLButtonElement>(
      'button[aria-label="Ignore Morgan Lee\'s activity on this device"]'
    );
    expect(ignore).not.toBeNull();
    expect(target.textContent).toContain('does not remove or ban them');
    expect(target.textContent).toContain('or replay skipped activity');
  });

  it('switches a remote participant between Ignore activity and Resume activity', async () => {
    upsertParticipant({ id: 'peer-1', displayName: 'Morgan Lee', color: '#0284c7' });
    const target = render(ParticipantRoster);

    target
      .querySelector<HTMLButtonElement>(
        'button[aria-label="Ignore Morgan Lee\'s activity on this device"]'
      )
      ?.click();
    await vi.waitFor(() => {
      expect(liveMocks.ignorePeerActivity).toHaveBeenCalledWith('peer-1');
      expect(
        target.querySelector('button[aria-label="Resume Morgan Lee\'s activity on this device"]')
      ).not.toBeNull();
    });

    target
      .querySelector<HTMLButtonElement>(
        'button[aria-label="Resume Morgan Lee\'s activity on this device"]'
      )
      ?.click();
    await vi.waitFor(() => {
      expect(liveMocks.resumePeerActivity).toHaveBeenCalledWith('peer-1');
      expect(
        target.querySelector('button[aria-label="Ignore Morgan Lee\'s activity on this device"]')
      ).not.toBeNull();
    });
  });

  it('focuses the requested participant row when Share opens from an avatar', async () => {
    upsertParticipant({ id: 'peer-1', displayName: 'Morgan Lee', color: '#0284c7' });
    const target = render(ParticipantRoster, { focusedParticipantId: 'peer-1' });

    await vi.waitFor(() => {
      expect(document.activeElement).toBe(target.querySelector('[data-participant-id="peer-1"]'));
    });
  });
});

describe('AvatarStack', () => {
  it('opens Share for a named participant and exposes overflow as the roster entry', () => {
    for (let index = 0; index < 5; index += 1) {
      upsertParticipant({
        id: `peer-${index}`,
        displayName: `Person ${index}`,
        color: '#0284c7',
      });
    }
    const participantClick = vi.fn();
    const overflowClick = vi.fn();
    const target = render(AvatarStack, {
      onparticipantclick: participantClick,
      onoverflowclick: overflowClick,
    });

    target
      .querySelector<HTMLButtonElement>('button[aria-label="Open Share for Person 0"]')
      ?.click();
    expect(participantClick).toHaveBeenCalledWith('peer-0');

    const overflow = target.querySelector<HTMLButtonElement>(
      'button[aria-label="Open Share participants, 2 more"]'
    );
    expect(overflow).not.toBeNull();
    overflow?.click();
    expect(overflowClick).toHaveBeenCalledOnce();
    expect(getParticipants()).toHaveLength(6);
  });
});
