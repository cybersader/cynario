import { beforeEach, describe, expect, it } from 'vitest';
import type { Scenario, ScenarioNode } from '@/types/scenario';
import {
  BUILDER_WORKSPACE_VERSION,
  LAST_BUILDER_SCENARIO_KEY,
  forgetLastBuilderScenario,
  loadBuilderWorkspace,
  prepareBuilderSceneEdit,
  readLastBuilderScenario,
  rememberLastBuilderScenario,
  saveBuilderWorkspace,
  workspaceStorageKey,
} from './builderWorkspace';

function node(id: string): ScenarioNode {
  return {
    id,
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: id, content: '' },
  };
}

function scenario(id: string, nodeIds: string[]): Scenario {
  return {
    id,
    version: '2',
    meta: {
      title: id,
      created: '2026-08-10T00:00:00.000Z',
      modified: '2026-08-10T00:00:00.000Z',
    },
    nodes: nodeIds.map(node),
    edges: [],
  };
}

describe('Builder workspace persistence', () => {
  beforeEach(() => localStorage.clear());

  it('round-trips open tabs, the active Scene, and each tab’s active lens', () => {
    const current = scenario('scenario-a', ['scene-1', 'scene-2']);
    const workspace = {
      tabs: [
        { id: 'scene-1', pinned: true },
        { id: 'scene-2', pinned: false },
      ],
      activeSceneId: 'scene-2',
      lenses: [
        { sceneId: 'scene-1', lens: 'rules' as const },
        { sceneId: 'scene-2', lens: 'ending' as const },
      ],
    };

    expect(saveBuilderWorkspace(current, workspace)).toBe(true);
    expect(loadBuilderWorkspace(current)).toEqual(workspace);
    expect(JSON.parse(localStorage.getItem(workspaceStorageKey(current.id))!)).toMatchObject({
      v: BUILDER_WORKSPACE_VERSION,
    });
  });

  it('silently drops tabs and lens state for Scenes deleted since persistence', () => {
    const beforeDelete = scenario('scenario-a', ['scene-1', 'scene-2']);
    saveBuilderWorkspace(beforeDelete, {
      tabs: [
        { id: 'scene-1', pinned: true },
        { id: 'scene-2', pinned: true },
      ],
      activeSceneId: 'scene-2',
      lenses: [
        { sceneId: 'scene-1', lens: 'paths' },
        { sceneId: 'scene-2', lens: 'reads' },
      ],
    });

    expect(loadBuilderWorkspace(scenario('scenario-a', ['scene-1']))).toEqual({
      tabs: [{ id: 'scene-1', pinned: true }],
      activeSceneId: null,
      lenses: [{ sceneId: 'scene-1', lens: 'paths' }],
    });
  });

  it('refuses corrupt and unknown-version state with a fresh workspace', () => {
    const current = scenario('scenario-a', ['scene-1']);
    const key = workspaceStorageKey(current.id);
    const fresh = { tabs: [], activeSceneId: null, lenses: [] };

    localStorage.setItem(key, '{not json');
    expect(loadBuilderWorkspace(current)).toEqual(fresh);

    localStorage.setItem(
      key,
      JSON.stringify({
        v: BUILDER_WORKSPACE_VERSION + 1,
        tabs: [],
        activeSceneId: null,
        lenses: [],
      })
    );
    expect(loadBuilderWorkspace(current)).toEqual(fresh);

    localStorage.setItem(
      key,
      JSON.stringify({
        v: BUILDER_WORKSPACE_VERSION,
        tabs: [{ id: 'scene-1', pinned: 'yes' }],
        activeSceneId: 'scene-1',
        lenses: [],
      })
    );
    expect(loadBuilderWorkspace(current)).toEqual(fresh);
  });

  it('prepares the requested Scene while preserving existing tabs and lenses', () => {
    const current = scenario('scenario-a', ['scene-1', 'scene-2']);
    saveBuilderWorkspace(current, {
      tabs: [{ id: 'scene-1', pinned: false }],
      activeSceneId: 'scene-1',
      lenses: [{ sceneId: 'scene-1', lens: 'rules' }],
    });

    expect(prepareBuilderSceneEdit(current, 'scene-2')).toBe(true);
    expect(loadBuilderWorkspace(current)).toEqual({
      tabs: [
        { id: 'scene-1', pinned: false },
        { id: 'scene-2', pinned: true },
      ],
      activeSceneId: 'scene-2',
      lenses: [{ sceneId: 'scene-1', lens: 'rules' }],
    });

    expect(prepareBuilderSceneEdit(current, 'scene-1')).toBe(true);
    expect(loadBuilderWorkspace(current)).toEqual({
      tabs: [
        { id: 'scene-1', pinned: true },
        { id: 'scene-2', pinned: true },
      ],
      activeSceneId: 'scene-1',
      lenses: [{ sceneId: 'scene-1', lens: 'rules' }],
    });
  });

  it.each([null, '', 'unknown-scene', 'https://evil.test/scene'])(
    'leaves the ordinary Builder return workspace unchanged for %s',
    (sceneId) => {
      const current = scenario('scenario-a', ['scene-1']);
      saveBuilderWorkspace(current, {
        tabs: [{ id: 'scene-1', pinned: true }],
        activeSceneId: 'scene-1',
        lenses: [],
      });
      const before = localStorage.getItem(workspaceStorageKey(current.id));

      expect(prepareBuilderSceneEdit(current, sceneId)).toBe(false);
      expect(localStorage.getItem(workspaceStorageKey(current.id))).toBe(before);
    }
  );

  it('isolates workspaces by Scenario id', () => {
    const scenarioA = scenario('scenario-a', ['shared-scene']);
    const scenarioB = scenario('scenario-b', ['shared-scene']);

    saveBuilderWorkspace(scenarioA, {
      tabs: [{ id: 'shared-scene', pinned: true }],
      activeSceneId: 'shared-scene',
      lenses: [{ sceneId: 'shared-scene', lens: 'rules' }],
    });

    expect(loadBuilderWorkspace(scenarioB)).toEqual({
      tabs: [],
      activeSceneId: null,
      lenses: [],
    });
  });
});

