import { describe, expect, it } from 'vitest';
import {
  PRESENTER_DISPLAY_STORAGE_KEY,
  projectPresenterDisplay,
  readPresenterDisplay,
  updatePresenterDisplay,
  type PresenterDisplayStorage,
} from './presenterDisplay';

class MemoryStorage implements PresenterDisplayStorage {
  values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
}

describe('Presenter Display tab-local persistence', () => {
  it('projects only explicitly overridden fields and leaves Default inert', () => {
    expect(projectPresenterDisplay({ v: 1 })).toEqual({
      width: null,
      density: null,
      style: '',
    });
    expect(
      projectPresenterDisplay({
        v: 1,
        decision: { width: 'narrow' },
      })
    ).toEqual({
      width: 'narrow',
      density: null,
      style: '--cy-presentation-track-max:34rem',
    });
    expect(
      projectPresenterDisplay({
        v: 1,
        decision: { density: 'compact' },
      })
    ).toEqual({
      width: null,
      density: 'compact',
      style: '--cy-presentation-track-pad-block:0.875rem;--cy-presentation-section-gap:0.75rem',
    });
  });

  it('normalizes malformed state and never reads another storage namespace', () => {
    const storage = new MemoryStorage();
    storage.setItem(PRESENTER_DISPLAY_STORAGE_KEY, '{bad json');
    storage.setItem('cynario_settings', JSON.stringify({ participantComfort: { enabled: true } }));

    expect(readPresenterDisplay(storage)).toEqual({ v: 1 });
    storage.setItem(
      PRESENTER_DISPLAY_STORAGE_KEY,
      JSON.stringify({ v: 1, decision: { width: 'narrow', density: 'expanded' } })
    );
    expect(readPresenterDisplay(storage)).toEqual({ v: 1 });
    expect([...storage.values.keys()]).toContain('cynario_settings');
  });

  it('persists independent overrides and prunes the final Default reset', () => {
    const storage = new MemoryStorage();
    const width = updatePresenterDisplay(storage, undefined, { width: 'wide' });
    expect(readPresenterDisplay(storage)).toEqual(width);

    const both = updatePresenterDisplay(storage, width, { density: 'compact' });
    expect(readPresenterDisplay(storage)).toEqual({
      v: 1,
      decision: { width: 'wide', density: 'compact' },
    });

    const density = updatePresenterDisplay(storage, both, { width: null });
    expect(density.decision).toEqual({ density: 'compact' });
    expect(updatePresenterDisplay(storage, density, { density: null })).toEqual({ v: 1 });
    expect(storage.getItem(PRESENTER_DISPLAY_STORAGE_KEY)).toBeNull();
  });
});
