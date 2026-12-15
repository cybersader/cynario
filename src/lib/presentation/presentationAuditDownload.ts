import type { Scenario } from '@/types/scenario';
import { createIncrementalSha256 } from '@/lib/crypto/incrementalSha256';
import { prepareScenarioForEmission, savedScenarioStorageKey } from '@/lib/storage';
import {
  applyProtectedTransferPolicy,
  inspectProtectedTransferPolicy,
  type ConfirmProtectedTransfer,
} from '@/lib/protectedTransferPolicy';
import {
  presentationCurrentRunStorageKey,
  readPresentationRunSelection,
  samePresentationRunBinding,
  type PresentationRunSelection,
} from './presentationCurrent';
import {
  presentationRunIndexStorageKey,
  inspectSerializedPresentationRunIndex,
  inspectSerializedPresentationRun,
  presentationRunStorageKey,
  presentationRunBinding,
  type PresentationEventLog,
} from './presentationEventLog';
import {
  facilitatedPlayStorageKey,
  presentationTimerStorageKey,
  type FacilitatedPlayV1,
} from './presenterSession';
import {
  presentationModeStateStorageKey,
  type PresentationModeStateV1,
} from './presenterModeState';
import {
  facilitationAiLineageStorageKey,
  readFacilitationAiLineage,
  type FacilitationAiLineageV1,
} from './facilitationLineage';
import { validatePresentationAuditSelection } from './presentationAuditSelection';
import {
  PRESENTATION_AUDIT_FORMAT,
  PRESENTATION_AUDIT_MAX_BYTES,
  freezeAuditValue,
  auditJsonByteLength,
  inspectAuditRecord,
  projectAuditEvidence,
  type AuditArtifact,
  type AuditArtifactCoverage,
  type AuditArtifactIssue,
  type AuditError,
  type AuditResult,
  type AuditSelectionInput,
  type AuditSnapshot,
  type AuditPrepared,
  type AuditCapture,
  type AuditView,
  type AuditOccurrence,
  type AuditPreparation,
  type AuditDownloadDisclosure,
} from './presentationAudit';
import {
  buildPresentationAuditReport,
  presentationAuditReportFilename,
  renderPresentationAuditReportMarkdown,
  type AuditReport,
  type AuditReportAudience,
} from './presentationAuditReport';
import type { PresentationTimerV1 } from './presenterSession';
import {
  runExportCsv,
  runExportFilename,
  runExportJson,
  runReportFromAudit,
  type RunTypedDetails,
} from '@/lib/runExport/runExport';
import { normalizeRunDetails } from '@/lib/runExport/runDetails';
import { runExportStem } from '@/lib/runExport/exportName';

export type AuditSessionState =
  | 'idle'
  | 'capturing'
  | 'reviewing'
  | 'preparing'
  | 'prepared'
  | 'authorizing'
  | 'downloading'
  | 'reporting'
  | 'stale'
  | 'disposed';
export interface PresentationAuditSession {
  getState(): AuditSessionState;
  capture(): Promise<AuditResult<AuditCapture>>;
  occurrence(snapshot: AuditSnapshot, occurrenceId: string): AuditResult<AuditOccurrence>;
  prepare(snapshot: AuditSnapshot): Promise<AuditResult<AuditPreparation>>;
  download(
    prepared: AuditPrepared,
    consent: {
      readonly confirmScope: (disclosure: AuditDownloadDisclosure) => boolean | Promise<boolean>;
      readonly confirmProtected?: ConfirmProtectedTransfer;
    }
  ): Promise<AuditResult<{ readonly status: 'download-initiated' }>>;
  /**
   * Build a human-readable report from the SAME prepared capture (its bundle digest is quoted).
   * Does not consume the preparation; the JSON bundle bytes are unaffected. Full facilitator
   * reports always require `confirmScope`; protected sources also require `confirmProtected`.
   */
  report(
    prepared: AuditPrepared,
    request: AuditReportRequest
  ): Promise<AuditResult<AuditReportResult>>;
  cancel(): void;
  dispose(): void;
}

