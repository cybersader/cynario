import { afterEach, describe, expect, it, vi } from 'vitest';
import { runProtectedHead } from './testing/protectedArrival';
import {
  readProtectedVisit,
  pruneProtectedVisits,
  VISIT_TTL_MS,
  readCampaignArrival,
} from './protectedNavigation';
import { parsePlayerLaunch, resolvePlayerExit } from './playerLaunch';

const source = 'https://publisher.example/path-cap/index.json?ticket=query-cap';
function arrive(path: string, page: 'campaign' | 'player' = 'campaign'): void {
  history.replaceState(null, '', path);
  runProtectedHead(page);
}
afterEach(() => {
  sessionStorage.clear();
  history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('protected navigation privacy boundary', () => {
  it.each(['/campaign', '/campaign/', '/campaign/index.html', '/training/campaign/index.html'])(
    'checkpoints new and legacy sources before hydration at %s',
    (path) => {
      for (const delimiter of ['#', '?']) {
        arrive(`${path}${delimiter}${new URLSearchParams({ source, entry: 'target' })}`);
        expect(location.hash + location.search).toBe('');
        expect(history.state?.campaign).toMatchObject({
          visit: expect.any(String),
          entry: 'target',
        });
        expect(JSON.stringify(history.state)).not.toContain('path-cap');
        runProtectedHead('campaign');
        expect(readProtectedVisit(readCampaignArrival().visit!)).toBe(source);
      }
    }
  );
  it('checkpoints a registration synchronously without staging its address', () => {
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const remove = vi.spyOn(Storage.prototype, 'removeItem');
    arrive('/campaign?sourceId=src-local#entry=target');
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(history.state?.campaign).toEqual({ sourceId: 'src-local', entry: 'target' });
    expect(sessionStorage.length).toBe(0);
  });
  it('can revisit a previously selected saved copy without consuming a tab slot', () => {
    const path = '/player?launch=1&id=saved-local&origin=protected&originSaved=1#entry=entry';
    const url = new URL(path, location.origin);
    const origin = parsePlayerLaunch(url.search, url.hash).origin;
    expect(resolvePlayerExit(origin).href).toBe('/campaign?saved=saved-local#entry=entry');
    expect(resolvePlayerExit(origin).href).toBe('/campaign?saved=saved-local#entry=entry');
  });
  it('uses fragment coordinates in preference to stale query coordinates and scrubs both', () => {
    arrive(`/campaign?source=wrong&entry=wrong#${new URLSearchParams({ source, entry: 'right' })}`);
    expect(location.pathname + location.search + location.hash).toBe('/campaign');
    expect(readCampaignArrival().entry).toBe('right');
    expect(readProtectedVisit(readCampaignArrival().visit!)).toBe(source);
  });

  it('never confuses visits; expires old ones without deleting unrelated storage', () => {
    vi.useFakeTimers();
    arrive(`/campaign#${new URLSearchParams({ source })}`);
    const a = readCampaignArrival().visit!;
    arrive('/campaign#source=https://other.example/catalog');
    const b = readCampaignArrival().visit!;
    expect(a).not.toBe(b);
    expect(readProtectedVisit(a)).toBe(source);
    expect(readProtectedVisit(b)).toBe('https://other.example/catalog');
    expect(readProtectedVisit('unknown')).toBeNull();
    sessionStorage.setItem('unrelated', 'keep');
    vi.setSystemTime(Date.now() + VISIT_TTL_MS + 1);
    expect(readProtectedVisit(a)).toBeNull();
    pruneProtectedVisits();
    expect(sessionStorage.length).toBe(1);
    expect(sessionStorage.getItem('unrelated')).toBe('keep');
  });

  it('bounds arrivals before hydration and never evicts an unrelated storage item', () => {
    vi.useFakeTimers();
    sessionStorage.setItem('unrelated', 'keep');
    arrive(`/campaign#${new URLSearchParams({ source })}`);
    const first = readCampaignArrival().visit!;
    for (let i = 0; i < 8; i++) {
      vi.setSystemTime(Date.now() + 1);
      arrive(`/campaign#${new URLSearchParams({ source })}`);
    }
    expect(readProtectedVisit(first)).toBeNull();
    expect(readProtectedVisit(readCampaignArrival().visit!)).toBe(source);
    expect(sessionStorage.getItem('unrelated')).toBe('keep');
    expect(sessionStorage.length).toBe(9);
  });

  it('does not put the coordinate into a URL when session storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    arrive(`/campaign#${new URLSearchParams({ source })}`);
    expect(location.hash + location.search).toBe('');
    expect(document.documentElement.hasAttribute('data-campaign-storage-blocked')).toBe(false);
    expect(readCampaignArrival().visit).toBe('memory-only');
    expect(JSON.stringify(history.state)).not.toContain('path-cap');
    expect(readProtectedVisit('memory-only')).toBe(source);
    runProtectedHead('campaign');
    expect(document.documentElement.hasAttribute('data-campaign-reopen')).toBe(true);
    expect(readProtectedVisit('unavailable')).toBeNull();
  });

  it.each(['/player', '/player/', '/player/index.html', '/workshop/player/index.html'])(
    'upgrades legacy Player return addresses synchronously at %s',
    (path) => {
      arrive(
        `${path}?${new URLSearchParams({ launch: '1', id: 'local', origin: 'protected', originSource: source, originEntry: 'entry' })}`,
        'player'
      );
      expect(location.search).not.toContain('path-cap');
      const origin = parsePlayerLaunch(location.search, location.hash).origin;
      if (origin.kind !== 'protected-shelf' || !('visit' in origin))
        throw new Error('Lost Player origin');
      expect(resolvePlayerExit(origin).href).toBe(`/campaign?visit=${origin.visit}#entry=entry`);
      expect(readProtectedVisit(origin.visit)).toBe(source);
    }
  );
});
