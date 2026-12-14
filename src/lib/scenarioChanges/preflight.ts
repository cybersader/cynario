import { scenarioContentFingerprint } from '@/lib/learning/contentFingerprint';
import { scenarioChangeTargetFingerprint } from '@/lib/scenarioChanges/targetFingerprint';
import { applyOperation } from '@/lib/operationExecutor';
import { prepareScenarioForEmission } from '@/lib/storage';
import { validateScenario } from '@/lib/validateScenario';
import type {
  EdgeAddOperation,
  NodeAddOperation,
  NodeUpdateOperation,
  Operation,
  OutputAddOperation,
  TransactionOperation,
} from '@/types/operations';
import {
  getNodeOutputs,
  getStartNode,
  type Scenario,
  type ScenarioEdge,
  type ScenarioNode,
  type ScenarioMarkup,
} from '@/types/scenario';
import {
  SCENARIO_CHANGE_FORMAT,
  type ParsedScenarioChangeBatch,
  type ParsedScenarioChangeFile,
  type ScenarioChangeOperation,
  type ScenarioChangePreflightFailure,
  type ScenarioChangePreflightFailureCode,
  type ScenarioChangePreflightInput,
  type ScenarioChangePreflightResult,
  type ScenarioChangeSemanticPreview,
  type ScenarioChangeSemanticWarning,
  type ScenarioChangeSkippedOperation,
} from '@/types/scenarioChange';
import { uuid } from '@/lib/uuid';
import {
  isCanonicalScenarioChangeTimestamp,
  validateCurrentScenarioContract,
  validateScenarioChangeContract,
} from './validation';

interface OrderedBatch {
  batchId: string;
  target: ParsedScenarioChangeBatch['target'];
  files: ParsedScenarioChangeFile[];
  dependencyClosure: Map<string, Set<string>>;
  producerById: Map<string, { changeId: string; kind: 'scene' | 'output' | 'path' }>;
}

interface PreviewAccumulator {
  addedSceneIds: Set<string>;
  updatedSceneIds: Set<string>;
  addedOutputCoordinates: Set<string>;
  connectedPathIds: Set<string>;
  summaries: string[];
  skipped: ScenarioChangeSkippedOperation[];
}

interface GraphAnalysis {
  reachable: Set<string>;
  endings: string[];
  unconnectedOutputs: Array<{ sceneId: string; outputId: string }>;
}

function fail(
  code: ScenarioChangePreflightFailureCode,
  message: string,
  extra: Omit<ScenarioChangePreflightFailure, 'ok' | 'code' | 'message'> = {}
): ScenarioChangePreflightFailure {
  return { ok: false, code, message, ...extra };
}

function coordinate(sceneId: string, outputId: string): string {
  return JSON.stringify([sceneId, outputId]);
}

function introducedEntities(operation: ScenarioChangeOperation): Array<{
  id: string;
  kind: 'scene' | 'output' | 'path';
}> {
  switch (operation.op) {
    case 'scene.add':
      return [
        { id: operation.scene.id, kind: 'scene' },
        ...operation.scene.data.outputs.map((output) => ({
          id: output.id,
          kind: 'output' as const,
        })),
      ];
    case 'output.add':
      return [{ id: operation.output.id, kind: 'output' }];
    case 'path.connect':
      return [{ id: operation.path.id, kind: 'path' }];
    case 'scene.update':
      return [];
  }
}

function isParsedBatch(input: ScenarioChangePreflightInput): input is ParsedScenarioChangeBatch {
  return !Array.isArray(input);
}

function parsedFiles(input: ScenarioChangePreflightInput): {
  files: readonly ParsedScenarioChangeFile[];
  wrapper?: ParsedScenarioChangeBatch;
} {
  if (!isParsedBatch(input)) return { files: input };
  return { files: input.files, wrapper: input };
}

function sortReady(files: ParsedScenarioChangeFile[]): void {
  files.sort((left, right) => left.change.sequence - right.change.sequence);
}

