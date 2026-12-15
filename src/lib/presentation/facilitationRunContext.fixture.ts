import { createHash } from 'node:crypto';
import { canonicalJson, jsonValue } from '@/lib/canonicalJson';
import { buildContext } from '@/lib/runtime/playerRuntime';
import { rebuildStateFromLog, startSession, type PlayLog } from '@/lib/runtime/playLog';
import type { EvaluationDiagnostic } from '@/lib/logic/evaluate';
import type { Scenario } from '@/types/scenario';
import type {
  FacilitationDigest,
  FacilitationRunCoordinate,
  FacilitationTransferPackage,
} from './facilitationContracts';
import {
  FACILITATION_CONTEXT_COMPLETENESS,
  isFacilitationJson,
  type FacilitationRunContext,
  type FacilitationValue,
} from './facilitationRunContext';
import type { PresentationEventLog } from './presentationEventLog';
import profiles from './facilitationV1Profiles.fixture.json';

/** Synthetic only. Never reads storage or private Scenario files. */
export function syntheticRunContext(
  scenario: Scenario,
  coordinate: FacilitationRunCoordinate,
  capturedAt: string,
  shownHistory?: PresentationEventLog,
  retainedLog?: PlayLog
): FacilitationRunContext {
  const retainedPlayLog = JSON.parse(
    JSON.stringify(
      retainedLog ?? startSession(scenario, { seed: 7, startNodeId: coordinate.sceneId }).log
    )
  ) as PlayLog;
  if (!retainedLog) retainedPlayLog.created = retainedPlayLog.modified = capturedAt;
  const state = rebuildStateFromLog(scenario, retainedPlayLog);
  const diagnostics = new Map<string, EvaluationDiagnostic>();
  const context = buildContext(scenario, state, (id, status) => diagnostics.set(id, status));
  const value = (input: unknown, status?: EvaluationDiagnostic): FacilitationValue =>
    status === 'evaluation-failed'
      ? { status: 'unavailable', reason: 'evaluation-failed' }
      : isFacilitationJson(input)
        ? { status: 'available', value: input }
        : { status: 'unavailable', reason: 'non-json-value' };
  return {
    format: 'cynario-facilitation-run-context/1',
    v: 1,
    capturedAt,
    coordinate: structuredClone(coordinate),
    retainedPlayLog,
    storedVariables: Object.entries(state.vars).map(([id, input]) => {
      const authored = scenario.variables?.find((entry) => entry.id === id);
      return {
        id,
        label: authored?.label ?? null,
        type: authored?.type ?? null,
        result: value(input),
      };
    }),
    computed: (scenario.computed ?? []).map(({ id, label, type }) => ({
      id,
      label,
      type,
      result: value(context.vars[id], diagnostics.get(id)),
    })),
    shownHistory: structuredClone(
      shownHistory ?? {
        format: 'cynario-presentation-events/3',
        v: 3,
        binding: coordinate.binding,
        run: {
          id: coordinate.runId,
          revision: coordinate.eventRevision,
          createdAt: capturedAt,
          updatedAt: capturedAt,
        },
        incomplete: null,
        events: Array.from({ length: coordinate.eventCursor }, (_, index) => {
          const sceneMode =
            scenario.nodes.find((node) => node.id === coordinate.sceneId)?.data.sceneMode ??
            'decision';
          const occurrence = sceneMode === 'slides' ? 1 : index + 1;
          const identity = {
            seq: index + 1,
            eventId: `${coordinate.runId}:${index + 1}`,
            occurrence,
            occurrenceId: `${coordinate.runId}:occurrence:${occurrence}`,
            occurrenceKey: `sha256-${String(occurrence).repeat(64).slice(0, 64)}` as const,
            occurredAt: capturedAt,
          };
          return sceneMode === 'slides' && index > 0
            ? {
                ...identity,
                type: 'slide.shown' as const,
                data: {
                  sceneId: coordinate.sceneId,
                  sceneMode: 'slides' as const,
                  position: { horizontal: 0, vertical: index - 1 },
                },
              }
            : {
                ...identity,
                type: 'scene.entered' as const,
                data: { sceneId: coordinate.sceneId, sceneMode },
              };
        }),
      }
    ),
    timer: {
      recorded: {
        format: 'cynario-presentation-timer/1',
        v: 1,
        scenarioId: scenario.id,
        runId: coordinate.runId,
        revision: coordinate.timerRevision,
        accumulatedMs: 0,
        runningSince: null,
        updatedAt: capturedAt,
      },
      elapsedMsAtCapture: 0,
    },
    completeness: structuredClone(FACILITATION_CONTEXT_COMPLETENESS),
  };
}
export function rehashSyntheticPackage(
  value: FacilitationTransferPackage
): FacilitationTransferPackage {
  const digest = (text: string): FacilitationDigest =>
    `sha256-${createHash('sha256').update(text, 'utf8').digest('hex')}`;
  for (const member of value.members) {
    member.bytes = new TextEncoder().encode(member.text).byteLength;
    member.digest = digest(member.text);
  }
  value.members.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  value.manifest.members = value.members.map(({ text: _text, ...entry }) => entry);
  value.manifest.combinedDigest = digest(canonicalJson(jsonValue(value.manifest.members)));
  value.manifest.logicalBytes = value.members.reduce((sum, member) => sum + member.bytes, 0);
  const sections = value.members.map(
    (member) =>
      `=== BEGIN ${member.path} (${member.digest}) ===\n${member.text}=== END ${member.path} ===\n`
  );
  value.copyText = `CYNARIO FACILITATION TRANSFER\nFormat: ${value.format}\nCombined digest: ${value.manifest.combinedDigest}\n\n${sections.join('\n')}`;
  value.manifest.transferBytes = new TextEncoder().encode(value.copyText).byteLength;
  return value;
}
export function historicalFacilitationPackage(
  value: FacilitationTransferPackage,
  profile: 'legacy' | 'consultation'
): FacilitationTransferPackage {
  const result = structuredClone(value);
  const room = result.members.some((member) => member.path === 'run/what-the-room-can-see.txt');
  const fixture =
    profiles[`${result.kind}-${profile}-${room ? 'room' : 'minimal'}` as keyof typeof profiles];
  result.v = result.manifest.v = 1;
  result.format = result.manifest.format =
    result.kind === 'base' ? 'cynario-facilitation-pack/1' : 'cynario-facilitation-update/1';
  result.members = result.members.filter((member) => member.path !== 'run/context.json');
  result.members.find((member) => member.path === 'instructions/authoritative.md')!.text =
    fixture.instructions;
  result.manifest.disclosure = structuredClone(
    fixture.disclosure
  ) as typeof result.manifest.disclosure;
  result.members.find((member) => member.path === 'package/disclosure.json')!.text =
    `${JSON.stringify(fixture.disclosure)}\n`;
  result.members.find((member) => member.path === 'package/identity.json')!.text =
    `${JSON.stringify({ format: result.format, v: 1, kind: result.kind, packId: result.manifest.packId, createdAt: result.manifest.createdAt })}\n`;
  return rehashSyntheticPackage(result);
}
