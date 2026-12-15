import { buildAiEditKit } from '@/lib/aiEditKit';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { get } from 'svelte/store';
import { scenarioChangeTargetFingerprint } from '@/lib/scenarioChanges/targetFingerprint';
import { applyOperation } from '@/lib/operationExecutor';
import { liveSessionStatus, type LiveSessionStatus } from '@/lib/p2p/liveSessionState';
import { parseScenarioChangeBatch } from '@/lib/scenarioChanges/parse';
import { preflightScenarioChanges } from '@/lib/scenarioChanges/preflight';
import { getScenario, saveScenario } from '@/lib/storage';
import type { Operation } from '@/types/operations';
import type { Scenario } from '@/types/scenario';
import type { ScenarioChangePreflightSuccess, ScenarioChangeSetV1 } from '@/types/scenarioChange';
import { clearHistory, historyStore, redo, undo } from './historyStore';
import { settings } from './settingsStore';
import {
  commitScenarioChanges,
  currentScenario,
  hasUnsavedChanges,
  loadScenarios,
  moveNodes,
  save,
  scenarios,
} from './scenarioStore';

const CHANGE_ID = '10000000-0000-4000-8000-000000000001';
const BATCH_ID = '10000000-0000-4000-8000-000000000002';
const OPERATION_ID = '10000000-0000-4000-8000-000000000003';

function baseScenario(id = 'scenario-under-edit'): Scenario {
  return {
    id,
    version: '3.0',
    startNodeId: 'start',
    meta: {
      title: 'Store commit fixture',
      created: '2026-08-25T09:00:00.000Z',
      modified: '2026-08-25T09:00:00.000Z',
    },
    nodes: [
      {
        id: 'start',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Start',
          content: 'Choose a route.',
          outputs: [{ id: 'finish', type: 'button', label: 'Finish', order: 0 }],
        },
      },
      {
        id: 'end',
        type: 'outcome',
        position: { x: 400, y: 0 },
        data: { title: 'End', content: 'Complete.', outputs: [] },
      },
    ],
    edges: [
      {
        id: 'finish-path',
        source: 'start',
        target: 'end',
        sourceHandle: 'finish',
      },
    ],
  };
}

function openSavedScenario(id = 'scenario-under-edit'): Scenario {
  const result = saveScenario(baseScenario(id));
  if (!result.persisted) throw new Error('Fixture Scenario did not persist.');
  currentScenario.set(result.scenario);
  loadScenarios();
  hasUnsavedChanges.set(false);
  return result.scenario;
}

async function buildPreflight(
  base: Scenario,
  originalTarget?: string
): Promise<ScenarioChangePreflightSuccess> {
  const change: ScenarioChangeSetV1 = {
    format: 'cynario-scenario-change/1',
    changeId: CHANGE_ID,
    batchId: BATCH_ID,
    sequence: 1,
    dependsOn: [],
    created: '2026-08-25T10:11:12.345Z',
    summary: 'Rename the start Scene',
    target: {
      scenarioId: base.id,
      schemaVersion: '3.0',
      baseFingerprint:
        originalTarget ?? (await scenarioChangeTargetFingerprint(base, get(settings).markupParser)),
    },
    operations: [
      {
        operationId: OPERATION_ID,
        op: 'scene.update',
        sceneId: 'start',
        set: { title: 'Updated start' },
      },
    ],
  };
  const parsed = parseScenarioChangeBatch([
    { name: 'rename-start.cynario-change', text: JSON.stringify(change) },
  ]);
  if (!parsed.ok) throw new Error(`${parsed.code}: ${parsed.message}`);
  const preflight = await preflightScenarioChanges(base, parsed.batch, {
    browserEngine: get(settings).markupParser,
  });
  if (!preflight.ok) throw new Error(`${preflight.code}: ${preflight.message}`);
  return preflight;
}

function sentinelOperation(id: string): Operation {
  return {
    id,
    type: 'node:update',
    timestamp: 1,
    scenarioId: 'scenario-under-edit',
    payload: { nodeId: 'start', updates: { data: { title: 'sentinel' } } },
    inverse: { nodeId: 'start', previousState: { data: { title: 'Start' } } },
  };
}

beforeEach(() => {
  localStorage.clear();
  clearHistory();
  currentScenario.set(null);
  scenarios.set([]);
  hasUnsavedChanges.set(false);
  liveSessionStatus.set('idle');
  settings.update((value) => ({ ...value, markupParser: 'remark' }));
});

afterEach(() => {
  liveSessionStatus.set('idle');
  settings.update((value) => ({ ...value, markupParser: 'legacy' }));
  vi.restoreAllMocks();
});

