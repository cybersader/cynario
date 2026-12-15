import {
  PLAY_LOG_VERSION,
  inspectSerializedLogStrict,
  rebuildStateFromLog,
  serializeLog,
  validatePlayLogAgainstScenario,
  type PlayLog,
} from '@/lib/runtime/playLog';
import type { Scenario, UndoModel } from '@/types/scenario';

export const SCORM12_RESUME_ENVELOPE_VERSION = 1;
/**
 * Characters the optional `watch` key costs in the serialized envelope, before
 * its value: `,"watch":""`. Pinned by a test that measures it rather than
 * trusting this number.
 */
export const SCORM12_WATCH_KEY_COST = 11;

export const SCORM12_RESUME_LIMIT = 4096;

/**
 * The envelope stays at `v: 1`.
 *
 * `decodeScorm12Resume` hard-rejects any other version, and `isResumeEnvelope`
 * rejects unknown keys outright, so there is no forward-compatible in-envelope
 * field and a `v: 2` bump would make EVERY scenario undecodable by an
 * already-deployed package — not just the ones that use the new field. Adding
 * an optional trailing key instead confines the skew to packages that actually
 * carry watch coverage, which by definition were never played on an older
 * build. A scenario with no coverage omits `watch` entirely and therefore
 * encodes byte-for-byte identically to today.
 */
export interface Scorm12ResumeEnvelopeV1 {
  v: 1;
  kind: 'scenario';
  fingerprint: `sha256-${string}`;
  codec: 'playlog-json';
  payload: string;
  /**
   * Compact ASCII watch-coverage string (see `src/lib/video/watchCoverage.ts`).
   * ALWAYS the last key, so `stringifyAsciiJson` stays deterministic and the
   * byte-exact round-trip below still holds. Omitted when empty.
   */
  watch?: string;
}

export interface ResumeCompatibility {
  fingerprint: `sha256-${string}`;
  scenarioId: string;
  scenarioModified: string;
  undoModel: UndoModel;
}

export type ResumeEncodeResult =
  | { ok: true; serialized: string; envelope: Scorm12ResumeEnvelopeV1 }
  | { ok: false; reason: 'invalid-log' | 'incompatible-log' | 'non-ascii' | 'too-large' };

export type ResumeDecodeResult =
  | { ok: true; log: PlayLog; envelope: Scorm12ResumeEnvelopeV1 }
  | {
      ok: false;
      reason:
        | 'absent'
        | 'non-ascii'
        | 'too-large'
        | 'corrupt-envelope'
        | 'unsupported-envelope'
        | 'fingerprint-mismatch'
        | 'corrupt-log'
        | 'unsupported-log'
        | 'incompatible-log'
        | 'round-trip-mismatch'
        | 'replay-failed';
    };

export function encodeScorm12Resume(
  log: PlayLog,
  compatibility: ResumeCompatibility,
  scenario: Scenario,
  watch?: string | null
): ResumeEncodeResult {
  const payload = serializeLog(log);
  const inspected = inspectSerializedLogStrict(payload);
  if (inspected.status !== 'ok') return { ok: false, reason: 'invalid-log' };
  if (!validatePlayLogAgainstScenario(scenario, log)) {
    return { ok: false, reason: 'invalid-log' };
  }
  if (!logMatches(log, compatibility)) return { ok: false, reason: 'incompatible-log' };

  const envelope: Scorm12ResumeEnvelopeV1 = {
    v: SCORM12_RESUME_ENVELOPE_VERSION,
    kind: 'scenario',
    fingerprint: compatibility.fingerprint,
    codec: 'playlog-json',
    payload,
    // Key order is fixed and `watch` is last; an absent or empty string is left
    // off the object so the serialized bytes match a pre-coverage build exactly.
    ...(typeof watch === 'string' && watch.length > 0 ? { watch } : {}),
  };
  const serialized = stringifyAsciiJson(envelope);
  if (serialized.length > SCORM12_RESUME_LIMIT) return { ok: false, reason: 'too-large' };
  return { ok: true, serialized, envelope };
}

