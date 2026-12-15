/**
 * Live sharing fails closed when the deploy's transport policy cannot be known
 * or is broken (security review, PR #131, finding 3). Before this, a config.json
 * that failed to load (network error, 5xx, unparseable) or named an invalid
 * relay silently became "no config", and sharing went direct over public Nostr
 * plus WebRTC on a deploy that may have required its private relay.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { joinRoom as joinRoomPublicDefault } from 'trystero';
import {
  __resetDeployConfigForTest,
  __setDeployConfigForTest,
  getDeployConfig,
  getDeployConfigLoadState,
  initDeployConfig,
  loadDeployConfigResult,
  validateDeployConfig,
} from '@/lib/deployConfig';
import {
  CollabTransportUnavailableError,
  collabTransportBlocker,
  isCollabTransportUnavailable,
  isRelayRequired,
  relayUrlSecureEnough,
  resolveJoinRoom,
} from './collabTransport';
import { assertRelayRequiredFlag, parseRelayRequiredFlag } from './relayRequiredFlag';
import { CYNARIO_RELAY_RUNG } from './relayRungs';

const KEY = Buffer.from(new Uint8Array(32).fill(7)).toString('base64');

afterEach(() => {
  __resetDeployConfigForTest();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function serve(response: () => Response | Promise<Response>) {
  const calls = { n: 0 };
  vi.stubGlobal('fetch', async () => {
    calls.n += 1;
    return response();
  });
  return calls;
}

function refusal(): CollabTransportUnavailableError {
  try {
    resolveJoinRoom(KEY);
  } catch (error) {
    if (isCollabTransportUnavailable(error)) return error;
    throw error;
  }
  throw new Error('resolveJoinRoom joined instead of refusing');
}

describe('loading config.json tells "absent" apart from "failed"', () => {
  it('404 is absent: the public app, sharing allowed', async () => {
    serve(() => new Response('', { status: 404 }));
    expect(await loadDeployConfigResult()).toEqual({ state: 'absent', config: null });
  });

  it("the SPA's HTML shell served in place of config.json is absent", async () => {
    serve(
      () =>
        new Response('<!doctype html><html><body>app</body></html>', {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        })
    );
    expect((await loadDeployConfigResult()).state).toBe('absent');
  });

  it.each([
    ['a network error', () => Promise.reject(new TypeError('network'))],
    ['a 500', () => new Response('oops', { status: 500 })],
    ['a 503', () => new Response('', { status: 503 })],
    ['a 403', () => new Response('', { status: 403 })],
    ['a truncated JSON body', () => new Response('{"collab": {"relayUrl": "wss://r')],
    ['a JSON array', () => new Response('[1,2,3]')],
    ['an empty 200', () => new Response('')],
  ])('%s is failed, not absent', async (_label, response) => {
    serve(response as () => Response);
    expect(await loadDeployConfigResult()).toEqual({ state: 'failed', config: null });
  });

  it('a failed load is not cached: the next init (a retry) fetches again and can succeed', async () => {
    let fail = true;
    const calls = serve(() =>
      fail
        ? new Response('', { status: 502 })
        : new Response(JSON.stringify({ collab: { relayUrl: 'wss://relay.example.org' } }))
    );
    expect(await initDeployConfig()).toBeNull();
    expect(getDeployConfigLoadState()).toBe('failed');
    fail = false;
    await initDeployConfig();
    expect(calls.n).toBe(2);
    expect(getDeployConfigLoadState()).toBe('loaded');
    expect(getDeployConfig()?.collab?.relayUrl).toBe('wss://relay.example.org');
  });
});

describe('resolveJoinRoom refuses instead of falling back to the direct path', () => {
  it('config.json failed to load: refuses with a plain, retryable message', async () => {
    serve(() => new Response('', { status: 500 }));
    await initDeployConfig();
    const error = refusal();
    expect(error.reason).toBe('config-unavailable');
    expect(error.message).toMatch(/settings did not load.*try again/i);
    expect(collabTransportBlocker()).toBe('config-unavailable');
  });

  it('config.json absent (404): the public direct path, unchanged', async () => {
    serve(() => new Response('', { status: 404 }));
    await initDeployConfig();
    expect(resolveJoinRoom(KEY)).toBe(joinRoomPublicDefault);
  });

  it('an invalid relayUrl warns and refuses rather than silently going direct', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const cfg = await validateDeployConfig({ collab: { relayUrl: 'https://relay.example.org' } });
    expect(cfg?.collab?.relayUrlRejected).toBe(true);
    expect(cfg?.collab?.relayUrl).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/relayUrl is not a ws:\/\/ or wss:\/\//)
    );
    __setDeployConfigForTest(cfg);
    expect(refusal().reason).toBe('relay-url-invalid');
  });

  it('no relayUrl key at all does not warn', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const cfg = await validateDeployConfig({ collab: { trackerUrls: ['wss://t.example.org'] } });
    expect(cfg?.collab?.relayUrlRejected).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('build flag PUBLIC_CYNARIO_RELAY_REQUIRED', () => {
  it('is off unless set', () => {
    expect(isRelayRequired()).toBe(false);
  });

  it('set, with no config mounted: refuses to join', () => {
    vi.stubEnv('PUBLIC_CYNARIO_RELAY_REQUIRED', 'true');
    __setDeployConfigForTest(null, 'absent');
    expect(refusal().reason).toBe('relay-required');
  });

  it('set, with only a tracker configured: refuses to join', () => {
    vi.stubEnv('PUBLIC_CYNARIO_RELAY_REQUIRED', 'true');
    __setDeployConfigForTest({ collab: { trackerUrls: ['wss://t.example.org'] } });
    expect(refusal().reason).toBe('relay-required');
  });

  it('set, with a valid relayUrl: joins through the relay', () => {
    vi.stubEnv('PUBLIC_CYNARIO_RELAY_REQUIRED', 'true');
    __setDeployConfigForTest({ collab: { relayUrl: 'wss://relay.example.org' } });
    const spy = vi.spyOn(CYNARIO_RELAY_RUNG, 'createJoinRoom');
    resolveJoinRoom(KEY);
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: 'wss://relay.example.org' })
    );
  });
});

describe('re-review (PR #131): config.json is parsed before it is judged', () => {
  const GOOD = JSON.stringify({ version: 1, collab: { relayUrl: 'wss://relay.example.org' } });

  function redirected(response: Response): Response {
    Object.defineProperty(response, 'redirected', { value: true });
    return response;
  }

  it('a real config served as text/html is read, not treated as absent', async () => {
    serve(() => new Response(GOOD, { status: 200, headers: { 'content-type': 'text/html' } }));
    const result = await loadDeployConfigResult();
    expect(result.state).toBe('loaded');
    expect(result.config?.collab?.relayUrl).toBe('wss://relay.example.org');
  });

  it('a redirect to an HTML sign-in page is failed (sharing refuses), not absent', async () => {
    const page = () =>
      redirected(
        new Response('<!doctype html><title>Sign in</title>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })
      );
    serve(page);
    expect((await loadDeployConfigResult()).state).toBe('failed');
    serve(page);
    await initDeployConfig();
    expect(collabTransportBlocker()).toBe('config-unavailable');
  });

  it('any redirected response is failed, even valid JSON or a 404', async () => {
    serve(() => redirected(new Response(GOOD, { status: 200 })));
    expect((await loadDeployConfigResult()).state).toBe('failed');
    serve(() => redirected(new Response('', { status: 404 })));
    expect((await loadDeployConfigResult()).state).toBe('failed');
  });

  it('the SPA shell at the same URL is still absent, with a BOM or a leading comment', async () => {
    serve(() => new Response('\uFEFF<!DOCTYPE html><html>', { status: 200 }));
    expect((await loadDeployConfigResult()).state).toBe('absent');
    serve(() => new Response('<!-- x --><!doctype html><html>', { status: 200 }));
    expect((await loadDeployConfigResult()).state).toBe('absent');
  });

  it('a BOM before real JSON is read', async () => {
    serve(() => new Response('\uFEFF' + GOOD, { status: 200 }));
    expect((await loadDeployConfigResult()).config?.collab?.relayUrl).toBe(
      'wss://relay.example.org'
    );
  });

  it('text that is neither JSON nor HTML is failed', async () => {
    serve(() => new Response('relayUrl = wss://relay.example.org', { status: 200 }));
    expect((await loadDeployConfigResult()).state).toBe('failed');
  });
});

describe('re-review (PR #131): a malformed collab block fails closed', () => {
  const cases: Array<[string, unknown]> = [
    ['collab as a string', 'wss://relay.example.org'],
    ['collab as an array', [{ relayUrl: 'wss://relay.example.org' }]],
    ['collab as a number', 42],
    ['misspelled relayURL key', { relayURL: 'wss://relay.example.org' }],
    ['snake_case relay_url key', { relay_url: 'wss://relay.example.org' }],
    [
      'bare relay key next to a tracker',
      { relay: 'wss://r', trackerUrls: ['wss://t.example.org'] },
    ],
  ];
  for (const [name, collab] of cases) {
    it(`${name}: sharing refuses with relay-url-invalid`, async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const cfg = await validateDeployConfig({ version: 1, collab });
      expect(cfg?.collab?.relayUrlRejected).toBe(true);
      expect(cfg?.collab?.relayUrl).toBeUndefined();
      __setDeployConfigForTest(cfg);
      expect(refusal().reason).toBe('relay-url-invalid');
    });
  }

  it('collab null or missing still means direct sharing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect((await validateDeployConfig({ version: 1, collab: null }))?.collab).toBeUndefined();
    expect((await validateDeployConfig({ version: 1 }))?.collab).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it('known keys only: no warning, no rejection', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const cfg = await validateDeployConfig({
      collab: { relayUrl: 'wss://relay.example.org', relayToken: 't' },
    });
    expect(cfg?.collab?.relayUrlRejected).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('re-review (PR #131): relay-required needs wss and a recognized flag', () => {
  it('ws:// relay on an https page refuses (relay-not-encrypted)', () => {
    vi.stubEnv('PUBLIC_CYNARIO_RELAY_REQUIRED', 'true');
    vi.stubGlobal('location', { protocol: 'https:' });
    __setDeployConfigForTest({ collab: { relayUrl: 'ws://relay.example.org' } });
    expect(refusal().reason).toBe('relay-not-encrypted');
  });

  it('ws:// is accepted for a loopback relay or a plain http page', () => {
    expect(relayUrlSecureEnough('ws://localhost:8787', 'https:')).toBe(true);
    expect(relayUrlSecureEnough('ws://127.0.0.1:8787', 'https:')).toBe(true);
    expect(relayUrlSecureEnough('ws://relay.lan:8787', 'http:')).toBe(true);
    expect(relayUrlSecureEnough('ws://relay.example.org', 'https:')).toBe(false);
    expect(relayUrlSecureEnough('wss://relay.example.org', 'https:')).toBe(true);
  });

  it('the flag is case-insensitive: TRUE, True, " 1 " all require the relay', () => {
    for (const v of ['TRUE', 'True', ' 1 ']) {
      vi.stubEnv('PUBLIC_CYNARIO_RELAY_REQUIRED', v);
      __setDeployConfigForTest(null, 'absent');
      expect(refusal().reason).toBe('relay-required');
    }
  });

  it('an unrecognized value fails the build and, if it ever reaches runtime, counts as required', () => {
    for (const v of ['yes', 'on', 'ture', '2']) {
      expect(parseRelayRequiredFlag(v).ok).toBe(false);
      expect(() => assertRelayRequiredFlag(v)).toThrow(/PUBLIC_CYNARIO_RELAY_REQUIRED/);
      vi.stubEnv('PUBLIC_CYNARIO_RELAY_REQUIRED', v);
      expect(isRelayRequired()).toBe(true);
    }
    for (const v of [undefined, '', 'false', 'FALSE', '0']) {
      expect(parseRelayRequiredFlag(v)).toEqual({ ok: true, required: false });
    }
    const astroConfig = readFileSync(resolve(process.cwd(), 'astro.config.mjs'), 'utf8');
    expect(astroConfig).toMatch(/assertRelayRequiredFlag\(value\)/);
  });
});