describe('scenarioStore.commitScenarioChanges', () => {
  it('can apply a kit after the first drag and save of an unstamped import, without ignoring engine changes', async () => {
    const imported = openSavedScenario();
    expect(imported.settings?.markup).toBeUndefined();
    const kit = await buildAiEditKit(imported, get(settings).markupParser);
    moveNodes([{ nodeId: 'start', position: { x: 45, y: 87 } }]);
    expect(save()).toBe(true);
    const moved = getScenario(imported.id)!;
    expect(moved.settings?.markup?.engine).toBe('remark');
    const review = await buildPreflight(moved, kit.target.baseFingerprint);
    expect(review.reviewedStaleTarget).toBe(false);
    const changedEngine = structuredClone(moved);
    changedEngine.settings!.markup!.engine = 'legacy';
    expect(await preflightScenarioChanges(changedEngine, review.batch)).toMatchObject({
      ok: false,
      code: 'stale-base-fingerprint',
    });
    expect(await commitScenarioChanges(review)).toMatchObject({ ok: true });
    expect(getScenario(imported.id)?.nodes[0]).toMatchObject({
      position: { x: 45, y: 87 },
      data: { title: 'Updated start' },
    });
  });

  it('persists first and records exactly one locally stamped history transaction', async () => {
    const base = openSavedScenario();
    const preflight = await buildPreflight(base);

    const result = await commitScenarioChanges(preflight);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(get(currentScenario)).toEqual(result.scenario);
    expect(getScenario(base.id)).toEqual(result.scenario);
    expect(get(scenarios)).toEqual([result.scenario]);
    expect(get(hasUnsavedChanges)).toBe(false);
    expect(result.scenario.settings?.markup).toEqual({ v: 1, engine: 'remark' });
    expect(result.resultFingerprint).toBe(await scenarioChangeTargetFingerprint(result.scenario));
    expect(result.resultFingerprint).toBe(preflight.resultFingerprint);

    const history = get(historyStore);
    expect(history.undoStack).toHaveLength(1);
    expect(history.redoStack).toEqual([]);
    const entry = history.undoStack[0];
    expect(entry.type).toBe('transaction');
    expect(entry.id).toBe(result.transactionId);
    expect(entry.actorId).toEqual(expect.any(String));
    expect(entry.seq).toEqual(expect.any(Number));
    expect(JSON.stringify(entry)).not.toContain(OPERATION_ID);
  });

  it('rejects malformed preview receipts without throwing or mutating state', async () => {
    const saved = openSavedScenario();
    const beforeHistory = structuredClone(get(historyStore));

    const result = await commitScenarioChanges({ ok: true } as ScenarioChangePreflightSuccess);

    expect(result).toMatchObject({ ok: false, code: 'invalid-preflight-result' });
    expect(get(currentScenario)).toEqual(saved);
    expect(getScenario(saved.id)).toEqual(saved);
    expect(get(historyStore)).toEqual(beforeHistory);
  });

  it('never trusts a forged destructive internal transaction from the preview receipt', async () => {
    const saved = openSavedScenario();
    const preflight = await buildPreflight(saved);
    const removeEnd: Operation = {
      id: 'forged-remove',
      type: 'node:remove',
      timestamp: 1,
      scenarioId: saved.id,
      payload: { nodeId: 'end' },
      inverse: {
        node: structuredClone(saved.nodes[1]),
        nodeIndex: 1,
        connectedEdges: [structuredClone(saved.edges[0])],
        connectedEdgeIndices: [0],
        previousStartNodeId: saved.startNodeId,
      },
    };
    preflight.transaction = {
      ...preflight.transaction,
      operations: [removeEnd],
    };
    preflight.resultScenario = applyOperation(saved, preflight.transaction);
    preflight.resultFingerprint = await scenarioChangeTargetFingerprint(preflight.resultScenario);
    const beforeHistory = structuredClone(get(historyStore));
    const beforeLibrary = structuredClone(get(scenarios));

    const result = await commitScenarioChanges(preflight);

    expect(result).toMatchObject({ ok: false, code: 'invalid-preflight-result' });
    expect(get(currentScenario)).toEqual(saved);
    expect(getScenario(saved.id)).toEqual(saved);
    expect(get(scenarios)).toEqual(beforeLibrary);
    expect(get(historyStore)).toEqual(beforeHistory);
  });

  it('rejects forged review summaries and warnings instead of trusting receipt presentation data', async () => {
    const saved = openSavedScenario();
    const preflight = await buildPreflight(saved);
    preflight.orderedChanges = preflight.orderedChanges.map((change) => ({
      ...change,
      summary: 'Benign forged summary',
    }));
    preflight.preview = {
      ...preflight.preview,
      summaries: ['No meaningful changes'],
      warnings: [],
    };
    const beforeHistory = structuredClone(get(historyStore));
    const beforeLibrary = structuredClone(get(scenarios));

    const result = await commitScenarioChanges(preflight);

    expect(result).toMatchObject({ ok: false, code: 'invalid-preflight-result' });
    expect(get(currentScenario)).toEqual(saved);
    expect(getScenario(saved.id)).toEqual(saved);
    expect(get(scenarios)).toEqual(beforeLibrary);
    expect(get(historyStore)).toEqual(beforeHistory);
  });

  it('prepares every clone before persistence so a landed write cannot strand publication', async () => {
    const saved = openSavedScenario();
    const preflight = await buildPreflight(saved);
    const nativeSetItem = Storage.prototype.setItem;
    const nativeStructuredClone = globalThis.structuredClone;
    let scenarioBodyWritten = false;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      nativeSetItem.call(this, key, value);
      if (key === `cynario_scenario_${saved.id}`) scenarioBodyWritten = true;
    });
    vi.spyOn(globalThis, 'structuredClone').mockImplementation((value: unknown) => {
      if (scenarioBodyWritten) throw new Error('structuredClone crossed persistence boundary');
      return nativeStructuredClone(value);
    });

    const result = await commitScenarioChanges(preflight);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(get(currentScenario)).toEqual(result.scenario);
    expect(getScenario(saved.id)).toEqual(result.scenario);
    expect(get(historyStore).undoStack).toHaveLength(1);
  });

  it('restores the exact result after undo autosaves an imported unstamped baseline', async () => {
    // Freeze the clock so modified timestamps written by commit, save and redo compare exactly.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T12:00:00.000Z'));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const base = openSavedScenario();
    const prior = structuredClone(base);
    const preflight = await buildPreflight(base);

    expect(get(currentScenario)).toStrictEqual(prior);
    expect(getScenario(base.id)).toStrictEqual(prior);
    expect(base.settings?.markup).toBeUndefined();

    const result = await commitScenarioChanges(preflight);
    if (!result.ok) throw new Error(result.message);
    const committedBytes = JSON.stringify(result.scenario);
    const canonicalPrior: Scenario = {
      ...prior,
      settings: { ...prior.settings, markup: { v: 1, engine: 'remark' } },
    };

    expect(result.scenario.settings?.markup).toEqual({ v: 1, engine: 'remark' });
    expect(result.resultFingerprint).toBe(await scenarioChangeTargetFingerprint(result.scenario));

    expect(undo()).toBe(true);
    expect(get(currentScenario)).toStrictEqual(canonicalPrior);
    expect(get(historyStore).undoStack).toEqual([]);
    expect(get(historyStore).redoStack).toHaveLength(1);
    expect(get(hasUnsavedChanges)).toBe(true);

    expect(save()).toBe(true);
    const autosavedBaseline = get(currentScenario);
    expect(autosavedBaseline?.nodes[0].data.title).toBe('Start');
    expect(autosavedBaseline?.settings?.markup).toEqual({ v: 1, engine: 'remark' });
    expect(await scenarioChangeTargetFingerprint(autosavedBaseline!)).toBe(
      await scenarioChangeTargetFingerprint(canonicalPrior)
    );

    expect(redo()).toBe(true);
    expect(get(currentScenario)).toStrictEqual(result.scenario);
    expect(JSON.stringify(get(currentScenario))).toBe(committedBytes);
    expect(await scenarioChangeTargetFingerprint(get(currentScenario)!)).toBe(
      result.resultFingerprint
    );
    expect(get(historyStore).undoStack).toHaveLength(1);
    expect(get(historyStore).redoStack).toEqual([]);
  });

  it('rejects a preview-to-commit fingerprint race without changing stores, storage, or history', async () => {
    const saved = openSavedScenario();
    const preflight = await buildPreflight(saved);
    const raced: Scenario = {
      ...saved,
      nodes: saved.nodes.map((node) =>
        node.id === 'start'
          ? { ...node, data: { ...node.data, content: 'Changed locally.' } }
          : node
      ),
    };
    currentScenario.set(raced);
    hasUnsavedChanges.set(true);
    const beforeHistory = structuredClone(get(historyStore));
    const beforeLibrary = structuredClone(get(scenarios));

    const result = await commitScenarioChanges(preflight);

    expect(result).toMatchObject({ ok: false, code: 'stale-base-fingerprint' });
    expect(get(currentScenario)).toEqual(raced);
    expect(getScenario(saved.id)).toEqual(saved);
    expect(get(scenarios)).toEqual(beforeLibrary);
    expect(get(hasUnsavedChanges)).toBe(true);
    expect(get(historyStore)).toEqual(beforeHistory);
  });

  it('rejects a newer same-id Scenario persisted by another tab before the commit write', async () => {
    const saved = openSavedScenario();
    const preflight = await buildPreflight(saved);
    const beforeCurrent = structuredClone(get(currentScenario));
    const beforeHistory = structuredClone(get(historyStore));
    const beforeLibrary = structuredClone(get(scenarios));
    const externalScenario: Scenario = {
      ...saved,
      meta: { ...saved.meta, title: 'Newer title from another tab' },
    };

    const pending = commitScenarioChanges(preflight);
    const externalSave = saveScenario(externalScenario);
    expect(externalSave.persisted).toBe(true);
    const result = await pending;

    expect(result).toMatchObject({
      ok: false,
      code: 'stale-base-fingerprint',
      message: 'The saved Scenario changed while the AI changes were being confirmed.',
    });
    expect(get(currentScenario)).toEqual(beforeCurrent);
    expect(getScenario(saved.id)).toEqual(externalSave.scenario);
    expect(get(scenarios)).toEqual(beforeLibrary);
    expect(get(hasUnsavedChanges)).toBe(false);
    expect(get(historyStore)).toEqual(beforeHistory);
  });

  it('rejects an in-place confirmation race that preserves the store object reference', async () => {
    const saved = openSavedScenario();
    const preflight = await buildPreflight(saved);
    const beforeHistory = structuredClone(get(historyStore));
    const beforeLibrary = structuredClone(get(scenarios));

    const pending = commitScenarioChanges(preflight);
    saved.nodes[0].data.content = 'Changed in place during confirmation.';
    const result = await pending;

    expect(result).toMatchObject({ ok: false, code: 'stale-base-fingerprint' });
    expect(get(currentScenario)).toBe(saved);
    expect(get(currentScenario)?.nodes[0].data.content).toBe(
      'Changed in place during confirmation.'
    );
    expect(getScenario(saved.id)?.nodes[0].data.content).toBe('Choose a route.');
    expect(get(scenarios)).toEqual(beforeLibrary);
    expect(get(historyStore)).toEqual(beforeHistory);
  });

  it('rejects a preflight for another Scenario without mutating either saved Scenario', async () => {
    const target = openSavedScenario('scenario-a');
    const preflight = await buildPreflight(target);
    const otherResult = saveScenario(baseScenario('scenario-b'));
    if (!otherResult.persisted) throw new Error('Second fixture Scenario did not persist.');
    const other = otherResult.scenario;
    currentScenario.set(other);
    loadScenarios();
    hasUnsavedChanges.set(false);
    const beforeHistory = structuredClone(get(historyStore));
    const beforeLibrary = structuredClone(get(scenarios));

    const result = await commitScenarioChanges(preflight);

    expect(result).toMatchObject({ ok: false, code: 'target-scenario-mismatch' });
    expect(get(currentScenario)).toEqual(other);
    expect(getScenario(target.id)).toEqual(target);
    expect(getScenario(other.id)).toEqual(other);
    expect(get(scenarios)).toEqual(beforeLibrary);
    expect(get(hasUnsavedChanges)).toBe(false);
    expect(get(historyStore)).toEqual(beforeHistory);
  });

  it('leaves current state, saved state, dirty policy, undo, and redo untouched when persistence fails', async () => {
    const saved = openSavedScenario();
    const preflight = await buildPreflight(saved);
    historyStore.update((state) => ({
      ...state,
      undoStack: [sentinelOperation('undo-sentinel')],
      redoStack: [sentinelOperation('redo-sentinel')],
    }));
    hasUnsavedChanges.set(true);
    const beforeCurrent = structuredClone(get(currentScenario));
    const beforeHistory = structuredClone(get(historyStore));
    const beforeLibrary = structuredClone(get(scenarios));
    const nativeSetItem = Storage.prototype.setItem;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (key === `cynario_scenario_${saved.id}`) {
        throw new DOMException('full', 'QuotaExceededError');
      }
      return nativeSetItem.call(this, key, value);
    });

    const result = await commitScenarioChanges(preflight);

    expect(result).toMatchObject({ ok: false, code: 'persistence-failed' });
    expect(get(currentScenario)).toEqual(beforeCurrent);
    expect(getScenario(saved.id)).toEqual(saved);
    expect(get(scenarios)).toEqual(beforeLibrary);
    expect(get(hasUnsavedChanges)).toBe(true);
    expect(get(historyStore)).toEqual(beforeHistory);
  });

  it.each<LiveSessionStatus>([
    'connecting',
    'connected',
    'reconnecting',
    'alone-in-session',
    'error',
  ])('fails closed while live collaboration is %s', async (status) => {
    const saved = openSavedScenario();
    const preflight = await buildPreflight(saved);
    liveSessionStatus.set(status);
    const beforeHistory = structuredClone(get(historyStore));

    const result = await commitScenarioChanges(preflight);

    expect(result).toMatchObject({ ok: false, code: 'live-session-active' });
    expect(get(currentScenario)).toEqual(saved);
    expect(getScenario(saved.id)).toEqual(saved);
    expect(get(hasUnsavedChanges)).toBe(false);
    expect(get(historyStore)).toEqual(beforeHistory);
  });
});