export function decodeScorm12Resume(
  serialized: string | null | undefined,
  scenario: Scenario,
  compatibility: ResumeCompatibility
): ResumeDecodeResult {
  if (!serialized) return { ok: false, reason: 'absent' };
  if (!isAscii(serialized)) return { ok: false, reason: 'non-ascii' };
  if (serialized.length > SCORM12_RESUME_LIMIT) return { ok: false, reason: 'too-large' };

  let candidate: unknown;
  try {
    candidate = JSON.parse(serialized);
  } catch {
    return { ok: false, reason: 'corrupt-envelope' };
  }
  if (!isResumeEnvelope(candidate)) return { ok: false, reason: 'corrupt-envelope' };
  if (
    candidate.v !== SCORM12_RESUME_ENVELOPE_VERSION ||
    candidate.kind !== 'scenario' ||
    candidate.codec !== 'playlog-json'
  ) {
    return { ok: false, reason: 'unsupported-envelope' };
  }
  if (candidate.fingerprint !== compatibility.fingerprint) {
    return { ok: false, reason: 'fingerprint-mismatch' };
  }

  const inspected = inspectSerializedLogStrict(candidate.payload);
  if (inspected.status === 'refused-version') return { ok: false, reason: 'unsupported-log' };
  if (inspected.status !== 'ok') return { ok: false, reason: 'corrupt-log' };
  const log = inspected.log;
  if (!logMatches(log, compatibility)) return { ok: false, reason: 'incompatible-log' };
  if (log.v !== PLAY_LOG_VERSION) return { ok: false, reason: 'unsupported-log' };
  const currentNodeId = log.steps[log.steps.length - 1]?.nodeId;
  if (
    !scenario.nodes.some((node) => node.id === log.startNodeId) ||
    !currentNodeId ||
    !scenario.nodes.some((node) => node.id === currentNodeId)
  ) {
    return { ok: false, reason: 'incompatible-log' };
  }
  if (!validatePlayLogAgainstScenario(scenario, log)) {
    return { ok: false, reason: 'replay-failed' };
  }
  // Re-encode with the RECEIVED watch string verbatim. Re-encoding without it
  // would make every coverage-carrying resume fail the byte-exact check and
  // cost the learner the whole attempt. The watch string is NOT parsed here:
  // semantic validation happens after a successful decode, so a corrupt
  // optional telemetry field can only ever produce a warning.
  const encoded = encodeScorm12Resume(log, compatibility, scenario, candidate.watch);
  if (!encoded.ok || encoded.serialized !== serialized) {
    return { ok: false, reason: 'round-trip-mismatch' };
  }
  try {
    rebuildStateFromLog(scenario, log);
  } catch {
    return { ok: false, reason: 'replay-failed' };
  }
  return { ok: true, log, envelope: candidate };
}

function logMatches(log: PlayLog, compatibility: ResumeCompatibility): boolean {
  return (
    log.scenarioId === compatibility.scenarioId &&
    log.scenarioModified === compatibility.scenarioModified &&
    log.undoModel === compatibility.undoModel
  );
}

function isAscii(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) > 0x7f) return false;
  }
  return true;
}

function stringifyAsciiJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[-￿]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
}

function isResumeEnvelope(value: unknown): value is Scorm12ResumeEnvelopeV1 {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  const keys = Object.keys(candidate);
  if (
    keys.some((key) => !['v', 'kind', 'fingerprint', 'codec', 'payload', 'watch'].includes(key))
  ) {
    return false;
  }
  return (
    typeof candidate.v === 'number' &&
    typeof candidate.kind === 'string' &&
    typeof candidate.fingerprint === 'string' &&
    /^sha256-[0-9a-f]+$/.test(candidate.fingerprint) &&
    typeof candidate.codec === 'string' &&
    typeof candidate.payload === 'string' &&
    (candidate.watch === undefined ||
      (typeof candidate.watch === 'string' && candidate.watch.length > 0))
  );
}
