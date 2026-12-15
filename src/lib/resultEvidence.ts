import type { Identity } from './identity';
import { signBytesWithIdentity, verifyBytes } from './identity';
import { canonicalJson, CYNARIO_CANONICAL_JSON } from './canonicalJson';
import { scenarioContentFingerprint } from './learning/contentFingerprint';
import { sha256Hex } from './marketplace';
import { coerceCapturedText } from './runtime/captureSink';
import { exportDate, exportSlug } from './runExport/exportName';
import { PLAY_LOG_VERSION, type PlayLog } from './runtime/playLog';
import { deriveRuntimeResultSummary, isPlayTerminal } from './runtime/resultSummary';
import type { OutcomeData, Scenario } from '@/types/scenario';
import { getNodeOutputs, getStartNode } from '@/types/scenario';

export const RESULT_EVIDENCE_FORMAT = 'cynario-result/1' as const;
export const RESULT_EVIDENCE_EXTENSION = '.cynario-result';
export const MAX_RESULT_TEXT_LENGTH = 2_000_000;
export const MAX_RESULT_TRACE_STEPS = 20_000;
export const MAX_PARTICIPANT_LABEL_LENGTH = 120;

const HASH_RE = /^sha256-[0-9a-f]{64}$/;
const PUBLIC_KEY_RE = /^[0-9a-f]{64}$/;
const SIGNATURE_RE = /^[0-9a-f]{128}$/;
const textEncoder = new TextEncoder();
const SIGNATURE_DOMAIN = textEncoder.encode('cynario\0result-evidence-signature\0v1\0');

export interface ResultTraceStep {
  nodeId: string;
  choice?: string;
}

export interface ResultOutcomeRule {
  id: string;
  ending: string;
  scoreBand?: string;
  feedback?: string;
}

export interface ResultScenarioRef {
  title: string;
  version: string;
  contentFingerprint: string;
}

export interface ResultEvidenceBody {
  resultId: string;
  scenarioRef: ResultScenarioRef;
  run: {
    logVersion: number;
    startedAt: string;
    completedAt: string;
    startNodeId: string;
    terminalNodeId: string;
    trace: ResultTraceStep[];
    completion: 'complete';
    outcomeRule: ResultOutcomeRule | null;
    terminalOutcome: OutcomeData | null;
    finalScore: number | null;
  };
  participantClaim?: {
    label: string;
    basis: 'self-asserted';
  };
  privacy: {
    capturedInput: 'excluded';
    scenarioContent: 'excluded';
  };
}

export interface PortableResultEvidence {
  format: typeof RESULT_EVIDENCE_FORMAT;
  body: ResultEvidenceBody;
  integrity: {
    canonicalization: typeof CYNARIO_CANONICAL_JSON;
    bodySha256: string;
    signature: {
      algorithm: 'Ed25519';
      publicKey: string;
      value: string;
    };
  };
}

export type ResultInspection =
  | { ok: true; result: PortableResultEvidence }
  | {
      ok: false;
      stage: 'size' | 'shape' | 'format' | 'hash' | 'signature';
      reason: string;
    };

export type ScenarioMatch =
  | { status: 'matched'; scenario: Scenario; route: RouteInspection }
  | { status: 'unavailable' };

export type RouteInspection = { ok: true } | { ok: false; reason: string };

export interface FacilitatorResultRow {
  result: PortableResultEvidence;
  scenarioStatus: 'matched' | 'unavailable';
  routeStatus: 'valid' | 'unavailable' | 'invalid';
  reviewed: boolean;
}

export interface FacilitatorOutcomeCount {
  outcome: string;
  count: number;
}

export interface FacilitatorResultAggregate {
  acceptedCount: number;
  scoredCount: number;
  averageScore: number | null;
  outcomeCounts: FacilitatorOutcomeCount[];
  reviewedCount: number;
  attentionCount: number;
}

export interface FacilitatorResultGroup<T extends FacilitatorResultRow = FacilitatorResultRow> {
  fingerprint: string;
  title: string;
  rows: T[];
  aggregate: FacilitatorResultAggregate;
}

type ResultBodyWithoutId = Omit<ResultEvidenceBody, 'resultId'>;

function concatBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  const out = new Uint8Array(left.byteLength + right.byteLength);
  out.set(left, 0);
  out.set(right, left.byteLength);
  return out;
}

function signatureBytes(body: ResultEvidenceBody): Uint8Array {
  return concatBytes(SIGNATURE_DOMAIN, textEncoder.encode(canonicalJson(body)));
}

async function requiredSha256(text: string): Promise<string> {
  const hash = await sha256Hex(text);
  if (!hash) throw new Error('SHA-256 is unavailable in this browser.');
  return hash;
}

function bodyWithoutId(body: ResultEvidenceBody): ResultBodyWithoutId {
  const { resultId: _resultId, ...rest } = body;
  return rest;
}

export function normalizeParticipantLabel(raw: string | undefined): string | undefined {
  const normalized = coerceCapturedText(raw ?? '')
    .slice(0, MAX_PARTICIPANT_LABEL_LENGTH)
    .trim();
  return normalized || undefined;
}

/** Stable through ordinary Import's root-id and timestamp rewrites. */
export async function portableScenarioFingerprint(scenario: Scenario): Promise<string> {
  return scenarioContentFingerprint(scenario);
}

function projectOutcomeRule(
  rule: ReturnType<typeof deriveRuntimeResultSummary>['matchedOutcome']
): ResultOutcomeRule | null {
  if (!rule) return null;
  return {
    id: requireSafeId(rule.id, 'outcome rule id', 256),
    ending: requireSafeText(rule.ending, 'outcome ending', 2_000),
    ...(rule.scoreBand === undefined
      ? {}
      : { scoreBand: requireSafeText(rule.scoreBand, 'score band', 2_000) }),
    ...(rule.feedback === undefined
      ? {}
      : { feedback: requireSafeText(rule.feedback, 'outcome feedback', 8_000) }),
  };
}

function projectTerminalOutcome(outcome: OutcomeData | null): OutcomeData | null {
  if (!outcome) return null;
  if (outcome.score !== undefined && !Number.isFinite(outcome.score)) {
    throw new Error('The terminal outcome score is not finite.');
  }
  return {
    type: outcome.type,
    ...(outcome.score === undefined ? {} : { score: outcome.score }),
    ...(outcome.feedback === undefined
      ? {}
      : { feedback: requireSafeText(outcome.feedback, 'terminal outcome feedback', 8_000) }),
  };
}

export async function buildPortableResult(
  scenario: Scenario,
  log: PlayLog,
  identity: Identity,
  participantLabel?: string
): Promise<PortableResultEvidence> {
  if (log.v !== PLAY_LOG_VERSION) throw new Error('This playthrough version is not supported.');
  if (log.scenarioId !== scenario.id)
    throw new Error('The playthrough belongs to another Scenario.');
  if (log.scenarioModified !== scenario.meta.modified) {
    throw new Error('The Scenario changed after this playthrough was recorded.');
  }
  if (log.steps.length === 0 || log.steps.length > MAX_RESULT_TRACE_STEPS) {
    throw new Error('The playthrough trace is empty or too large to export.');
  }
  requireIso(log.created, 'playthrough start');
  requireIso(log.modified, 'playthrough completion');
  if (Date.parse(log.modified) < Date.parse(log.created)) {
    throw new Error('The playthrough completion precedes its start.');
  }

  const summary = deriveRuntimeResultSummary(scenario, log);
  if (!summary.complete) throw new Error('Only completed playthroughs can become result evidence.');
  if (summary.finalScore !== null && !Number.isFinite(summary.finalScore)) {
    throw new Error('The final score is not a finite number.');
  }

  const trace = log.steps.map((step) => ({
    nodeId: requireSafeId(step.nodeId, 'trace node id', 256),
    ...(step.choice === undefined
      ? {}
      : { choice: requireSafeId(step.choice, 'trace choice id', 256) }),
  }));
  const route = validateRouteTrace(scenario, trace, summary.terminalNodeId);
  if (!route.ok) throw new Error(route.reason);
  if (log.startNodeId !== trace[0].nodeId) {
    throw new Error('The playthrough start does not match its first route step.');
  }

  const label = normalizeParticipantLabel(participantLabel);
  const withoutId: ResultBodyWithoutId = {
    scenarioRef: {
      title: requireSafeText(scenario.meta.title, 'Scenario title', 2_000),
      version: requireSafeText(scenario.version, 'Scenario version', 64),
      contentFingerprint: await portableScenarioFingerprint(scenario),
    },
    run: {
      logVersion: log.v,
      startedAt: log.created,
      completedAt: log.modified,
      startNodeId: requireSafeId(log.startNodeId, 'start node id', 256),
      terminalNodeId: requireSafeId(summary.terminalNodeId, 'terminal node id', 256),
      trace,
      completion: 'complete',
      outcomeRule: projectOutcomeRule(summary.matchedOutcome),
      terminalOutcome: projectTerminalOutcome(summary.terminalOutcome),
      finalScore: summary.finalScore,
    },
    ...(label ? { participantClaim: { label, basis: 'self-asserted' as const } } : {}),
    privacy: {
      capturedInput: 'excluded',
      scenarioContent: 'excluded',
    },
  };
  const resultId = `sha256-${await requiredSha256(canonicalJson(withoutId))}`;
  const body: ResultEvidenceBody = { resultId, ...withoutId };
  const bodySha256 = `sha256-${await requiredSha256(canonicalJson(body))}`;
  const signature = await signBytesWithIdentity(signatureBytes(body), identity);

  return {
    format: RESULT_EVIDENCE_FORMAT,
    body,
    integrity: {
      canonicalization: CYNARIO_CANONICAL_JSON,
      bodySha256,
      signature: {
        algorithm: 'Ed25519',
        publicKey: identity.publicKey,
        value: signature,
      },
    },
  };
}

