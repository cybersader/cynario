import type { PresenterStorageLike } from './presenterSession';

type PresenterModuleStorage = Pick<PresenterStorageLike, 'getItem' | 'setItem' | 'removeItem'>;

export const PRESENTER_MODULES_STORAGE_KEY = 'cynario_presenter_modules_v1';
export const PRESENTER_MODULE_IDS = ['timer', 'notes', 'world-reference', 'event-trail'] as const;
export type PresenterModuleId = (typeof PRESENTER_MODULE_IDS)[number];

export const PRESENTER_MODULE_LABELS: Record<PresenterModuleId, string> = {
  timer: 'Elapsed time',
  notes: 'Presenter notes',
  'world-reference': 'World reference',
  'event-trail': 'Confirmed event trail',
};

export interface PresenterModuleSetting {
  id: PresenterModuleId;
  hidden: boolean;
  collapsed: boolean;
}

export interface PresenterModulesV1 {
  v: 1;
  modules: PresenterModuleSetting[];
}

export function defaultPresenterModules(): PresenterModulesV1 {
  return {
    v: 1,
    modules: PRESENTER_MODULE_IDS.map((id) => ({ id, hidden: false, collapsed: false })),
  };
}

export function normalizePresenterModules(value: unknown): PresenterModulesV1 {
  const defaults = defaultPresenterModules();
  if (typeof value !== 'object' || value === null) return defaults;
  const candidate = value as Partial<PresenterModulesV1>;
  if (candidate.v !== 1 || !Array.isArray(candidate.modules)) return defaults;
  const modules: PresenterModuleSetting[] = [];
  for (const item of candidate.modules) {
    if (
      typeof item !== 'object' ||
      item === null ||
      !PRESENTER_MODULE_IDS.includes(item.id) ||
      modules.some((module) => module.id === item.id) ||
      typeof item.hidden !== 'boolean' ||
      typeof item.collapsed !== 'boolean'
    ) {
      return defaults;
    }
    modules.push({ id: item.id, hidden: item.hidden, collapsed: item.collapsed });
  }
  return modules.length === PRESENTER_MODULE_IDS.length ? { v: 1, modules } : defaults;
}

export function readPresenterModules(storage: PresenterModuleStorage | null): PresenterModulesV1 {
  try {
    const raw = storage?.getItem(PRESENTER_MODULES_STORAGE_KEY);
    return raw ? normalizePresenterModules(JSON.parse(raw)) : defaultPresenterModules();
  } catch {
    return defaultPresenterModules();
  }
}

export function savePresenterModules(
  storage: PresenterModuleStorage | null,
  settings: PresenterModulesV1,
  reset = false
): boolean {
  if (!storage) return false;
  try {
    if (reset) storage.removeItem(PRESENTER_MODULES_STORAGE_KEY);
    else storage.setItem(PRESENTER_MODULES_STORAGE_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

/** Move within the visible sidebar without discarding hidden modules or their preferences. */
export function movePresenterModule(
  settings: PresenterModulesV1,
  id: PresenterModuleId,
  direction: -1 | 1,
  availableIds: readonly PresenterModuleId[]
): PresenterModulesV1 {
  const modules = settings.modules.map((module) => ({ ...module }));
  const visible = modules.filter((module) => !module.hidden && availableIds.includes(module.id));
  const index = visible.findIndex((module) => module.id === id);
  const neighbor = visible[index + direction];
  if (index < 0 || !neighbor) return { v: 1, modules };
  const from = modules.findIndex((module) => module.id === id);
  const to = modules.findIndex((module) => module.id === neighbor.id);
  [modules[from], modules[to]] = [modules[to], modules[from]];
  return { v: 1, modules };
}
