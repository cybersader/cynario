<script lang="ts">
  import { tick } from 'svelte';
  import { captureFacilitationRunContext } from '@/lib/presentation/facilitationRunContext';
  import { activeConfirm, confirmAction } from '@/stores/confirmStore';
  import FacilitatorScenarioContextDialog from './FacilitatorScenarioContextDialog.svelte';
  import { uuid } from '@/lib/uuid';
  import type { Scenario } from '@/types/scenario';
  import type { ConfirmProtectedTransfer } from '@/lib/protectedTransferPolicy';
  import type { PresentationEventLog } from '@/lib/presentation/presentationEventLog';
  import type { PlayerConfirmedProjection } from '@/lib/presentation/presenterProtocol';
  import type { PresenterStorageLike } from '@/lib/presentation/presentationCurrent';
  import {
    buildFacilitationBasePack,
    buildFacilitationUpdate,
    inspectFacilitationResponse,
    previewFacilitationDisclosure,
    sameFacilitationRunCoordinate,
    type FacilitationDisclosure,
    type FacilitationResponseV1,
    type FacilitationRunCoordinate,
    type FacilitationTransferPackage,
  } from '@/lib/presentation/facilitationContracts';
  import {
    prepareFacilitationAiLineage,
    readFacilitationAiLineage,
    resolveFacilitationRunCoordinate,
    serializeFacilitationAiLineage,
    transferPreparedFacilitation,
    type FacilitationAiLineageReadResult,
    type FacilitationAiLineageStatus,
    type FacilitationAiLineageV1,
  } from '@/lib/presentation/facilitationLineage';

  type BusyAction = 'prepare' | 'copy' | 'acknowledge' | 'response' | null;

  const DEFAULT_REQUEST = 'What should the facilitator consider next?';
  const REQUEST_CHIPS = [
    { label: 'Consider next', question: DEFAULT_REQUEST },
    {
      label: 'Likely injects',
      question: 'Which injects would fit the current state of this run, and why?',
    },
    {
      label: 'Debrief points',
      question: 'Which debrief points should the facilitator note from this run so far?',
    },
    {
      label: 'Questions to ask',
      question: 'Which questions could the facilitator ask participants right now?',
    },
  ] as const;

  let {
    open,
    scenario,
    coordinate,
    projection,
    eventLog,
    ready,
    transferReady = ready,
    readinessReason = '',
    recoveryLabel,
    onrecover,
    captureContext = captureFacilitationRunContext,
    storage,
    onclose,
    onPreparedChange,
    copyText,
    confirmProtected,
    confirmReplacement,
    createId,
    now,
    resolveCoordinate,
  }: {
    open: boolean;
    scenario: Scenario | null;
    coordinate: FacilitationRunCoordinate | null;
    projection: PlayerConfirmedProjection | null;
    eventLog: PresentationEventLog | null;
    ready: boolean;
    transferReady?: boolean;
    readinessReason?: string;
    recoveryLabel?: string;
    onrecover?: () => void;
    captureContext?: typeof captureFacilitationRunContext;
    storage: PresenterStorageLike | null;
    onclose: () => void;
    onPreparedChange?: (prepared: boolean) => void;
    copyText?: (text: string) => boolean | Promise<boolean>;
    confirmProtected?: ConfirmProtectedTransfer;
    confirmReplacement?: () => boolean | Promise<boolean>;
    createId?: () => string;
    now?: () => string;
    resolveCoordinate?: typeof resolveFacilitationRunCoordinate;
  } = $props();

  let scenarioContextOpen = $state(false);
  let prepareWithoutParticipantButton = $state<HTMLButtonElement | null>(null);
  let requiresRunRemoval = $state(false);
  let request = $state('');
  let busy = $state<BusyAction>(null);
  let message = $state('');
  let issue = $state('');
  let fallbackVisible = $state(false);
  let payloadTextarea = $state<HTMLTextAreaElement | null>(null);
  let responseRaw = $state('');
  let response = $state.raw<FacilitationResponseV1 | null>(null);
  let participantSafeDraft = $state('');
  let responseCoordinate = $state.raw<FacilitationRunCoordinate | null>(null);
  let preparedPackage = $state.raw<FacilitationTransferPackage | null>(null);
  let preparedRaw = $state<string | null>(null);
  let consentedPreparedRaw = $state<string | null>(null);
  // Acknowledgement given before Prepare & copy; it carries to the prepared
  // payload only when that payload's own disclosure matches what was shown.
  let consentIntent = $state(false);
  const disclosureAcknowledged = $derived(
    preparedRaw !== null && consentedPreparedRaw === preparedRaw
  );
  let transferredBaseEvidence = $state.raw<FacilitationTransferPackage | null>(null);
  let latestTransferredPackage = $state.raw<FacilitationTransferPackage | null>(null);
  let lineage = $state.raw<FacilitationAiLineageV1 | null>(null);
  let lineageStatus = $state<FacilitationAiLineageReadResult['status']>('none');
  let runIdentity = $state('');
  let panelElement = $state<HTMLElement | null>(null);
  let returnFocus = $state<HTMLElement | null>(null);
  let wasOpen = false;

  const packageStale = $derived(
    !!preparedPackage &&
      (!coordinate ||
        !sameFacilitationRunCoordinate(preparedPackage.manifest.coordinate, coordinate))
  );
  const responseStale = $derived(
    !!response &&
      !!responseCoordinate &&
      !!coordinate &&
      responseCoordinate.runId === coordinate.runId &&
      (!sameFacilitationRunCoordinate(responseCoordinate, coordinate) ||
        (lineage?.status === 'transferred' &&
          (response.accepted.packId !== lineage.packId ||
            response.accepted.baseDigest !== lineage.baseDigest ||
            response.accepted.updateSequence !== lineage.lastUpdateSequence ||
            response.accepted.updateDigest !== lineage.lastUpdateDigest)))
  );
  const transferDisclosure = $derived(preparedPackage?.manifest.disclosure ?? null);
  const canPrepare = $derived(
    open &&
      ready &&
      !!scenario &&
      !!coordinate &&
      !!eventLog &&
      !preparedPackage &&
      busy === null &&
      (lineageStatus === 'none' || (lineageStatus === 'ok' && lineage?.status === 'transferred'))
  );
  const questionDisabled = $derived(!canPrepare);
  const blockedReason = $derived(
    busy !== null
      ? 'A local operation is in progress. Wait for it to finish.'
      : preparedPackage
        ? transferReady
          ? 'An exact package is prepared and retained in this tab. Review What gets shared, confirm, then Copy prepared context; navigation and new questions wait for this transfer.'
          : `An exact package is retained in this tab. ${readinessReason || 'Wait for confirmed transfer readiness before copying.'}`
        : lineageStatus === 'ok' && lineage?.status === 'prepared'
          ? 'A prepared record exists without its exact bytes in this tab. Do not reconstruct it; review End and remove at Scenario Home.'
          : lineageStatus !== 'none' && lineageStatus !== 'ok'
            ? `Stored facilitation lineage cannot be verified (${lineageStatus.replaceAll('-', ' ')}). Nothing was reset. Review the current presentation at Scenario Home.`
            : !canPrepare
              ? readinessReason ||
                'Preparation requires the exact current run, a connected and claimed participant, a complete confirmed projection, consistent durable Play, Mode, timer and event records, and no pending command.'
              : ''
  );
  const nextKind = $derived(lineage?.status === 'transferred' ? 'update' : 'base');
  const previewDisclosure = $derived.by((): FacilitationDisclosure | null => {
    if (!coordinate) return null;
    try {
      return previewFacilitationDisclosure(nextKind, projection, coordinate);
    } catch {
      return null;
    }
  });
  const shownDisclosure = $derived(transferDisclosure ?? previewDisclosure);
  const shownKind = $derived(preparedPackage?.kind ?? nextKind);
  const latestResponseExpected = $derived(
    lineage?.status === 'transferred' && latestTransferredPackage !== null
  );

  function defaultNow(): string {
    return new Date().toISOString();
  }

  function resetForRun(nextIdentity: string): void {
    runIdentity = nextIdentity;
    requiresRunRemoval = false;
    request = '';
    busy = null;
    message = '';
    issue = '';
    fallbackVisible = false;
    responseRaw = '';
    response = null;
    participantSafeDraft = '';
    responseCoordinate = null;
    preparedPackage = null;
    preparedRaw = null;
    latestTransferredPackage = null;
    transferredBaseEvidence = null;
    consentedPreparedRaw = null;
    consentIntent = false;
    lineage = null;
    lineageStatus = 'none';
    onPreparedChange?.(false);
    refreshLineage();
  }

  function refreshLineage(): void {
    if (!scenario || !coordinate) return;
    const result = readFacilitationAiLineage(
      scenario.id,
      coordinate.runId,
      coordinate.binding,
      storage
    );
    lineageStatus = result.status;
    lineage = result.status === 'ok' ? result.value : null;
    if (result.status === 'ok' && result.value.status === 'prepared') {
      onPreparedChange?.(true);
      if (!preparedPackage) {
        requiresRunRemoval = true;
        issue =
          'A prepared transfer record exists, but its exact payload is not available in this tab. Do not reconstruct or replace it. End and remove this presentation from Scenario Home before starting over.';
      }
    } else {
      onPreparedChange?.(false);
      if (result.status !== 'none' && result.status !== 'ok') {
        issue = `AI facilitation lineage is unavailable (${result.status.replaceAll('-', ' ')}). Nothing was changed.`;
      }
    }
  }

  $effect(() => {
    const nextIdentity =
      scenario && coordinate
        ? `${scenario.id}::${coordinate.runId}::${coordinate.binding.contentFingerprint}`
        : '';
    if (nextIdentity !== runIdentity) resetForRun(nextIdentity);
  });

  $effect(() => {
    if (open && !wasOpen) {
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      void tick().then(() => panelElement?.focus({ preventScroll: true }));
    } else if (!open && wasOpen) {
      scenarioContextOpen = false;
      const target = returnFocus;
      returnFocus = null;
      void tick().then(() => {
        if (target?.isConnected) target.focus({ preventScroll: true });
      });
    }
    wasOpen = open;
  });

  $effect(() => {
    if (!open || scenarioContextOpen || $activeConfirm || !panelElement) return;
    const element = panelElement;
    const operation = busy;
    // Keep keyboard focus in this surface when a confirmation's disabled Copy
    // trigger cannot receive it, or completion removes the transferred controls.
    void tick().then(() => {
      if (
        !open ||
        scenarioContextOpen ||
        $activeConfirm ||
        panelElement !== element ||
        busy !== operation
      )
        return;
      const focused = document.activeElement;
      if (
        !element.contains(focused) ||
        (focused instanceof HTMLElement && focused.matches(':disabled'))
      ) {
        element.focus({ preventScroll: true });
      }
    });
  });

  function focusableControls(): HTMLElement[] {
    if (!panelElement) return [];
    return [
      ...panelElement.querySelectorAll<HTMLElement>('a[href], button, input, textarea, summary'),
    ].filter(
      (element) =>
        !element.hasAttribute('disabled') &&
        element.getAttribute('aria-hidden') !== 'true' &&
        element.getClientRects().length > 0
    );
  }

  function closeScenarioContext(): void {
    scenarioContextOpen = false;
    void tick().then(() => {
      if (open) prepareWithoutParticipantButton?.focus({ preventScroll: true });
    });
  }

  function handlePanelKeydown(event: KeyboardEvent): void {
    if (scenarioContextOpen || $activeConfirm) return;
    if (event.key === 'Escape' && busy === null) {
      event.preventDefault();
      onclose();
      return;
    }
    if (event.key !== 'Tab') return;
    const controls = focusableControls();
    if (controls.length === 0) {
      event.preventDefault();
      panelElement?.focus();
      return;
    }
    const first = controls[0];
    const last = controls.at(-1)!;
    if (
      event.shiftKey &&
      (document.activeElement === first || document.activeElement === panelElement)
    ) {
      event.preventDefault();
      last.focus();
    } else if (
      !event.shiftKey &&
      (document.activeElement === last || document.activeElement === panelElement)
    ) {
      event.preventDefault();
      first.focus();
    }
  }

  function chooseRequest(question: string): void {
    if (questionDisabled) return;
    request = question;
  }

  function exactStatusText(status: FacilitationAiLineageStatus): string {
    return status === 'prepared' ? 'Prepared, not transferred' : 'Transferred';
  }

  async function prepareContext(): Promise<boolean> {
    if (!canPrepare || !scenario || !coordinate || !eventLog) return false;
    busy = 'prepare';
    issue = '';
    message = '';
    fallbackVisible = false;
    const activeScenario = $state.snapshot(scenario as unknown) as Scenario;
    const expectedCoordinate = $state.snapshot(coordinate);
    const projectionSnapshot = projection ? $state.snapshot(projection) : null;
    const eventLogSnapshot = $state.snapshot(eventLog);
    const requestSnapshot = request.trim() ? request : DEFAULT_REQUEST;
    const capturedAt = (now ?? defaultNow)();
    const resolver = resolveCoordinate ?? resolveFacilitationRunCoordinate;
    try {
      const first = await resolver(activeScenario);
      if (
        first.status !== 'ok' ||
        !sameFacilitationRunCoordinate(first.coordinate, expectedCoordinate)
      ) {
        issue =
          'The presentation changed before preparation. Review the confirmed state and try again.';
        return false;
      }

      const captured = await captureContext({
        scenario: activeScenario,
        coordinate: expectedCoordinate,
        capturedAt,
      });
      if (captured.status !== 'ok') {
        issue = 'The durable retained run could not be captured. No lineage was written.';
        return false;
      }
      const currentLineage = readFacilitationAiLineage(
        activeScenario.id,
        expectedCoordinate.runId,
        expectedCoordinate.binding,
        storage
      );
      let built;
      if (currentLineage.status === 'none') {
        built = await buildFacilitationBasePack({
          scenario: activeScenario,
          coordinate: expectedCoordinate,
          request: requestSnapshot,
          runContext: captured.context,
          packId: (createId ?? uuid)(),
          createdAt: capturedAt,
          participantProjection: projectionSnapshot,
        });
      } else if (currentLineage.status === 'ok' && currentLineage.value.status === 'transferred') {
        built = await buildFacilitationUpdate({
          scenario: activeScenario,
          coordinate: expectedCoordinate,
          eventLog: eventLogSnapshot,
          priorEventCursor: currentLineage.value.lastExportedEventSequence,
          request: requestSnapshot,
          runContext: captured.context,
          packId: currentLineage.value.packId,
          baseDigest: currentLineage.value.baseDigest,
          updateSequence: currentLineage.value.lastUpdateSequence + 1,
          parentDigest: currentLineage.value.lastUpdateDigest ?? currentLineage.value.baseDigest,
          createdAt: capturedAt,
          participantProjection: projectionSnapshot,
        });
      } else {
        lineageStatus = currentLineage.status;
        issue =
          currentLineage.status === 'ok'
            ? 'A transfer is already prepared. Complete that exact transfer before preparing another.'
            : `AI facilitation lineage is unavailable (${currentLineage.status.replaceAll('-', ' ')}).`;
        return false;
      }
      if (built.status !== 'ready') {
        issue = `Context preparation was refused (${built.reason.replaceAll('-', ' ')}).`;
        return false;
      }

      const second = await resolver(activeScenario);
      if (
        !ready ||
        !transferReady ||
        !coordinate ||
        !sameFacilitationRunCoordinate(coordinate, expectedCoordinate) ||
        second.status !== 'ok' ||
        !sameFacilitationRunCoordinate(second.coordinate, expectedCoordinate)
      ) {
        issue = 'The presentation changed during preparation. No lineage was written.';
        return false;
      }
      const written = prepareFacilitationAiLineage(built.value, {
        expectedRaw: currentLineage.status === 'ok' ? currentLineage.raw : null,
        target: storage,
      });
      if (written.status !== 'written') {
        issue = `Prepared lineage could not be saved (${written.status.replaceAll('-', ' ')}). No transfer occurred.`;
        refreshLineage();
        return false;
      }
      consentedPreparedRaw = null;
      preparedPackage = built.value;
      preparedRaw = written.raw;
      lineage = written.value;
      lineageStatus = 'ok';
      onPreparedChange?.(true);
      message = `${built.value.kind === 'base' ? 'Base context' : 'Current-state update'} prepared locally.`;
      return true;
    } catch {
      issue = 'Context preparation failed locally. Nothing was transferred.';
      return false;
    } finally {
      busy = null;
    }
  }

  async function prepareAndCopy(): Promise<void> {
    if (preparedPackage) {
      await performTransfer('copy');
      return;
    }
    if (!consentIntent) return;
    const shown = previewDisclosure ? JSON.stringify(previewDisclosure) : null;
    const prepared = await prepareContext();
    const intended = consentIntent;
    consentIntent = false;
    const packageValue = preparedPackage as FacilitationTransferPackage | null;
    if (!prepared || !packageValue || !preparedRaw) return;
    if (!intended || shown === null || shown !== JSON.stringify(packageValue.manifest.disclosure)) {
      issue = intended
        ? 'The prepared package discloses different content than was shown. Nothing was copied. Review What gets shared and confirm again before copying.'
        : 'Transfer consent was withdrawn during preparation. Nothing was copied.';
      return;
    }
    consentedPreparedRaw = preparedRaw;
    await performTransfer('copy');
  }

  function setConsent(checked: boolean): void {
    if (preparedRaw !== null) setDisclosureConsent(checked);
    else consentIntent = checked;
  }

  async function browserCopy(value: string): Promise<boolean> {
    try {
      if (!navigator.clipboard?.writeText) return false;
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      return false;
    }
  }

  function protectedDecision(): ConfirmProtectedTransfer {
    if (confirmProtected) return confirmProtected;
    return (disclosure) =>
      confirmAction({
        title: disclosure.title,
        message: disclosure.message,
        confirmLabel: disclosure.confirmLabel,
        cancelLabel: 'Cancel',
      });
  }

  async function performTransfer(kind: 'copy' | 'acknowledge'): Promise<void> {
    if (
      !scenario ||
      !preparedPackage ||
      !preparedRaw ||
      packageStale ||
      busy !== null ||
      !transferReady ||
      !disclosureAcknowledged
    )
      return;
    busy = kind;
    issue = '';
    message = '';
    const packageValue = preparedPackage;
    const expectedPreparedRaw = preparedRaw;
    const consentStillCurrent = () => hasTransferConsent(packageValue, expectedPreparedRaw);
    const result = await transferPreparedFacilitation({
      scenario: $state.snapshot(scenario as unknown) as Scenario,
      packageValue,
      expectedPreparedRaw,
      confirmProtected: protectedDecision(),
      confirmRunContext: (value) =>
        consentStillCurrent() &&
        value.manifest.combinedDigest === packageValue.manifest.combinedDigest,
      isReady: () =>
        consentStillCurrent() &&
        transferReady &&
        !!coordinate &&
        sameFacilitationRunCoordinate(coordinate, packageValue.manifest.coordinate),
      transfer: (value) => {
        if (!consentStillCurrent()) return false;
        return kind === 'acknowledge' ? true : (copyText ?? browserCopy)(value);
      },
      transferredAt: (now ?? defaultNow)(),
      target: storage,
      resolveCoordinate: resolveCoordinate ?? resolveFacilitationRunCoordinate,
    });
    busy = null;

    if (result.status === 'transferred') {
      lineage = result.lineage;
      lineageStatus = 'ok';
      latestTransferredPackage = packageValue;
      if (packageValue.kind === 'base') transferredBaseEvidence = packageValue;
      preparedPackage = null;
      preparedRaw = null;
      fallbackVisible = false;
      request = '';
      onPreparedChange?.(false);
      message = `${packageValue.kind === 'base' ? 'Base context' : 'Current-state update'} marked transferred. Use it in your outside conversation. Returning advice here is optional.`;
      return;
    }
    if (result.status === 'transfer-failed' && kind === 'copy') {
      fallbackVisible = consentStillCurrent();
      issue = fallbackVisible
        ? 'Clipboard access was denied. The exact untruncated payload is shown below. Select all, copy it deliberately, then acknowledge only after you have copied it.'
        : 'Clipboard copy did not complete. Transfer consent is no longer current, so manual fallback is hidden. Bytes already copied cannot be recalled.';
      return;
    }
    if (result.status === 'transferred-unrecorded' || result.status === 'ownership-lost') {
      fallbackVisible = consentStillCurrent();
      onPreparedChange?.(true);
      requiresRunRemoval = true;
      issue =
        'The payload may have left this browser, but transferred lineage could not be recorded. Do not use a response from it. End and remove this presentation from Scenario Home.';
      return;
    }
    issue = `Context was not transferred (${result.status.replaceAll('-', ' ')}).`;
    if (result.status === 'stale-coordinate') {
      issue =
        'The confirmed presentation state changed. This prepared payload is stale and was not transferred.';
    }
  }

  function hasTransferConsent(value: FacilitationTransferPackage, raw: string): boolean {
    return (
      open &&
      !scenarioContextOpen &&
      preparedPackage === value &&
      preparedRaw === raw &&
      consentedPreparedRaw === raw
    );
  }

  function setDisclosureConsent(checked: boolean): void {
    consentedPreparedRaw = checked ? preparedRaw : null;
    if (!checked) {
      fallbackVisible = false;
      if (payloadTextarea) {
        payloadTextarea.value = '';
        payloadTextarea.setSelectionRange(0, 0);
      }
      issue =
        'Transfer consent withdrawn. No further copy or acknowledgement is authorized. Bytes already copied cannot be recalled.';
    }
  }

  function selectPayload(): void {
    if (
      busy !== null ||
      !transferReady ||
      packageStale ||
      !preparedPackage ||
      !preparedRaw ||
      !hasTransferConsent(preparedPackage, preparedRaw)
    )
      return;
    payloadTextarea?.focus();
    payloadTextarea?.select();
  }

  function transferredLineageStillCurrent(expected: FacilitationAiLineageV1): boolean {
    if (!scenario || !coordinate) return false;
    const current = readFacilitationAiLineage(
      scenario.id,
      coordinate.runId,
      coordinate.binding,
      storage
    );
    let expectedRaw: string;
    try {
      expectedRaw = serializeFacilitationAiLineage(expected);
    } catch {
      expectedRaw = '';
    }
    if (
      current.status === 'ok' &&
      current.value.status === 'transferred' &&
      current.raw === expectedRaw
    ) {
      return true;
    }
    lineageStatus = current.status;
    lineage = current.status === 'ok' ? current.value : null;
    latestTransferredPackage = null;
    issue =
      'Transferred lineage changed outside this panel. This tab no longer has authority to review a response or its package-local references.';
    return false;
  }

  async function acceptResponse(): Promise<void> {
    if (busy !== null) return;
    issue = '';
    message = '';
    if (!lineage || lineage.status !== 'transferred' || !latestTransferredPackage) {
      issue =
        'Transfer the latest context in this tab before reviewing a response. A stored lineage record alone is not enough to recover package-local references.';
      return;
    }
    busy = 'response';
    const expectedLineage = lineage;
    const expectedPackage = latestTransferredPackage;
    if (!transferredLineageStillCurrent(expectedLineage)) {
      busy = null;
      return;
    }
    const inspected = inspectFacilitationResponse(responseRaw, {
      accepted: {
        packId: expectedLineage.packId,
        baseDigest: expectedLineage.baseDigest,
        updateSequence: expectedLineage.lastUpdateSequence,
        updateDigest: expectedLineage.lastUpdateDigest,
      },
      memberPaths: [
        ...expectedPackage.members.map((member) => member.path),
        ...(transferredBaseEvidence?.kind === 'base' &&
        transferredBaseEvidence.manifest.combinedDigest === expectedLineage.baseDigest &&
        transferredBaseEvidence.manifest.packId === expectedLineage.packId &&
        transferredBaseEvidence.manifest.coordinate.runId === expectedLineage.runId &&
        transferredBaseEvidence.members.some((member) => member.path === 'scenario/complete.json')
          ? ['scenario/complete.json']
          : []),
      ],
    });
    if (inspected.status !== 'ok') {
      busy = null;
      issue = `Response refused (${inspected.status.replaceAll('-', ' ')}). Advice and draft were not changed.`;
      return;
    }
    if (response) {
      const replace = confirmReplacement
        ? await confirmReplacement()
        : await confirmAction({
            title: 'Replace the reviewed AI facilitation response?',
            message:
              'This replaces the in-memory Facilitator advice and Participant-safe draft in this Presenter tab. It does not change the Scenario or participant window.',
            confirmLabel: 'Replace response',
            cancelLabel: 'Keep current response',
          });
      if (!replace) {
        busy = null;
        message = 'The current reviewed response was kept.';
        return;
      }
      if (!transferredLineageStillCurrent(expectedLineage)) {
        busy = null;
        return;
      }
    }
    response = structuredClone(inspected.value);
    participantSafeDraft = inspected.value.participantSafeDraft;
    responseCoordinate = structuredClone(latestTransferredPackage.manifest.coordinate);
    busy = null;
    message =
      'Response accepted for the latest transferred coordinates. Review both sections before using any wording.';
  }
