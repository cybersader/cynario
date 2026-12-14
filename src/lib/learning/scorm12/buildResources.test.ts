import { describe, expect, it, vi } from 'vitest';
import { loadScorm12BuildResources } from './buildResources';

function response(body: string | Uint8Array, type = 'bytes'): Response {
  const bytes = typeof body === 'string' ? body : (body.buffer.slice(0) as ArrayBuffer);
  if (type === 'json') {
    return new Response(bytes, { headers: { 'content-type': 'application/json' } });
  }
  return new Response(bytes);
}

describe('SCORM runtime build resources', () => {
  it('loads the compiled index, hashed runtime members, exactly four locked fonts and both release texts', async () => {
    const manifest = {
      format: 'cynario-scorm12-runtime/1',
      runtimeVersion: '0.9.0-alpha.1',
      index: 'index.html',
      runtime: ['runtime/styles-deadbeef.css', 'runtime/entry-cafebabe.js'],
    };
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('resources.json')) return response(JSON.stringify(manifest), 'json');
      return response(new TextEncoder().encode(url));
    });

    const resources = await loadScorm12BuildResources(
      fetcher as typeof globalThis.fetch,
      '/scorm12-runtime/'
    );

    expect(resources.runtimeVersion).toBe('0.9.0-alpha.1');
    expect(resources.runtime.map(({ path }) => path)).toEqual([
      'runtime/entry-cafebabe.js',
      'runtime/styles-deadbeef.css',
    ]);
    expect(resources.fonts.map(({ path }) => path)).toEqual([
      'fonts/inter-latin.woff2',
      'fonts/inter-latin-ext.woff2',
      'fonts/jetbrains-mono-latin.woff2',
      'fonts/jetbrains-mono-latin-ext.woff2',
    ]);
    expect(fetcher).toHaveBeenCalledWith('/scorm12-runtime/index.html');
    expect(fetcher).toHaveBeenCalledWith('/LICENSE.txt');
    expect(fetcher).toHaveBeenCalledWith('/THIRD-PARTY-NOTICES.txt');
  });

  it('rejects unhashed or non-runtime members', async () => {
    const fetcher = vi.fn(async () =>
      response(
        JSON.stringify({
          format: 'cynario-scorm12-runtime/1',
          runtimeVersion: '0.9.0',
          index: 'index.html',
          runtime: ['/assets/app.js'],
        }),
        'json'
      )
    );
    await expect(loadScorm12BuildResources(fetcher as typeof globalThis.fetch)).rejects.toThrow(
      'resource manifest is invalid'
    );
  });
});