export function serializePortableResult(result: PortableResultEvidence): string {
  return JSON.stringify(result, null, 2);
}

/**
 * Descriptive name of a signed result file, for example
 * `harbor-drill-2026-12-03-result-3f9a1c2b7d4e.cynario-result`: the Scenario title and completion
 * date the file carries, then 12 hex digits of its content-derived result id. Never the
 * participant's label. The file itself, and its signature, are unchanged by the name.
 */
export function portableResultFilename(result: PortableResultEvidence): string {
  const parts = [
    exportSlug(result.body.scenarioRef.title, 48) || 'scenario',
    exportDate(result.body.run.completedAt),
    'result',
    exportSlug(result.body.resultId.slice(7, 19), 12),
  ].filter(Boolean);
  return `${parts.join('-')}${RESULT_EVIDENCE_EXTENSION}`;
}

/**
 * Name of the facilitator's combined results spreadsheet: the Scenario title when every row is
 * from one Scenario title (it is a column in the file), then `session-results` and the export date.
 */
export function resultsCsvFilename(
  rows: readonly Pick<FacilitatorResultRow, 'result'>[],
  exportedAt: Date = new Date()
): string {
  const titles = new Set(rows.map((row) => row.result.body.scenarioRef.title));
  const fingerprints = new Set(rows.map((row) => row.result.body.scenarioRef.contentFingerprint));
  const title = titles.size === 1 && fingerprints.size === 1 ? exportSlug([...titles][0], 48) : '';
  return `${[title || 'cynario', 'session-results', exportDate(exportedAt.toISOString())]
    .filter(Boolean)
    .join('-')}.csv`;
}

export async function inspectPortableResult(text: string): Promise<ResultInspection> {
  if (text.length > MAX_RESULT_TEXT_LENGTH) {
    return { ok: false, stage: 'size', reason: 'This result file is too large to inspect safely.' };
  }

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, stage: 'shape', reason: 'This result file is not valid JSON.' };
  }

  try {
    const result = validatePortableResult(value);
    const expectedId = `sha256-${await requiredSha256(canonicalJson(bodyWithoutId(result.body)))}`;
    if (result.body.resultId !== expectedId) {
      return {
        ok: false,
        stage: 'hash',
        reason: 'The result ID does not match its evidence body.',
      };
    }
    const expectedHash = `sha256-${await requiredSha256(canonicalJson(result.body))}`;
    if (result.integrity.bodySha256 !== expectedHash) {
      return { ok: false, stage: 'hash', reason: 'The result body hash does not match.' };
    }
    const signatureValid = await verifyBytes(
      signatureBytes(result.body),
      result.integrity.signature.value,
      result.integrity.signature.publicKey
    );
    if (!signatureValid) {
      return { ok: false, stage: 'signature', reason: 'The device signature is invalid.' };
    }
    return { ok: true, result };
  } catch (error) {
    return {
      ok: false,
      stage: error instanceof UnsupportedResultFormatError ? 'format' : 'shape',
      reason: error instanceof Error ? error.message : 'This result file is malformed.',
    };
  }
}