/**
 * `printable` and `markdown` are the readable report; `run-json` and `run-csv` are the run data
 * export (`cynario-run-export/1`) and its spreadsheet, built from the same redacted report.
 */
export type AuditReportFormat = 'printable' | 'markdown' | 'run-json' | 'run-csv';
export interface AuditReportScope {
  readonly audience: AuditReportAudience;
  readonly format: AuditReportFormat;
  readonly disclosure: AuditDownloadDisclosure;
}
export interface AuditReportRequest {
  readonly audience: AuditReportAudience;
  readonly format: AuditReportFormat;
  readonly confirmScope?: (scope: AuditReportScope) => boolean | Promise<boolean>;
  readonly confirmProtected?: ConfirmProtectedTransfer;
  /** Facilitator-typed details for the run data export; never part of the evidence bundle. */
  readonly details?: RunTypedDetails;
}
export type AuditReportResult =
  | { readonly status: 'printable'; readonly report: AuditReport }
  | { readonly status: 'download-initiated'; readonly filename: string };

const LIMITS: Readonly<Record<AuditArtifact, number>> = Object.freeze({
  selection: 8 * 1024,
  events: 512 * 1024,
  play: 1024 * 1024,
  mode: 8 * 1024,
  timer: 8 * 1024,
  lineage: 16 * 1024,
  scenario: 8 * 1024 * 1024,
});
const encoder = new TextEncoder();

/** Exact TextEncoder byte length without allocating an encoded copy of an unbounded source. */
function sourceUtf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else bytes += 3; // Unpaired surrogate becomes U+FFFD, as in TextEncoder.
    } else bytes += 3; // Other BMP units, including an unpaired low surrogate.
  }
  return bytes;
}

class AuditFailure extends Error {
  constructor(readonly reason: AuditError) {
    super(reason);
  }
}
interface CapturedRecord {
  kind: AuditArtifact;
  raw: string | null;
  value: unknown | null;
  coverage: AuditArtifactCoverage;
}
interface Captured {
  target: Storage;
  selection: Pick<PresentationRunSelection, 'scenarioId' | 'runId' | 'binding'>;
  tokens: Map<string, string | null>;
  records: CapturedRecord[];
  protectedSource: boolean;
  view: AuditView;
  /** Session-internal normalized matching Scenario for reports; never serialized. */
  scenario: Scenario | null;
}
interface PreparedData {
  snapshot: AuditSnapshot;
  captured: Captured;
  json: string;
  disclosure: AuditDownloadDisclosure;
}
const success = <T>(value: T): AuditResult<T> => ({ ok: true, value });
const failure = (reason: AuditError): AuditResult<never> => ({ ok: false, reason });

function targetStorage(): Storage {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    /* Closed below. */
  }
  throw new AuditFailure('source-unavailable');
}
function omitted(
  kind: AuditArtifact,
  issue: AuditArtifactIssue,
  bytes: number | null
): CapturedRecord {
  return {
    kind,
    raw: null,
    value: null,
    coverage: { artifact: kind, observedUtf8Bytes: bytes, inclusion: 'omitted', issue },
  };
}
function nativeJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
async function digest(text: string, guard: () => void): Promise<string> {
  const hasher = await createIncrementalSha256();
  guard();
  hasher.update(encoder.encode(text));
  const result = `sha256-${hasher.digestHex()}`;
  guard();
  return result;
}

/** Current-run recovery always requires the same current-pointer bytes, even on retry. */
export function createPresentationAuditSession(
  input: AuditSelectionInput
): PresentationAuditSession {
  return createSession(input, false);
}

/** An explicit index member and its validated event log anchor read-only history, never gameplay. */
export function createHistoricalAuditSession(input: AuditSelectionInput): PresentationAuditSession {
  return createSession(input, true);
}

