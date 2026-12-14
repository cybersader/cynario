import { describe, expect, it } from 'vitest';
import {
  defaultPresenterModules,
  movePresenterModule,
  normalizePresenterModules,
  PRESENTER_MODULE_IDS,
  PRESENTER_MODULES_STORAGE_KEY,
  readPresenterModules,
  savePresenterModules,
} from './presenterModules';

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

describe('Presenter module settings', () => {
  it('defaults to all sidebar modules expanded and visible, excluding navigation', () => {
    const settings = defaultPresenterModules();
    expect(settings.modules.map((module) => module.id)).toEqual(PRESENTER_MODULE_IDS);
    expect(settings.modules.every((module) => !module.hidden && !module.collapsed)).toBe(true);
    settings.modules[0].hidden = true;
    expect(defaultPresenterModules().modules[0].hidden).toBe(false);
  });

  it('persists viewer settings, reloads them and removes them on reset', () => {
    const local = storage();
    const settings = defaultPresenterModules();
    settings.modules[0].hidden = true;
    settings.modules[1].collapsed = true;
    const moved = movePresenterModule(settings, 'event-trail', -1, PRESENTER_MODULE_IDS);
    expect(savePresenterModules(local, moved)).toBe(true);
    expect(readPresenterModules(local)).toEqual(moved);
    expect(savePresenterModules(local, defaultPresenterModules(), true)).toBe(true);
    expect(local.getItem(PRESENTER_MODULES_STORAGE_KEY)).toBeNull();
    expect(readPresenterModules(local)).toEqual(defaultPresenterModules());
  });

  it('moves past hidden and temporarily unavailable modules and respects boundaries', () => {
    const settings = defaultPresenterModules();
    settings.modules[0].hidden = true;
    const available = ['timer', 'world-reference', 'event-trail'] as const;
    const moved = movePresenterModule(settings, 'event-trail', -1, available);
    expect(moved.modules.map((module) => module.id)).toEqual([
      'timer',
      'notes',
      'event-trail',
      'world-reference',
    ]);
    expect(moved.modules[0].hidden).toBe(true);
    expect(movePresenterModule(moved, 'event-trail', -1, available)).toEqual(moved);
    expect(movePresenterModule(moved, 'world-reference', 1, available)).toEqual(moved);
    expect(settings.modules.map((module) => module.id)).toEqual(PRESENTER_MODULE_IDS);
  });

  it.each([
    null,
    [],
    { v: 2, modules: defaultPresenterModules().modules },
    { v: 1, modules: [] },
    {
      v: 1,
      modules: [
        ...defaultPresenterModules().modules,
        { id: 'controls', hidden: true, collapsed: true },
      ],
    },
    {
      v: 1,
      modules: defaultPresenterModules().modules.map(() => ({
        id: 'timer',
        hidden: false,
        collapsed: false,
      })),
    },
    {
      v: 1,
      modules: defaultPresenterModules().modules.map((module) => ({ ...module, hidden: 'yes' })),
    },
    {
      v: 1,
      modules: defaultPresenterModules().modules.map((module) => ({ ...module, collapsed: null })),
    },
  ])('rejects malformed or navigation settings %#', (value) => {
    expect(normalizePresenterModules(value)).toEqual(defaultPresenterModules());
  });

  it('falls back safely when storage or stored JSON is unavailable', () => {
    const local = storage();
    local.setItem(PRESENTER_MODULES_STORAGE_KEY, '{broken');
    expect(readPresenterModules(local)).toEqual(defaultPresenterModules());
    expect(readPresenterModules(null)).toEqual(defaultPresenterModules());
    expect(savePresenterModules(null, defaultPresenterModules())).toBe(false);
    const refused = {
      getItem() {
        throw new Error('refused');
      },
      setItem() {
        throw new Error('refused');
      },
      removeItem() {
        throw new Error('refused');
      },
    };
    expect(readPresenterModules(refused)).toEqual(defaultPresenterModules());
    expect(savePresenterModules(refused, defaultPresenterModules())).toBe(false);
    expect(savePresenterModules(refused, defaultPresenterModules(), true)).toBe(false);
  });
});