export async function matchPortableResultScenario(
  result: PortableResultEvidence,
  scenarios: readonly Scenario[]
): Promise<ScenarioMatch> {
  for (const scenario of scenarios) {
    if (
      (await portableScenarioFingerprint(scenario)) !== result.body.scenarioRef.contentFingerprint
    ) {
      continue;
    }
    return {
      status: 'matched',
      scenario,
      route: validateRouteTrace(scenario, result.body.run.trace, result.body.run.terminalNodeId),
    };
  }
  return { status: 'unavailable' };
}

export function validateRouteTrace(
  scenario: Scenario,
  trace: readonly ResultTraceStep[],
  terminalNodeId: string
): RouteInspection {
  if (trace.length === 0 || trace.length > MAX_RESULT_TRACE_STEPS) {
    return { ok: false, reason: 'The route trace is empty or too large.' };
  }
  const entry = getStartNode(scenario)?.id;
  if (!entry || trace[0].nodeId !== entry) {
    return { ok: false, reason: 'The route does not start at this Scenario’s entry Scene.' };
  }

  for (let index = 0; index < trace.length; index += 1) {
    const step = trace[index];
    const node = scenario.nodes.find((candidate) => candidate.id === step.nodeId);
    if (!node)
      return { ok: false, reason: `The route names an unknown Scene at step ${index + 1}.` };

    const next = trace[index + 1];
    if (!next) {
      if (step.choice !== undefined) {
        return { ok: false, reason: 'The final route step must be open at the terminal Scene.' };
      }
      continue;
    }
    if (step.choice === undefined) {
      return { ok: false, reason: `The route is missing a choice at step ${index + 1}.` };
    }

    if (step.choice === 'continue') {
      const canReach = scenario.edges.some(
        (edge) =>
          edge.source === step.nodeId &&
          edge.sourceHandle === undefined &&
          edge.target === next.nodeId
      );
      if (!canReach) {
        return {
          ok: false,
          reason: `The Continue transition at step ${index + 1} is not connected.`,
        };
      }
      continue;
    }

    if (!getNodeOutputs(node).some((output) => output.id === step.choice)) {
      return { ok: false, reason: `The route names an unknown choice at step ${index + 1}.` };
    }
    const handleEdge = scenario.edges.find(
      (candidate) => candidate.source === step.nodeId && candidate.sourceHandle === step.choice
    );
    const canReach = handleEdge
      ? handleEdge.target === next.nodeId
      : scenario.edges.some(
          (edge) =>
            edge.source === step.nodeId &&
            edge.sourceHandle === undefined &&
            edge.target === next.nodeId
        );
    if (!canReach) {
      return {
        ok: false,
        reason: `The route transition at step ${index + 1} does not match this Scenario.`,
      };
    }
  }

  const finalNodeId = trace[trace.length - 1].nodeId;
  if (finalNodeId !== terminalNodeId) {
    return { ok: false, reason: 'The terminal summary does not match the final route step.' };
  }
  if (!isPlayTerminal(scenario, finalNodeId)) {
    return { ok: false, reason: 'The route does not end at a terminal Scene.' };
  }
  return { ok: true };
}

export function facilitatorOutcomeLabel(result: PortableResultEvidence): string | null {
  if (result.body.run.outcomeRule?.ending) return result.body.run.outcomeRule.ending;
  if (result.body.run.terminalOutcome?.type === 'success') return 'Success';
  if (result.body.run.terminalOutcome?.type === 'failure') return 'Failure';
  if (result.body.run.terminalOutcome?.type === 'neutral') return 'Neutral';
  return null;
}

