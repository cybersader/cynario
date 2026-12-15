import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAiContextExample } from './aiContextPack';
import { AI_EDIT_KIT_PRIVACY, buildAiEditKit } from './aiEditKit';
import { readAiEditKitCopy, writeAiEditKitCopy } from './aiEditKitCopyHistory';
import {
  aiEditKitCopyDelta,
  aiEditKitCopySize,
  AI_EDIT_KIT_FOLLOW_UP_PRIVACY,
  buildAiEditKitFollowUp,
  createAiEditKitCopySnapshot,
} from './aiEditKitFollowUp';
import { deleteScenario, recordAiEditKitCopy, saveScenario } from './storage';

const scenarioFixture = () => structuredClone(createAiContextExample().scenario);

async function context(scenario = scenarioFixture()) {
  const kit = await buildAiEditKit(scenario);
  return { kit, snapshot: await createAiEditKitCopySnapshot(kit) };
}

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('AI edit kit follow-up', () => {
  it('includes the exact target, compact coordinates and privacy boundaries, without full content or schemas', async () => {
    const scenario = scenarioFixture();
    scenario.nodes[0].data.content = 'PRIVATE_SCENE_PROSE';
    scenario.nodes[0].data.presenterNotes = 'PRIVATE_PRESENTER_NOTES';
    const { kit, snapshot } = await context(scenario);
    const text = buildAiEditKitFollowUp(kit, snapshot);
    expect(text).toContain(
      JSON.stringify({
        scenarioId: kit.target.scenarioId,
        schemaVersion: kit.target.schemaVersion,
        baseFingerprint: kit.target.baseFingerprint,
      })
    );
    expect(text).toContain(scenario.nodes[0].data.title);
    expect(text).toContain(scenario.nodes[0].data.outputs![0].id);
    expect(text).toContain(scenario.edges[0].id);
    expect(text).toContain('cynario-scenario-change/1');
    expect(text).toContain('add-escalation-scene.cynario-change');
    expect(text).toContain('JSON to paste into Cynario');
    expect(text).toContain('ask the person for the full kit instead of guessing');
    expect(text).toContain('Canvas styling: use scene.update set.visualPreset');
    expect(text).not.toContain('## Builder canvas appearance');
    for (const excluded of [
      'PRIVATE_SCENE_PROSE',
      'PRIVATE_PRESENTER_NOTES',
      '"$schema"',
      '"$defs"',
      'COMPLETE CANONICAL SCENARIO',
      'sinceFingerprint',
    ]) {
      expect(text).not.toContain(excluded);
    }
    expect(text).toContain('No previous copy is recorded');
    expect(text).toContain(JSON.stringify(AI_EDIT_KIT_FOLLOW_UP_PRIVACY));
    expect(AI_EDIT_KIT_FOLLOW_UP_PRIVACY.excludes).toEqual(
      expect.arrayContaining([...AI_EDIT_KIT_PRIVACY.excludes])
    );
    expect(aiEditKitCopySize(text).characters).toBeLessThan(
      aiEditKitCopySize(kit.copyText).characters
    );
  });

  it('finds added, changed and removed Scenes, Outputs and Paths without including old labels or new prose', async () => {
    const scenario = scenarioFixture();
    const [start, editedScene, removedScene] = scenario.nodes;
    const [changedOutput, removedOutput] = start.data.outputs!;
    const [changedPath, removedPath] = scenario.edges;
    removedOutput.label = 'OLD_OUTPUT_LABEL';
    const before = await context(scenario);
    const next = structuredClone(scenario);
    next.nodes[1].data.content = 'NEW_SCENE_PROSE';
    next.nodes[0].data.outputs = [
      { ...changedOutput, label: 'NEW_OUTPUT_LABEL' },
      { ...removedOutput, id: 'output-added', label: 'Added output' },
    ];
    next.nodes[2] = { ...removedScene, id: 'scene-added' };
    next.edges = [
      { ...changedPath, data: { ...changedPath.data, label: 'Changed path' } },
      { ...removedPath, id: 'path-added', target: 'scene-added', sourceHandle: 'output-added' },
    ];
    const after = await context(next);
    const delta = aiEditKitCopyDelta(after.snapshot, before.snapshot);
    expect(after.snapshot.fingerprint).not.toBe(before.snapshot.fingerprint);
    expect(delta).toEqual({
      sinceFingerprint: before.snapshot.fingerprint,
      scenes: { added: ['scene-added'], changed: [editedScene.id], removed: [removedScene.id] },
      outputs: {
        added: [[start.id, 'output-added']],
        changed: [[start.id, changedOutput.id]],
        removed: [[start.id, removedOutput.id]],
      },
      paths: { added: ['path-added'], changed: [changedPath.id], removed: [removedPath.id] },
    });
    const text = buildAiEditKitFollowUp(after.kit, after.snapshot, before.snapshot);
    expect(text).toContain(JSON.stringify(delta));
    expect(text).toContain('NEW_OUTPUT_LABEL');
    expect(text).not.toContain('OLD_OUTPUT_LABEL');
    expect(text).not.toContain('NEW_SCENE_PROSE');
  });

  it('keeps reused Output IDs scoped to their Scene and flags only changes it can summarize', async () => {
    const scenario = scenarioFixture();
    const [start, other] = scenario.nodes;
    const reused = start.data.outputs![0];
    other.data.outputs = [structuredClone(reused)];
    const before = await context(scenario);
    other.data.outputs[0].label = 'Only this instance changed';
    const after = await context(scenario);
    expect(aiEditKitCopyDelta(after.snapshot, before.snapshot)?.outputs.changed).toEqual([
      [other.id, reused.id],
    ]);
    scenario.meta.title = 'Root-only change';
    const rootOnly = await context(scenario);
    const delta = aiEditKitCopyDelta(rootOnly.snapshot, after.snapshot);
    expect(rootOnly.snapshot.fingerprint).not.toEqual(after.snapshot.fingerprint);
    for (const key of ['scenes', 'outputs', 'paths'] as const) {
      expect(delta?.[key]).toEqual({ added: [], changed: [], removed: [] });
    }
    expect(
      aiEditKitCopyDelta(after.snapshot, { ...before.snapshot, scenarioId: 'another' })
    ).toBeUndefined();
  });
});