function normalizeBatch(
  input: ScenarioChangePreflightInput
): OrderedBatch | ScenarioChangePreflightFailure {
  const selected = parsedFiles(input);
  if (selected.files.length === 0) {
    return fail('empty-batch', 'Select at least one parsed Scenario change set.');
  }

  const first = selected.files[0].change;
  const byChangeId = new Map<string, ParsedScenarioChangeFile>();
  const bySequence = new Map<number, ParsedScenarioChangeFile>();
  const operationIds = new Set<string>();
  const producerById = new Map<string, { changeId: string; kind: 'scene' | 'output' | 'path' }>();

  for (const file of selected.files) {
    const contract = validateScenarioChangeContract(file.change);
    if (!contract.ok || !isCanonicalScenarioChangeTimestamp(file.change.created)) {
      const details = contract.ok
        ? ['created must be a real UTC instant in Date.toISOString() form']
        : contract.errors.map((error) => `${error.path}: ${error.message}`);
      return fail('invalid-parsed-change', `Parsed change ${file.change.changeId} is invalid.`, {
        changeId: file.change.changeId,
        details,
      });
    }

    if (
      file.change.batchId !== first.batchId ||
      file.change.target.scenarioId !== first.target.scenarioId ||
      file.change.target.schemaVersion !== first.target.schemaVersion ||
      file.change.target.baseFingerprint !== first.target.baseFingerprint
    ) {
      return fail(
        'batch-metadata-mismatch',
        'Every selected change must share one batch ID, Scenario ID, schema version, and starting fingerprint.',
        { changeId: file.change.changeId }
      );
    }

    if (byChangeId.has(file.change.changeId)) {
      return fail('duplicate-change-id', `changeId ${file.change.changeId} is repeated.`, {
        changeId: file.change.changeId,
      });
    }
    byChangeId.set(file.change.changeId, file);

    if (bySequence.has(file.change.sequence)) {
      return fail('duplicate-sequence', `sequence ${file.change.sequence} is repeated.`, {
        changeId: file.change.changeId,
      });
    }
    bySequence.set(file.change.sequence, file);

    for (const operation of file.change.operations) {
      if (operationIds.has(operation.operationId)) {
        return fail('duplicate-operation-id', `operationId ${operation.operationId} is repeated.`, {
          changeId: file.change.changeId,
          operationId: operation.operationId,
        });
      }
      operationIds.add(operation.operationId);

      for (const entity of introducedEntities(operation)) {
        if (producerById.has(entity.id)) {
          return fail(
            'structural-id-collision',
            `Structural ID ${entity.id} is introduced more than once in the selected batch.`,
            { changeId: file.change.changeId, operationId: operation.operationId }
          );
        }
        producerById.set(entity.id, {
          changeId: file.change.changeId,
          kind: entity.kind,
        });
      }
    }
  }

  if (
    selected.wrapper &&
    (selected.wrapper.batchId !== first.batchId ||
      selected.wrapper.target.scenarioId !== first.target.scenarioId ||
      selected.wrapper.target.schemaVersion !== first.target.schemaVersion ||
      selected.wrapper.target.baseFingerprint !== first.target.baseFingerprint)
  ) {
    return fail('batch-metadata-mismatch', 'The parsed batch wrapper does not match its files.');
  }

  for (const file of selected.files) {
    for (const dependencyId of file.change.dependsOn) {
      if (dependencyId === file.change.changeId) {
        return fail('self-dependency', 'A change set cannot depend on itself.', {
          changeId: file.change.changeId,
        });
      }
      if (!byChangeId.has(dependencyId)) {
        return fail(
          'missing-dependency',
          `Dependency ${dependencyId} is not present in the selected batch.`,
          { changeId: file.change.changeId }
        );
      }
    }
  }

  const inDegree = new Map<string, number>();
  const dependents = new Map<string, ParsedScenarioChangeFile[]>();
  for (const file of selected.files) {
    inDegree.set(file.change.changeId, file.change.dependsOn.length);
    for (const dependencyId of file.change.dependsOn) {
      const waiting = dependents.get(dependencyId) ?? [];
      waiting.push(file);
      dependents.set(dependencyId, waiting);
    }
  }

  const ready = selected.files.filter((file) => file.change.dependsOn.length === 0).slice();
  sortReady(ready);
  const ordered: ParsedScenarioChangeFile[] = [];
  while (ready.length > 0) {
    const file = ready.shift()!;
    ordered.push(file);
    for (const dependent of dependents.get(file.change.changeId) ?? []) {
      const remaining = (inDegree.get(dependent.change.changeId) ?? 0) - 1;
      inDegree.set(dependent.change.changeId, remaining);
      if (remaining === 0) {
        ready.push(dependent);
        sortReady(ready);
      }
    }
  }

  if (ordered.length !== selected.files.length) {
    return fail('cyclic-dependency', 'The selected change sets contain a dependency cycle.');
  }

  for (const file of selected.files) {
    for (const dependencyId of file.change.dependsOn) {
      const dependency = byChangeId.get(dependencyId)!;
      if (dependency.change.sequence >= file.change.sequence) {
        return fail(
          'dependency-order-conflict',
          `Dependency ${dependencyId} must have a lower sequence than ${file.change.changeId}.`,
          { changeId: file.change.changeId }
        );
      }
    }
  }

  const dependencyClosure = new Map<string, Set<string>>();
  for (const file of ordered) {
    const closure = new Set<string>();
    for (const dependencyId of file.change.dependsOn) {
      closure.add(dependencyId);
      for (const ancestor of dependencyClosure.get(dependencyId) ?? []) closure.add(ancestor);
    }
    dependencyClosure.set(file.change.changeId, closure);
  }

  return {
    batchId: first.batchId,
    target: first.target,
    files: ordered,
    dependencyClosure,
    producerById,
  };
}

