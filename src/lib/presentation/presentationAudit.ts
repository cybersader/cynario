export const PRESENTATION_AUDIT_FORMAT = 'cynario-presentation-audit/1' as const;
export const PRESENTATION_AUDIT_MAX_BYTES = 16 * 1024 * 1024;

export type AuditArtifact =
  | 'selection'
  | 'events'
  | 'play'
  | 'mode'
  | 'timer'
  | 'lineage'
  | 'scenario';
export type AuditArtifactIssue =
  | 'missing'
  | 'unavailable'
  | 'oversized'
  | 'unparseable'
  | 'unsupported-version'
  | 'identity-unverified'
  | 'binding-mismatch'
  | 'invalid-content'
  | 'scenario-mismatch';
export type AuditError =
  | 'invalid-selection'
  | 'no-current-run'
  | 'selection-unidentifiable'
  | 'selection-changed'
  | 'source-unavailable'
  | 'source-changed'
  | 'source-unverifiable'
  | 'provenance-check-failed'
  | 'oversized'
  | 'invalid-handle'
  | 'occurrence-not-found'
  | 'busy'
  | 'cancelled'
  | 'disposed'
  | 'consent-declined'
  | 'confirmation-failed'
  | 'preparation-failed'
  | 'download-failed';
export type AuditResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: AuditError };
export interface AuditSelectionInput {
  readonly scenarioId: string;
  readonly expectedRunId?: string;
}
declare const auditSnapshotBrand: unique symbol;
export type AuditSnapshot = { readonly [auditSnapshotBrand]: true };
declare const auditPreparedBrand: unique symbol;
export type AuditPrepared = { readonly [auditPreparedBrand]: true };
export type AuditArtifactCoverage = {
  readonly artifact: AuditArtifact;
  readonly observedUtf8Bytes: number | null;
} & (
  | { readonly inclusion: 'validated-raw'; readonly issue: null }
  | { readonly inclusion: 'opaque-raw'; readonly issue: 'invalid-content' }
  | { readonly inclusion: 'omitted'; readonly issue: AuditArtifactIssue }
);
export interface AuditSlidePosition {
  readonly horizontal: number;
  readonly vertical: number;
  readonly basis: 'zero-based';
}
export interface AuditOccurrence {
  readonly occurrenceId: string;
  readonly occurrence: number;
  readonly occurrenceKey: string;
  readonly sceneId: string;
  readonly titleFromMatchingSavedScenario: string | null;
  readonly firstSequence: number;
  readonly lastSequence: number;
  readonly firstRecordedAt: string;
  readonly lastRecordedAt: string;
  readonly events: readonly {
    readonly eventId: string;
    readonly sequence: number;
    readonly type: 'scene.entered' | 'decision.shown' | 'slide.shown';
    readonly recordedAt: string;
    readonly displayedOptionCount: number | null;
    readonly slidePosition: AuditSlidePosition | null;
  }[];
  readonly terminalByMatchingScenario: boolean | null;
}
export interface AuditLatestActivity {
  readonly occurrenceId: string;
  readonly eventId: string;
  readonly sequence: number;
  readonly sceneId: string;
  readonly recordedAt: string;
  readonly slidePosition: AuditSlidePosition | null;
}
export type AuditCheckpoint =
  | {
      readonly status: 'validated';
      readonly sceneId: string;
      readonly playRevision: number;
      readonly terminalByMatchingScenario: boolean;
      readonly modePosition: AuditSlidePosition | null;
      readonly modeValidated: boolean;
    }
  | {
      readonly status: 'unvalidated';
      readonly sceneId: string | null;
      readonly playRevision: number | null;
      readonly reason: AuditArtifactIssue;
    }
  | { readonly status: 'none' }
  | { readonly status: 'unavailable'; readonly reason: AuditArtifactIssue };
export type AuditWarning =
  | 'history-incomplete'
  | 'completeness-unproven'
  | 'route-disagreement'
  | 'lineage-cursor-disagreement'
  | 'scenario-unavailable'
  | 'scenario-mismatch'
  | 'historical-rendering-unavailable';
