import type { Scenario } from '@/types/scenario';
import { createMarkupBakeoffScenario } from '@/lib/sampleScenario';
import {
  scenarioContentFingerprint,
  type ContentFingerprint,
} from '@/lib/learning/contentFingerprint';
import { safeSetItem } from '@/lib/safeStorage';
import { deleteScenario, inspectImport, readScenarioEntry, saveScenario } from '@/lib/storage';

/** Stable app-owned identity: reopening the playground never fills the library
 * with copies or silently replaces edits to the existing saved playground. */
export const PLAYGROUND_SCENARIO_ID = 'c1a0f4d0-7a8f-4c0d-9e7b-3f7b11a6c001';
export const PLAYGROUND_FIXTURE_REVISION = 2;
export const PLAYGROUND_INSTALL_STATE_KEY = 'cynario_playground_install_state';

export interface PlaygroundInstallStateV1 {
  v: 1;
  installedRevision?: number;
  installedFingerprint?: ContentFingerprint;
  keptThroughRevision?: number;
}

export type PlaygroundOpenResult =
  | { ok: true; kind: 'open'; scenarioId: string; created: boolean }
  | {
      ok: true;
      kind: 'refresh-offer';
      scenarioId: string;
      latestRevision: number;
      copyState: 'untouched' | 'edited-or-unknown';
    }
  | { ok: false; message: string };

export type PlaygroundReplaceResult =
  | { ok: true; scenarioId: string }
  | { ok: false; message: string };

type InstallStateRead =
  | { status: 'ready'; state: PlaygroundInstallStateV1 }
  | { status: 'missing' | 'corrupt' | 'unavailable' };

interface PlaygroundStorageSnapshot {
  scenarioBody: string | null;
  scenarioIndex: string | null;
}

const PLAYGROUND_SCENARIO_STORAGE_KEY = `cynario_scenario_${PLAYGROUND_SCENARIO_ID}`;
const SCENARIO_INDEX_STORAGE_KEY = 'cynario_scenario_index';

function playgroundCopy(value: string): string {
  return value
    .replaceAll('🧪 ', '')
    .replace(/Builder Test Harness/gi, 'Cynario Playground')
    .replace(/What this tests:/gi, 'Try this:')
    .replace(/Security smoke/gi, 'Safe content rendering')
    .replace(/XSS payload \(security test\)/gi, 'Unsafe markup example')
    .replace(/XSS payload/gi, 'unsafe markup example')
    .replace(/markup\/security bake-off/gi, 'markup and safe-content comparison')
    .replace(/markup bake-off/gi, 'markup comparison')
    .replace(/bake[- ]off/gi, 'comparison')
    .replace(/\bharness\b/gi, 'playground');
}

function stablePlaygroundTopology(scenario: Scenario): Scenario {
  const nodeIds = new Map(
    scenario.nodes.map((node, index) => [
      node.id,
      `playground-node-${String(index + 1).padStart(2, '0')}`,
    ])
  );
  const remap = (id: string) => nodeIds.get(id) ?? id;
  return {
    ...scenario,
    startNodeId: scenario.startNodeId ? remap(scenario.startNodeId) : undefined,
    nodes: scenario.nodes.map((node) => ({ ...node, id: remap(node.id) })),
    edges: scenario.edges.map((edge, index) => ({
      ...edge,
      id: `playground-edge-${String(index + 1).padStart(2, '0')}`,
      source: remap(edge.source),
      target: remap(edge.target),
    })),
  };
}

/** Public presentation of the comprehensive internal Builder fixture. The
 * structure stays broad; only authored visitor-facing vocabulary changes. */
