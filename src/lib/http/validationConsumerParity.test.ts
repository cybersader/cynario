import { afterEach, expect, it, vi } from 'vitest';
import { loadDeployConfig } from '../deployConfig';
import { fetchIndexResult } from '../marketplace';
import { createAppFreshness, type AppFreshnessState } from '../../stores/appFreshness';
import { validatedResponse } from './validatedResponse';

const id = '11111111-1111-4111-8111-111111111111';
const source = {
  id: 'control',
  name: 'Control',
  trust: 'community',
  url: 'https://example.test/index.json',
} as const;
const valid = JSON.stringify({
  schemaVersion: 1,
  buildId: id,
  version: '1',
  gitHash: 'dev',
  branding: { productName: '  Lab  ' },
  entries: [],
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([
  'success',
  'invalid',
  'validator throws',
  'network error',
  'aborted body',
  'oversize',
] as const)('the receipt does not change consumer outcomes: %s', async (mode) => {
  const cause = new Error('validator failed');
  if (mode === 'validator throws') {
    const parse = JSON.parse;
    vi.spyOn(JSON, 'parse').mockImplementation((text, reviver) =>
      text === '"throw-control"'
        ? new Proxy(
            {},
            {
              get() {
                throw cause;
              },
            }
          )
        : parse(text, reviver)
    );
  }
  const outcomes = async (tagged: boolean) => {
    vi.stubGlobal('fetch', async () => {
      if (mode === 'network error') throw new TypeError('network unavailable');
      const body =
        mode === 'aborted body'
          ? new ReadableStream<Uint8Array>({
              pull(c) {
                c.error(new DOMException('aborted', 'AbortError'));
              },
            })
          : mode === 'validator throws'
            ? '"throw-control"'
            : mode === 'invalid'
              ? 'null'
              : valid;
      const headers = new Headers({ 'content-type': 'application/json' });
      if (mode === 'oversize') headers.set('content-length', '10000000');
      const res = new Response(body, { headers });
      if (tagged) Object.defineProperty(res, validatedResponse, { value: vi.fn() });
      return res;
    });
    const store = createAppFreshness(id);
    let freshness: AppFreshnessState | undefined;
    const stop = store.subscribe((s) => {
      freshness = s;
    });
    try {
      await store.check();
      const config = await loadDeployConfig().catch((error) => {
        expect(error).toBe(cause);
        return 'validator rejected';
      });
      return { config, freshness, index: await fetchIndexResult(source) };
    } finally {
      stop();
    }
  };
  const ordinary = await outcomes(false);
  expect(await outcomes(true)).toEqual(ordinary);
  expect(ordinary.config).toEqual(
    mode === 'success'
      ? { branding: { productName: 'Lab' } }
      : mode === 'validator throws'
        ? 'validator rejected'
        : null
  );
  expect(ordinary.freshness?.status).toBe(mode === 'success' ? 'current' : 'unable');
  expect(ordinary.index.ok).toBe(mode === 'success');
});
