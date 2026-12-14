import { MAX_IMPORT_TEXT_LENGTH } from '@/lib/storage';
import {
  SCENARIO_CHANGE_FORMAT,
  SUPPORTED_SCENARIO_CHANGE_OPERATIONS,
  type ParsedScenarioChangeBatch,
  type ParsedScenarioChangeFile,
  type ScenarioChangeOperation,
  type ScenarioChangeParseFailure,
  type ScenarioChangeParseResult,
  type ScenarioChangeReadableFile,
  type ScenarioChangeSetV1,
  type ScenarioChangeTextInput,
} from '@/types/scenarioChange';
import { isCanonicalScenarioChangeTimestamp, validateScenarioChangeContract } from './validation';

export const MAX_SCENARIO_CHANGE_FILES = 32;

function fail(
  code: ScenarioChangeParseFailure['code'],
  message: string,
  extra: Pick<ScenarioChangeParseFailure, 'file' | 'path'> = {}
): ScenarioChangeParseFailure {
  return { ok: false, code, message, ...extra };
}

// Match a complete fenced JSON block at the current cursor, never search through prose.
const fencedBlock = () =>
  /[ \t\r\n]*```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*(?=\r?\n|$)[ \t\r\n]*/iy;

function parseChangeJson(raw: string): unknown {
  const text = raw.replace(/^\uFEFF/, '');
  const fence = fencedBlock().exec(text);
  return JSON.parse(fence && fence[0].length === text.length ? fence[1] : text);
}

/** Several pasted objects must each have their own fence. No guessing where JSON ends. */
export function parsePastedScenarioChanges(raw: string): ScenarioChangeParseResult {
  if (raw.length > MAX_IMPORT_TEXT_LENGTH || new Blob([raw]).size > MAX_IMPORT_TEXT_LENGTH) {
    return fail(
      'batch-too-large',
      `Pasted changes must fit within ${MAX_IMPORT_TEXT_LENGTH} bytes.`
    );
  }
  const text = raw.replace(/^\uFEFF/, '');
  const inputs: ScenarioChangeTextInput[] = [];
  if (/^[ \t\r\n]*```/.test(text)) {
    const fence = fencedBlock();
    while (fence.lastIndex < text.length) {
      const match = fence.exec(text);
      if (!match)
        return fail(
          'invalid-json',
          'Paste only JSON blocks, with one change object inside each code fence.'
        );
      inputs.push({ name: `Pasted change ${inputs.length + 1}`, text: match[0] });
      if (inputs.length > MAX_SCENARIO_CHANGE_FILES) break;
    }
  } else {
    inputs.push({ name: 'Pasted change 1', text: raw });
  }
  const result = parseScenarioChangeBatch(inputs);
  if (
    !result.ok &&
    (result.code === 'invalid-json' ||
      (result.code === 'invalid-contract' && /^[ \t\r\n]*\[/.test(text)))
  ) {
    return fail(
      'invalid-json',
      'Paste one JSON change object, or put each object in its own JSON code fence. Leave out commentary.',
      { file: result.file }
    );
  }
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function unsupportedOperation(value: unknown): string | undefined {
  if (!isRecord(value) || value.format !== SCENARIO_CHANGE_FORMAT) return undefined;
  if (!Array.isArray(value.operations)) return undefined;
  for (const operation of value.operations) {
    if (!isRecord(operation) || typeof operation.op !== 'string') continue;
    if (
      !SUPPORTED_SCENARIO_CHANGE_OPERATIONS.includes(
        operation.op as (typeof SUPPORTED_SCENARIO_CHANGE_OPERATIONS)[number]
      )
    ) {
      return operation.op;
    }
  }
  return undefined;
}

function firstUsefulContractError(
  errors: readonly { path: string; message: string; keyword: string }[]
): { path: string; message: string } {
  const error =
    errors.find((candidate) => candidate.keyword === 'additionalProperties') ??
    errors.find((candidate) => candidate.path !== '/') ??
    errors[0];
  return error ?? { path: '/', message: 'invalid change-set contract' };
}

interface WorkingFile {
  name: string;
  inputIndex: number;
  rawTextLength: number;
  change: ScenarioChangeSetV1;
}

interface IntroducedEntity {
  changeId: string;
  kind: 'scene' | 'output' | 'path';
}

interface EntityReference {
  id: string;
  kind: 'scene' | 'output';
  path: string;
}

function introducedEntities(operation: ScenarioChangeOperation): Array<{
  id: string;
  kind: IntroducedEntity['kind'];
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

function entityReferences(
  operation: ScenarioChangeOperation,
  operationIndex: number
): EntityReference[] {
  const base = `/operations/${operationIndex}`;
  switch (operation.op) {
    case 'scene.add':
      return [];
    case 'scene.update':
      return [{ id: operation.sceneId, kind: 'scene', path: `${base}/sceneId` }];
    case 'output.add':
      return [{ id: operation.sceneId, kind: 'scene', path: `${base}/sceneId` }];
    case 'path.connect':
      return [
        {
          id: operation.path.fromSceneId,
          kind: 'scene',
          path: `${base}/path/fromSceneId`,
        },
        {
          id: operation.path.outputId,
          kind: 'output',
          path: `${base}/path/outputId`,
        },
        {
          id: operation.path.toSceneId,
          kind: 'scene',
          path: `${base}/path/toSceneId`,
        },
      ];
  }
}

function sortReadyFiles(files: WorkingFile[]): void {
  files.sort((left, right) => left.change.sequence - right.change.sequence);
}

/**
 * Parse and order untrusted text without touching Scenario state, history, or storage.
 * The total raw-text cap is checked for the complete selection before JSON.parse runs.
 */
export function parseScenarioChangeBatch(
  inputs: readonly ScenarioChangeTextInput[]
): ScenarioChangeParseResult {
  if (inputs.length === 0) {
    return fail('empty-batch', 'Select at least one Scenario change-set file.');
  }
  if (inputs.length > MAX_SCENARIO_CHANGE_FILES) {
    return fail(
      'too-many-files',
      `A batch may contain at most ${MAX_SCENARIO_CHANGE_FILES} files.`
    );
  }

  let rawTextLength = 0;
  for (const input of inputs) {
    if (typeof input.text !== 'string') {
      return fail('invalid-contract', 'A selected file did not contain readable text.', {
        file: input.name,
      });
    }
    rawTextLength += input.text.length;
    if (rawTextLength > MAX_IMPORT_TEXT_LENGTH) {
      return fail(
        'batch-too-large',
        `The selected batch exceeds ${MAX_IMPORT_TEXT_LENGTH} characters.`
      );
    }
  }

  const files: WorkingFile[] = [];
  for (const [inputIndex, input] of inputs.entries()) {
    let value: unknown;
    try {
      value = parseChangeJson(input.text);
    } catch {
      return fail('invalid-json', 'The file is not valid JSON.', { file: input.name });
    }

    const unsupported = unsupportedOperation(value);
    if (unsupported !== undefined) {
      return fail(
        'unsupported-operation',
        `Operation “${unsupported}” is not supported by ${SCENARIO_CHANGE_FORMAT}.`,
        { file: input.name }
      );
    }

    const validation = validateScenarioChangeContract(value);
    if (!validation.ok) {
      const error = firstUsefulContractError(validation.errors);
      return fail('invalid-contract', `Invalid change-set contract: ${error.message}.`, {
        file: input.name,
        path: error.path,
      });
    }

    if (!isCanonicalScenarioChangeTimestamp(validation.change.created)) {
      return fail(
        'invalid-timestamp',
        'created must be a real UTC instant in Date.toISOString() form.',
        { file: input.name, path: '/created' }
      );
    }

    files.push({
      name: input.name,
      inputIndex,
      rawTextLength: input.text.length,
      change: validation.change,
    });
  }

  const first = files[0];
  for (const file of files.slice(1)) {
    const target = file.change.target;
    const expected = first.change.target;
    if (
      file.change.batchId !== first.change.batchId ||
      target.scenarioId !== expected.scenarioId ||
      target.schemaVersion !== expected.schemaVersion ||
      target.baseFingerprint !== expected.baseFingerprint
    ) {
      return fail(
        'batch-metadata-mismatch',
        'Every file must share one batch ID, Scenario ID, schema version, and starting fingerprint.',
        { file: file.name, path: '/target' }
      );
    }
  }

  const byChangeId = new Map<string, WorkingFile>();
  const bySequence = new Map<number, WorkingFile>();
  const operationIds = new Map<string, WorkingFile>();
  const entities = new Map<string, IntroducedEntity>();

  for (const file of files) {
    const duplicateChange = byChangeId.get(file.change.changeId);
    if (duplicateChange) {
      return fail(
        'duplicate-change-id',
        `changeId ${file.change.changeId} is repeated in ${duplicateChange.name} and ${file.name}.`,
        { file: file.name, path: '/changeId' }
      );
    }
    byChangeId.set(file.change.changeId, file);

    const duplicateSequence = bySequence.get(file.change.sequence);
    if (duplicateSequence) {
      return fail(
        'duplicate-sequence',
        `sequence ${file.change.sequence} is repeated in ${duplicateSequence.name} and ${file.name}.`,
        { file: file.name, path: '/sequence' }
      );
    }
    bySequence.set(file.change.sequence, file);

    for (const [operationIndex, operation] of file.change.operations.entries()) {
      const duplicateOperation = operationIds.get(operation.operationId);
      if (duplicateOperation) {
        return fail(
          'duplicate-operation-id',
          `operationId ${operation.operationId} is repeated in ${duplicateOperation.name} and ${file.name}.`,
          { file: file.name, path: `/operations/${operationIndex}/operationId` }
        );
      }
      operationIds.set(operation.operationId, file);

      for (const entity of introducedEntities(operation)) {
        const duplicateEntity = entities.get(entity.id);
        if (duplicateEntity) {
          return fail(
            'duplicate-entity-id',
            `New entity ID ${entity.id} is introduced more than once in the batch.`,
            { file: file.name, path: `/operations/${operationIndex}` }
          );
        }
        entities.set(entity.id, { changeId: file.change.changeId, kind: entity.kind });
      }
    }
  }

  for (const file of files) {
    for (const dependencyId of file.change.dependsOn) {
      if (dependencyId === file.change.changeId) {
        return fail('self-dependency', 'A change set cannot depend on itself.', {
          file: file.name,
          path: '/dependsOn',
        });
      }
      if (!byChangeId.has(dependencyId)) {
        return fail(
          'missing-dependency',
          `Dependency ${dependencyId} is not present in the selected batch.`,
          { file: file.name, path: '/dependsOn' }
        );
      }
    }
  }

  const inDegree = new Map<string, number>();
  const dependents = new Map<string, WorkingFile[]>();
  for (const file of files) {
    inDegree.set(file.change.changeId, file.change.dependsOn.length);
    for (const dependencyId of file.change.dependsOn) {
      const waiting = dependents.get(dependencyId) ?? [];
      waiting.push(file);
      dependents.set(dependencyId, waiting);
    }
  }

  const ready = files.filter((file) => file.change.dependsOn.length === 0);
  sortReadyFiles(ready);
  const ordered: WorkingFile[] = [];
  while (ready.length > 0) {
    const file = ready.shift()!;
    ordered.push(file);
    for (const dependent of dependents.get(file.change.changeId) ?? []) {
      const remaining = (inDegree.get(dependent.change.changeId) ?? 0) - 1;
      inDegree.set(dependent.change.changeId, remaining);
      if (remaining === 0) {
        ready.push(dependent);
        sortReadyFiles(ready);
      }
    }
  }

  if (ordered.length !== files.length) {
    return fail('cyclic-dependency', 'The selected change sets contain a dependency cycle.');
  }

  for (const file of files) {
    for (const dependencyId of file.change.dependsOn) {
      const dependency = byChangeId.get(dependencyId)!;
      if (dependency.change.sequence >= file.change.sequence) {
        return fail(
          'dependency-order-conflict',
          `Dependency ${dependencyId} must have a lower sequence than ${file.change.changeId}.`,
          { file: file.name, path: '/sequence' }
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

  for (const file of ordered) {
    const closure = dependencyClosure.get(file.change.changeId)!;
    for (const [operationIndex, operation] of file.change.operations.entries()) {
      for (const reference of entityReferences(operation, operationIndex)) {
        const introduced = entities.get(reference.id);
        if (!introduced) continue;
        if (introduced.kind !== reference.kind) {
          return fail(
            'entity-kind-mismatch',
            `ID ${reference.id} is introduced as a ${introduced.kind}, not a ${reference.kind}.`,
            { file: file.name, path: reference.path }
          );
        }
        if (introduced.changeId === file.change.changeId) continue;
        if (!closure.has(introduced.changeId)) {
          return fail(
            'undeclared-cross-file-reference',
            `ID ${reference.id} comes from change ${introduced.changeId}, which is not a dependency.`,
            { file: file.name, path: reference.path }
          );
        }
      }
    }
  }

  const parsedFiles: ParsedScenarioChangeFile[] = ordered.map((file) => ({
    name: file.name,
    inputIndex: file.inputIndex,
    rawTextLength: file.rawTextLength,
    change: file.change,
    transitiveDependencies: [...dependencyClosure.get(file.change.changeId)!].sort(),
  }));

  const batch: ParsedScenarioChangeBatch = {
    format: SCENARIO_CHANGE_FORMAT,
    batchId: first.change.batchId,
    target: first.change.target,
    files: parsedFiles,
    operationCount: files.reduce((count, file) => count + file.change.operations.length, 0),
    rawTextLength,
  };
  return { ok: true, batch };
}

/** Read a browser file selection under the same aggregate cap, then parse it once. */
export async function parseScenarioChangeFiles(
  files: readonly ScenarioChangeReadableFile[]
): Promise<ScenarioChangeParseResult> {
  if (files.length === 0) return parseScenarioChangeBatch([]);
  if (files.length > MAX_SCENARIO_CHANGE_FILES) {
    return fail(
      'too-many-files',
      `A batch may contain at most ${MAX_SCENARIO_CHANGE_FILES} files.`
    );
  }

  const declaredBytes = files.reduce((total, file) => total + Math.max(0, file.size), 0);
  if (declaredBytes > MAX_IMPORT_TEXT_LENGTH) {
    return fail('batch-too-large', `The selected batch exceeds ${MAX_IMPORT_TEXT_LENGTH} bytes.`);
  }

  const inputs: ScenarioChangeTextInput[] = [];
  let actualTextLength = 0;
  for (const file of files) {
    try {
      const text = await file.text();
      actualTextLength += text.length;
      if (actualTextLength > MAX_IMPORT_TEXT_LENGTH) {
        return fail(
          'batch-too-large',
          `The selected batch exceeds ${MAX_IMPORT_TEXT_LENGTH} characters.`,
          { file: file.name }
        );
      }
      inputs.push({ name: file.name, text });
    } catch {
      return fail('file-read-failed', 'A selected file could not be read.', { file: file.name });
    }
  }
  return parseScenarioChangeBatch(inputs);
}
