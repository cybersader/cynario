import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createScenario } from '@/lib/storage';
import {
  presentationCurrentRunStorageKey,
  serializePresentationCurrentRun,
} from '@/lib/presentation/presentationCurrent';
import type { UsablePresentationRunResult } from '@/lib/presentation/presenterSession';
import type { PresentationRunBinding } from '@/lib/presentation/presentationEventLog';
import { readCurrentPresentation } from './readCurrentPresentation';

const CREATED = '2026-09-04T10:00:00.000Z';
const RUN_ID = '11111111-1111-4111-8111-111111111111';

beforeEach(() => localStorage.clear());

function fixture() {
  const scenario = createScenario('Current presentation fixture');
  scenario.meta.modified = CREATED;
  const binding: PresentationRunBinding = {
    scenarioId: scenario.id,
    schemaVersion: scenario.version,
    scenarioModified: CREATED,
    contentFingerprint: `sha256-${'a'.repeat(64)}`,
  };
  const pointer = {
    format: 'cynario-presentation-current/1' as const,
    v: 1 as const,
    binding,
    runId: RUN_ID,
    selectedAt: CREATED,
  };
  return { scenario, binding, pointer };
}

function usable(
  binding: PresentationRunBinding,
  pointer: ReturnType<typeof fixture>['pointer']
): Extract<UsablePresentationRunResult, { status: 'usable' }> {
  return {
    status: 'usable',
    binding,
    pointer,
    eventLog: {} as never,
    facilitatedPlay: {} as never,
    timer: {} as never,
    modeState: {} as never,
    completed: false,
  };
}

describe('readCurrentPresentation', () => {
  it('projects none when no browser-local pointer exists', async () => {
    const { scenario } = fixture();
    const resolveRun = vi.fn();

    await expect(readCurrentPresentation(scenario, { resolveRun })).resolves.toEqual({
      status: 'none',
    });
    expect(resolveRun).not.toHaveBeenCalled();
  });

  it('projects a ready exact selection with the full run UUID', async () => {
    const { scenario, binding, pointer } = fixture();
    const raw = serializePresentationCurrentRun(pointer);
    localStorage.setItem(presentationCurrentRunStorageKey(scenario.id), raw);

    const projected = await readCurrentPresentation(scenario, {
      resolveRun: vi.fn(async () => usable(binding, pointer)),
    });

    expect(projected).toMatchObject({ status: 'ready', selectedAt: CREATED, completed: false });
    if (projected.status !== 'ready') throw new Error(projected.status);
    expect(projected.selection.runId).toBe(RUN_ID);
    expect(projected.selection.pointerToken).toBe(raw);
    expect(Object.isFrozen(projected.selection)).toBe(true);
  });

  it('keeps a parseable exact selection removable when sidecars need attention', async () => {
    const { scenario, binding, pointer } = fixture();
    localStorage.setItem(
      presentationCurrentRunStorageKey(scenario.id),
      serializePresentationCurrentRun(pointer)
    );

    const projected = await readCurrentPresentation(scenario, {
      resolveRun: vi.fn(async () => ({
        status: 'unavailable' as const,
        binding,
        runId: RUN_ID,
        reason: 'timer-corrupt' as const,
      })),
    });

    expect(projected).toMatchObject({
      status: 'needs-attention',
      selectedAt: CREATED,
      reason: 'timer-corrupt',
      selection: { runId: RUN_ID },
    });
  });

  it('projects corrupt and future pointers as unidentifiable without a selection', async () => {
    const { scenario } = fixture();
    const key = presentationCurrentRunStorageKey(scenario.id);

    localStorage.setItem(key, '{not-json');
    await expect(readCurrentPresentation(scenario)).resolves.toEqual({
      status: 'unidentifiable',
      reason: 'corrupt',
    });

    localStorage.setItem(key, JSON.stringify({ format: 'future/current', v: 2 }));
    await expect(readCurrentPresentation(scenario)).resolves.toEqual({
      status: 'unidentifiable',
      reason: 'refused-version',
    });
  });
});