export function createPlaygroundScenario(): Scenario {
  const harness = stablePlaygroundTopology(createMarkupBakeoffScenario());
  return {
    ...harness,
    id: PLAYGROUND_SCENARIO_ID,
    meta: {
      ...harness.meta,
      title: 'Cynario Playground',
      description:
        'Explore Decision presentation, Preview zoom, every Scene Mode, branching logic, inputs, variables, rich content, and safe rendering from one editable Scenario.',
      tags: ['playground', 'modes', 'presentation', 'logic', 'inputs', 'markup'],
    },
    computed: harness.computed?.map((value) => ({ ...value, label: playgroundCopy(value.label) })),
    variables: harness.variables?.map((variable) => ({
      ...variable,
      label: playgroundCopy(variable.label),
      description: variable.description ? playgroundCopy(variable.description) : undefined,
      enumValues: variable.enumValues?.map(playgroundCopy),
    })),
    outcomeRules: harness.outcomeRules?.map((rule) => ({
      ...rule,
      ending: playgroundCopy(rule.ending),
      scoreBand: rule.scoreBand ? playgroundCopy(rule.scoreBand) : undefined,
      feedback: rule.feedback ? playgroundCopy(rule.feedback) : undefined,
    })),
    statuses: harness.statuses?.map((status) => ({ ...status, name: playgroundCopy(status.name) })),
    nodes: harness.nodes.map((node) => ({
      ...node,
      data: {
        ...node.data,
        title: playgroundCopy(node.data.title),
        content: playgroundCopy(node.data.content ?? ''),
        outputs: node.data.outputs?.map((output) => ({
          ...output,
          label: output.label ? playgroundCopy(output.label) : undefined,
          input: output.input
            ? {
                ...output.input,
                placeholder: output.input.placeholder
                  ? playgroundCopy(output.input.placeholder)
                  : undefined,
                options: output.input.options?.map(playgroundCopy),
              }
            : undefined,
        })),
        outcome: node.data.outcome
          ? {
              ...node.data.outcome,
              feedback: node.data.outcome.feedback
                ? playgroundCopy(node.data.outcome.feedback)
                : undefined,
            }
          : undefined,
      },
    })),
    edges: harness.edges.map((edge) => ({
      ...edge,
      data: edge.data
        ? {
            ...edge.data,
            label: edge.data.label ? playgroundCopy(edge.data.label) : undefined,
            condition: edge.data.condition ? playgroundCopy(edge.data.condition) : undefined,
            logic: edge.data.logic
              ? {
                  ...edge.data.logic,
                  visibility: edge.data.logic.visibility
                    ? {
                        ...edge.data.logic.visibility,
                        reason: edge.data.logic.visibility.reason
                          ? playgroundCopy(edge.data.logic.visibility.reason)
                          : undefined,
                      }
                    : undefined,
                }
              : undefined,
          }
        : undefined,
    })),
  };
}

/** Visitor-facing authored strings intentionally covered by the public-copy contract. */
export function playgroundPublicStrings(scenario: Scenario): string[] {
  return [
    scenario.meta.title,
    scenario.meta.description ?? '',
    scenario.meta.author ?? '',
    ...(scenario.meta.tags ?? []),
    ...(scenario.variables ?? []).flatMap((variable) => [
      variable.label,
      variable.description ?? '',
      ...(variable.enumValues ?? []),
    ]),
    ...(scenario.computed ?? []).map((value) => value.label),
    ...(scenario.outcomeRules ?? []).flatMap((rule) => [
      rule.ending,
      rule.scoreBand ?? '',
      rule.feedback ?? '',
    ]),
    ...(scenario.statuses ?? []).map((status) => status.name),
    ...scenario.nodes.flatMap((node) => [
      node.data.title,
      node.data.content ?? '',
      node.data.outcome?.feedback ?? '',
      ...(node.data.outputs?.flatMap((output) => [
        output.label ?? '',
        output.input?.placeholder ?? '',
        ...(output.input?.options ?? []),
      ]) ?? []),
    ]),
    ...scenario.edges.flatMap((edge) => [
      edge.data?.label ?? '',
      edge.data?.condition ?? '',
      edge.data?.logic?.visibility?.reason ?? '',
    ]),
  ];
}