export function summarizeFacilitatorResults(
  rows: readonly FacilitatorResultRow[]
): FacilitatorResultAggregate {
  const outcomes = new Map<string, number>();
  let scoredCount = 0;
  let averageScore: number | null = null;
  let reviewedCount = 0;
  let attentionCount = 0;

  for (const row of rows) {
    const score = row.result.body.run.finalScore;
    if (typeof score === 'number' && Number.isFinite(score)) {
      scoredCount += 1;
      if (averageScore === null) {
        averageScore = score;
      } else if (Math.sign(averageScore) === Math.sign(score)) {
        averageScore += (score - averageScore) / scoredCount;
      } else {
        averageScore = (averageScore * (scoredCount - 1)) / scoredCount + score / scoredCount;
      }
    }

    const outcome = facilitatorOutcomeLabel(row.result);
    if (outcome) outcomes.set(outcome, (outcomes.get(outcome) ?? 0) + 1);

    if (row.reviewed) reviewedCount += 1;
    if (row.scenarioStatus === 'unavailable' || row.routeStatus === 'invalid') {
      attentionCount += 1;
    }
  }

  return {
    acceptedCount: rows.length,
    scoredCount,
    averageScore: averageScore !== null && Number.isFinite(averageScore) ? averageScore : null,
    outcomeCounts: [...outcomes].map(([outcome, count]) => ({ outcome, count })),
    reviewedCount,
    attentionCount,
  };
}

export function groupFacilitatorResults<T extends FacilitatorResultRow>(
  rows: readonly T[]
): FacilitatorResultGroup<T>[] {
  const byFingerprint = new Map<string, Omit<FacilitatorResultGroup<T>, 'aggregate'>>();

  for (const row of rows) {
    const fingerprint = row.result.body.scenarioRef.contentFingerprint;
    let group = byFingerprint.get(fingerprint);
    if (!group) {
      group = {
        fingerprint,
        title: row.result.body.scenarioRef.title,
        rows: [],
      };
      byFingerprint.set(fingerprint, group);
    }
    group.rows.push(row);
  }

  return [...byFingerprint.values()].map((group) => ({
    ...group,
    aggregate: summarizeFacilitatorResults(group.rows),
  }));
}