function existingStructuralIds(scenario: Scenario): Set<string> {
  const ids = new Set<string>();
  for (const node of scenario.nodes) {
    ids.add(node.id);
    for (const output of getNodeOutputs(node)) ids.add(output.id);
  }
  for (const edge of scenario.edges) ids.add(edge.id);
  return ids;
}

function graphAnalysis(scenario: Scenario): GraphAnalysis | ScenarioChangePreflightFailure {
  if (scenario.startNodeId && !scenario.nodes.some((node) => node.id === scenario.startNodeId)) {
    return fail(
      'invalid-start',
      `startNodeId ${scenario.startNodeId} does not resolve to a Scene.`
    );
  }
  const start = getStartNode(scenario);
  if (!start) return fail('invalid-start', 'The Scenario has no resolvable start Scene.');

  const outgoing = new Map<string, ScenarioEdge[]>();
  for (const edge of scenario.edges) {
    const list = outgoing.get(edge.source) ?? [];
    list.push(edge);
    outgoing.set(edge.source, list);
  }

  const reachable = new Set<string>([start.id]);
  const queue = [start.id];
  for (let index = 0; index < queue.length; index += 1) {
    for (const edge of outgoing.get(queue[index]) ?? []) {
      if (!reachable.has(edge.target)) {
        reachable.add(edge.target);
        queue.push(edge.target);
      }
    }
  }

  const endings = scenario.nodes
    .filter((node) => reachable.has(node.id) && getNodeOutputs(node).length === 0)
    .map((node) => node.id);

  const connected = new Set(
    scenario.edges
      .filter((edge) => !!edge.sourceHandle)
      .map((edge) => coordinate(edge.source, edge.sourceHandle!))
  );
  const unconnectedOutputs = scenario.nodes.flatMap((node) =>
    getNodeOutputs(node)
      .filter((output) => !connected.has(coordinate(node.id, output.id)))
      .map((output) => ({ sceneId: node.id, outputId: output.id }))
  );

  return { reachable, endings, unconnectedOutputs };
}

function authorizeIntroducedReference(
  batch: OrderedBatch,
  file: ParsedScenarioChangeFile,
  id: string,
  kind: 'scene' | 'output',
  operationId: string
): ScenarioChangePreflightFailure | undefined {
  const producer = batch.producerById.get(id);
  if (!producer) return undefined;
  if (producer.kind !== kind) {
    return fail(
      'undeclared-cross-file-reference',
      `ID ${id} is introduced as a ${producer.kind}, not a ${kind}.`,
      { changeId: file.change.changeId, operationId }
    );
  }
  if (producer.changeId === file.change.changeId) return undefined;
  if (batch.dependencyClosure.get(file.change.changeId)?.has(producer.changeId)) return undefined;
  return fail(
    'undeclared-cross-file-reference',
    `ID ${id} comes from change ${producer.changeId}, which is not a dependency.`,
    { changeId: file.change.changeId, operationId }
  );
}

function nodeTitle(node: ScenarioNode): string {
  return node.data.title.trim() || node.id;
}