function isRevision(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isFingerprint(value: unknown): value is ContentFingerprint {
  return typeof value === 'string' && /^sha256-[0-9a-f]{64}$/.test(value);
}

function readInstallState(): InstallStateRead {
  if (typeof localStorage === 'undefined') return { status: 'unavailable' };
  let raw: string | null;
  try {
    raw = localStorage.getItem(PLAYGROUND_INSTALL_STATE_KEY);
  } catch {
    return { status: 'unavailable' };
  }
  if (raw === null) return { status: 'missing' };
  try {
    const value = JSON.parse(raw) as Record<string, unknown> | null;
    if (!value || typeof value !== 'object' || Array.isArray(value) || value.v !== 1) {
      return { status: 'corrupt' };
    }
    if (
      Object.keys(value).some(
        (key) =>
          !['v', 'installedRevision', 'installedFingerprint', 'keptThroughRevision'].includes(key)
      )
    ) {
      return { status: 'corrupt' };
    }
    if (value.installedRevision !== undefined && !isRevision(value.installedRevision)) {
      return { status: 'corrupt' };
    }
    if (value.installedFingerprint !== undefined && !isFingerprint(value.installedFingerprint)) {
      return { status: 'corrupt' };
    }
    if (value.keptThroughRevision !== undefined && !isRevision(value.keptThroughRevision)) {
      return { status: 'corrupt' };
    }
    return { status: 'ready', state: value as unknown as PlaygroundInstallStateV1 };
  } catch {
    return { status: 'corrupt' };
  }
}

function writeInstallState(state: PlaygroundInstallStateV1): boolean {
  return safeSetItem(PLAYGROUND_INSTALL_STATE_KEY, JSON.stringify(state));
}

function capturePlaygroundStorage(): PlaygroundStorageSnapshot | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return {
      scenarioBody: localStorage.getItem(PLAYGROUND_SCENARIO_STORAGE_KEY),
      scenarioIndex: localStorage.getItem(SCENARIO_INDEX_STORAGE_KEY),
    };
  } catch {
    return null;
  }
}

function restorePlaygroundStorage(snapshot: PlaygroundStorageSnapshot): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    if (snapshot.scenarioBody === null) localStorage.removeItem(PLAYGROUND_SCENARIO_STORAGE_KEY);
    else localStorage.setItem(PLAYGROUND_SCENARIO_STORAGE_KEY, snapshot.scenarioBody);
    if (snapshot.scenarioIndex === null) localStorage.removeItem(SCENARIO_INDEX_STORAGE_KEY);
    else localStorage.setItem(SCENARIO_INDEX_STORAGE_KEY, snapshot.scenarioIndex);
    return true;
  } catch {
    return false;
  }
}

async function contentFingerprintOrNull(scenario: Scenario): Promise<ContentFingerprint | null> {
  try {
    return await scenarioContentFingerprint(scenario);
  } catch {
    return null;
  }
}

function inspectLatestPlayground():
  | { ok: true; scenario: Scenario }
  | { ok: false; message: string } {
  const inspection = inspectImport(
    JSON.stringify({ scenario: createPlaygroundScenario() }),
    'built-in Cynario Playground',
    { appOwnedScenarioId: PLAYGROUND_SCENARIO_ID }
  );
  return inspection.ok
    ? { ok: true, scenario: inspection.scenario }
    : { ok: false, message: inspection.verdictBody };
}