function createSession(input: AuditSelectionInput, historical: boolean): PresentationAuditSession {
  const selectionInput = validatePresentationAuditSelection(input);
  let state: AuditSessionState = 'idle';
  let disposed = false;
  let epoch = 0;
  let activeOperation: number | null = null;
  let pinned: {
    key: string;
    identityToken: string;
    runId: string;
    binding: PresentationRunSelection['binding'];
  } | null = null;
  let observedProtected = false;
  let currentSnapshot: AuditSnapshot | null = null;
  let currentPrepared: AuditPrepared | null = null;
  const snapshots = new WeakMap<AuditSnapshot, Captured>();
  const preparations = new WeakMap<AuditPrepared, PreparedData>();
  const urls = new Set<string>();

  function clearPrepared() {
    if (currentPrepared) preparations.delete(currentPrepared);
    currentPrepared = null;
  }
  function clearSnapshot() {
    clearPrepared();
    if (currentSnapshot) snapshots.delete(currentSnapshot);
    currentSnapshot = null;
  }
  function begin(next: AuditSessionState): number {
    if (disposed) throw new AuditFailure('disposed');
    if (activeOperation !== null) throw new AuditFailure('busy');
    const operation = ++epoch;
    activeOperation = operation;
    state = next;
    return operation;
  }
  function checkOperation(operation: number) {
    if (disposed) throw new AuditFailure('disposed');
    if (epoch !== operation || activeOperation !== operation) throw new AuditFailure('cancelled');
  }
  function checkSources(target: Storage, tokens: Map<string, string | null>, operation: number) {
    checkOperation(operation);
    if (targetStorage() !== target) throw new AuditFailure('source-changed');
    for (const [key, raw] of tokens) {
      let current: string | null;
      try {
        current = target.getItem(key);
      } catch {
        throw new AuditFailure('source-unavailable');
      }
      if (current !== raw)
        throw new AuditFailure(key === pinned?.key ? 'selection-changed' : 'source-changed');
      checkOperation(operation);
    }
  }
  function checkCaptured(captured: Captured, operation: number) {
    checkSources(captured.target, captured.tokens, operation);
    const inspection = inspectProtectedTransferPolicy(captured.selection.scenarioId);
    checkOperation(operation);
    if (!inspection.ok) throw new AuditFailure('provenance-check-failed');
    observedProtected ||= inspection.protectedSource;
    if (inspection.protectedSource !== captured.protectedSource)
      throw new AuditFailure('source-changed');
    checkSources(captured.target, captured.tokens, operation);
  }
  function finish(operation: number, next: AuditSessionState) {
    if (!disposed && activeOperation === operation && epoch === operation) {
      activeOperation = null;
      state = next;
    }
  }
  function caught(
    error: unknown,
    operation: number | null,
    fallback: AuditError
  ): AuditResult<never> {
    const reason = disposed ? 'disposed' : error instanceof AuditFailure ? error.reason : fallback;
    if (operation !== null && epoch === operation && activeOperation === operation) {
      if (
        reason === 'source-changed' ||
        reason === 'selection-changed' ||
        reason === 'provenance-check-failed'
      ) {
        clearSnapshot();
        finish(operation, 'stale');
      } else
        finish(operation, currentPrepared ? 'prepared' : currentSnapshot ? 'reviewing' : 'idle');
    }
    return failure(reason);
  }
  function snapshotData(handle: AuditSnapshot): Captured {
    if (disposed) throw new AuditFailure('disposed');
    if (!handle || handle !== currentSnapshot || !snapshots.has(handle))
      throw new AuditFailure('invalid-handle');
    return snapshots.get(handle)!;
  }

  const session: PresentationAuditSession = {
    getState: () => state,
    async capture() {
      let operation: number | null = null;
      try {
        operation = begin('capturing');
        clearSnapshot();
        if (!selectionInput.ok) throw new AuditFailure('invalid-selection');
        const target = targetStorage();
        const inputValue = selectionInput.value;
        const { scenarioId, expectedRunId } = inputValue;
        const tokens = new Map<string, string | null>();
        let selection: Captured['selection'];
        let key: string,
          raw: string,
          selectedAt: string | null = null;
        let identityToken: string;
        let reference: CapturedRecord;
        if (historical) {
          if (!expectedRunId) throw new AuditFailure('invalid-selection');
          key = presentationRunIndexStorageKey(scenarioId);
          const indexRaw = target.getItem(key);
          const index = indexRaw && inspectSerializedPresentationRunIndex(indexRaw);
          if (
            !indexRaw ||
            !index ||
            index.status !== 'ok' ||
            index.index.scenarioId !== scenarioId ||
            !index.index.runIds.includes(expectedRunId)
          )
            throw new AuditFailure('selection-unidentifiable');
          raw = indexRaw;
          const eventKey = presentationRunStorageKey(scenarioId, expectedRunId);
          const eventRaw = target.getItem(eventKey);
          if (eventRaw && sourceUtf8ByteLength(eventRaw) > LIMITS.events)
            throw new AuditFailure('oversized');
          const events = eventRaw && inspectSerializedPresentationRun(eventRaw);
          if (
            !events ||
            events.status !== 'ok' ||
            events.log.binding.scenarioId !== scenarioId ||
            events.log.run.id !== expectedRunId
          )
            throw new AuditFailure('selection-unidentifiable');
          // All index bytes guard THIS operation. Across recaptures, pin A, not unrelated index members.
          identityToken = eventRaw!;
          tokens.set(eventKey, eventRaw);
          selection = { scenarioId, runId: expectedRunId, binding: events.log.binding };
          // Do not substitute today's pointer or disclose the index of OTHER runs.
          reference = omitted('selection', 'missing', null);
        } else {
          const selected = readPresentationRunSelection(scenarioId, target);
          if (selected.status !== 'ok')
            throw new AuditFailure(
              selected.status === 'none'
                ? 'no-current-run'
                : selected.status === 'unavailable'
                  ? 'source-unavailable'
                  : 'selection-unidentifiable'
            );
          selection = selected.selection;
          if (expectedRunId !== undefined && expectedRunId !== selection.runId)
            throw new AuditFailure('selection-changed');
          key = presentationCurrentRunStorageKey(scenarioId);
          raw = selected.selection.pointerToken;
          identityToken = raw;
          selectedAt = JSON.parse(raw).selectedAt;
          reference = {
            kind: 'selection',
            raw,
            value: null,
            coverage: {
              artifact: 'selection',
              observedUtf8Bytes: encoder.encode(raw).byteLength,
              inclusion: 'validated-raw',
              issue: null,
            },
          };
        }
        checkOperation(operation);
        if (
          pinned &&
          (pinned.key !== key ||
            pinned.identityToken !== identityToken ||
            pinned.runId !== selection.runId ||
            !samePresentationRunBinding(pinned.binding, selection.binding))
        )
          throw new AuditFailure('selection-changed');
        pinned ??= { key, identityToken, runId: selection.runId, binding: selection.binding };
        tokens.set(key, raw);
        const op = operation;
        const guard = () => checkSources(target, tokens, op);
        let block: AuditError | null = null;
        const setBlock = (reason: AuditError) => {
          block ??= reason;
        };
        const records: CapturedRecord[] = [reference];
        const keys: ReadonlyArray<readonly [AuditArtifact, string]> = [
          ['events', presentationRunStorageKey(selection.scenarioId, selection.runId)],
          ['play', facilitatedPlayStorageKey(selection.scenarioId, selection.runId)],
          ['mode', presentationModeStateStorageKey(selection.scenarioId, selection.runId)],
          ['timer', presentationTimerStorageKey(selection.scenarioId, selection.runId)],
          ['lineage', facilitationAiLineageStorageKey(selection.scenarioId, selection.runId)],
          ['scenario', savedScenarioStorageKey(selection.scenarioId)!],
        ];
        for (const [kind, key] of keys) {
          let raw: string | null;
          try {
            raw = target.getItem(key);
          } catch {
            records.push(omitted(kind, 'unavailable', null));
            setBlock('source-unverifiable');
            continue;
          }
          checkOperation(op);
          if (tokens.has(key) && tokens.get(key) !== raw) throw new AuditFailure('source-changed');
          if (raw === null) {
            tokens.set(key, null);
            records.push(omitted(kind, 'missing', null));
            continue;
          }
          const bytes = sourceUtf8ByteLength(raw);
          if (bytes > LIMITS[kind]) {
            records.push(omitted(kind, 'oversized', bytes));
            setBlock('oversized');
            continue;
          }
          tokens.set(key, raw);
          if (kind === 'scenario') {
            records.push({
              kind,
              raw,
              value: null,
              coverage: {
                artifact: kind,
                observedUtf8Bytes: bytes,
                inclusion: 'omitted',
                issue: 'invalid-content',
              },
            });
          } else {
            const inspected = inspectAuditRecord(
              kind as Exclude<AuditArtifact, 'selection' | 'scenario'>,
              raw,
              bytes,
              selection.binding,
              selection.runId
            );
            records.push({ kind, raw, value: inspected.value, coverage: inspected.coverage });
          }
        }
        const lineageRecord = records.find((r) => r.kind === 'lineage')!;
        if (lineageRecord.coverage.inclusion === 'validated-raw') {
          const checked = readFacilitationAiLineage(
            selection.scenarioId,
            selection.runId,
            selection.binding,
            target
          );
          if (checked.status !== 'ok' || checked.raw !== lineageRecord.raw)
            throw new AuditFailure('source-changed');
        }
        const provenanceKey = `cynario_scenario_provenance_${selection.scenarioId}`;
        let sourceHandling: AuditCapture['sourceHandling'] = 'unverified';
        let protectedSource = observedProtected;
        try {
          const raw = target.getItem(provenanceKey);
          if (raw !== null && sourceUtf8ByteLength(raw) > 16 * 1024)
            setBlock('provenance-check-failed');
          else {
            tokens.set(provenanceKey, raw);
            const inspection = inspectProtectedTransferPolicy(selection.scenarioId);
            if (!inspection.ok) setBlock('provenance-check-failed');
            else {
              observedProtected ||= inspection.protectedSource;
              protectedSource = inspection.protectedSource;
              sourceHandling = observedProtected ? 'protected' : 'ordinary';
            }
          }
        } catch {
          setBlock('provenance-check-failed');
        }
        guard();
        const scenarioRecord = records.find((r) => r.kind === 'scenario')!;
        let scenario: Scenario | null = null;
        let scenarioStatus: AuditView['scenario']['status'] =
          scenarioRecord.coverage.issue === 'missing'
            ? 'missing'
            : scenarioRecord.coverage.issue === 'unavailable' ||
                scenarioRecord.coverage.issue === 'oversized'
              ? 'unavailable'
              : 'invalid';
        if (scenarioRecord.raw !== null) {
          const rawObject = nativeJsonObject(scenarioRecord.raw);
          if (rawObject?.id !== selection.scenarioId) {
            scenarioRecord.coverage = {
              ...scenarioRecord.coverage,
              inclusion: 'omitted',
              issue: rawObject ? 'binding-mismatch' : 'unparseable',
            };
          } else {
            let normalized: Scenario | null = null;
            try {
              normalized = prepareScenarioForEmission(rawObject as unknown as Scenario);
            } catch {
              /* Invalid source remains opaque and omitted. */
            }
            if (normalized) {
              const binding = await presentationRunBinding(normalized);
              guard();
              if (!samePresentationRunBinding(binding, selection.binding)) {
                scenarioStatus = 'mismatched';
                scenarioRecord.coverage = {
                  ...scenarioRecord.coverage,
                  inclusion: 'omitted',
                  issue: 'scenario-mismatch',
                };
              } else {
                scenario = normalized;
                scenarioStatus = 'matching';
                scenarioRecord.coverage = {
                  ...scenarioRecord.coverage,
                  inclusion: 'validated-raw',
                  issue: null,
                };
              }
            }
          }
        }
        const getValue = <T>(kind: AuditArtifact): T | null =>
          records.find((r) => r.kind === kind)!.value as T | null;
        const view = await projectAuditEvidence({
          scenarioId: selection.scenarioId,
          runId: selection.runId,
          selectedAt,
          capturedAt: new Date().toISOString(),
          binding: selection.binding,
          scenario,
          scenarioStatus,
          coverage: records.map((r) => r.coverage),
          events: getValue<PresentationEventLog>('events'),
          play: getValue<FacilitatedPlayV1>('play'),
          mode: getValue<PresentationModeStateV1>('mode'),
          lineage: getValue<FacilitationAiLineageV1>('lineage'),
          exportBlockReason: block,
          guard,
        });
        guard();
        const handle = Object.freeze(Object.create(null)) as AuditSnapshot;
        snapshots.set(handle, {
          target,
          selection,
          tokens,
          records,
          protectedSource,
          view,
          scenario,
        });
        currentSnapshot = handle;
        finish(op, 'reviewing');
        return success(
          freezeAuditValue({
            snapshot: handle,
            view,
            sourceHandling,
          })
        );
      } catch (error) {
        return caught(error, operation, 'preparation-failed');
      }
    },
    occurrence(handle, occurrenceId) {
      try {
        const data = snapshotData(handle);
        const occurrence = data.view.occurrences.find((o) => o.occurrenceId === occurrenceId);
        return occurrence ? success(occurrence) : failure('occurrence-not-found');
      } catch (error) {
        return caught(error, null, 'invalid-handle');
      }
    },
    async prepare(handle) {
      let operation: number | null = null;
      try {
        operation = begin('preparing');
        clearPrepared();
        const data = snapshotData(handle);
        if (data.view.exportBlockReason) throw new AuditFailure(data.view.exportBlockReason);
        const op = operation;
        const guard = () => {
          checkCaptured(data, op);
          if (currentSnapshot !== handle) throw new AuditFailure('invalid-handle');
        };
        guard();
        const artifacts = [];
        for (const record of data.records) {
          const included = record.coverage.inclusion !== 'omitted';
          // An omitted artifact has no attributable exported bytes to fingerprint.
          const sourceDigest =
            included && record.raw !== null ? await digest(record.raw, guard) : null;
          guard();
          artifacts.push({
            artifact: record.kind,
            coverage: record.coverage,
            sourceDigest,
            ...(included ? { representation: 'original-stored-string', raw: record.raw } : {}),
          });
        }
        const bundle = {
          format: PRESENTATION_AUDIT_FORMAT,
          v: 1,
          capturedAt: data.view.capturedAt,
          selection: {
            scenarioId: data.selection.scenarioId,
            runId: data.selection.runId,
            binding: data.selection.binding,
          },
          provenance: {
            sourceHandling:
              data.protectedSource || observedProtected ? 'protected-source' : 'ordinary',
            scenarioMatch: data.view.scenario.status,
            authoredInterpretation: 'in-memory-normalization-not-historical-rendering',
            digestMeaning: 'capture-time-utf8-identity-not-historical-authenticity',
          },
          coverage: data.view.coverage,
          interpretation: data.view,
          artifacts,
        };
        let bytes: number;
        try {
          bytes = auditJsonByteLength(bundle);
        } catch {
          throw new AuditFailure('oversized');
        }
        guard();
        const json = JSON.stringify(bundle);
        if (encoder.encode(json).byteLength !== bytes || bytes > PRESENTATION_AUDIT_MAX_BYTES)
          throw new AuditFailure('oversized');
        const bundleDigest = await digest(json, guard);
        guard();
        const included = (kind: AuditArtifact) =>
          data.records.find((r) => r.kind === kind)!.coverage.inclusion !== 'omitted';
        const disclosure = freezeAuditValue({
          format: PRESENTATION_AUDIT_FORMAT,
          scenarioId: data.selection.scenarioId,
          runId: data.selection.runId,
          capturedAt: data.view.capturedAt,
          filename: presentationAuditBundleFilename(data.view),
          serializedUtf8Bytes: bytes,
          bundleDigest,
          coverage: data.view.coverage,
          warnings: data.view.warnings,
          includesSavedAnswersAndValues: included('play'),
          includesMatchingScenario: included('scenario'),
          includesNotesAndUnshownBranches: included('scenario'),
          destination: 'local-download' as const,
        });
        const prepared = Object.freeze(Object.create(null)) as AuditPrepared;
        preparations.set(prepared, { snapshot: handle, captured: data, json, disclosure });
        currentPrepared = prepared;
        finish(op, 'prepared');
        return success(freezeAuditValue({ prepared, disclosure }));
      } catch (error) {
        return caught(error, operation, 'preparation-failed');
      }
    },
    async download(handle, consent) {
      let operation: number | null = null;
      let url: string | null = null;
      let anchor: HTMLAnchorElement | null = null;
      try {
        operation = begin('authorizing');
        if (!handle || handle !== currentPrepared || !preparations.has(handle))
          throw new AuditFailure('invalid-handle');
        const data = preparations.get(handle)!;
        clearPrepared();
        snapshotData(data.snapshot);
        const op = operation;
        const guard = () => {
          checkCaptured(data.captured, op);
          if (currentSnapshot !== data.snapshot) throw new AuditFailure('invalid-handle');
        };
        guard();
        let approved: unknown;
        try {
          approved = await consent.confirmScope(data.disclosure);
        } catch {
          throw new AuditFailure('confirmation-failed');
        }
        guard();
        if (approved !== true) throw new AuditFailure('consent-declined');
        const policy = await applyProtectedTransferPolicy({
          scenarioId: data.captured.selection.scenarioId,
          purpose: 'presentation-audit',
          requireProtectedDisclosure: observedProtected || data.captured.protectedSource,
          confirm: consent.confirmProtected
            ? async (disclosure) => {
                guard();
                const result = await consent.confirmProtected!(disclosure);
                guard();
                return result === true;
              }
            : undefined,
        });
        guard();
        if (!policy.ok)
          throw new AuditFailure(
            policy.reason === 'cancelled' ? 'consent-declined' : policy.reason
          );
        state = 'downloading';
        const blob = new Blob([data.json], { type: 'application/json' });
        url = URL.createObjectURL(blob);
        urls.add(url);
        anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = data.disclosure.filename;
        document.body.appendChild(anchor);
        guard();
        anchor.click();
        finish(op, 'reviewing');
        return success({ status: 'download-initiated' as const });
      } catch (error) {
        return caught(error, operation, 'download-failed');
      } finally {
        try {
          anchor?.remove();
        } catch {
          /* No retained DOM authority. */
        }
        if (url !== null) {
          try {
            URL.revokeObjectURL(url);
          } catch {
            /* Best-effort resource release. */
          }
          urls.delete(url);
        }
      }
    },
    async report(handle, request) {
      let operation: number | null = null;
      let url: string | null = null;
      let anchor: HTMLAnchorElement | null = null;
      try {
        operation = begin('reporting');
        if (!handle || handle !== currentPrepared || !preparations.has(handle))
          throw new AuditFailure('invalid-handle');
        const data = preparations.get(handle)!;
        snapshotData(data.snapshot);
        const audience = request?.audience;
        const format = request?.format;
        if (
          (audience !== 'observer-safe' && audience !== 'full-facilitator') ||
          (format !== 'printable' &&
            format !== 'markdown' &&
            format !== 'run-json' &&
            format !== 'run-csv')
        )
          throw new AuditFailure('invalid-handle');
        const op = operation;
        const guard = () => {
          checkCaptured(data.captured, op);
          if (currentSnapshot !== data.snapshot || currentPrepared !== handle)
            throw new AuditFailure('invalid-handle');
        };
        guard();
        if (audience === 'full-facilitator') {
          if (!request.confirmScope) throw new AuditFailure('confirmation-failed');
          let approved: unknown;
          try {
            approved = await request.confirmScope(
              freezeAuditValue({ audience, format, disclosure: data.disclosure })
            );
          } catch {
            throw new AuditFailure('confirmation-failed');
          }
          guard();
          if (approved !== true) throw new AuditFailure('consent-declined');
        }
        const policy = await applyProtectedTransferPolicy({
          scenarioId: data.captured.selection.scenarioId,
          purpose:
            audience === 'full-facilitator'
              ? 'presentation-audit-report'
              : 'presentation-audit-observer-report',
          requireProtectedDisclosure: observedProtected || data.captured.protectedSource,
          confirm: request.confirmProtected
            ? async (disclosure) => {
                guard();
                const result = await request.confirmProtected!(disclosure);
                guard();
                return result === true;
              }
            : undefined,
        });
        guard();
        if (!policy.ok)
          throw new AuditFailure(
            policy.reason === 'cancelled' ? 'consent-declined' : policy.reason
          );
        const value = <T>(kind: AuditArtifact): T | null => {
          const record = data.captured.records.find((r) => r.kind === kind);
          return record && record.coverage.inclusion === 'validated-raw'
            ? (record.value as T | null)
            : null;
        };
        const report = await buildPresentationAuditReport({
          audience,
          view: data.captured.view,
          disclosure: data.disclosure,
          scenario: data.captured.scenario,
          events: value<PresentationEventLog>('events'),
          // A structurally valid envelope is not necessarily a valid saved route.
          play:
            data.captured.view.checkpoint.status === 'validated'
              ? value<FacilitatedPlayV1>('play')
              : null,
          timer: value<PresentationTimerV1>('timer'),
        });
        guard();
        if (format === 'printable') {
          finish(op, 'prepared');
          return success(freezeAuditValue({ status: 'printable' as const, report }));
        }
        let body: string;
        let filename: string;
        let type: string;
        if (format === 'markdown') {
          body = renderPresentationAuditReportMarkdown(report);
          filename = presentationAuditReportFilename(report);
          type = 'text/markdown;charset=utf-8';
        } else {
          const { data } = runReportFromAudit({
            report,
            details: request.details ? normalizeRunDetails(request.details) : undefined,
            exportedAt: new Date().toISOString(),
          });
          const json = format === 'run-json';
          body = json ? runExportJson(data) : runExportCsv(data);
          filename = runExportFilename(data, json ? 'json' : 'csv');
          type = json ? 'application/json' : 'text/csv;charset=utf-8';
        }
        state = 'downloading';
        const blob = new Blob([body], { type });
        url = URL.createObjectURL(blob);
        urls.add(url);
        anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        document.body.appendChild(anchor);
        guard();
        anchor.click();
        finish(op, 'prepared');
        return success(freezeAuditValue({ status: 'download-initiated' as const, filename }));
      } catch (error) {
        return caught(error, operation, 'download-failed');
      } finally {
        try {
          anchor?.remove();
        } catch {
          /* No retained DOM authority. */
        }
        if (url !== null) {
          try {
            URL.revokeObjectURL(url);
          } catch {
            /* Best-effort resource release. */
          }
          urls.delete(url);
        }
      }
    },
    cancel() {
      if (disposed) return;
      epoch += 1;
      activeOperation = null;
      clearPrepared();
      state = currentSnapshot ? 'reviewing' : 'idle';
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      epoch += 1;
      activeOperation = null;
      clearSnapshot();
      pinned = null;
      for (const url of urls) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          /* Best-effort resource release. */
        }
      }
      urls.clear();
      state = 'disposed';
    },
  };
  return Object.freeze(session);
}

/**
 * Descriptive name of the raw evidence bundle, labelled `raw-evidence` so it is never mistaken for
 * the redacted report, run data or spreadsheet. Only facts the bundle's own interpretation carries:
 * the Scenario title when the saved Scenario matched, and the first recorded activity date. No
 * audience (the bundle is unredacted) and no author version (not part of the interpretation).
 */
export function presentationAuditBundleFilename(view: AuditView): string {
  return `${runExportStem({
    title: view.scenario.status === 'matching' ? view.scenario.title : null,
    startedAt: view.occurrences[0]?.firstRecordedAt ?? null,
    kind: 'presented',
    label: 'raw-evidence',
    runId: view.runId,
  })}.json`;
}