describe('Edit kit copy history', () => {
  it('remembers the latest copy per Scenario, clears it on delete, and rejects late writes', async () => {
    const scenario = scenarioFixture();
    const other = { ...scenarioFixture(), id: 'other-scenario' };
    expect(saveScenario(scenario).persisted).toBe(true);
    expect(saveScenario(other).persisted).toBe(true);
    const first = await context(scenario);
    scenario.nodes[0].data.content = 'NOT_RETAINED_IN_COPY_HISTORY';
    const second = await context(scenario);
    const otherSnapshot = (await context(other)).snapshot;
    expect(readAiEditKitCopy(scenario.id)).toBeUndefined();
    expect(recordAiEditKitCopy(first.snapshot)?.fingerprint).toBe(first.snapshot.fingerprint);
    const record = recordAiEditKitCopy(second.snapshot);
    expect(record).toMatchObject({
      fingerprint: second.snapshot.fingerprint,
      copiedAt: expect.any(Number),
    });
    expect(readAiEditKitCopy(scenario.id)).toEqual(record);
    expect(JSON.stringify(record)).not.toContain('NOT_RETAINED_IN_COPY_HISTORY');
    expect(recordAiEditKitCopy(otherSnapshot)).toBeDefined();
    expect(deleteScenario(scenario.id)).toBe(true);
    expect(readAiEditKitCopy(scenario.id)).toBeUndefined();
    expect(recordAiEditKitCopy(second.snapshot)).toBeUndefined();
    expect(readAiEditKitCopy(other.id)).toBeDefined();
  });

  it('bounds the cache and does not keep an obsolete baseline after an oversized copy', async () => {
    const { snapshot } = await context();
    for (let i = 0; i < 13; i++) writeAiEditKitCopy({ ...snapshot, scenarioId: `scenario-${i}` });
    expect(readAiEditKitCopy('scenario-0')).toBeUndefined();
    expect(readAiEditKitCopy('scenario-12')).toBeDefined();
    const oversized = {
      ...snapshot,
      scenarioId: 'scenario-12',
      scenes: [['x'.repeat(270_000), '0'.repeat(64)]] as [string, string][],
    };
    expect(writeAiEditKitCopy(oversized)).toBeUndefined();
    expect(readAiEditKitCopy('scenario-12')).toBeUndefined();
    expect(readAiEditKitCopy('scenario-11')).toBeDefined();
  });
});
