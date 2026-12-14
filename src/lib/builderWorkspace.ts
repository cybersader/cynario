import type { Scenario } from '@/types/scenario';
import { MAX_NODES_PER_SCENARIO } from './validateScenario';
import { safeSetItem } from './safeStorage';
import { isLensId, type LensId } from '@/components/scene-editor/airy/sceneLenses';

export const BUILDER_WORKSPACE_VERSION = 1;
const MAX_WORKSPACE_STORAGE_LENGTH = 1_048_576;

export interface WorkspaceTab {
  id: string;
  pinned: boolean;
}

export interface WorkspaceLens {
  sceneId: string;
  lens: LensId;
}

export interface BuilderWorkspace {
  tabs: WorkspaceTab[];
  activeSceneId: string | null;
  lenses: WorkspaceLens[];
}

interface PersistedBuilderWorkspace extends BuilderWorkspace {
  v: typeof BUILDER_WORKSPACE_VERSION;
}

function freshWorkspace(): BuilderWorkspace {
  return { tabs: [], activeSceneId: null, lenses: [] };
}

export function workspaceStorageKey(scenarioId: string): string {
  return `cynario_builder_workspace_${scenarioId}`;
}

/**
 * Which Scenario the builder was last in — the resume target for a bare
 * `/builder` (no `?id=`), reached by a bookmark, a typed URL, or a nav link.
 * None of those mean "mint me an empty Scenario"; they mean "take me to the
 * builder", and the failure that costs real work is arriving to a blank canvas
 * when you wanted your Scenario. The reverse mistake is one click on New.
 *
 * Only a Scenario that is genuinely in the library is ever remembered, so this
 * is a pointer and never a second copy of anything. It resolves through
 * `getScenario()`, which returns undefined for an id it doesn't know — a stale
 * or hostile value therefore fails closed into a fresh Scenario rather than
 * needing its own validation ladder. The length bound just stops a junk write
 * from making us read a large string to discard it.
 */
export const LAST_BUILDER_SCENARIO_KEY = 'cynario_last_builder_scenario';
const MAX_SCENARIO_ID_LENGTH = 200;

export function rememberLastBuilderScenario(scenarioId: string): boolean {
  if (scenarioId.length === 0 || scenarioId.length > MAX_SCENARIO_ID_LENGTH) return false;
  return safeSetItem(LAST_BUILDER_SCENARIO_KEY, scenarioId);
}

export function readLastBuilderScenario(): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LAST_BUILDER_SCENARIO_KEY);
    if (raw === null || raw.length === 0 || raw.length > MAX_SCENARIO_ID_LENGTH) return null;
    return raw;
  } catch {
    return null;
  }
}

export function forgetLastBuilderScenario(scenarioId: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (localStorage.getItem(LAST_BUILDER_SCENARIO_KEY) === scenarioId) {
      localStorage.removeItem(LAST_BUILDER_SCENARIO_KEY);
    }
  } catch {
    /* storage unavailable — nothing to forget */
  }
}

function normalizeWorkspace(scenario: Scenario, workspace: BuilderWorkspace): BuilderWorkspace {
  const sceneIds = new Set(scenario.nodes.map((node) => node.id));
  const tabs: WorkspaceTab[] = [];
  const tabIds = new Set<string>();

  for (const tab of workspace.tabs.slice(0, MAX_NODES_PER_SCENARIO)) {
    if (!sceneIds.has(tab.id) || tabIds.has(tab.id)) continue;
    tabIds.add(tab.id);
    tabs.push({ id: tab.id, pinned: tab.pinned });
  }

  const activeSceneId =
    workspace.activeSceneId !== null && tabIds.has(workspace.activeSceneId)
      ? workspace.activeSceneId
      : null;

  const lenses: WorkspaceLens[] = [];
  const lensSceneIds = new Set<string>();
  for (const entry of workspace.lenses.slice(0, MAX_NODES_PER_SCENARIO)) {
    if (!tabIds.has(entry.sceneId) || lensSceneIds.has(entry.sceneId) || !isLensId(entry.lens)) {
      continue;
    }
    lensSceneIds.add(entry.sceneId);
    lenses.push({ sceneId: entry.sceneId, lens: entry.lens });
  }

  return { tabs, activeSceneId, lenses };
}