export interface AuditView {
  readonly scenarioId: string;
  readonly runId: string;
  readonly selectedAt: string | null;
  readonly capturedAt: string;
  readonly scenario: {
    readonly status: 'matching' | 'missing' | 'mismatched' | 'invalid' | 'unavailable';
    readonly title: string | null;
  };
  readonly coverage: readonly AuditArtifactCoverage[];
  readonly occurrences: readonly AuditOccurrence[];
  readonly latestActivity: AuditLatestActivity | null;
  readonly checkpoint: AuditCheckpoint;
  readonly warnings: readonly AuditWarning[];
  readonly exportBlockReason: AuditError | null;
}
export interface AuditCapture {
  readonly sourceHandling: 'ordinary' | 'protected' | 'unverified';
  readonly snapshot: AuditSnapshot;
  readonly view: AuditView;
}
export interface AuditDownloadDisclosure {
  readonly format: typeof PRESENTATION_AUDIT_FORMAT;
  readonly scenarioId: string;
  readonly runId: string;
  readonly capturedAt: string;
  readonly filename: string;
  readonly serializedUtf8Bytes: number;
  readonly bundleDigest: string;
  readonly coverage: readonly AuditArtifactCoverage[];
  readonly warnings: readonly AuditWarning[];
  readonly includesSavedAnswersAndValues: boolean;
  readonly includesMatchingScenario: boolean;
  readonly includesNotesAndUnshownBranches: boolean;
  readonly destination: 'local-download';
}
export interface AuditPreparation {
  readonly prepared: AuditPrepared;
  readonly disclosure: AuditDownloadDisclosure;
}

import type { Scenario } from '@/types/scenario';
import { isPlayTerminal } from '@/lib/runtime/resultSummary';
import { validatePlayLogAgainstScenario } from '@/lib/runtime/playLog';
import {
  inspectSerializedFacilitatedPlay,
  inspectSerializedPresentationTimer,
  type FacilitatedPlayV1,
} from './presenterSession';
import {
  inspectSerializedPresentationRun,
  presentationOccurrenceKeyForRoute,
  presentationRouteIdentityFromPlayLog,
  type PresentationEventLog,
  type PresentationRunBinding,
} from './presentationEventLog';
import { isPresentationRunBinding, samePresentationRunBinding } from './presentationCurrent';
import {
  inspectSerializedPresentationModeState,
  isPresentationModeStateValidForPlayLog,
  type PresentationModeStateV1,
} from './presenterModeState';
import {
  inspectSerializedFacilitationAiLineage,
  type FacilitationAiLineageV1,
} from './facilitationLineage';

/** Internal pure helpers accept caller-supplied values, never snapshot handles or storage. */
export function freezeAuditValue<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeAuditValue(child);
    Object.freeze(value);
  }
  return value;
}

/** Counts the exact compact JSON UTF-8 output without allocating escaped strings. */
export function auditJsonByteLength(value: unknown, limit = PRESENTATION_AUDIT_MAX_BYTES): number {
  let bytes = 0;
  const add = (n: number) => {
    bytes += n;
    if (bytes > limit) throw new RangeError('audit-size');
  };
  function text(input: string) {
    add(2);
    for (let i = 0; i < input.length; i += 1) {
      const c = input.charCodeAt(i);
      if (c === 34 || c === 92 || c === 8 || c === 9 || c === 10 || c === 12 || c === 13) add(2);
      else if (c < 32) add(6);
      else if (c < 128) add(1);
      else if (c < 2048) add(2);
      else if (c >= 0xd800 && c <= 0xdbff) {
        const next = input.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          add(4);
          i += 1;
        } else add(6);
      } else if (c >= 0xdc00 && c <= 0xdfff) add(6);
      else add(3);
    }
  }
  function visit(input: unknown, depth: number) {
    if (depth > 64) throw new RangeError('audit-depth');
    if (input === null) {
      add(4);
      return;
    }
    if (typeof input === 'string') {
      text(input);
      return;
    }
    if (typeof input === 'boolean') {
      add(input ? 4 : 5);
      return;
    }
    if (typeof input === 'number' && Number.isFinite(input)) {
      add(String(input).length);
      return;
    }
    if (Array.isArray(input)) {
      add(2);
      input.forEach((child, i) => {
        if (i) add(1);
        visit(child, depth + 1);
      });
      return;
    }
    if (typeof input === 'object' && input) {
      add(2);
      Object.entries(input).forEach(([key, child], i) => {
        if (i) add(1);
        text(key);
        add(1);
        visit(child, depth + 1);
      });
      return;
    }
    throw new TypeError('audit-value');
  }
  visit(value, 0);
  return bytes;
}