function compileNodeUpdate(
  scenario: Scenario,
  node: ScenarioNode,
  operation: Extract<ScenarioChangeOperation, { op: 'scene.update' }>,
  timestamp: number
): NodeUpdateOperation | null {
  const updates: NodeUpdateOperation['payload']['updates'] = {};
  const previousState: NodeUpdateOperation['inverse']['previousState'] = {};
  const dataUpdates: NonNullable<NodeUpdateOperation['payload']['updates']['data']> = {};
  const previousData: NonNullable<NodeUpdateOperation['inverse']['previousState']['data']> = {};
  let changed = false;

  if ('type' in operation.set && operation.set.type !== node.type) {
    updates.type = operation.set.type;
    previousState.type = node.type;
    changed = true;
  }
  if (
    'position' in operation.set &&
    (operation.set.position?.x !== node.position.x || operation.set.position?.y !== node.position.y)
  ) {
    updates.position = structuredClone(operation.set.position!);
    previousState.position = structuredClone(node.position);
    changed = true;
  }

  for (const key of ['title', 'content', 'contentType', 'sceneMode', 'visualPreset'] as const) {
    if (key in operation.set && operation.set[key] !== node.data[key]) {
      (dataUpdates as Record<string, unknown>)[key] = structuredClone(operation.set[key]);
      (previousData as Record<string, unknown>)[key] = structuredClone(node.data[key]);
      changed = true;
    }
  }

  for (const key of ['perspectiveContext', 'presenterNotes', 'aiGuidance'] as const) {
    if (!(key in operation.set)) continue;
    const requested = operation.set[key];
    const current = node.data[key] ?? null;
    if (requested === current) continue;
    dataUpdates[key] = requested ?? null;
    previousData[key] = current;
    changed = true;
  }

  // Every requested value already matches: nothing to compile. The caller skips
  // this operation instead of rejecting the batch.
  if (!changed) return null;
  if (Object.keys(dataUpdates).length > 0) {
    updates.data = dataUpdates;
    previousState.data = previousData;
  }

  return {
    id: uuid(),
    type: 'node:update',
    timestamp,
    scenarioId: scenario.id,
    payload: { nodeId: node.id, updates },
    inverse: { nodeId: node.id, previousState },
  };
}

function firstSchemaErrors(
  errors: readonly { path: string; message: string }[]
): readonly string[] {
  return errors.slice(0, 12).map((error) => `${error.path}: ${error.message}`);
}

/**
 * Compile a parsed Scenario-change batch against an exact base Scenario without
 * mutating the base, parsed files, storage, stores, or history.
 */