function parseWorkspace(raw: string, scenario: Scenario): BuilderWorkspace | null {
  if (raw.length > MAX_WORKSPACE_STORAGE_LENGTH) return null;

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const candidate = parsed as Record<string, unknown>;
    if (candidate.v !== BUILDER_WORKSPACE_VERSION) return null;
    if (!Array.isArray(candidate.tabs) || candidate.tabs.length > MAX_NODES_PER_SCENARIO)
      return null;
    if (!Array.isArray(candidate.lenses) || candidate.lenses.length > MAX_NODES_PER_SCENARIO) {
      return null;
    }
    if (candidate.activeSceneId !== null && typeof candidate.activeSceneId !== 'string')
      return null;

    const rawTabs: WorkspaceTab[] = [];
    const rawTabIds = new Set<string>();
    for (const value of candidate.tabs) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
      const tab = value as Record<string, unknown>;
      if (typeof tab.id !== 'string' || tab.id.length === 0 || typeof tab.pinned !== 'boolean') {
        return null;
      }
      if (rawTabIds.has(tab.id)) return null;
      rawTabIds.add(tab.id);
      rawTabs.push({ id: tab.id, pinned: tab.pinned });
    }

    if (typeof candidate.activeSceneId === 'string' && !rawTabIds.has(candidate.activeSceneId)) {
      return null;
    }

    const rawLenses: WorkspaceLens[] = [];
    const rawLensSceneIds = new Set<string>();
    for (const value of candidate.lenses) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
      const entry = value as Record<string, unknown>;
      if (
        typeof entry.sceneId !== 'string' ||
        !rawTabIds.has(entry.sceneId) ||
        typeof entry.lens !== 'string' ||
        !isLensId(entry.lens) ||
        rawLensSceneIds.has(entry.sceneId)
      ) {
        return null;
      }
      rawLensSceneIds.add(entry.sceneId);
      rawLenses.push({ sceneId: entry.sceneId, lens: entry.lens });
    }

    return normalizeWorkspace(scenario, {
      tabs: rawTabs,
      activeSceneId: candidate.activeSceneId as string | null,
      lenses: rawLenses,
    });
  } catch {
    return null;
  }
}

export function loadBuilderWorkspace(scenario: Scenario): BuilderWorkspace {
  if (typeof localStorage === 'undefined') return freshWorkspace();
  try {
    const raw = localStorage.getItem(workspaceStorageKey(scenario.id));
    if (raw === null) return freshWorkspace();
    return parseWorkspace(raw, scenario) ?? freshWorkspace();
  } catch {
    return freshWorkspace();
  }
}

export function saveBuilderWorkspace(scenario: Scenario, workspace: BuilderWorkspace): boolean {
  const normalized = normalizeWorkspace(scenario, workspace);
  const persisted: PersistedBuilderWorkspace = {
    v: BUILDER_WORKSPACE_VERSION,
    ...normalized,
  };
  return safeSetItem(workspaceStorageKey(scenario.id), JSON.stringify(persisted));
}

/** Select a loaded Scene for the Builder's existing workspace restore path. */
export function prepareBuilderSceneEdit(scenario: Scenario, sceneId: string | null): boolean {
  if (!sceneId || !scenario.nodes.some((node) => node.id === sceneId)) return false;
  const workspace = loadBuilderWorkspace(scenario);
  const tabs = workspace.tabs.map((tab) => (tab.id === sceneId ? { ...tab, pinned: true } : tab));
  if (!tabs.some((tab) => tab.id === sceneId)) tabs.push({ id: sceneId, pinned: true });
  return saveBuilderWorkspace(scenario, { ...workspace, tabs, activeSceneId: sceneId });
}

export function persistBuilderWorkspaceTabs(
  scenario: Scenario,
  tabs: WorkspaceTab[],
  activeSceneId: string | null
): boolean {
  const current = loadBuilderWorkspace(scenario);
  return saveBuilderWorkspace(scenario, { ...current, tabs, activeSceneId });
}

export function persistBuilderWorkspaceLens(
  scenario: Scenario,
  sceneId: string,
  lens: LensId
): boolean {
  const current = loadBuilderWorkspace(scenario);
  if (!current.tabs.some((tab) => tab.id === sceneId)) return false;
  const lenses = current.lenses.filter((entry) => entry.sceneId !== sceneId);
  lenses.push({ sceneId, lens });
  return saveBuilderWorkspace(scenario, { ...current, lenses });
}

export function restoredLensFor(workspace: BuilderWorkspace, sceneId: string): LensId | null {
  return workspace.lenses.find((entry) => entry.sceneId === sceneId)?.lens ?? null;
}