describe('scenario deletion removes the workspace record (repair 2026-08-10)', () => {
  it('deleteScenario clears cynario_builder_workspace_<id>', async () => {
    const { saveScenario, deleteScenario } = await import('./storage');
    const sc = scenario('ws-delete', ['n1']);
    saveScenario(sc);
    saveBuilderWorkspace(sc, {
      tabs: [{ id: 'n1', pinned: true }],
      activeSceneId: 'n1',
      lenses: [],
    });
    expect(localStorage.getItem(workspaceStorageKey(sc.id))).not.toBeNull();
    deleteScenario(sc.id);
    expect(localStorage.getItem(workspaceStorageKey(sc.id))).toBeNull();
  });

  it('also drops the resume pointer, so a bare /builder cannot reopen it', async () => {
    const { saveScenario, deleteScenario } = await import('./storage');
    const sc = scenario('ws-delete-pointer', ['n1']);
    saveScenario(sc);
    rememberLastBuilderScenario(sc.id);

    deleteScenario(sc.id);

    expect(readLastBuilderScenario()).toBeNull();
  });

  it('leaves the pointer alone when a DIFFERENT scenario is deleted', async () => {
    const { saveScenario, deleteScenario } = await import('./storage');
    const keep = scenario('ws-keep', ['n1']);
    const drop = scenario('ws-drop', ['n1']);
    saveScenario(keep);
    saveScenario(drop);
    rememberLastBuilderScenario(keep.id);

    deleteScenario(drop.id);

    expect(readLastBuilderScenario()).toBe(keep.id);
  });
});

describe('the resume pointer for a bare /builder', () => {
  beforeEach(() => localStorage.clear());

  it('round-trips the Scenario the builder was last in', () => {
    expect(readLastBuilderScenario()).toBeNull();
    expect(rememberLastBuilderScenario('scn-a')).toBe(true);
    expect(readLastBuilderScenario()).toBe('scn-a');
    expect(rememberLastBuilderScenario('scn-b')).toBe(true);
    expect(readLastBuilderScenario()).toBe('scn-b');
  });

  it('stores an id and nothing else — it is a pointer, not a copy', () => {
    rememberLastBuilderScenario('scn-a');
    expect(localStorage.getItem(LAST_BUILDER_SCENARIO_KEY)).toBe('scn-a');
  });

  it('refuses empty and oversized values rather than writing junk', () => {
    expect(rememberLastBuilderScenario('')).toBe(false);
    expect(rememberLastBuilderScenario('x'.repeat(201))).toBe(false);
    expect(readLastBuilderScenario()).toBeNull();

    // A value planted directly in storage is read back as nothing, so the
    // caller falls through to a fresh Scenario.
    localStorage.setItem(LAST_BUILDER_SCENARIO_KEY, 'y'.repeat(5000));
    expect(readLastBuilderScenario()).toBeNull();
  });

  it('forgets the Scenario that was deleted, and only that one', () => {
    rememberLastBuilderScenario('scn-a');
    forgetLastBuilderScenario('scn-other');
    expect(readLastBuilderScenario()).toBe('scn-a');
    forgetLastBuilderScenario('scn-a');
    expect(readLastBuilderScenario()).toBeNull();
  });
});
