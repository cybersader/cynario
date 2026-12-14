import { describe, expect, it } from 'vitest';
import { discoverScorm12Api, isScorm12Api, type ScormWindowLike } from './api';
import { Scorm12HostEmulator } from './emulator';

describe('SCORM 1.2 API discovery', () => {
  it('requires all eight SCORM 1.2 functions', () => {
    expect(isScorm12Api({ LMSInitialize() {} })).toBe(false);
    expect(isScorm12Api(new Scorm12HostEmulator())).toBe(true);
  });

  it('searches parent ancestry before opener ancestry', () => {
    const parentApi = new Scorm12HostEmulator();
    const openerApi = new Scorm12HostEmulator();
    const parent: ScormWindowLike = { API: parentApi };
    const opener: ScormWindowLike = { API: openerApi };
    const child: ScormWindowLike = { parent, opener };
    const result = discoverScorm12Api(child);
    expect(result.ok && result.api).toBe(parentApi);
  });

  it('catches denied access, detects cycles, and finds an opener API', () => {
    const api = new Scorm12HostEmulator();
    const cyclic: Record<string, unknown> = {};
    cyclic.parent = cyclic;
    Object.defineProperty(cyclic, 'API', {
      get: () => {
        throw new Error('cross origin');
      },
    });
    const start: ScormWindowLike = { parent: cyclic as ScormWindowLike, opener: { API: api } };
    const result = discoverScorm12Api(start);
    expect(result.ok && result.api).toBe(api);
    expect(result.issues).toContainEqual({ branch: 'parent', message: 'cross origin' });
  });

  it('continues from the topmost accessible parent into its opener ancestry', () => {
    const api = new Scorm12HostEmulator();
    const opener: ScormWindowLike = { API: api };
    const popupTop: ScormWindowLike = { opener };
    Object.defineProperty(popupTop, 'parent', { value: popupTop });
    const iframe: ScormWindowLike = { parent: popupTop };
    const result = discoverScorm12Api(iframe);
    expect(result.ok && result.api).toBe(api);
  });

  it('stops at the configured traversal bound', () => {
    const third: ScormWindowLike = {};
    const second: ScormWindowLike = { parent: third };
    const first: ScormWindowLike = { parent: second };
    expect(discoverScorm12Api(first, 2)).toMatchObject({ ok: false, reason: 'traversal-limit' });
  });
});