/** Prepare the stable Playground for opening without ever replacing an existing copy silently. */
export async function ensurePlaygroundScenario(): Promise<PlaygroundOpenResult> {
  const existingRead = readScenarioEntry(PLAYGROUND_SCENARIO_ID);
  if (existingRead.status === 'storage-unavailable') {
    return { ok: false, message: 'This browser could not read the playground locally.' };
  }
  if (existingRead.status === 'corrupt') {
    return {
      ok: false,
      message: 'The saved playground copy could not be read. It was not replaced.',
    };
  }
  const existing = existingRead.status === 'ready' ? existingRead.scenario : undefined;

  if (!existing) {
    const latest = inspectLatestPlayground();
    if (!latest.ok) return latest;

    let saved;
    try {
      saved = saveScenario(latest.scenario);
    } catch {
      return {
        ok: false,
        message: 'This browser could not save the playground locally. Nothing was opened.',
      };
    }
    if (!saved.persisted) {
      return {
        ok: false,
        message: 'This browser could not save the playground locally. Nothing was opened.',
      };
    }

    const fingerprint = await contentFingerprintOrNull(saved.scenario);
    if (
      !fingerprint ||
      !writeInstallState({
        v: 1,
        installedRevision: PLAYGROUND_FIXTURE_REVISION,
        installedFingerprint: fingerprint,
      })
    ) {
      let removed = false;
      try {
        removed = deleteScenario(saved.scenario.id);
      } catch {
        // Storage disappeared after the Scenario save; report the retained state honestly below.
      }
      return {
        ok: false,
        message: removed
          ? 'This browser could not record the playground installation. Nothing was opened.'
          : 'The playground was saved, but this browser could not record its installation receipt.',
      };
    }
    return { ok: true, kind: 'open', scenarioId: saved.scenario.id, created: true };
  }

  const receipt = readInstallState();
  if (receipt.status === 'ready') {
    const { installedRevision, installedFingerprint, keptThroughRevision } = receipt.state;
    if (
      (installedRevision !== undefined && installedRevision >= PLAYGROUND_FIXTURE_REVISION) ||
      (keptThroughRevision !== undefined && keptThroughRevision >= PLAYGROUND_FIXTURE_REVISION)
    ) {
      return { ok: true, kind: 'open', scenarioId: existing.id, created: false };
    }
    if (
      installedRevision !== undefined &&
      installedRevision < PLAYGROUND_FIXTURE_REVISION &&
      installedFingerprint
    ) {
      const currentFingerprint = await contentFingerprintOrNull(existing);
      return {
        ok: true,
        kind: 'refresh-offer',
        scenarioId: existing.id,
        latestRevision: PLAYGROUND_FIXTURE_REVISION,
        copyState:
          currentFingerprint && currentFingerprint === installedFingerprint
            ? 'untouched'
            : 'edited-or-unknown',
      };
    }
  }

  return {
    ok: true,
    kind: 'refresh-offer',
    scenarioId: existing.id,
    latestRevision: PLAYGROUND_FIXTURE_REVISION,
    copyState: 'edited-or-unknown',
  };
}

/** Record an explicit decision to keep the current copy for this offered revision. */
export function keepPlaygroundCopyThroughLatest(): boolean {
  const receipt = readInstallState();
  const current = receipt.status === 'ready' ? receipt.state : { v: 1 as const };
  return writeInstallState({ ...current, v: 1, keptThroughRevision: PLAYGROUND_FIXTURE_REVISION });
}

/** Explicitly replace only the stable Playground body with the current inspected fixture. */
export async function replacePlaygroundWithLatest(): Promise<PlaygroundReplaceResult> {
  const existingRead = readScenarioEntry(PLAYGROUND_SCENARIO_ID);
  if (existingRead.status === 'storage-unavailable' || existingRead.status === 'corrupt') {
    return {
      ok: false,
      message: 'This browser could not read the current playground. Nothing was replaced.',
    };
  }
  const storageSnapshot = capturePlaygroundStorage();
  if (!storageSnapshot) {
    return {
      ok: false,
      message: 'This browser could not read the current playground. Nothing was replaced.',
    };
  }
  const latest = inspectLatestPlayground();
  if (!latest.ok) return latest;

  const fingerprint = await contentFingerprintOrNull(latest.scenario);
  if (!fingerprint) {
    return {
      ok: false,
      message:
        'This browser could not verify the latest playground. The current copy is unchanged.',
    };
  }
  let saved;
  try {
    saved = saveScenario(latest.scenario);
  } catch {
    return {
      ok: false,
      message: 'This browser could not update the playground. The current copy is unchanged.',
    };
  }
  if (!saved.persisted) {
    return {
      ok: false,
      message: 'This browser could not update the playground. The current copy is unchanged.',
    };
  }

  if (
    !writeInstallState({
      v: 1,
      installedRevision: PLAYGROUND_FIXTURE_REVISION,
      installedFingerprint: fingerprint,
    })
  ) {
    const restored = restorePlaygroundStorage(storageSnapshot);
    return {
      ok: false,
      message: restored
        ? 'This browser could not finish the playground update. The current copy is unchanged.'
        : 'The playground was updated, but this browser could not record the installation receipt.',
    };
  }

  return { ok: true, scenarioId: saved.scenario.id };
}