export interface AuditRecordInspection {
  readonly coverage: AuditArtifactCoverage;
  readonly value: unknown | null;
}
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const only = (value: unknown, keys: readonly string[]) => {
  const obj = object(value);
  return obj !== null && Object.keys(obj).every((key) => keys.includes(key));
};
function opaqueShape(kind: AuditArtifact, value: Record<string, unknown>): boolean {
  const scalar = (v: unknown) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
  const scalarsExcept = (v: unknown, exceptions: readonly string[] = []) => {
    const obj = object(v);
    return (
      !!obj &&
      Object.entries(obj).every(([key, child]) => exceptions.includes(key) || scalar(child))
    );
  };
  if (
    !scalarsExcept(value, [
      'binding',
      'run',
      'events',
      'incomplete',
      'playLog',
      'state',
      'prepared',
    ])
  )
    return false;
  if (kind === 'lineage' && value.prepared !== null && !scalarsExcept(value.prepared)) return false;
  if (
    kind === 'mode' &&
    value.state !== null &&
    (!scalarsExcept(value.state, ['position']) || !scalarsExcept(object(value.state)?.position))
  )
    return false;
  if (kind === 'play' && value.playLog !== null) {
    const log = object(value.playLog);
    if (!log || !scalarsExcept(log, ['steps'])) return false;
    if (
      Array.isArray(log.steps) &&
      !log.steps.every((step) => {
        const s = object(step);
        if (!s || !scalarsExcept(s, ['payload'])) return false;
        if (s.payload === undefined) return true;
        const p = object(s.payload);
        const records = object(p?.records);
        return (
          !!p &&
          !!records &&
          scalarsExcept(p, ['records', 'input']) &&
          Object.values(records).every((r) => scalarsExcept(r, ['value']))
        );
      })
    )
      return false;
  }
  if (kind === 'events') {
    if (
      !scalarsExcept(value.run) ||
      (value.incomplete !== null && !scalarsExcept(value.incomplete))
    )
      return false;
    if (
      Array.isArray(value.events) &&
      !value.events.every((event: unknown) => {
        const e = object(event);
        const d = object(e?.data);
        return (
          !!e &&
          !!d &&
          scalarsExcept(e, ['data']) &&
          scalarsExcept(d, ['outputs', 'position']) &&
          (d.position === undefined || scalarsExcept(d.position)) &&
          (d.outputs === undefined ||
            (Array.isArray(d.outputs) && d.outputs.every((out) => scalarsExcept(out))))
        );
      })
    )
      return false;
    if (
      !only(value, ['format', 'v', 'binding', 'run', 'events', 'incomplete']) ||
      !only(value.run, ['id', 'revision', 'createdAt', 'updatedAt']) ||
      (value.incomplete !== null && !only(value.incomplete, ['reason', 'at', 'markerPersisted'])) ||
      !Array.isArray(value.events) ||
      value.events.length > 2000
    )
      return false;
    return value.events.every((event: unknown) => {
      const e = object(event);
      const d = object(e?.data);
      if (
        !e ||
        !d ||
        !only(e, [
          'seq',
          'eventId',
          'occurrence',
          'occurrenceId',
          'occurrenceKey',
          'occurredAt',
          'type',
          'data',
        ])
      )
        return false;
      if (e.type === 'scene.entered') return only(d, ['sceneId', 'sceneMode']);
      if (e.type === 'slide.shown')
        return (
          only(d, ['sceneId', 'sceneMode', 'position']) &&
          only(d.position, ['horizontal', 'vertical', 'step'])
        );
      return (
        e.type === 'decision.shown' &&
        only(d, ['sceneId', 'sceneMode', 'outputs']) &&
        Array.isArray(d.outputs) &&
        d.outputs.length <= 500 &&
        d.outputs.every((out) =>
          only(out, ['outputId', 'control', 'enabled', 'surface', 'placement'])
        )
      );
    });
  }
  if (kind === 'play') {
    if (!only(value, ['format', 'v', 'binding', 'runId', 'revision', 'updatedAt', 'playLog']))
      return false;
    if (value.playLog === null) return true;
    const log = object(value.playLog);
    return (
      !!log &&
      only(log, [
        'v',
        'scenarioId',
        'undoModel',
        'seed',
        'startNodeId',
        'steps',
        'created',
        'modified',
        'scenarioModified',
      ]) &&
      Array.isArray(log.steps) &&
      log.steps.length <= 2000 &&
      log.steps.every((step) => {
        const s = object(step);
        if (!s || !only(s, ['nodeId', 'choice', 'payload'])) return false;
        if (s.payload === undefined) return true;
        const p = object(s.payload);
        const records = object(p?.records);
        return (
          !!p &&
          !!records &&
          only(p, ['v', 'records', 'input']) &&
          Object.values(records).every((record) => only(record, ['kind', 'value', 'at']))
        );
      })
    );
  }
  if (kind === 'mode')
    return (
      only(value, ['format', 'v', 'binding', 'runId', 'revision', 'updatedAt', 'state']) &&
      (value.state === null ||
        (only(value.state, ['mode', 'sceneId', 'position']) &&
          only(object(value.state)?.position, ['horizontal', 'vertical', 'step'])))
    );
  if (kind === 'timer')
    return only(value, [
      'format',
      'v',
      'scenarioId',
      'runId',
      'revision',
      'accumulatedMs',
      'runningSince',
      'updatedAt',
    ]);
  if (kind === 'lineage')
    return (
      only(value, [
        'format',
        'v',
        'binding',
        'runId',
        'revision',
        'packId',
        'baseDigest',
        'lastUpdateSequence',
        'lastUpdateDigest',
        'lastExportedEventSequence',
        'status',
        'prepared',
        'lastTransferredAt',
        'updatedAt',
      ]) &&
      (value.prepared === null ||
        only(value.prepared, [
          'kind',
          'digest',
          'updateSequence',
          'parentDigest',
          'eventCursor',
          'preparedAt',
        ]))
    );
  return false;
}