export function resultsCsv(rows: readonly FacilitatorResultRow[]): string {
  const header = [
    'result_id',
    'scenario_fingerprint',
    'scenario_title',
    'participant_claim',
    'participant_basis',
    'completed_at',
    'outcome',
    'score_band',
    'score',
    'device_signature',
    'scenario_match',
    'route_status',
    'facilitator_reviewed',
  ];
  const data = rows.map((row) => {
    const result = row.result;
    return [
      result.body.resultId,
      result.body.scenarioRef.contentFingerprint,
      result.body.scenarioRef.title,
      result.body.participantClaim?.label ?? '',
      result.body.participantClaim?.basis ?? 'anonymous',
      result.body.run.completedAt,
      result.body.run.outcomeRule?.ending ?? result.body.run.terminalOutcome?.type ?? '',
      result.body.run.outcomeRule?.scoreBand ?? '',
      result.body.run.finalScore ?? '',
      'valid-device-signature',
      row.scenarioStatus,
      row.routeStatus,
      row.reviewed ? 'yes' : 'no',
    ];
  });
  return [header, ...data].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

function csvCell(value: unknown): string {
  let text = String(value ?? '');
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function validatePortableResult(value: unknown): PortableResultEvidence {
  const root = exactRecord(value, 'result', ['format', 'body', 'integrity']);
  if (root.format !== RESULT_EVIDENCE_FORMAT) throw new UnsupportedResultFormatError();
  const bodyRecord = exactRecord(
    root.body,
    'body',
    ['resultId', 'scenarioRef', 'run', 'participantClaim', 'privacy'],
    ['participantClaim']
  );
  const scenarioRef = exactRecord(bodyRecord.scenarioRef, 'scenarioRef', [
    'title',
    'version',
    'contentFingerprint',
  ]);
  const run = exactRecord(bodyRecord.run, 'run', [
    'logVersion',
    'startedAt',
    'completedAt',
    'startNodeId',
    'terminalNodeId',
    'trace',
    'completion',
    'outcomeRule',
    'terminalOutcome',
    'finalScore',
  ]);
  const privacy = exactRecord(bodyRecord.privacy, 'privacy', ['capturedInput', 'scenarioContent']);
  const integrity = exactRecord(root.integrity, 'integrity', [
    'canonicalization',
    'bodySha256',
    'signature',
  ]);
  const signature = exactRecord(integrity.signature, 'signature', [
    'algorithm',
    'publicKey',
    'value',
  ]);

  if (!HASH_RE.test(requireString(bodyRecord.resultId, 'result ID', 80))) {
    throw new Error('The result ID is invalid.');
  }
  if (!HASH_RE.test(requireString(scenarioRef.contentFingerprint, 'Scenario fingerprint', 80))) {
    throw new Error('The Scenario fingerprint is invalid.');
  }
  if (run.logVersion !== PLAY_LOG_VERSION)
    throw new Error('The playthrough version is unsupported.');
  if (run.completion !== 'complete')
    throw new Error('Only completed result evidence is supported.');
  if (privacy.capturedInput !== 'excluded' || privacy.scenarioContent !== 'excluded') {
    throw new Error('The result privacy declaration is invalid.');
  }
  if (integrity.canonicalization !== CYNARIO_CANONICAL_JSON) {
    throw new Error('The result canonicalization is unsupported.');
  }
  if (!HASH_RE.test(requireString(integrity.bodySha256, 'body hash', 80))) {
    throw new Error('The result body hash is invalid.');
  }
  if (signature.algorithm !== 'Ed25519')
    throw new Error('The result signature algorithm is invalid.');
  const publicKey = requireString(signature.publicKey, 'public key', 64);
  const signatureValue = requireString(signature.value, 'signature', 128);
  if (!PUBLIC_KEY_RE.test(publicKey) || !SIGNATURE_RE.test(signatureValue)) {
    throw new Error('The result signature encoding is invalid.');
  }

  if (
    !Array.isArray(run.trace) ||
    run.trace.length === 0 ||
    run.trace.length > MAX_RESULT_TRACE_STEPS
  ) {
    throw new Error('The result route trace is empty or too large.');
  }
  const trace = run.trace.map((raw, index) => {
    const step = exactRecord(raw, `trace step ${index + 1}`, ['nodeId', 'choice'], ['choice']);
    return {
      nodeId: requireSafeId(step.nodeId, `trace step ${index + 1} node`, 256),
      ...(step.choice === undefined
        ? {}
        : { choice: requireSafeId(step.choice, `trace step ${index + 1} choice`, 256) }),
    };
  });

  const finalScore = run.finalScore;
  if (finalScore !== null && (typeof finalScore !== 'number' || !Number.isFinite(finalScore))) {
    throw new Error('The final score is invalid.');
  }

  if (run.startNodeId !== trace[0].nodeId) {
    throw new Error('The run start does not match the first route step.');
  }
  if (run.terminalNodeId !== trace[trace.length - 1].nodeId) {
    throw new Error('The run terminal does not match the final route step.');
  }
  const startedAt = requireIso(run.startedAt, 'playthrough start');
  const completedAt = requireIso(run.completedAt, 'playthrough completion');
  if (Date.parse(completedAt) < Date.parse(startedAt)) {
    throw new Error('The playthrough completion precedes its start.');
  }

  const body: ResultEvidenceBody = {
    resultId: bodyRecord.resultId as string,
    scenarioRef: {
      title: requireSafeText(scenarioRef.title, 'Scenario title', 2_000),
      version: requireSafeText(scenarioRef.version, 'Scenario version', 64),
      contentFingerprint: scenarioRef.contentFingerprint as string,
    },
    run: {
      logVersion: PLAY_LOG_VERSION,
      startedAt,
      completedAt,
      startNodeId: requireSafeId(run.startNodeId, 'start node id', 256),
      terminalNodeId: requireSafeId(run.terminalNodeId, 'terminal node id', 256),
      trace,
      completion: 'complete',
      outcomeRule: validateOutcomeRule(run.outcomeRule),
      terminalOutcome: validateTerminalOutcome(run.terminalOutcome),
      finalScore: finalScore as number | null,
    },
    ...(bodyRecord.participantClaim === undefined
      ? {}
      : { participantClaim: validateParticipantClaim(bodyRecord.participantClaim) }),
    privacy: {
      capturedInput: 'excluded',
      scenarioContent: 'excluded',
    },
  };

  return {
    format: RESULT_EVIDENCE_FORMAT,
    body,
    integrity: {
      canonicalization: CYNARIO_CANONICAL_JSON,
      bodySha256: integrity.bodySha256 as string,
      signature: {
        algorithm: 'Ed25519',
        publicKey,
        value: signatureValue,
      },
    },
  };
}

function validateOutcomeRule(value: unknown): ResultOutcomeRule | null {
  if (value === null) return null;
  const rule = exactRecord(
    value,
    'outcome rule',
    ['id', 'ending', 'scoreBand', 'feedback'],
    ['scoreBand', 'feedback']
  );
  return {
    id: requireSafeId(rule.id, 'outcome rule id', 256),
    ending: requireSafeText(rule.ending, 'outcome ending', 2_000),
    ...(rule.scoreBand === undefined
      ? {}
      : { scoreBand: requireSafeText(rule.scoreBand, 'score band', 2_000) }),
    ...(rule.feedback === undefined
      ? {}
      : { feedback: requireSafeText(rule.feedback, 'outcome feedback', 8_000) }),
  };
}

function validateTerminalOutcome(value: unknown): OutcomeData | null {
  if (value === null) return null;
  const outcome = exactRecord(
    value,
    'terminal outcome',
    ['type', 'score', 'feedback'],
    ['score', 'feedback']
  );
  if (outcome.type !== 'success' && outcome.type !== 'failure' && outcome.type !== 'neutral') {
    throw new Error('The terminal outcome type is invalid.');
  }
  if (
    outcome.score !== undefined &&
    (typeof outcome.score !== 'number' || !Number.isFinite(outcome.score))
  ) {
    throw new Error('The terminal outcome score is invalid.');
  }
  return {
    type: outcome.type,
    ...(outcome.score === undefined ? {} : { score: outcome.score as number }),
    ...(outcome.feedback === undefined
      ? {}
      : { feedback: requireSafeText(outcome.feedback, 'terminal outcome feedback', 8_000) }),
  };
}

function validateParticipantClaim(
  value: unknown
): NonNullable<ResultEvidenceBody['participantClaim']> {
  const claim = exactRecord(value, 'participant claim', ['label', 'basis']);
  if (claim.basis !== 'self-asserted') throw new Error('The participant claim basis is invalid.');
  const label = requireSafeText(claim.label, 'participant label', MAX_PARTICIPANT_LABEL_LENGTH);
  if (normalizeParticipantLabel(label) !== label)
    throw new Error('The participant label is not canonical.');
  return { label, basis: 'self-asserted' };
}

function exactRecord(
  value: unknown,
  label: string,
  allowed: readonly string[],
  optional: readonly string[] = []
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`The ${label} is not an object.`);
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  for (const key of keys) {
    if (!allowed.includes(key)) throw new Error(`The ${label} contains an unsupported field.`);
  }
  for (const key of allowed) {
    if (!optional.includes(key) && !Object.prototype.hasOwnProperty.call(record, key)) {
      throw new Error(`The ${label} is missing ${key}.`);
    }
  }
  return record;
}

function requireString(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    throw new Error(`The ${label} is invalid.`);
  }
  return value;
}

function requireSafeText(value: unknown, label: string, max: number): string {
  const text = requireString(value, label, max);
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (
      (code <= 0x1f && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
      (code >= 0x7f && code <= 0x9f) ||
      (code >= 0x200b && code <= 0x200f) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0xfeff
    ) {
      throw new Error(`The ${label} contains unsafe characters.`);
    }
  }
  return text;
}

function requireSafeId(value: unknown, label: string, max: number): string {
  const text = requireSafeText(value, label, max);
  if (/\s/.test(text)) throw new Error(`The ${label} contains whitespace.`);
  return text;
}

function requireIso(value: unknown, label: string): string {
  const text = requireString(value, label, 64);
  if (!Number.isFinite(Date.parse(text))) throw new Error(`The ${label} is invalid.`);
  return text;
}

class UnsupportedResultFormatError extends Error {
  constructor() {
    super('This result format is newer or unsupported.');
  }
}