</script>

{#if open}
  <div
    bind:this={panelElement}
    class="border-accent/35 bg-surface fixed inset-x-3 bottom-3 top-3 z-40 mx-auto flex max-w-5xl flex-col overflow-hidden rounded-2xl border shadow-2xl sm:inset-x-6 sm:bottom-6 sm:top-6"
    role="dialog"
    aria-modal={scenarioContextOpen || $activeConfirm ? undefined : 'true'}
    hidden={scenarioContextOpen}
    inert={scenarioContextOpen || !!$activeConfirm}
    aria-labelledby="ai-facilitation-heading"
    aria-busy={busy !== null}
    tabindex="-1"
    onkeydown={handlePanelKeydown}
    data-ai-facilitation-panel
  >
    <header class="border-border flex items-start justify-between gap-4 border-b p-4 sm:p-5">
      <div class="min-w-0">
        <p class="text-accent text-xs font-semibold uppercase tracking-[0.14em]">Presenter only</p>
        <h2 id="ai-facilitation-heading" class="mt-1 text-xl font-semibold">
          Live AI facilitation
        </h2>
        <p class="text-muted mt-2 text-sm">
          Review what gets shared, then prepare and copy context to your outside conversation in one
          step. Nothing is sent automatically. Returning advice here is optional.
        </p>
      </div>
      <button
        class="btn-secondary shrink-0"
        type="button"
        disabled={busy !== null}
        onclick={onclose}
        aria-label="Close AI facilitation"
      >
        <span aria-hidden="true" class="text-2xl">×</span>
      </button>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
      <section class="border-border bg-surface-2 mb-4 rounded-xl border p-4">
        <h3 class="font-semibold">Preparing before the session?</h3>
        <p class="text-muted mt-2 text-sm">
          Copy the complete saved authored Scenario without a question or live run. This is separate
          from Live Base and Update. Any prepared live package stays in this tab.
        </p>
        <button
          bind:this={prepareWithoutParticipantButton}
          class="btn-secondary mt-3"
          type="button"
          disabled={!scenario || busy !== null}
          onclick={() => (scenarioContextOpen = true)}
          data-prepare-without-participant>Prepare without a participant</button
        >
      </section>
      {#if message}
        <p class="text-success mb-4 text-sm" role="status" aria-live="polite">{message}</p>
      {/if}
      {#if issue}
        <div class="border-danger/35 bg-danger/5 mb-4 rounded-xl border p-4" role="alert">
          <p class="text-danger text-sm">{issue}</p>
          {#if scenario && (requiresRunRemoval || (lineageStatus !== 'none' && lineageStatus !== 'ok'))}
            <a
              class="btn-secondary mt-3"
              href={`/scenarios/detail?id=${encodeURIComponent(scenario.id)}#current-presentation-heading`}
              >{requiresRunRemoval
                ? 'Review End and remove at Scenario Home'
                : 'Review current presentation at Scenario Home'}</a
            >
          {/if}
        </div>
      {/if}
      <div class="min-w-0 space-y-5">
        <div class="min-w-0 space-y-4">
          <section class="border-border bg-surface-2 rounded-xl border p-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="font-semibold">
                1. Prepare &amp; copy {shownKind === 'base'
                  ? 'Base context'
                  : 'Current-state update'}
              </h3>
              {#if lineage}
                <span class="text-muted text-xs">{exactStatusText(lineage.status)}</span>
              {/if}
            </div>
            <label class="mt-4 block text-sm font-medium" for="facilitation-request">
              Ask (optional)
            </label>
            <div class="mt-2 flex flex-wrap gap-2" data-facilitation-request-chips>
              {#each REQUEST_CHIPS as chip (chip.label)}
                <button
                  class="chip"
                  type="button"
                  disabled={questionDisabled}
                  data-selected={request === chip.question ? 'true' : undefined}
                  title={chip.question}
                  onclick={() => chooseRequest(chip.question)}
                  data-facilitation-request-chip>{chip.label}</button
                >
              {/each}
            </div>
            <textarea
              id="facilitation-request"
              class="border-border bg-surface mt-2 min-h-28 w-full rounded-lg border p-3 text-sm"
              bind:value={request}
              disabled={questionDisabled}
              aria-describedby={blockedReason ? 'facilitation-readiness-reason' : undefined}
              placeholder={DEFAULT_REQUEST}
            ></textarea>
            <p class="text-muted mt-1 text-xs">
              Left blank, the request is “{DEFAULT_REQUEST}”
            </p>
            <label class="mt-4 flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={preparedPackage ? disclosureAcknowledged : consentIntent}
                disabled={!preparedPackage && !canPrepare}
                onchange={(event) => setConsent(event.currentTarget.checked)}
                data-run-context-consent
              />
              <span
                >I reviewed What gets shared below, including resolved variables/setup, retained
                choices, submitted inputs, recorded captured/random/timer values, computed status
                and full recorded shown history. I authorize copying this context outside.</span
              >
            </label>
            {#if preparedPackage && packageStale}
              <p class="text-danger mt-3 text-sm" role="alert">
                This prepared payload is stale for the same run and cannot be transferred.
              </p>
            {:else}
              <button
                class="btn-primary mt-3"
                type="button"
                disabled={preparedPackage
                  ? busy !== null || !transferReady || !disclosureAcknowledged
                  : !canPrepare || !consentIntent}
                aria-describedby={blockedReason ? 'facilitation-readiness-reason' : undefined}
                onclick={() => void prepareAndCopy()}
                data-prepare-facilitation
                data-copy-facilitation-context={preparedPackage ? '' : undefined}
              >
                {busy === 'prepare'
                  ? 'Preparing…'
                  : busy === 'copy'
                    ? 'Copying…'
                    : preparedPackage
                      ? 'Copy prepared context'
                      : 'Prepare & copy'}
              </button>
            {/if}
            <p
              id="facilitation-readiness-reason"
              class="text-muted mt-3 text-sm"
              role="status"
              aria-live="polite"
              data-facilitation-not-ready={blockedReason ? '' : undefined}
            >
              {blockedReason}
            </p>
            {#if blockedReason && recoveryLabel && onrecover && busy === null && !requiresRunRemoval}
              <button
                class="btn-secondary mt-3"
                type="button"
                onclick={onrecover}
                data-facilitation-recovery>{recoveryLabel}</button
              >
            {/if}

            <details class="border-border mt-4 border-t pt-3" open data-facilitation-disclosure>
              <summary class="cursor-pointer text-sm font-semibold">What gets shared</summary>
              <p class="text-muted mt-2 text-sm">
                {shownKind === 'base'
                  ? 'Base includes the complete authored Scenario, future Scenes, Presenter notes, guidance and support documents, plus exact run coordinates. Treat it as private facilitator context.'
                  : 'Use the same outside conversation as Base. Each update includes the current retained run and full recorded shown-event history. It depends on Base already pasted outside; stored lineage cannot prove Base exists there.'}
              </p>
              <p class="text-muted mt-2 text-xs" data-facilitation-completeness>
                This is not complete session memory. Context includes resolved authored setup and
                variables, retained selected choices, submitted inputs, recorded
                captured/random/timer values, computed status and full durable
                Scene/decision-display/slide history. Undo-discarded decisions, historic prose,
                participant knowledge, prior advice and interpreted media cannot be recovered. Wall
                time is not fictional chronology. Authored data URIs count toward the 8 MiB limit;
                external assets are not read. Review for missing facts and spoilers.
              </p>
              <p class="text-muted mt-2 text-xs">
                Prepare &amp; copy saves a local prepared record, then copies it once. Nothing is
                sent automatically, and copying does not send anything to participants. Room text
                includes the confirmed slide position when available, using one-based H/V labels. If
                the prepared package discloses anything different from this list, nothing is copied
                until you confirm again. Navigation and timer changes pause until a prepared
                transfer is completed.
              </p>
              {#if preparedPackage}
                <dl class="mt-3 grid gap-2 text-sm sm:grid-cols-2" data-transfer-disclosure>
                  <div>
                    <dt class="text-muted">Kind</dt>
                    <dd>
                      {preparedPackage.kind === 'base' ? 'Base context' : 'Current-state update'}
                    </dd>
                  </div>
                  <div>
                    <dt class="text-muted">Combined digest</dt>
                    <dd class="break-all font-mono text-xs">
                      {preparedPackage.manifest.combinedDigest}
                    </dd>
                  </div>
                  <div>
                    <dt class="text-muted">Transfer bytes</dt>
                    <dd>{preparedPackage.manifest.transferBytes}</dd>
                  </div>
                  <div>
                    <dt class="text-muted">Run UUID</dt>
                    <dd class="break-all font-mono text-xs">
                      {preparedPackage.manifest.coordinate.runId}
                    </dd>
                  </div>
                </dl>
              {/if}
              {#if shownDisclosure}
                <dl class="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                  <div>
                    <dt class="text-muted">Runtime projection</dt>
                    <dd>{shownDisclosure.runtimeProjection}</dd>
                  </div>
                  <div>
                    <dt class="text-muted">Provider access</dt>
                    <dd>{shownDisclosure.providerAccess}</dd>
                  </div>
                  <div>
                    <dt class="text-muted">Network</dt>
                    <dd>{shownDisclosure.network}</dd>
                  </div>
                  <div>
                    <dt class="text-muted">Asset binary bytes</dt>
                    <dd>{shownDisclosure.assetBinaryBytes}</dd>
                  </div>
                </dl>
                <div class="mt-4 grid gap-4 sm:grid-cols-2">
                  <div>
                    <h4 class="text-sm font-semibold">Includes exactly</h4>
                    <ul class="mt-2 list-disc space-y-1 pl-5 text-sm">
                      {#each shownDisclosure.includes as item}<li>{item}</li>{/each}
                    </ul>
                  </div>
                  <div>
                    <h4 class="text-sm font-semibold">Excludes exactly</h4>
                    <ul class="mt-2 list-disc space-y-1 pl-5 text-sm">
                      {#each shownDisclosure.excludes as item}<li>{item}</li>{/each}
                    </ul>
                  </div>
                </div>
              {:else}
                <p class="text-muted mt-3 text-sm">
                  The exact include and exclude lists appear once the current run is available.
                </p>
              {/if}
            </details>
          </section>

          {#if fallbackVisible && preparedPackage && disclosureAcknowledged && transferReady && !packageStale}
            <section
              class="border-warning/40 bg-warning/5 rounded-xl border p-4"
              data-copy-fallback
            >
              <h3 class="font-semibold">Copy the exact payload manually</h3>
              <p class="text-muted mt-2 text-sm">
                The textarea is read-only and contains the complete untruncated transfer payload.
              </p>
              <textarea
                bind:this={payloadTextarea}
                class="border-border bg-surface mt-3 h-64 w-full resize-y rounded-lg border p-3 font-mono text-xs"
                readonly
                value={preparedPackage.copyText}
                aria-label="Exact facilitation transfer payload"
              ></textarea>
              <div class="mt-3 flex flex-wrap gap-2">
                <button
                  class="btn-secondary"
                  type="button"
                  disabled={busy !== null}
                  onclick={selectPayload}>Select all</button
                >
                <button
                  class="btn-primary"
                  type="button"
                  disabled={busy !== null || !transferReady || !disclosureAcknowledged}
                  onclick={() => void performTransfer('acknowledge')}
                  data-facilitation-copied-acknowledgement
                >
                  {busy === 'acknowledge' ? 'Recording…' : 'I copied'}
                </button>
              </div>
            </section>
          {/if}
        </div>

        <div class="min-w-0 space-y-4">
          <details
            class="border-border bg-surface-2 rounded-xl border p-4"
            data-optional-advice-return
          >
            <summary class="cursor-pointer font-semibold"
              >2. Optional: return advice to Presenter</summary
            >
            <p class="text-muted mt-2 text-sm">
              You can keep consulting your outside conversation without pasting anything here. This
              optional return reviews advice only, not worldbuilding input or Scenario changes.
            </p>
            <h3 class="mt-3 text-sm font-semibold">Paste strict response JSON</h3>
            <p class="text-muted mt-2 text-sm">
              Returning advice requires <code>cynario-facilitation-response/1</code> bound to the latest
              transferred coordinates. References use actual latest-package members, plus Base scenario/complete.json
              only if its transferred evidence is still held in this tab. Earlier request or run references
              are not accepted. Files are not accepted.
            </p>
            <textarea
              class="border-border bg-surface mt-3 min-h-48 w-full rounded-lg border p-3 font-mono text-xs"
              bind:value={responseRaw}
              disabled={!latestResponseExpected || busy !== null}
              aria-label="Facilitation response JSON"
            ></textarea>
            <button
              class="btn-secondary mt-3"
              type="button"
              disabled={!latestResponseExpected || !responseRaw.trim() || busy !== null}
              onclick={() => void acceptResponse()}
              data-review-facilitation-response
            >
              {busy === 'response' ? 'Reviewing…' : 'Review pasted response'}
            </button>
          </details>

          {#if response}
            <section class="border-border bg-surface rounded-xl border p-4" data-facilitator-advice>
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h3 class="font-semibold">Facilitator advice</h3>
                <span class="text-accent text-xs font-semibold uppercase tracking-wide"
                  >Presenter only</span
                >
              </div>
              {#if responseStale}
                <p class="text-warning mt-2 text-sm font-medium" data-response-stale>
                  Stale for the latest transferred context or current state of this same run.
                  Transfer a Current-state update before relying on it.
                </p>
              {/if}
              <p class="mt-3 whitespace-pre-wrap text-sm">{response.facilitatorAdvice}</p>
              {#if response.assumptions.length > 0}
                <h4 class="mt-4 text-sm font-semibold">Assumptions</h4>
                <ul class="mt-2 list-disc space-y-1 pl-5 text-sm">
                  {#each response.assumptions as item}<li>{item}</li>{/each}
                </ul>
              {/if}
              {#if response.uncertainties.length > 0}
                <h4 class="mt-4 text-sm font-semibold">Uncertainties</h4>
                <ul class="mt-2 list-disc space-y-1 pl-5 text-sm">
                  {#each response.uncertainties as item}<li>{item}</li>{/each}
                </ul>
              {/if}
              {#if response.safetyFlags.length > 0}
                <p class="text-warning mt-4 text-sm">
                  Safety flags: {response.safetyFlags.join(', ')}
                </p>
              {/if}
            </section>

            <section
              class="border-border bg-surface rounded-xl border p-4"
              data-participant-safe-draft
            >
              <h3 class="font-semibold">Participant-safe draft</h3>
              <p class="text-muted mt-2 text-sm">
                Editable review copy in this Presenter tab only. It is never sent to the participant
                or written to the Scenario.
              </p>
              <textarea
                class="border-border bg-surface-2 mt-3 min-h-40 w-full rounded-lg border p-3 text-sm"
                bind:value={participantSafeDraft}
                aria-label="Editable participant-safe draft"
              ></textarea>
            </section>
          {/if}
        </div>
      </div>
    </div>
  </div>
{/if}

{#if scenario}
  <FacilitatorScenarioContextDialog
    open={open && scenarioContextOpen}
    scenarioId={scenario.id}
    scenarioTitle={scenario.meta.title}
    onclose={closeScenarioContext}
    {confirmProtected}
  />
{/if}

<style>
  [hidden] {
    display: none !important;
  }
  summary {
    min-height: 2.75rem;
    align-content: center;
  }
  summary:focus-visible {
    outline: 3px solid rgb(var(--accent) / 0.35);
    outline-offset: 2px;
  }
  .btn-primary,
  .btn-secondary {
    display: inline-flex;
    min-height: 2.75rem;
    min-width: 2.75rem;
    align-items: center;
    justify-content: center;
    border: 1px solid transparent;
    border-radius: 0.625rem;
    padding: 0.625rem 1rem;
    font-size: 0.875rem;
    font-weight: 650;
    line-height: 1.25rem;
    text-align: center;
  }
  .btn-primary {
    background: rgb(var(--accent));
    color: rgb(var(--accent-fg));
  }
  .btn-secondary {
    border-color: rgb(var(--border-strong));
    background: rgb(var(--surface));
    color: rgb(var(--fg));
  }
  .chip {
    display: inline-flex;
    min-height: 2.75rem;
    align-items: center;
    border: 1px solid rgb(var(--border-strong));
    border-radius: 9999px;
    background: rgb(var(--surface));
    padding: 0.375rem 0.875rem;
    font-size: 0.875rem;
    color: rgb(var(--fg));
  }
  .chip[data-selected='true'] {
    border-color: rgb(var(--accent));
    background: rgb(var(--accent) / 0.1);
  }
  .chip:disabled {
    cursor: not-allowed;
    opacity: 0.45;
  }
  .chip:focus-visible,
  .btn-primary:focus-visible,
  .btn-secondary:focus-visible,
  textarea:focus-visible {
    outline: 3px solid rgb(var(--accent) / 0.35);
    outline-offset: 2px;
  }
  .btn-primary:disabled,
  .btn-secondary:disabled {
    cursor: not-allowed;
    opacity: 0.45;
  }
</style>