export function inspectAuditRecord(
  artifact: Exclude<AuditArtifact, 'selection' | 'scenario'>,
  raw: string,
  bytes: number,
  binding: PresentationRunBinding,
  runId: string
): AuditRecordInspection {
  const omit = (issue: AuditArtifactIssue): AuditRecordInspection => ({
    coverage: { artifact, observedUtf8Bytes: bytes, inclusion: 'omitted', issue },
    value: null,
  });
  let value: Record<string, unknown> | null;
  try {
    value = object(JSON.parse(raw));
  } catch {
    return omit('unparseable');
  }
  if (!value) return omit('identity-unverified');
  const formats: Record<string, readonly string[]> = {
    events: [
      'cynario-presentation-events/1',
      'cynario-presentation-events/2',
      'cynario-presentation-events/3',
    ],
    play: ['cynario-facilitated-play/1'],
    mode: ['cynario-presentation-mode-state/1'],
    timer: ['cynario-presentation-timer/1'],
    lineage: ['cynario-facilitation-ai-lineage/1'],
  };
  if (
    typeof value.format !== 'string' ||
    !formats[artifact].includes(value.format) ||
    value.v !== Number(value.format.split('/').at(-1))
  )
    return omit('unsupported-version');
  const storedRun = artifact === 'events' ? object(value.run)?.id : value.runId;
  if (storedRun !== runId) return omit('binding-mismatch');
  if (artifact === 'timer') {
    if (value.scenarioId !== binding.scenarioId) return omit('binding-mismatch');
  } else if (
    !isPresentationRunBinding(value.binding) ||
    !samePresentationRunBinding(value.binding, binding)
  )
    return omit('binding-mismatch');
  const inspected =
    artifact === 'events'
      ? inspectSerializedPresentationRun(raw)
      : artifact === 'play'
        ? inspectSerializedFacilitatedPlay(raw)
        : artifact === 'mode'
          ? inspectSerializedPresentationModeState(raw)
          : artifact === 'timer'
            ? inspectSerializedPresentationTimer(raw)
            : inspectSerializedFacilitationAiLineage(raw);
  if (inspected.status === 'ok')
    return {
      coverage: { artifact, observedUtf8Bytes: bytes, inclusion: 'validated-raw', issue: null },
      value: 'log' in inspected ? inspected.log : inspected.value,
    };
  if (!opaqueShape(artifact, value)) return omit('identity-unverified');
  return {
    coverage: {
      artifact,
      observedUtf8Bytes: bytes,
      inclusion: 'opaque-raw',
      issue: 'invalid-content',
    },
    value: null,
  };
}

