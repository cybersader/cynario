import { syntheticRunContext } from '@/lib/presentation/facilitationRunContext.fixture';
import * as facilitationLineage from '@/lib/presentation/facilitationLineage';
import * as facilitationContracts from '@/lib/presentation/facilitationContracts';
import { FACILITATION_PACKAGE_MAX_BYTES } from '@/lib/presentation/facilitationContracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount, type Component } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { scenarioContentFingerprint } from '@/lib/learning/contentFingerprint';
import { saveScenarioProvenance } from '@/lib/scenarioProvenance';
import {
  presentationCurrentRunStorageKey,
  serializePresentationCurrentRun,
} from '@/lib/presentation/presentationCurrent';
import {
  facilitationAiLineageStorageKey,
  markFacilitationAiLineageTransferred,
  prepareFacilitationAiLineage,
  readFacilitationAiLineage,
} from '@/lib/presentation/facilitationLineage';
import {
  FACILITATION_RESPONSE_FORMAT,
  buildFacilitationBasePack,
  buildFacilitationUpdate,
  type FacilitationRunCoordinate,
} from '@/lib/presentation/facilitationContracts';
import type { PresentationEventLogV3 } from '@/lib/presentation/presentationEventLog';
import type { PlayerConfirmedProjection } from '@/lib/presentation/presenterProtocol';
import type { Scenario } from '@/types/scenario';
import AiFacilitationPanel from './AiFacilitationPanel.svelte';
import ConfirmDialog from '@/lib/ui/ConfirmDialog.svelte';
import { confirmAction } from '@/stores/confirmStore';
import AiFacilitationPanelReactiveHarness, {
  type ReactiveParentProps,
  type ReactiveParentExports,
} from './AiFacilitationPanel.reactive.test-harness.svelte';

const MountableReactiveHarness = AiFacilitationPanelReactiveHarness as unknown as Component<
  ReactiveParentProps,
  ReactiveParentExports
>;

const CREATED = '2026-09-04T10:00:00.000Z';
const RUN_ID = '11111111-1111-4111-8111-111111111111';
const PACK_ID = '22222222-2222-4222-8222-222222222222';
const mounted: Array<ReturnType<typeof mount>> = [];

function fixtureScenario(): Scenario {
  return {
    id: 'ai-facilitation-panel-fixture',
    version: '3.0',
    startNodeId: 'start',
    meta: { title: 'Panel fixture', created: CREATED, modified: CREATED },
    nodes: [
      {
        id: 'start',
        type: 'decision',
        position: { x: 0, y: 0 },
        data: {
          title: 'Visible start',
          content: 'Visible room content',
          sceneMode: 'decision',
          presenterNotes: 'Presenter-only note',
          outputs: [],
        },
      },
    ],
    edges: [],
  };
}

async function fixtureCoordinate(): Promise<FacilitationRunCoordinate> {
  const scenario = fixtureScenario();
  return {
    binding: {
      scenarioId: scenario.id,
      schemaVersion: scenario.version,
      scenarioModified: scenario.meta.modified,
      contentFingerprint: await scenarioContentFingerprint(scenario),
    },
    runId: RUN_ID,
    sceneId: 'start',
    playRevision: 1,
    modeStateRevision: 0,
    timerRevision: 0,
    eventRevision: 0,
    eventCursor: 0,
  };
}

function fixtureProjection(run: FacilitationRunCoordinate): PlayerConfirmedProjection {
  return {
    facilitatedRevision: run.playRevision,
    modeStateRevision: run.modeStateRevision,
    confirmedCommandId: 0,
    sceneId: run.sceneId,
    sceneMode: 'decision',
    renderedTitle: 'Visible start',
    renderedBodyHtml: '<p>Visible room content</p>',
    specializedMode: null,
    modeAdapter: null,
    completion: { percent: 0, complete: false },
    affordances: [],
    choices: [],
    canContinue: false,
    canBack: false,
    presentationEvents: { revision: 0, count: 0, incomplete: false },
    persistence: { status: 'durable', reason: null },
  };
}

function fixtureEvents(run: FacilitationRunCoordinate): PresentationEventLogV3 {
  return {
    format: 'cynario-presentation-events/3',
    v: 3,
    binding: run.binding,
    run: { id: run.runId, revision: 0, createdAt: CREATED, updatedAt: CREATED },
    incomplete: null,
    events: [],
  };
}

function selectCurrent(run: FacilitationRunCoordinate): void {
  localStorage.setItem(
    presentationCurrentRunStorageKey(run.binding.scenarioId),
    serializePresentationCurrentRun({
      format: 'cynario-presentation-current/1',
      v: 1,
      binding: run.binding,
      runId: run.runId,
      selectedAt: CREATED,
    })
  );
}

function protect(scenarioId: string): void {
  expect(
    saveScenarioProvenance({
      format: 'scenario-provenance/1',
      classification: 'protected-source',
      scenarioId,
      sourceUrl: 'https://protected.example/source.json',
      sourceId: 'source-1',
      revision: 'revision-1',
      originalScenarioId: 'published-1',
      importedAt: CREATED,
      publisher: { status: 'unsigned' },
    })
  ).toBe(true);
}

async function settleUntil(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    flushSync();
    if (predicate()) return;
  }
  throw new Error('UI did not settle.');
}

function button(target: HTMLElement, label: string): HTMLButtonElement {
  const result = [...target.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === label
  );
  if (!(result instanceof HTMLButtonElement)) throw new Error(`Missing button: ${label}`);
  return result;
}

function input(target: HTMLElement, selector: string, value: string): void {
  const element = target.querySelector(selector);
  if (!(element instanceof HTMLTextAreaElement)) throw new Error(`Missing textarea: ${selector}`);
  element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
}

function setConsent(target: HTMLElement, checked: boolean): void {
  const input = target.querySelector<HTMLInputElement>('[data-run-context-consent]')!;
  input.checked = checked;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
}

/** Re-confirm a retained prepared package before retrying its copy. */
function acknowledgeContext(target: HTMLElement): void {
  expect(button(target, 'Copy prepared context').disabled).toBe(true);
  setConsent(target, true);
}

/** Acknowledge What gets shared, then run the single Prepare & copy step. */
function prepareAndCopy(target: HTMLElement): HTMLButtonElement {
  const action = button(target, 'Prepare & copy');
  expect(action.disabled).toBe(true);
  setConsent(target, true);
  expect(action.disabled).toBe(false);
  action.click();
  return action;
}

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

afterEach(async () => {
  while (mounted.length > 0) await unmount(mounted.pop()!);
  document.body.innerHTML = '';
});