export async function preflightScenarioChanges(
  baseScenario: Scenario,
  input: ScenarioChangePreflightInput,
  {
    reviewedBaseFingerprint,
    browserEngine,
  }: { reviewedBaseFingerprint?: string; browserEngine?: ScenarioMarkup['engine'] } = {}
): Promise<ScenarioChangePreflightResult> {
  // Snapshot before the first digest await. A caller-side in-place mutation must
  // not let the fingerprint describe one state while compilation clones another.
  const base = structuredClone(baseScenario);
  const normalized = normalizeBatch(input);
  if ('ok' in normalized && normalized.ok === false) return normalized;
  const batch = normalized as OrderedBatch;

  if (base.id !== batch.target.scenarioId) {
    return fail(
      'target-scenario-mismatch',
      `This batch targets Scenario ${batch.target.scenarioId}, not ${base.id}.`
    );
  }
  if (base.version !== batch.target.schemaVersion) {
    return fail(
      'target-schema-mismatch',
      `This batch targets schema ${batch.target.schemaVersion}, not ${base.version}.`
    );
  }

  const baseFingerprint = await scenarioChangeTargetFingerprint(base, browserEngine);
  const expected = reviewedBaseFingerprint ?? batch.target.baseFingerprint;
  // Legacy kits hashed literal canvas placement. Only an exact full-content match is
  // compatible; a human-reviewed receipt always stays pinned to its newer digest.
  const matchesLegacy =
    reviewedBaseFingerprint === undefined &&
    baseFingerprint !== expected &&
    (await scenarioContentFingerprint(base)) === expected;
  if (baseFingerprint !== expected && !matchesLegacy) {
    return fail(
      'stale-base-fingerprint',
      `The Scenario content fingerprint changed from ${reviewedBaseFingerprint ?? batch.target.baseFingerprint} to ${baseFingerprint}.`,
      { currentFingerprint: baseFingerprint }
    );
  }

  const occupiedIds = existingStructuralIds(base);
  for (const [id, producer] of batch.producerById) {
    if (occupiedIds.has(id)) {
      return fail('structural-id-collision', `New ${producer.kind} ID ${id} already exists.`, {
        changeId: producer.changeId,
      });
    }
  }

  let rolling = structuredClone(base);
  const childOperations: Operation[] = [];
  const preview: PreviewAccumulator = {
    addedSceneIds: new Set(),
    updatedSceneIds: new Set(),
    addedOutputCoordinates: new Set(),
    connectedPathIds: new Set(),
    summaries: [],
    skipped: [],
  };
  let timestamp = Date.now();

  for (const file of batch.files) {
    for (const wireOperation of file.change.operations) {
      timestamp += 1;
      let compiled: Operation;

      switch (wireOperation.op) {
        case 'scene.add': {
          const operation: NodeAddOperation = {
            id: uuid(),
            type: 'node:add',
            timestamp,
            scenarioId: rolling.id,
            payload: { node: structuredClone(wireOperation.scene) },
            inverse: { nodeId: wireOperation.scene.id },
          };
          compiled = operation;
          preview.addedSceneIds.add(wireOperation.scene.id);
          for (const output of wireOperation.scene.data.outputs) {
            preview.addedOutputCoordinates.add(coordinate(wireOperation.scene.id, output.id));
          }
          preview.summaries.push(`Add Scene “${nodeTitle(wireOperation.scene)}”`);
          break;
        }

        case 'scene.update': {
          const authorization = authorizeIntroducedReference(
            batch,
            file,
            wireOperation.sceneId,
            'scene',
            wireOperation.operationId
          );
          if (authorization) return authorization;
          const node = rolling.nodes.find((candidate) => candidate.id === wireOperation.sceneId);
          if (!node) {
            return fail('missing-scene', `Scene ${wireOperation.sceneId} does not exist.`, {
              changeId: file.change.changeId,
              operationId: wireOperation.operationId,
            });
          }
          const operation = compileNodeUpdate(rolling, node, wireOperation, timestamp);
          if (!operation) {
            // A Scene that already matches is skipped, not fatal. It introduces no
            // structural IDs, so later operations and dependsOn are unaffected.
            preview.skipped.push({
              changeId: file.change.changeId,
              operationId: wireOperation.operationId,
              sceneId: node.id,
              message: `No change needed for Scene “${nodeTitle(node)}”: it already matches.`,
            });
            continue;
          }
          compiled = operation;
          preview.updatedSceneIds.add(node.id);
          preview.summaries.push(`Update Scene “${nodeTitle(node)}”`);
          break;
        }

        case 'output.add': {
          const authorization = authorizeIntroducedReference(
            batch,
            file,
            wireOperation.sceneId,
            'scene',
            wireOperation.operationId
          );
          if (authorization) return authorization;
          const node = rolling.nodes.find((candidate) => candidate.id === wireOperation.sceneId);
          if (!node) {
            return fail('missing-scene', `Scene ${wireOperation.sceneId} does not exist.`, {
              changeId: file.change.changeId,
              operationId: wireOperation.operationId,
            });
          }
          if (getNodeOutputs(node).some((output) => output.id === wireOperation.output.id)) {
            return fail(
              'structural-id-collision',
              `Output ${wireOperation.output.id} already exists on Scene ${node.id}.`,
              { changeId: file.change.changeId, operationId: wireOperation.operationId }
            );
          }
          const operation: OutputAddOperation = {
            id: uuid(),
            type: 'output:add',
            timestamp,
            scenarioId: rolling.id,
            payload: {
              nodeId: node.id,
              output: structuredClone(wireOperation.output),
            },
            inverse: {
              nodeId: node.id,
              outputId: wireOperation.output.id,
              previousOutputsAbsent: node.data.outputs === undefined,
              previousLegacyChoices:
                node.data.outputs === undefined ? structuredClone(node.data.choices) : undefined,
            },
          };
          compiled = operation;
          preview.addedOutputCoordinates.add(coordinate(node.id, wireOperation.output.id));
          preview.summaries.push(
            `Add Output “${wireOperation.output.label?.trim() || wireOperation.output.id}” to “${nodeTitle(node)}”`
          );
          break;
        }

        case 'path.connect': {
          const path = wireOperation.path;
          for (const [id, kind] of [
            [path.fromSceneId, 'scene'],
            [path.toSceneId, 'scene'],
            [path.outputId, 'output'],
          ] as const) {
            const authorization = authorizeIntroducedReference(
              batch,
              file,
              id,
              kind,
              wireOperation.operationId
            );
            if (authorization) return authorization;
          }

          const source = rolling.nodes.find((node) => node.id === path.fromSceneId);
          if (!source) {
            return fail('missing-scene', `Source Scene ${path.fromSceneId} does not exist.`, {
              changeId: file.change.changeId,
              operationId: wireOperation.operationId,
            });
          }
          const target = rolling.nodes.find((node) => node.id === path.toSceneId);
          if (!target) {
            return fail('missing-scene', `Target Scene ${path.toSceneId} does not exist.`, {
              changeId: file.change.changeId,
              operationId: wireOperation.operationId,
            });
          }
          const output = getNodeOutputs(source).find((candidate) => candidate.id === path.outputId);
          if (!output) {
            return fail(
              'missing-output',
              `Output ${path.outputId} does not exist on Scene ${path.fromSceneId}.`,
              { changeId: file.change.changeId, operationId: wireOperation.operationId }
            );
          }
          const existingConnection = rolling.edges.find(
            (edge) => edge.source === path.fromSceneId && edge.sourceHandle === path.outputId
          );
          if (existingConnection) {
            return fail(
              'output-already-connected',
              `Output ${path.outputId} is already connected by Path ${existingConnection.id}; rewiring is not allowed.`,
              { changeId: file.change.changeId, operationId: wireOperation.operationId }
            );
          }
          if (rolling.edges.some((edge) => edge.id === path.id)) {
            return fail('structural-id-collision', `Path ID ${path.id} already exists.`, {
              changeId: file.change.changeId,
              operationId: wireOperation.operationId,
            });
          }

          const edge: ScenarioEdge = {
            id: path.id,
            source: path.fromSceneId,
            target: path.toSceneId,
            sourceHandle: path.outputId,
            ...(path.data === undefined ? {} : { data: structuredClone(path.data) }),
          };
          const operation: EdgeAddOperation = {
            id: uuid(),
            type: 'edge:add',
            timestamp,
            scenarioId: rolling.id,
            payload: { edge },
            inverse: { edgeId: edge.id },
          };
          compiled = operation;
          preview.connectedPathIds.add(path.id);
          preview.summaries.push(
            `Connect “${output.label?.trim() || output.id}” from “${nodeTitle(source)}” to “${nodeTitle(target)}”`
          );
          break;
        }
      }

      const before = rolling;
      rolling = applyOperation(rolling, compiled);
      if (rolling === before) {
        return fail('ignored-operation', `Operation ${wireOperation.operationId} was ignored.`, {
          changeId: file.change.changeId,
          operationId: wireOperation.operationId,
        });
      }
      childOperations.push(compiled);
    }
  }

  if (childOperations.length === 0) {
    return fail('nothing-to-change', 'Nothing to change. These changes may already be applied.', {
      details: preview.skipped.map((skip) => skip.message),
    });
  }

  const schema = validateCurrentScenarioContract(rolling);
  if (!schema.ok) {
    return fail(
      'current-schema-invalid',
      'The compiled Scenario violates the current JSON Schema.',
      {
        details: firstSchemaErrors(schema.errors),
      }
    );
  }

  const validation = validateScenario(rolling);
  if (!validation.ok) {
    return fail('scenario-validation-failed', 'The compiled Scenario failed runtime validation.', {
      details: validation.errors.slice(0, 12),
    });
  }

  try {
    const canonical = prepareScenarioForEmission(rolling);
    if (JSON.stringify(canonical) !== JSON.stringify(rolling)) {
      return fail(
        'current-schema-invalid',
        'The compiled Scenario would be rewritten by the current canonical writer.',
        { details: ['Use canonical current values rather than deprecated or contradictory modes.'] }
      );
    }
  } catch (error) {
    return fail(
      'current-schema-invalid',
      'The compiled Scenario could not pass the current canonical writer.',
      { details: [error instanceof Error ? error.message : 'Canonical emission failed.'] }
    );
  }

  const seenPathIds = new Set<string>();
  const duplicatePathIds = new Set<string>();
  for (const edge of rolling.edges) {
    if (seenPathIds.has(edge.id)) duplicatePathIds.add(edge.id);
    seenPathIds.add(edge.id);
  }
  if (duplicatePathIds.size > 0) {
    return fail('structural-id-collision', 'Path IDs must be unique in the compiled Scenario.', {
      details: [...duplicatePathIds],
    });
  }

  const graph = graphAnalysis(rolling);
  if ('ok' in graph && graph.ok === false) return graph;
  const analysis = graph as GraphAnalysis;
  const baselineGraph = graphAnalysis(base);
  if ('ok' in baselineGraph && baselineGraph.ok === false) return baselineGraph;
  const baseline = baselineGraph as GraphAnalysis;

  const baselineUnreachable = new Set(
    base.nodes.filter((node) => !baseline.reachable.has(node.id)).map((node) => node.id)
  );
  const newlyUnreachable = rolling.nodes.filter(
    (node) => !analysis.reachable.has(node.id) && !baselineUnreachable.has(node.id)
  );
  const finalEndingIds = new Set(analysis.endings);
  const lostEndingIds = baseline.endings.filter((sceneId) => !finalEndingIds.has(sceneId));

  const warnings: ScenarioChangeSemanticWarning[] = [
    ...analysis.unconnectedOutputs
      .filter(({ sceneId, outputId }) =>
        preview.addedOutputCoordinates.has(coordinate(sceneId, outputId))
      )
      .map(({ sceneId, outputId }) => ({
        code: 'unconnected-output' as const,
        sceneId,
        outputId,
        message: `New Output ${outputId} on Scene ${sceneId} has no connected Path.`,
      })),
    ...newlyUnreachable.map((node) => ({
      code: 'unreachable-scene' as const,
      sceneId: node.id,
      message: `New Scene ${node.id} (“${nodeTitle(node)}”) is unreachable from the start Scene.`,
    })),
    ...lostEndingIds.map((sceneId) => ({
      code: 'reachable-ending-lost' as const,
      sceneId,
      message: `Scene ${sceneId} is no longer a reachable ending after these changes.`,
    })),
  ];

  const semanticPreview: ScenarioChangeSemanticPreview = {
    addedScenes: preview.addedSceneIds.size,
    updatedScenes: preview.updatedSceneIds.size,
    addedOutputs: preview.addedOutputCoordinates.size,
    connectedPaths: preview.connectedPathIds.size,
    reachableScenes: analysis.reachable.size,
    totalScenes: rolling.nodes.length,
    reachableEndings: analysis.endings.length,
    unreachableScenes: newlyUnreachable.length,
    lostReachableEndings: lostEndingIds.length,
    unconnectedOutputs: warnings.filter((warning) => warning.code === 'unconnected-output').length,
    summaries: preview.summaries,
    skipped: preview.skipped,
    warnings,
  };

  const transaction: TransactionOperation = {
    id: uuid(),
    type: 'transaction',
    timestamp: timestamp + 1,
    scenarioId: base.id,
    label: `Apply AI changes (${batch.files.length} ${batch.files.length === 1 ? 'file' : 'files'})`,
    operations: childOperations,
  };

  const retainedFiles = batch.files.map((file) => ({
    name: file.name,
    inputIndex: file.inputIndex,
    rawTextLength: file.rawTextLength,
    change: structuredClone(file.change),
    transitiveDependencies: [
      ...(batch.dependencyClosure.get(file.change.changeId) ?? new Set<string>()),
    ].sort(),
  }));
  const retainedBatch: ParsedScenarioChangeBatch = {
    format: SCENARIO_CHANGE_FORMAT,
    batchId: batch.batchId,
    target: structuredClone(batch.target),
    files: retainedFiles,
    operationCount: retainedFiles.reduce((count, file) => count + file.change.operations.length, 0),
    rawTextLength: retainedFiles.reduce((count, file) => count + file.rawTextLength, 0),
  };

  return {
    ok: true,
    batch: retainedBatch,
    reviewedBaseFingerprint: baseFingerprint,
    reviewedStaleTarget:
      reviewedBaseFingerprint !== undefined && baseFingerprint !== batch.target.baseFingerprint,
    target: structuredClone(batch.target),
    orderedChanges: batch.files.map((file) => ({
      name: file.name,
      changeId: file.change.changeId,
      sequence: file.change.sequence,
      summary: file.change.summary,
      operationCount: file.change.operations.length,
    })),
    transaction,
    resultScenario: rolling,
    resultFingerprint: await scenarioChangeTargetFingerprint(rolling, browserEngine),
    preview: semanticPreview,
  };
}