export async function projectAuditEvidence(input: {
  readonly scenarioId: string;
  readonly runId: string;
  readonly selectedAt: string | null;
  readonly capturedAt: string;
  readonly binding: PresentationRunBinding;
  readonly scenario: Scenario | null;
  readonly scenarioStatus: AuditView['scenario']['status'];
  readonly coverage: readonly AuditArtifactCoverage[];
  readonly events: PresentationEventLog | null;
  readonly play: FacilitatedPlayV1 | null;
  readonly mode: PresentationModeStateV1 | null;
  readonly lineage: FacilitationAiLineageV1 | null;
  readonly exportBlockReason: AuditError | null;
  readonly guard: () => void;
}): Promise<AuditView> {
  const warnings = new Set<AuditWarning>([
    'completeness-unproven',
    'historical-rendering-unavailable',
  ]);
  if (input.events?.incomplete) warnings.add('history-incomplete');
  if (!input.scenario)
    warnings.add(
      input.scenarioStatus === 'mismatched' ? 'scenario-mismatch' : 'scenario-unavailable'
    );
  const sourceEvents = input.events?.events ?? [];
  const groups = new Map<string, typeof sourceEvents>();
  for (const event of sourceEvents) {
    const group = groups.get(event.occurrenceId) ?? [];
    group.push(event);
    groups.set(event.occurrenceId, group);
  }
  const occurrences: AuditOccurrence[] = [...groups.values()].map((events) => {
    const first = events[0];
    const last = events[events.length - 1];
    const node = input.scenario?.nodes.find((n) => n.id === first.data.sceneId);
    return {
      occurrenceId: first.occurrenceId,
      occurrence: first.occurrence,
      occurrenceKey: first.occurrenceKey,
      sceneId: first.data.sceneId,
      titleFromMatchingSavedScenario: node?.data.title ?? null,
      firstSequence: first.seq,
      lastSequence: last.seq,
      firstRecordedAt: first.occurredAt,
      lastRecordedAt: last.occurredAt,
      terminalByMatchingScenario:
        input.scenario && node ? isPlayTerminal(input.scenario, node.id) : null,
      events: events.map((event) => ({
        eventId: event.eventId,
        sequence: event.seq,
        type: event.type,
        recordedAt: event.occurredAt,
        displayedOptionCount: event.type === 'decision.shown' ? event.data.outputs.length : null,
        slidePosition:
          event.type === 'slide.shown'
            ? { ...event.data.position, basis: 'zero-based' as const }
            : null,
      })),
    };
  });
  const latest = sourceEvents.at(-1);
  let checkpoint: AuditCheckpoint;
  const log = input.play?.playLog;
  const playCoverage = input.coverage.find((c) => c.artifact === 'play')!;
  if (!input.play)
    checkpoint = { status: 'unavailable', reason: playCoverage.issue ?? 'invalid-content' };
  else if (!log) checkpoint = { status: 'none' };
  else {
    let valid = false;
    try {
      valid =
        !!input.scenario &&
        log.scenarioId === input.scenarioId &&
        log.scenarioModified === input.binding.scenarioModified &&
        validatePlayLogAgainstScenario(input.scenario, log);
    } catch {
      valid = false;
    }
    if (!valid || !input.scenario)
      checkpoint = {
        status: 'unvalidated',
        sceneId: log.steps.at(-1)?.nodeId ?? null,
        playRevision: input.play.revision,
        reason: input.scenario ? 'invalid-content' : 'scenario-mismatch',
      };
    else {
      let modeValidated = false;
      try {
        modeValidated =
          !!input.mode &&
          isPresentationModeStateValidForPlayLog(
            input.scenario,
            input.binding,
            input.mode.state,
            log
          );
      } catch {
        modeValidated = false;
      }
      const sceneId = log.steps.at(-1)!.nodeId;
      checkpoint = {
        status: 'validated',
        sceneId,
        playRevision: input.play.revision,
        terminalByMatchingScenario: isPlayTerminal(input.scenario, sceneId),
        modeValidated,
        modePosition:
          modeValidated && input.mode?.state
            ? { ...input.mode.state.position, basis: 'zero-based' }
            : null,
      };
    }
    const route = presentationRouteIdentityFromPlayLog(log);
    if (route && latest) {
      const key = await presentationOccurrenceKeyForRoute(route);
      input.guard();
      if (key !== latest.occurrenceKey) warnings.add('route-disagreement');
    }
  }
  if (
    input.lineage &&
    Math.max(input.lineage.lastExportedEventSequence, input.lineage.prepared?.eventCursor ?? 0) >
      (latest?.seq ?? 0)
  )
    warnings.add('lineage-cursor-disagreement');
  return freezeAuditValue({
    scenarioId: input.scenarioId,
    runId: input.runId,
    selectedAt: input.selectedAt,
    capturedAt: input.capturedAt,
    scenario: { status: input.scenarioStatus, title: input.scenario?.meta.title ?? null },
    coverage: [...input.coverage],
    occurrences,
    latestActivity: latest
      ? {
          occurrenceId: latest.occurrenceId,
          eventId: latest.eventId,
          sequence: latest.seq,
          sceneId: latest.data.sceneId,
          recordedAt: latest.occurredAt,
          slidePosition:
            latest.type === 'slide.shown' ? { ...latest.data.position, basis: 'zero-based' } : null,
        }
      : null,
    checkpoint,
    warnings: [...warnings],
    exportBlockReason: input.exportBlockReason,
  });
}