describe('AiFacilitationPanel', () => {
  it.each([
    ['success', false],
    ['fallback', false],
    ['success', true],
    ['fallback', true],
  ] as const)(
    'keeps live keyboard focus through pending clipboard and %s (overlapping confirmation: %s)',
    async (outcome, overlapping) => {
      const scenario = fixtureScenario();
      const run = await fixtureCoordinate();
      selectCurrent(run);
      protect(scenario.id);
      let release!: () => void;
      const pendingCopy = new Promise<void>((resolve) => {
        release = resolve;
      });
      const copied = vi.fn(async (_text: string) => {
        await pendingCopy;
        return outcome === 'success';
      });
      const target = document.createElement('div');
      document.body.append(target);
      mounted.push(
        mount(MountableReactiveHarness, {
          target,
          props: {
            open: true,
            scenario,
            coordinate: run,
            projection: fixtureProjection(run),
            eventLog: fixtureEvents(run),
            ready: true,
            storage: localStorage,
            onclose: vi.fn(),
            now: () => CREATED,
            copyText: copied,
            captureContext: async ({ scenario: snapshot, coordinate, capturedAt }) => ({
              status: 'ok',
              context: syntheticRunContext(
                snapshot,
                coordinate,
                capturedAt,
                fixtureEvents(coordinate)
              ),
            }),
            resolveCoordinate: async () => ({ status: 'ok', coordinate: run }),
          },
        })
      );
      mounted.push(mount(ConfirmDialog as never, { target }));
      flushSync();
      input(target, '#facilitation-request', 'Synthetic protected keyboard transfer');
      setConsent(target, true);
      const panel = target.querySelector<HTMLElement>('[data-ai-facilitation-panel]')!;
      const copyButton = button(target, 'Prepare & copy');
      copyButton.focus();
      // Native zero-detail click is the keyboard-activation equivalent in jsdom.
      copyButton.click();
      await settleUntil(() => target.querySelectorAll('[role="dialog"]').length === 2);
      const protectedDialog = [...target.querySelectorAll<HTMLElement>('[role="dialog"]')].find(
        (element) => element !== panel
      )!;
      await settleUntil(() => protectedDialog.contains(document.activeElement));
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      );
      await settleUntil(
        () =>
          copied.mock.calls.length === 1 && target.querySelectorAll('[role="dialog"]').length === 1
      );
      expect(copyButton.disabled).toBe(true);
      expect(panel.inert).toBe(false);
      expect(panel.contains(document.activeElement)).toBe(true);
      vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(
        () => [{ width: 44, height: 44 }] as unknown as DOMRectList
      );
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
      );
      expect(panel.contains(document.activeElement)).toBe(true);
      let otherDecision: Promise<boolean> | null = null;
      let otherDialog: HTMLElement | null = null;
      if (overlapping) {
        otherDecision = confirmAction({
          title: 'Other synthetic confirmation',
          confirmLabel: 'Keep open',
        });
        await settleUntil(
          () => target.querySelector('[aria-label="Other synthetic confirmation"]') !== null
        );
        otherDialog = target.querySelector<HTMLElement>(
          '[aria-label="Other synthetic confirmation"]'
        )!;
        await settleUntil(() => otherDialog!.contains(document.activeElement));
      }
      release();
      await settleUntil(() =>
        outcome === 'success'
          ? target.querySelector('[data-transfer-disclosure]') === null
          : target.querySelector('[data-copy-fallback]') !== null
      );
      if (otherDialog) {
        expect(panel.inert).toBe(true);
        expect(otherDialog.contains(document.activeElement)).toBe(true);
        document.activeElement!.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        );
        expect(await otherDecision).toBe(false);
        await settleUntil(() => !panel.inert && panel.contains(document.activeElement));
      }
      expect(panel.contains(document.activeElement)).toBe(true);
      expect(target.querySelectorAll('[aria-modal="true"]')).toHaveLength(1);
    }
  );

  it('transfers from a genuine reactive parent through consent, clipboard denial and acknowledgement', async () => {
    const scenario = fixtureScenario();
    const run = await fixtureCoordinate();
    selectCurrent(run);
    protect(scenario.id);
    const copied = vi.fn(async (_text: string) => false);
    const confirmProtected = vi.fn(async () => true);
    const transfer = vi.spyOn(facilitationLineage, 'transferPreparedFacilitation');
    const target = document.createElement('div');
    document.body.append(target);
    const parent = mount(MountableReactiveHarness, {
      target,
      props: {
        open: true,
        scenario,
        coordinate: run,
        projection: fixtureProjection(run),
        eventLog: fixtureEvents(run),
        ready: true,
        storage: localStorage,
        onclose: vi.fn(),
        now: () => CREATED,
        copyText: copied,
        confirmProtected,
        captureContext: async ({
          scenario: snapshot,
          coordinate,
          capturedAt,
        }: Parameters<
          typeof import('@/lib/presentation/facilitationRunContext').captureFacilitationRunContext
        >[0]) => ({
          status: 'ok',
          context: syntheticRunContext(snapshot, coordinate, capturedAt, fixtureEvents(coordinate)),
        }),
        resolveCoordinate: async () => ({ status: 'ok', coordinate: run }),
      },
    });
    mounted.push(parent);
    flushSync();
    expect(() => structuredClone(parent.currentScenario())).toThrow();

    input(target, '#facilitation-request', 'Synthetic reactive parent transfer');
    expect(copied).not.toHaveBeenCalled();
    prepareAndCopy(target);
    await settleUntil(
      () =>
        target.querySelector('[data-copy-fallback]') !== null ||
        target.textContent?.includes('Context was not transferred') === true
    );
    const firstTransfer = await transfer.mock.results[0]?.value;
    expect({
      transferStatus: firstTransfer?.status,
      clipboardCalls: copied.mock.calls.length,
      fallbackVisible: target.querySelector('[data-copy-fallback]') !== null,
    }).toEqual({
      transferStatus: 'transfer-failed',
      clipboardCalls: 1,
      fallbackVisible: true,
    });
    expect(confirmProtected).toHaveBeenCalledTimes(1);
    expect(readFacilitationAiLineage(scenario.id, run.runId, run.binding)).toMatchObject({
      status: 'ok',
      value: { status: 'prepared' },
    });
    expect(target.querySelector<HTMLInputElement>('[data-run-context-consent]')?.checked).toBe(
      true
    );
    expect(target.querySelector<HTMLTextAreaElement>('#facilitation-request')?.disabled).toBe(true);
    expect(target.querySelector('[data-facilitation-not-ready]')?.textContent).toContain(
      'Copy prepared context'
    );
    const retainedDisclosure = target.querySelector('[data-transfer-disclosure]');
    expect(retainedDisclosure).not.toBeNull();
    const lineageBeforeSwitch = localStorage.getItem(
      facilitationAiLineageStorageKey(scenario.id, run.runId)
    );
    button(target, 'Prepare without a participant').focus();
    button(target, 'Prepare without a participant').click();
    flushSync();
    expect(target.querySelector('[data-ai-facilitation-panel]')?.hasAttribute('hidden')).toBe(true);
    expect(target.querySelectorAll('[aria-modal="true"]')).toHaveLength(1);
    expect(target.querySelector('[data-facilitator-scenario-context]')).not.toBeNull();
    target.querySelector<HTMLButtonElement>('[aria-label="Close facilitator context"]')!.click();
    await settleUntil(() => target.querySelector('[data-facilitator-scenario-context]') === null);
    expect(target.querySelector('[data-transfer-disclosure]')).toBe(retainedDisclosure);
    expect(localStorage.getItem(facilitationAiLineageStorageKey(scenario.id, run.runId))).toBe(
      lineageBeforeSwitch
    );
    expect(document.activeElement).toBe(button(target, 'Prepare without a participant'));
    const payload = target.querySelector<HTMLTextAreaElement>(
      '[aria-label="Exact facilitation transfer payload"]'
    )!;
    expect(payload.value).toBe(copied.mock.calls[0][0]);
    expect(readFacilitationAiLineage(scenario.id, run.runId, run.binding)).toMatchObject({
      status: 'ok',
      value: { status: 'prepared' },
    });
    button(target, 'Select all').click();
    expect(payload.selectionStart).toBe(0);
    expect(payload.selectionEnd).toBe(payload.value.length);
    button(target, 'I copied').click();
    await settleUntil(
      () => target.textContent?.includes('Base context marked transferred') === true
    );
    expect(readFacilitationAiLineage(scenario.id, run.runId, run.binding)).toMatchObject({
      status: 'ok',
      value: { status: 'transferred' },
    });
    expect((await transfer.mock.results[1]?.value)?.status).toBe('transferred');
    expect(confirmProtected).toHaveBeenCalledTimes(2);
    expect(copied).toHaveBeenCalledTimes(1);
    expect(target.querySelector('[data-copy-fallback]')).toBeNull();
    expect(() => structuredClone(parent.currentScenario())).toThrow();
  });

  it.each([
    ['copy', 'protected'],
    ['copy', 'coordinate'],
    ['acknowledge', 'protected'],
    ['acknowledge', 'coordinate'],
  ] as const)(
    'blocks %s when consent is revoked during the final %s await',
    async (kind, waitAt) => {
      const scenario = fixtureScenario();
      const run = await fixtureCoordinate();
      selectCurrent(run);
      protect(scenario.id);
      const copied = vi.fn(async () => false);
      let suspend = false;
      let transferCoordinateReads = 0;
      let release!: () => void;
      let paused = false;
      const pause = () =>
        new Promise<void>((resolve) => {
          release = resolve;
          paused = true;
        });
      const target = document.createElement('div');
      document.body.append(target);
      mounted.push(
        mount(AiFacilitationPanel as never, {
          target,
          props: {
            open: true,
            scenario,
            coordinate: run,
            projection: fixtureProjection(run),
            eventLog: fixtureEvents(run),
            ready: true,
            storage: localStorage,
            onclose: vi.fn(),
            now: () => CREATED,
            copyText: copied,
            confirmProtected: async () => {
              if (suspend && waitAt === 'protected') await pause();
              return true;
            },
            captureContext: async () => ({
              status: 'ok',
              context: syntheticRunContext(scenario, run, CREATED, fixtureEvents(run)),
            }),
            resolveCoordinate: async () => {
              // Prepare & copy reads the coordinate twice before transfer begins.
              if (
                suspend &&
                waitAt === 'coordinate' &&
                ++transferCoordinateReads === (kind === 'copy' ? 4 : 2)
              )
                await pause();
              return { status: 'ok', coordinate: run };
            },
          },
        })
      );
      flushSync();
      input(target, '#facilitation-request', 'Synthetic revocation race');
      let payload: HTMLTextAreaElement | null = null;
      let selectAll: HTMLButtonElement | null = null;
      if (kind === 'acknowledge') {
        prepareAndCopy(target);
        await settleUntil(() => target.querySelector('[data-copy-fallback]') !== null);
        payload = target.querySelector<HTMLTextAreaElement>(
          '[aria-label="Exact facilitation transfer payload"]'
        );
        selectAll = button(target, 'Select all');
        selectAll.click();
        expect(payload?.selectionEnd).toBe(payload?.value.length);
      }
      suspend = true;
      if (kind === 'copy') prepareAndCopy(target);
      else button(target, 'I copied').click();
      await settleUntil(() => paused);
      const before = localStorage.getItem(facilitationAiLineageStorageKey(scenario.id, run.runId));
      expect(before).not.toBeNull();
      const checkbox = target.querySelector<HTMLInputElement>('[data-run-context-consent]')!;
      expect(checkbox.disabled).toBe(false);
      checkbox.checked = false;
      checkbox.dispatchEvent(new Event('change', { bubbles: true }));
      if (payload) {
        expect(payload.value).toBe('');
        expect(payload.selectionEnd).toBe(0);
      }
      flushSync();
      expect(target.querySelector('[data-copy-fallback]')).toBeNull();
      expect(target.textContent).toContain('Bytes already copied cannot be recalled');
      release!();
      await settleUntil(() => target.textContent?.includes('was not transferred') === true);
      selectAll?.click();
      expect(payload?.value ?? '').toBe('');
      expect(copied).toHaveBeenCalledTimes(kind === 'copy' ? 0 : 1);
      expect(localStorage.getItem(facilitationAiLineageStorageKey(scenario.id, run.runId))).toBe(
        before
      );
      expect(readFacilitationAiLineage(scenario.id, run.runId, run.binding)).toMatchObject({
        status: 'ok',
        value: { status: 'prepared' },
      });
      expect(button(target, 'Copy prepared context').disabled).toBe(true);
      expect(target.querySelector('[data-copy-fallback]')).toBeNull();
    }
  );

  it('clears idle manual fallback on revocation and does not restore it merely by rechecking consent', async () => {
    const scenario = fixtureScenario();
    const run = await fixtureCoordinate();
    selectCurrent(run);
    const copied = vi.fn(async () => false);
    const target = document.createElement('div');
    document.body.append(target);
    mounted.push(
      mount(AiFacilitationPanel as never, {
        target,
        props: {
          open: true,
          scenario,
          coordinate: run,
          projection: fixtureProjection(run),
          eventLog: fixtureEvents(run),
          ready: true,
          storage: localStorage,
          onclose: vi.fn(),
          now: () => CREATED,
          copyText: copied,
          captureContext: async () => ({
            status: 'ok',
            context: syntheticRunContext(scenario, run, CREATED, fixtureEvents(run)),
          }),
          resolveCoordinate: async () => ({ status: 'ok', coordinate: run }),
        },
      })
    );
    flushSync();
    input(target, '#facilitation-request', 'Synthetic manual fallback');
    prepareAndCopy(target);
    await settleUntil(() => target.querySelector('[data-copy-fallback]') !== null);
    const payload = target.querySelector<HTMLTextAreaElement>(
      '[aria-label="Exact facilitation transfer payload"]'
    )!;
    const select = vi.spyOn(payload, 'select');
    const oldSelect = button(target, 'Select all');
    const oldAck = button(target, 'I copied');
    const checkbox = target.querySelector<HTMLInputElement>('[data-run-context-consent]')!;
    const before = localStorage.getItem(facilitationAiLineageStorageKey(scenario.id, run.runId));
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    // The live guards apply even before Svelte removes the old buttons from the DOM.
    oldSelect.click();
    oldAck.click();
    expect(select).not.toHaveBeenCalled();
    expect(payload.value).toBe('');
    flushSync();
    expect(target.querySelector('[data-copy-fallback]')).toBeNull();
    acknowledgeContext(target);
    expect(target.querySelector('[data-copy-fallback]')).toBeNull();
    expect(copied).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(facilitationAiLineageStorageKey(scenario.id, run.runId))).toBe(
      before
    );
  });

  it('requires consent for the new prepared identity and accepts actual tab-held Base evidence only with latest Update binding', async () => {
    const scenario = fixtureScenario();
    const run = await fixtureCoordinate();
    selectCurrent(run);
    const copied = vi.fn(async (_text: string) => true);
    const target = document.createElement('div');
    document.body.append(target);
    mounted.push(
      mount(AiFacilitationPanel as never, {
        target,
        props: {
          open: true,
          scenario,
          coordinate: run,
          projection: fixtureProjection(run),
          eventLog: fixtureEvents(run),
          ready: true,
          storage: localStorage,
          onclose: vi.fn(),
          now: () => CREATED,
          copyText: copied,
          captureContext: async () => ({
            status: 'ok',
            context: syntheticRunContext(scenario, run, CREATED, fixtureEvents(run)),
          }),
          resolveCoordinate: async () => ({ status: 'ok', coordinate: run }),
        },
      })
    );
    flushSync();
    input(target, '#facilitation-request', 'Synthetic Base');
    prepareAndCopy(target);
    await settleUntil(
      () => target.textContent?.includes('Base context marked transferred') === true
    );
    expect(copied.mock.calls[0][0]).toContain('scenario/complete.json');
    input(target, '#facilitation-request', 'Synthetic latest Update');
    expect(target.querySelector<HTMLInputElement>('[data-run-context-consent]')?.checked).toBe(
      false
    );
    const lineageBeforeUpdate = localStorage.getItem(
      facilitationAiLineageStorageKey(scenario.id, run.runId)
    );
    expect(button(target, 'Prepare & copy').disabled).toBe(true);
    button(target, 'Prepare & copy').click();
    await Promise.resolve();
    flushSync();
    expect(copied).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(facilitationAiLineageStorageKey(scenario.id, run.runId))).toBe(
      lineageBeforeUpdate
    );
    prepareAndCopy(target);
    await settleUntil(
      () => target.textContent?.includes('Current-state update marked transferred') === true
    );
    expect(copied.mock.calls[1][0]).not.toContain('=== BEGIN scenario/complete.json');
    const latest = readFacilitationAiLineage(scenario.id, run.runId, run.binding);
    expect(latest.status).toBe('ok');
    if (latest.status !== 'ok') return;
    expect(latest.value.lastUpdateSequence).toBe(1);
    const reply = {
      format: FACILITATION_RESPONSE_FORMAT,
      v: 1,
      accepted: {
        packId: latest.value.packId,
        baseDigest: latest.value.baseDigest,
        updateSequence: 0,
        updateDigest: null as string | null,
      },
      facilitatorAdvice: 'Synthetic latest advice',
      participantSafeDraft: '',
      assumptions: [],
      uncertainties: [],
      safetyFlags: [],
      sourceReferences: [{ member: 'scenario/complete.json' }],
    };
    input(target, '[aria-label="Facilitation response JSON"]', JSON.stringify(reply));
    button(target, 'Review pasted response').click();
    await settleUntil(() => target.textContent?.includes('Response refused') === true);
    expect(target.querySelector('[data-facilitator-advice]')).toBeNull();
    reply.accepted.updateSequence = latest.value.lastUpdateSequence;
    reply.accepted.updateDigest = latest.value.lastUpdateDigest;
    input(target, '[aria-label="Facilitation response JSON"]', JSON.stringify(reply));
    button(target, 'Review pasted response').click();
    await settleUntil(() => target.querySelector('[data-facilitator-advice]') !== null);
    expect(target.querySelector('[data-facilitator-advice]')?.textContent).toContain(
      'Synthetic latest advice'
    );
  });

  it('refuses oversized context before calling lineage preparation or writing storage', async () => {
    const scenario = fixtureScenario();
    const run = await fixtureCoordinate();
    selectCurrent(run);
    const prepare = vi.spyOn(facilitationLineage, 'prepareFacilitationAiLineage');
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const context = syntheticRunContext(scenario, run, CREATED, fixtureEvents(run));
    context.retainedPlayLog.steps[0].payload = {
      v: 1,
      records: {},
      input: 'x'.repeat(FACILITATION_PACKAGE_MAX_BYTES + 1),
    };
    const target = document.createElement('div');
    document.body.append(target);
    mounted.push(
      mount(AiFacilitationPanel as never, {
        target,
        props: {
          open: true,
          scenario,
          coordinate: run,
          projection: fixtureProjection(run),
          eventLog: fixtureEvents(run),
          ready: true,
          storage: localStorage,
          onclose: vi.fn(),
          now: () => CREATED,
          captureContext: async () => ({ status: 'ok', context }),
          resolveCoordinate: async () => ({ status: 'ok', coordinate: run }),
        },
      })
    );
    flushSync();
    input(target, '#facilitation-request', 'Synthetic oversized context');
    prepareAndCopy(target);
    await settleUntil(() => target.textContent?.includes('package size cap') === true);
    expect(prepare).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(
      localStorage.getItem(facilitationAiLineageStorageKey(scenario.id, run.runId))
    ).toBeNull();
    expect(target.querySelector('[data-transfer-disclosure]')).toBeNull();
  });

  it('rechecks fresh readiness before prepared lineage is written', async () => {
    const scenario = fixtureScenario();
    const run = await fixtureCoordinate();
    selectCurrent(run);
    const readiness = new SvelteMap([['ready', true]]);
    const target = document.createElement('div');
    document.body.append(target);
    mounted.push(
      mount(AiFacilitationPanel as never, {
        target,
        props: {
          open: true,
          scenario,
          coordinate: run,
          projection: fixtureProjection(run),
          eventLog: fixtureEvents(run),
          get ready() {
            return readiness.get('ready');
          },
          storage: localStorage,
          onclose: vi.fn(),
          now: () => CREATED,
          captureContext: async () => {
            readiness.set('ready', false);
            flushSync();
            return {
              status: 'ok',
              context: syntheticRunContext(scenario, run, CREATED, fixtureEvents(run)),
            };
          },
          resolveCoordinate: async () => ({ status: 'ok', coordinate: run }),
        },
      })
    );
    flushSync();
    input(target, '#facilitation-request', 'Synthetic readiness race');
    prepareAndCopy(target);
    await settleUntil(() => target.textContent?.includes('No lineage was written') === true);
    expect(
      localStorage.getItem(facilitationAiLineageStorageKey(scenario.id, run.runId))
    ).toBeNull();
  });

  it('does not deadlock prepared transfer when commands are paused, but blocks connection loss during confirmation', async () => {
    const scenario = fixtureScenario();
    const run = await fixtureCoordinate();
    selectCurrent(run);
    protect(scenario.id);
    const readiness = new SvelteMap([
      ['ready', true],
      ['transfer', true],
    ]);
    const copied = vi.fn(async () => true);
    const target = document.createElement('div');
    document.body.append(target);
    mounted.push(
      mount(AiFacilitationPanel as never, {
        target,
        props: {
          open: true,
          scenario,
          coordinate: run,
          projection: fixtureProjection(run),
          eventLog: fixtureEvents(run),
          get ready() {
            return readiness.get('ready');
          },
          get transferReady() {
            return readiness.get('transfer');
          },
          storage: localStorage,
          onclose: vi.fn(),
          now: () => CREATED,
          copyText: copied,
          onPreparedChange: (prepared: boolean) => readiness.set('ready', !prepared),
          confirmProtected: async () => {
            readiness.set('transfer', false);
            flushSync();
            return true;
          },
          captureContext: async () => ({
            status: 'ok',
            context: syntheticRunContext(scenario, run, CREATED, fixtureEvents(run)),
          }),
          resolveCoordinate: async () => ({ status: 'ok', coordinate: run }),
        },
      })
    );
    flushSync();
    input(target, '#facilitation-request', 'Synthetic transfer race');
    prepareAndCopy(target);
    await settleUntil(() => target.textContent?.includes('was not transferred') === true);
    expect(readiness.get('ready')).toBe(false);
    expect(target.querySelector('[data-transfer-disclosure]')).not.toBeNull();
    expect(copied).not.toHaveBeenCalled();
    expect(readFacilitationAiLineage(scenario.id, run.runId, run.binding)).toMatchObject({
      status: 'ok',
      value: { status: 'prepared' },
    });
  });

  it('prepares Update from transferred lineage after reload without reconstructing Base reference evidence', async () => {
    const scenario = fixtureScenario();
    const run = await fixtureCoordinate();
    selectCurrent(run);
    const base = await buildFacilitationBasePack({
      scenario,
      coordinate: run,
      runContext: syntheticRunContext(scenario, run, CREATED, fixtureEvents(run)),
      request: 'Prior Base',
      packId: PACK_ID,
      createdAt: CREATED,
    });
    expect(base.status).toBe('ready');
    if (base.status !== 'ready') return;
    const prepared = prepareFacilitationAiLineage(base.value, { expectedRaw: null });
    expect(prepared.status).toBe('written');
    if (prepared.status !== 'written') return;
    expect(markFacilitationAiLineageTransferred(prepared.raw, CREATED).status).toBe('written');
    const target = document.createElement('div');
    document.body.append(target);
    mounted.push(
      mount(AiFacilitationPanel as never, {
        target,
        props: {
          open: true,
          scenario,
          coordinate: run,
          projection: fixtureProjection(run),
          eventLog: fixtureEvents(run),
          ready: true,
          storage: localStorage,
          onclose: vi.fn(),
          now: () => CREATED,
          copyText: async () => true,
          captureContext: async () => ({
            status: 'ok',
            context: syntheticRunContext(scenario, run, CREATED, fixtureEvents(run)),
          }),
          resolveCoordinate: async () => ({ status: 'ok', coordinate: run }),
        },
      })
    );
    flushSync();
    input(target, '#facilitation-request', 'Reloaded current run');
    prepareAndCopy(target);
    await settleUntil(
      () => target.textContent?.includes('Current-state update marked transferred') === true
    );
    const latest = readFacilitationAiLineage(scenario.id, run.runId, run.binding);
    expect(latest.status).toBe('ok');
    if (latest.status !== 'ok') return;
    const reply = {
      format: FACILITATION_RESPONSE_FORMAT,
      v: 1,
      accepted: {
        packId: latest.value.packId,
        baseDigest: latest.value.baseDigest,
        updateSequence: latest.value.lastUpdateSequence,
        updateDigest: latest.value.lastUpdateDigest,
      },
      facilitatorAdvice: 'Synthetic advice',
      participantSafeDraft: '',
      assumptions: [],
      uncertainties: [],
      safetyFlags: [],
      sourceReferences: [{ member: 'scenario/complete.json' }],
    };
    input(target, '[aria-label="Facilitation response JSON"]', JSON.stringify(reply));
    button(target, 'Review pasted response').click();
    await settleUntil(() => target.textContent?.includes('Response refused') === true);
    expect(target.querySelector('[data-facilitator-advice]')).toBeNull();
    reply.sourceReferences = [{ member: 'run/context.json' }];
    input(target, '[aria-label="Facilitation response JSON"]', JSON.stringify(reply));
    button(target, 'Review pasted response').click();
    await settleUntil(() => target.querySelector('[data-facilitator-advice]') !== null);
  });

  it('keeps a blocked question reason visible with valid transferred lineage and offers only safe recovery', async () => {
    const scenario = fixtureScenario();
    const run = await fixtureCoordinate();
    selectCurrent(run);
    const built = await buildFacilitationBasePack({
      scenario,
      coordinate: run,
      runContext: syntheticRunContext(scenario, run, CREATED, fixtureEvents(run)),
      request: 'Synthetic prior context',
      packId: PACK_ID,
      createdAt: CREATED,
    });
    if (built.status !== 'ready') throw new Error('Synthetic Base refused');
    const prior = prepareFacilitationAiLineage(built.value, { expectedRaw: null });
    if (prior.status !== 'written') throw new Error('Synthetic lineage refused');
    expect(markFacilitationAiLineageTransferred(prior.raw, CREATED).status).toBe('written');
    const before = localStorage.getItem(facilitationAiLineageStorageKey(scenario.id, run.runId));
    const recover = vi.fn();
    const target = document.createElement('div');
    document.body.append(target);
    mounted.push(
      mount(AiFacilitationPanel as never, {
        target,
        props: {
          open: true,
          scenario,
          coordinate: run,
          projection: fixtureProjection(run),
          eventLog: fixtureEvents(run),
          ready: false,
          transferReady: false,
          storage: localStorage,
          onclose: vi.fn(),
          readinessReason: 'The participant heartbeat was lost. Wait for confirmed reconnection.',
          recoveryLabel: 'Focus participant',
          onrecover: recover,
        },
      })
    );
    flushSync();
    expect(target.querySelector('#facilitation-readiness-reason')?.textContent).toContain(
      'heartbeat was lost'
    );
    expect(target.querySelector('#facilitation-readiness-reason')?.getAttribute('aria-live')).toBe(
      'polite'
    );
    expect(target.querySelector('#facilitation-request')?.getAttribute('aria-describedby')).toBe(
      'facilitation-readiness-reason'
    );
    expect(button(target, 'Prepare & copy').getAttribute('aria-describedby')).toBe(
      'facilitation-readiness-reason'
    );
    expect(button(target, 'Prepare & copy').disabled).toBe(true);
    expect(target.textContent).toContain('1. Prepare & copy Current-state update');
    button(target, 'Focus participant').click();
    expect(recover).toHaveBeenCalledOnce();
    expect(target.querySelector('a[href*="current-presentation-heading"]')).toBeNull();
    expect(localStorage.getItem(facilitationAiLineageStorageKey(scenario.id, run.runId))).toBe(
      before
    );
  });

  it('opens inertly when not ready and writes no lineage', async () => {
    const scenario = fixtureScenario();
    const run = await fixtureCoordinate();
    selectCurrent(run);
    const target = document.createElement('div');
    document.body.append(target);
    mounted.push(
      mount(AiFacilitationPanel as never, {
        target,
        props: {
          open: true,
          scenario,
          coordinate: run,
          projection: fixtureProjection(run),
          eventLog: fixtureEvents(run),
          ready: false,
          storage: localStorage,
          onclose: vi.fn(),
          captureContext: async ({
            scenario,
            coordinate,
            capturedAt,
          }: Parameters<
            typeof import('@/lib/presentation/facilitationRunContext').captureFacilitationRunContext
          >[0]) => ({
            status: 'ok',
            context: syntheticRunContext(
              scenario,
              coordinate,
              capturedAt,
              fixtureEvents(coordinate)
            ),
          }),
          resolveCoordinate: async () => ({ status: 'ok', coordinate: run }),
        },
      })
    );
    flushSync();
    const panel = target.querySelector('[data-ai-facilitation-panel]');
    await settleUntil(() => document.activeElement === panel);

    expect(panel).not.toBeNull();
    expect(panel?.getAttribute('role')).toBe('dialog');
    expect(panel?.getAttribute('aria-modal')).toBe('true');
    expect(button(target, 'Prepare & copy').disabled).toBe(true);
    expect(target.querySelector<HTMLInputElement>('[data-run-context-consent]')?.disabled).toBe(
      true
    );
    expect(
      [...target.querySelectorAll<HTMLButtonElement>('[data-facilitation-request-chip]')].every(
        (chip) => chip.disabled
      )
    ).toBe(true);
    expect(target.querySelector('[data-copy-facilitation-context]')).toBeNull();
    expect(target.querySelector<HTMLDetailsElement>('[data-facilitation-disclosure]')?.open).toBe(
      true
    );
    expect(target.querySelector<HTMLDetailsElement>('[data-optional-advice-return]')?.open).toBe(
      false
    );
    expect(target.textContent).toContain('Returning advice here is optional');
    expect(target.textContent).toContain('future Scenes');
    expect(target.textContent).toContain('not complete session memory');
    expect(target.textContent).toContain('not worldbuilding input or Scenario changes');
    expect(target.textContent).toContain('Preparation requires the exact current run');
    expect(localStorage.getItem(facilitationAiLineageStorageKey(scenario.id, RUN_ID))).toBeNull();
  });

  it.each(['Escape', 'close-button'])(
    'dismisses the live surface with %s and returns keyboard focus without changing lineage',
    async (method) => {
      const state = new SvelteMap<string, boolean>([['open', true]]);
      const target = document.createElement('div');
      const trigger = document.createElement('button');
      trigger.textContent = 'Open live facilitation';
      document.body.append(trigger, target);
      trigger.focus();
      mounted.push(
        mount(AiFacilitationPanel as never, {
          target,
          props: {
            get open() {
              return state.get('open')!;
            },
            scenario: fixtureScenario(),
            coordinate: null,
            projection: null,
            eventLog: null,
            ready: false,
            storage: localStorage,
            onclose: () => state.set('open', false),
          },
        })
      );
      flushSync();
      const panel = target.querySelector<HTMLElement>('[data-ai-facilitation-panel]')!;
      await settleUntil(() => document.activeElement === panel);
      vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(
        () => [{ width: 44, height: 44 }] as unknown as DOMRectList
      );
      panel.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
      );
      const close = target.querySelector<HTMLButtonElement>(
        '[aria-label="Close AI facilitation"]'
      )!;
      expect(document.activeElement).toBe(close);
      expect(close.textContent?.trim()).toBe('×');
      if (method === 'Escape')
        document.activeElement!.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        );
      else close.click();
      await settleUntil(() => target.querySelector('[data-ai-facilitation-panel]') === null);
      expect(document.activeElement).toBe(trigger);
      expect(localStorage.length).toBe(0);
    }
  );

  it('fails closed when prepared lineage survives but the exact tab-local payload does not', async () => {
    const scenario = fixtureScenario();
    const run = await fixtureCoordinate();
    selectCurrent(run);
    const built = await buildFacilitationBasePack({
      scenario,
      coordinate: run,
      runContext: syntheticRunContext(scenario, run, CREATED, fixtureEvents(run)),
      request: 'Prepared before this tab was restored.',
      packId: PACK_ID,
      createdAt: CREATED,
      participantProjection: fixtureProjection(run),
    });
    expect(built.status).toBe('ready');
    if (built.status !== 'ready') return;
    expect(prepareFacilitationAiLineage(built.value, { expectedRaw: null }).status).toBe('written');

    const target = document.createElement('div');
    document.body.append(target);
    mounted.push(
      mount(AiFacilitationPanel as never, {
        target,
        props: {
          open: true,
          scenario,
          coordinate: run,
          projection: fixtureProjection(run),
          eventLog: fixtureEvents(run),
          ready: true,
          storage: localStorage,
          onclose: vi.fn(),
          captureContext: async ({
            scenario,
            coordinate,
            capturedAt,
          }: Parameters<
            typeof import('@/lib/presentation/facilitationRunContext').captureFacilitationRunContext
          >[0]) => ({
            status: 'ok',
            context: syntheticRunContext(
              scenario,
              coordinate,
              capturedAt,
              fixtureEvents(coordinate)
            ),
          }),
          resolveCoordinate: async () => ({ status: 'ok', coordinate: run }),
        },
      })
    );
    flushSync();

    expect(target.textContent).toContain('exact payload is not available in this tab');
    expect(button(target, 'Prepare & copy').disabled).toBe(true);
    expect(target.textContent).toContain('Review End and remove at Scenario Home');
  });

  it('refuses a response after another tab advances exact transferred lineage', async () => {
    const scenario = fixtureScenario();
    const run = await fixtureCoordinate();
    selectCurrent(run);
    const target = document.createElement('div');
    document.body.append(target);
    mounted.push(
      mount(AiFacilitationPanel as never, {
        target,
        props: {
          open: true,
          scenario,
          coordinate: run,
          projection: fixtureProjection(run),
          eventLog: fixtureEvents(run),
          ready: true,
          storage: localStorage,
          onclose: vi.fn(),
          copyText: async () => true,
          createId: () => PACK_ID,
          now: () => CREATED,
          captureContext: async ({
            scenario,
            coordinate,
            capturedAt,
          }: Parameters<
            typeof import('@/lib/presentation/facilitationRunContext').captureFacilitationRunContext
          >[0]) => ({
            status: 'ok',
            context: syntheticRunContext(
              scenario,
              coordinate,
              capturedAt,
              fixtureEvents(coordinate)
            ),
          }),
          resolveCoordinate: async () => ({ status: 'ok', coordinate: run }),
        },
      })
    );
    flushSync();

    input(target, '#facilitation-request', 'Prepare the base.');
    prepareAndCopy(target);
    await settleUntil(
      () => target.textContent?.includes('Base context marked transferred') === true
    );
    const transferredBase = readFacilitationAiLineage(
      scenario.id,
      RUN_ID,
      run.binding,
      localStorage
    );
    expect(transferredBase.status).toBe('ok');
    if (transferredBase.status !== 'ok') return;

    const externalUpdate = await buildFacilitationUpdate({
      scenario,
      coordinate: run,
      eventLog: fixtureEvents(run),
      runContext: syntheticRunContext(scenario, run, CREATED, fixtureEvents(run)),
      priorEventCursor: 0,
      request: 'A newer question from another tab.',
      packId: transferredBase.value.packId,
      baseDigest: transferredBase.value.baseDigest,
      updateSequence: 1,
      parentDigest: transferredBase.value.baseDigest,
      createdAt: CREATED,
      participantProjection: fixtureProjection(run),
    });
    expect(externalUpdate.status).toBe('ready');
    if (externalUpdate.status !== 'ready') return;
    const externalPrepared = prepareFacilitationAiLineage(externalUpdate.value, {
      expectedRaw: transferredBase.raw,
      target: localStorage,
    });
    expect(externalPrepared.status).toBe('written');
    if (externalPrepared.status !== 'written') return;
    expect(
      markFacilitationAiLineageTransferred(externalPrepared.raw, CREATED, {
        target: localStorage,
      }).status
    ).toBe('written');

    input(
      target,
      '[aria-label="Facilitation response JSON"]',
      JSON.stringify({
        format: FACILITATION_RESPONSE_FORMAT,
        v: 1,
        accepted: {
          packId: transferredBase.value.packId,
          baseDigest: transferredBase.value.baseDigest,
          updateSequence: 0,
          updateDigest: null,
        },
        facilitatorAdvice: 'Stale advice.',
        participantSafeDraft: 'Stale draft.',
        assumptions: [],
        uncertainties: [],
        sourceReferences: [{ member: 'scenario/complete.json' }],
        safetyFlags: [],
      })
    );
    button(target, 'Review pasted response').click();
    await settleUntil(() => target.textContent?.includes('Transferred lineage changed') === true);

    expect(target.querySelector('[data-facilitator-advice]')).toBeNull();
    expect(target.querySelector('[data-participant-safe-draft]')).toBeNull();
    expect(button(target, 'Review pasted response').disabled).toBe(true);
  });

  it('requires fresh protected decisions, exposes the exact denied payload, and keeps responses Presenter-only plain text', async () => {
    const scenario = fixtureScenario();
    const run = await fixtureCoordinate();
    selectCurrent(run);
    protect(scenario.id);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const copyText = vi.fn(async () => false);
    const confirmProtected = vi.fn(async () => true);
    const confirmReplacement = vi.fn(async () => false);
    const target = document.createElement('div');
    document.body.append(target);
    mounted.push(
      mount(AiFacilitationPanel as never, {
        target,
        props: {
          open: true,
          scenario,
          coordinate: run,
          projection: fixtureProjection(run),
          eventLog: fixtureEvents(run),
          ready: true,
          storage: localStorage,
          onclose: vi.fn(),
          copyText,
          confirmProtected,
          confirmReplacement,
          createId: () => PACK_ID,
          now: () => CREATED,
          captureContext: async ({
            scenario,
            coordinate,
            capturedAt,
          }: Parameters<
            typeof import('@/lib/presentation/facilitationRunContext').captureFacilitationRunContext
          >[0]) => ({
            status: 'ok',
            context: syntheticRunContext(
              scenario,
              coordinate,
              capturedAt,
              fixtureEvents(coordinate)
            ),
          }),
          resolveCoordinate: async () => ({ status: 'ok', coordinate: run }),
        },
      })
    );
    flushSync();

    input(target, '#facilitation-request', 'What should I ask next?');
    // What gets shared is visible before the single Prepare & copy action.
    const shared = target.querySelector<HTMLDetailsElement>('[data-facilitation-disclosure]')!;
    expect(shared.open).toBe(true);
    expect(shared.textContent).toContain('Includes exactly');
    expect(shared.textContent).toContain('Excludes exactly');
    expect(shared.textContent).toContain('Provider access');
    expect(shared.textContent).toContain('Network');
    expect(shared.textContent).toContain('resolved-authored-variables-and-setup');
    expect(target.querySelector('[data-transfer-disclosure]')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    prepareAndCopy(target);
    await settleUntil(() => target.querySelector('[data-copy-fallback]') !== null);
    expect(target.querySelector('[data-transfer-disclosure]')?.textContent).toContain(
      'Combined digest'
    );
    expect(confirmProtected).toHaveBeenCalledTimes(1);
    const payload = target.querySelector('[aria-label="Exact facilitation transfer payload"]');
    expect(payload).toBeInstanceOf(HTMLTextAreaElement);
    expect((payload as HTMLTextAreaElement).value).toContain('CYNARIO FACILITATION TRANSFER');
    expect((payload as HTMLTextAreaElement).value).toContain('Visible room content');
    expect(readFacilitationAiLineage(scenario.id, RUN_ID, run.binding, localStorage)).toMatchObject(
      { status: 'ok', value: { status: 'prepared' } }
    );

    button(target, 'Select all').click();
    expect(document.activeElement).toBe(payload);
    button(target, 'I copied').click();
    await settleUntil(
      () =>
        readFacilitationAiLineage(scenario.id, RUN_ID, run.binding, localStorage).status === 'ok' &&
        target.textContent?.includes('marked transferred') === true
    );
    expect(confirmProtected).toHaveBeenCalledTimes(2);
    const transferred = readFacilitationAiLineage(scenario.id, RUN_ID, run.binding, localStorage);
    expect(transferred.status).toBe('ok');
    if (transferred.status !== 'ok') return;

    input(
      target,
      '[aria-label="Facilitation response JSON"]',
      JSON.stringify({
        format: FACILITATION_RESPONSE_FORMAT,
        v: 1,
        accepted: {
          packId: transferred.value.packId,
          baseDigest: transferred.value.baseDigest,
          updateSequence: 0,
          updateDigest: null,
        },
        facilitatorAdvice: '**Ask first** <b>plain text only</b>',
        participantSafeDraft: 'Draft for human review.',
        assumptions: [],
        uncertainties: [],
        sourceReferences: [{ member: 'scenario/complete.json' }],
        safetyFlags: [],
      })
    );
    button(target, 'Review pasted response').click();
    await settleUntil(() => target.querySelector('[data-facilitator-advice]') !== null);

    expect(target.querySelector('[data-facilitator-advice]')?.textContent).toContain(
      '**Ask first** <b>plain text only</b>'
    );
    expect(target.querySelector('[data-facilitator-advice] b')).toBeNull();
    const draft = target.querySelector('[aria-label="Editable participant-safe draft"]');
    expect(draft).toBeInstanceOf(HTMLTextAreaElement);
    expect((draft as HTMLTextAreaElement).value).toBe('Draft for human review.');
    const responseInput = target.querySelector('[aria-label="Facilitation response JSON"]');
    expect(responseInput).toBeInstanceOf(HTMLTextAreaElement);
    const replacement = JSON.parse((responseInput as HTMLTextAreaElement).value) as Record<
      string,
      unknown
    >;
    replacement.facilitatorAdvice = 'Replacement should remain pending.';
    input(target, '[aria-label="Facilitation response JSON"]', JSON.stringify(replacement));
    button(target, 'Review pasted response').click();
    await settleUntil(() => confirmReplacement.mock.calls.length === 1);
    expect(target.querySelector('[data-facilitator-advice]')?.textContent).not.toContain(
      'Replacement should remain pending.'
    );
    expect(target.textContent).toContain('current reviewed response was kept');

    input(target, '#facilitation-request', 'Reframe the same confirmed state.');
    prepareAndCopy(target);
    await settleUntil(() => target.querySelector('[data-copy-fallback]') !== null);
    button(target, 'I copied').click();
    await settleUntil(
      () => target.textContent?.includes('Current-state update marked transferred') === true
    );
    expect(confirmProtected).toHaveBeenCalledTimes(4);
    expect(target.querySelector('[data-response-stale]')?.textContent).toContain(
      'Stale for the latest transferred context'
    );
    expect(target.querySelector('[data-facilitator-advice]')?.textContent).toContain(
      '**Ask first** <b>plain text only</b>'
    );
    expect(target.querySelector('iframe, [data-participant-projection]')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  function freshTarget() {
    const scenario = fixtureScenario();
    const target = document.createElement('div');
    document.body.append(target);
    return { scenario, target };
  }

  it('fills the optional request from chips and sends the default question when left blank', async () => {
    const run = await fixtureCoordinate();
    selectCurrent(run);
    const copied = vi.fn(async (_text: string) => true);
    const { scenario, target } = freshTarget();
    mounted.push(
      mount(AiFacilitationPanel as never, {
        target,
        props: {
          open: true,
          scenario,
          coordinate: run,
          projection: fixtureProjection(run),
          eventLog: fixtureEvents(run),
          ready: true,
          storage: localStorage,
          onclose: vi.fn(),
          now: () => CREATED,
          copyText: copied,
          captureContext: async () => ({
            status: 'ok',
            context: syntheticRunContext(scenario, run, CREATED, fixtureEvents(run)),
          }),
          resolveCoordinate: async () => ({ status: 'ok', coordinate: run }),
        },
      })
    );
    flushSync();
    expect(target.querySelector('label[for="facilitation-request"]')?.textContent?.trim()).toBe(
      'Ask (optional)'
    );
    const request = target.querySelector<HTMLTextAreaElement>('#facilitation-request')!;
    const chips = [
      ...target.querySelectorAll<HTMLButtonElement>('[data-facilitation-request-chip]'),
    ];
    expect(chips.map((chip) => chip.textContent?.trim())).toEqual([
      'Consider next',
      'Likely injects',
      'Debrief points',
      'Questions to ask',
    ]);
    // The action sits above the What gets shared disclosure.
    const action = button(target, 'Prepare & copy');
    const shared = target.querySelector('[data-facilitation-disclosure]')!;
    expect(action.compareDocumentPosition(shared) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    chips[1].click();
    flushSync();
    expect(request.value).toBe(chips[1].title);
    expect(chips[1].getAttribute('data-selected')).toBe('true');
    expect(chips[1].hasAttribute('aria-pressed')).toBe(false);
    input(target, '#facilitation-request', '   ');
    prepareAndCopy(target);
    await settleUntil(
      () => target.textContent?.includes('Base context marked transferred') === true
    );
    expect(copied).toHaveBeenCalledTimes(1);
    expect(copied.mock.calls[0][0]).toContain('What should the facilitator consider next?');
    expect(request.value).toBe('');
  });

  it('copies nothing when the prepared disclosure differs from what was shown', async () => {
    const run = await fixtureCoordinate();
    selectCurrent(run);
    const copied = vi.fn(async (_text: string) => true);
    const { scenario, target } = freshTarget();
    const real = facilitationContracts.previewFacilitationDisclosure;
    vi.spyOn(facilitationContracts, 'previewFacilitationDisclosure').mockImplementation(
      (kind, projection, coordinate) => {
        const shown = real(kind, projection, coordinate);
        return { ...shown, includes: shown.includes.slice(1) };
      }
    );
    mounted.push(
      mount(AiFacilitationPanel as never, {
        target,
        props: {
          open: true,
          scenario,
          coordinate: run,
          projection: fixtureProjection(run),
          eventLog: fixtureEvents(run),
          ready: true,
          storage: localStorage,
          onclose: vi.fn(),
          now: () => CREATED,
          copyText: copied,
          captureContext: async () => ({
            status: 'ok',
            context: syntheticRunContext(scenario, run, CREATED, fixtureEvents(run)),
          }),
          resolveCoordinate: async () => ({ status: 'ok', coordinate: run }),
        },
      })
    );
    flushSync();
    prepareAndCopy(target);
    await settleUntil(() => target.textContent?.includes('discloses different content') === true);
    expect(copied).not.toHaveBeenCalled();
    expect(readFacilitationAiLineage(scenario.id, run.runId, run.binding)).toMatchObject({
      status: 'ok',
      value: { status: 'prepared' },
    });
    expect(target.querySelector('[data-transfer-disclosure]')).not.toBeNull();
    acknowledgeContext(target);
    button(target, 'Copy prepared context').click();
    await settleUntil(
      () => target.textContent?.includes('Base context marked transferred') === true
    );
    expect(copied).toHaveBeenCalledTimes(1);
  });
});
