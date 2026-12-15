import { describe, it, expect } from 'vitest';
import { electSnapshotResponder, isElectedResponder } from './election';

describe('electSnapshotResponder', () => {
  it('picks the lexicographically-lowest ready peer id', () => {
    expect(electSnapshotResponder(['zzz', 'aaa', 'mmm'], 'newcomer')).toBe('aaa');
  });

  it('excludes the joining peer id even if it happens to sort lowest', () => {
    expect(electSnapshotResponder(['aaa', 'bbb'], 'aaa')).toBe('bbb');
  });

  it('returns null when no ready peers are eligible (empty list)', () => {
    expect(electSnapshotResponder([], 'newcomer')).toBeNull();
  });

  it('returns null when the ONLY ready peer is the joiner itself', () => {
    expect(electSnapshotResponder(['newcomer'], 'newcomer')).toBeNull();
  });

  it('is a total order — same input, same winner, regardless of list order', () => {
    const ids = ['peer-c', 'peer-a', 'peer-b'];
    const shuffled = ['peer-b', 'peer-c', 'peer-a'];
    expect(electSnapshotResponder(ids, 'newcomer')).toBe(
      electSnapshotResponder(shuffled, 'newcomer')
    );
  });

  it('a single ready peer (the common two-peer case) is trivially elected', () => {
    expect(electSnapshotResponder(['starter-id'], 'joiner-id')).toBe('starter-id');
  });
});

describe('isElectedResponder', () => {
  it('true when selfId matches the computed winner', () => {
    expect(isElectedResponder('aaa', ['zzz', 'aaa', 'mmm'], 'newcomer')).toBe(true);
  });

  it('false when selfId is ready but not the lowest', () => {
    expect(isElectedResponder('zzz', ['zzz', 'aaa', 'mmm'], 'newcomer')).toBe(false);
  });

  it('false when selfId is not in the ready set at all', () => {
    expect(isElectedResponder('not-ready-id', ['aaa', 'bbb'], 'newcomer')).toBe(false);
  });

  it('two candidates racing on stale info independently agree on ONE winner (no coordination needed)', () => {
    // Simulates peer A and peer B each independently observing the same
    // join event with the same (eventually-consistent) ready roster.
    const readyRoster = ['peer-a-id', 'peer-b-id'];
    const aThinksItsResponder = isElectedResponder('peer-a-id', readyRoster, 'newcomer');
    const bThinksItsResponder = isElectedResponder('peer-b-id', readyRoster, 'newcomer');
    expect(aThinksItsResponder).toBe(true);
    expect(bThinksItsResponder).toBe(false);
  });
});
