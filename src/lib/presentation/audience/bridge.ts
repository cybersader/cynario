import { canonicalJson, jsonValue } from '@/lib/canonicalJson';
import { readSavedScenarioSnapshot, checkSavedScenarioSnapshotToken } from '@/lib/storage';
import { inspectProtectedTransferPolicy } from '@/lib/protectedTransferPolicy';
import { presentationRunBinding, type PresentationRunBinding } from '../presentationEventLog';
import {
  readPresentationRunSelection,
  samePresentationRunBinding,
  isPresentationRunBinding,
} from '../presentationCurrent';
import type { AudienceBlockedReason, AudienceHostContext, AudienceView } from './types';
import { validateAudienceView } from './codec';

export const AUDIENCE_LOCAL_FORMAT = 'cynario-audience-local/1';
export const AUDIENCE_LOCAL_REQUEST = 'cynario-audience-request/1';
export type AudienceLocalViewEvent =
  | { generation: number; event: 'invalidated' }
  | { generation: number; event: 'confirmed'; view: AudienceView };
export interface AudienceSourceGuard {
  readonly context: AudienceHostContext;
  readonly binding: PresentationRunBinding;
  check(): boolean;
  reason(): AudienceBlockedReason;
}
function contextValid(context: AudienceHostContext | null): context is AudienceHostContext {
  return (
    !!context &&
    !!context.scenario?.id &&
    typeof context.runId === 'string' &&
    context.runId.length > 0 &&
    context.runId.length <= 1_024 &&
    typeof context.nonce === 'string' &&
    context.nonce.length > 0 &&
    context.nonce.length <= 1_024 &&
    !!context.participantWindow &&
    !context.participantWindow.closed
  );
}
/** Only the saved-snapshot reader is suitable here: getScenario may migrate storage. */
export async function captureAudienceSourceGuard(
  getContext: () => AudienceHostContext | null
): Promise<
  { ok: true; guard: AudienceSourceGuard } | { ok: false; reason: AudienceBlockedReason }
> {
  try {
    const initial = getContext();
    if (!contextValid(initial)) return { ok: false, reason: 'runtime-unavailable' };
    const context = { ...initial };
    const inspection = inspectProtectedTransferPolicy(context.scenario.id);
    if (!inspection.ok) return { ok: false, reason: 'source-unavailable' };
    if (inspection.protectedSource) return { ok: false, reason: 'protected-source' };
    const snapshot = readSavedScenarioSnapshot(context.scenario.id);
    if (snapshot.status !== 'ready') return { ok: false, reason: 'source-unavailable' };
    const selected = readPresentationRunSelection(context.scenario.id);
    if (selected.status !== 'ok' || selected.selection.runId !== context.runId)
      return { ok: false, reason: 'runtime-unavailable' };
    const canonicalSource = canonicalJson(jsonValue(snapshot.scenario));
    if (canonicalJson(jsonValue(context.scenario)) !== canonicalSource)
      return { ok: false, reason: 'source-unavailable' };
    let reason: AudienceBlockedReason = 'source-unavailable';
    let invalid = false;
    const check = () => {
      if (invalid) return false;
      try {
        const active = getContext();
        if (
          !contextValid(active) ||
          active.scenario !== context.scenario ||
          active.runId !== context.runId ||
          active.nonce !== context.nonce ||
          active.participantWindow !== context.participantWindow
        ) {
          reason = 'runtime-unavailable';
          invalid = true;
          return false;
        }
        const fresh = inspectProtectedTransferPolicy(context.scenario.id);
        if (!fresh.ok || fresh.protectedSource) {
          reason = fresh.ok ? 'protected-source' : 'source-unavailable';
          invalid = true;
          return false;
        }
        const current = readPresentationRunSelection(context.scenario.id);
        if (
          !checkSavedScenarioSnapshotToken(snapshot.token) ||
          canonicalJson(jsonValue(active.scenario)) !== canonicalSource ||
          current.status !== 'ok' ||
          current.selection.pointerToken !== selected.selection.pointerToken ||
          current.selection.runId !== context.runId ||
          !samePresentationRunBinding(current.selection.binding, selected.selection.binding)
        ) {
          reason = 'source-unavailable';
          invalid = true;
          return false;
        }
        return true;
      } catch {
        invalid = true;
        reason = 'source-unavailable';
        return false;
      }
    };
    if (!check()) return { ok: false, reason };
    const binding = await presentationRunBinding(snapshot.scenario);
    if (!check()) return { ok: false, reason };
    if (!samePresentationRunBinding(binding, selected.selection.binding))
      return { ok: false, reason: 'source-unavailable' };
    return { ok: true, guard: { context, binding, check, reason: () => reason } };
  } catch {
    return { ok: false, reason: 'source-unavailable' };
  }
}
export function makeAudienceLocalMessage(
  coordinates: {
    scenarioId: string;
    runId: string;
    sessionNonce: string;
    binding: PresentationRunBinding;
  },
  event: AudienceLocalViewEvent
) {
  return {
    format: AUDIENCE_LOCAL_FORMAT,
    scenarioId: coordinates.scenarioId,
    runId: coordinates.runId,
    nonce: coordinates.sessionNonce,
    binding: coordinates.binding,
    ...event,
  };
}
export function acceptAudienceLocalMessage(
  event: MessageEvent,
  guard: AudienceSourceGuard,
  previousGeneration: number
): AudienceLocalViewEvent | null {
  if (
    typeof window === 'undefined' ||
    event.origin !== window.location.origin ||
    event.source !== guard.context.participantWindow ||
    !guard.check()
  )
    return null;
  const data: unknown = event.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const value = data as Record<string, unknown>;
  const confirmed = value.event === 'confirmed';
  const keys = [
    'format',
    'scenarioId',
    'runId',
    'nonce',
    'binding',
    'generation',
    'event',
    ...(confirmed ? ['view'] : []),
  ];
  if (
    Object.keys(value).length !== keys.length ||
    !keys.every((k) => Object.hasOwn(value, k)) ||
    value.format !== AUDIENCE_LOCAL_FORMAT ||
    value.scenarioId !== guard.context.scenario.id ||
    value.runId !== guard.context.runId ||
    value.nonce !== guard.context.nonce ||
    !isPresentationRunBinding(value.binding) ||
    !samePresentationRunBinding(value.binding, guard.binding) ||
    !Number.isSafeInteger(value.generation) ||
    (value.generation as number) < 1 ||
    (value.generation as number) > 0xffff_ffff ||
    (value.generation as number) < previousGeneration
  )
    return null;
  if (value.event === 'invalidated')
    return { generation: value.generation as number, event: 'invalidated' };
  if (!confirmed) return null;
  const view = validateAudienceView(value.view);
  return view ? { generation: value.generation as number, event: 'confirmed', view } : null;
}
export function requestAudienceCurrentView(guard: AudienceSourceGuard): void {
  if (!guard.check() || typeof window === 'undefined') return;
  guard.context.participantWindow?.postMessage(
    {
      format: AUDIENCE_LOCAL_REQUEST,
      scenarioId: guard.context.scenario.id,
      runId: guard.context.runId,
      nonce: guard.context.nonce,
    },
    window.location.origin
  );
}
