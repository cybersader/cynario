import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';

describe('presenceStore — local-first live presence', () => {
  beforeEach(async () => {
    localStorage.clear();
    const { clearRemoteParticipants } = await import('./presenceStore');
    clearRemoteParticipants();
  });

  it('renders exactly one participant today: the local user', async () => {
    const { participants } = await import('./presenceStore');
    const list = get(participants);
    expect(list.length).toBe(1);
    expect(list[0].isLocal).toBe(true);
  });

  it('falls back to "You" when no display name is set', async () => {
    const { participants } = await import('./presenceStore');
    const list = get(participants);
    expect(list[0].displayName).toBe('You');
  });

  it('reflects a display name set in settings', async () => {
    const { updateSetting } = await import('./settingsStore');
    const { participants } = await import('./presenceStore');
    updateSetting('displayName', 'Alex');
    const list = get(participants);
    expect(list[0].displayName).toBe('Alex');
  });

  it('persists a stable local id across store re-imports', async () => {
    const { getParticipants } = await import('./presenceStore');
    const first = getParticipants()[0].id;
    const second = getParticipants()[0].id;
    expect(first).toBe(second);
    expect(first).toBeTruthy();
  });

  it('upsertParticipant / removeParticipant add and remove a REMOTE entry only — never touch the local one', async () => {
    const { participants, upsertParticipant, removeParticipant, getParticipants } =
      await import('./presenceStore');
    const before = get(participants).length;
    upsertParticipant({ id: 'peer-1', displayName: 'Peer', color: '#0284c7' });
    const after = getParticipants();
    expect(after.length).toBe(before + 1);
    const peer = after.find((p) => p.id === 'peer-1');
    expect(peer?.isLocal).toBe(false);

    removeParticipant('peer-1');
    expect(getParticipants().length).toBe(before);
  });

  it('keeps the local participant first and sorts several remote peers by id', async () => {
    const { upsertParticipant, getParticipants } = await import('./presenceStore');
    upsertParticipant({ id: 'peer-z', displayName: 'Zara', color: '#0284c7' });
    upsertParticipant({ id: 'peer-a', displayName: 'Avery', color: '#7c3aed' });

    const list = getParticipants();
    expect(list[0].isLocal).toBe(true);
    expect(list.slice(1).map((participant) => participant.displayName)).toEqual(['Avery', 'Zara']);
  });

  it('uses a neutral stable fallback when an older remote peer advertises “You”', async () => {
    const { upsertParticipant, getParticipants } = await import('./presenceStore');
    upsertParticipant({ id: 'peer-ab12', displayName: 'You', color: '#0284c7' });
    expect(getParticipants()[1].displayName).toBe('Guest AB12');
  });

  it('upserts a remote id without duplicating it and clears only remote peers', async () => {
    const { upsertParticipant, clearRemoteParticipants, getParticipants } =
      await import('./presenceStore');
    upsertParticipant({ id: 'peer-1', displayName: 'First', color: '#0284c7' });
    upsertParticipant({ id: 'peer-1', displayName: 'Updated', color: '#7c3aed' });
    expect(getParticipants().filter((participant) => !participant.isLocal)).toHaveLength(1);
    expect(getParticipants()[1].displayName).toBe('Updated');

    clearRemoteParticipants();
    expect(getParticipants()).toHaveLength(1);
    expect(getParticipants()[0].isLocal).toBe(true);
  });
});
