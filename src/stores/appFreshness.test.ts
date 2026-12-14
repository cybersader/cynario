import { afterEach, describe, expect, it, vi } from 'vitest';
import { validatedResponse } from '@/lib/http/validatedResponse';
import { compareBuildIdentity, createAppFreshness, type AppFreshnessState } from './appFreshness';

const local = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const manifest = (buildId = local) => ({
  schemaVersion: 1,
  buildId,
  version: '0.9.0',
  gitHash: 'd5fb492',
});
const response = (body: unknown = manifest()) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function observe(request: typeof fetch, id: string | null = local) {
  const service = createAppFreshness(id, request);
  const states: AppFreshnessState[] = [];
  stop = service.subscribe((state) => states.push(state));
  return { service, states };
}

describe('deployment identity', () => {
  it('compares identity, not version ordering, including rollbacks and gitless builds', () => {
    expect(compareBuildIdentity(local, manifest())).toEqual({ status: 'current' });
    expect(
      compareBuildIdentity(local, { ...manifest(other), version: '0.1.0', gitHash: 'dev' })
    ).toEqual({ status: 'different' });
    expect(compareBuildIdentity(null, manifest()).status).toBe('unable');
  });
  it.each([
    null,
    {},
    { ...manifest(), schemaVersion: 2 },
    { ...manifest(), buildId: 'dev' },
    { ...manifest(), gitHash: '<html>' },
    { ...manifest(), version: '' },
  ])('rejects malformed metadata %j', (info) => {
    expect(compareBuildIdentity(local, info).status).toBe('unable');
  });
});

describe('bounded lifecycle checks', () => {
  it('coalesces focus/retry and throttles successes for sixty seconds', async () => {
    vi.useFakeTimers();
    let resolve!: (value: Response) => void;
    const request = vi.fn<typeof fetch>(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    const { service, states } = observe(request);
    const pending = service.check();
    expect(service.check()).toBe(pending);
    window.dispatchEvent(new Event('focus'));
    expect(request).toHaveBeenCalledTimes(1);
    resolve(response());
    await pending;
    expect(states.at(-1)).toEqual({ status: 'current' });
    expect(request.mock.calls[0]).toEqual([
      '/build-info.json',
      expect.objectContaining({
        cache: 'no-store',
        credentials: 'omit',
        mode: 'same-origin',
        redirect: 'error',
      }),
    ]);
    await service.check();
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    request.mockResolvedValue(response(manifest(other)));
    await service.check();
    expect(request).toHaveBeenCalledTimes(2);
    expect(states.at(-1)).toEqual({ status: 'different' });
  });
  it.each([
    () => Promise.reject(new Error('offline')),
    () =>
      Promise.resolve(
        new Response('<html>SPA</html>', { headers: { 'content-type': 'text/html' } })
      ),
    () => Promise.resolve(response({})),
    () =>
      Promise.resolve(
        new Response('x'.repeat(2049), { headers: { 'content-type': 'application/json' } })
      ),
    () =>
      Promise.resolve(
        new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } })
      ),
  ])('fails honestly and throttles failure', async (answer) => {
    const request = vi.fn<typeof fetch>(answer);
    const { service, states } = observe(request);
    await service.check();
    await service.check();
    expect(states.at(-1)?.status).toBe('unable');
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('bounds a hung request and aborts its signal', async () => {
    vi.useFakeTimers();
    const request = vi.fn<typeof fetch>(() => new Promise(() => {}));
    const { service, states } = observe(request);
    const pending = service.check();
    await vi.advanceTimersByTimeAsync(5000);
    await pending;
    expect(states.at(-1)?.status).toBe('unable');
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await service.check();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('does not contact the server for development/unknown identity or offline', async () => {
    const request = vi.fn<typeof fetch>();
    const first = observe(request, null);
    await first.service.check();
    expect(first.states.at(-1)?.status).toBe('unable');
    stop?.();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const second = observe(request);
    await second.service.check();
    expect(second.states.at(-1)?.reason).toContain('Offline');
    expect(request).not.toHaveBeenCalled();
  });
  it('tears down listeners/requests and prevents an old response overwriting a remount', async () => {
    vi.useFakeTimers();
    let resolve!: (value: Response) => void;
    const request = vi.fn<typeof fetch>(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    const { service, states } = observe(request);
    const pending = service.check();
    const signal = request.mock.calls[0][1]?.signal;
    stop?.();
    expect(signal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    request.mockResolvedValue(response(manifest(other)));
    stop = service.subscribe((state) => states.push(state));
    await service.check();
    const staleReceipt = vi.fn();
    resolve(Object.assign(response(), { [validatedResponse]: staleReceipt }));
    await pending;
    expect(staleReceipt).not.toHaveBeenCalled();
    expect(states.at(-1)?.status).toBe('different');
    stop();
    window.dispatchEvent(new Event('focus'));
    expect(request).toHaveBeenCalledTimes(2);
  });
});
