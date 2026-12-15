<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { initDeployConfig } from '@/lib/deployConfig';
  import {
    getSourceComposition,
    resolveSourceInComposition,
    type MarketplaceSource,
  } from '@/lib/marketplace';
  import { deleteScenario, getScenarios, saveScenario } from '@/lib/storage';
  import {
    EncryptedCampaignConsumerError,
    encryptedCampaignScenarioMedia,
    findEncryptedCampaignTrustAnchor,
    inspectEncryptedCampaignScenario,
    normalizeEncryptedCampaignSourceUrl,
    prepareEncryptedCampaign,
    restorePreparedEncryptedCampaign,
    unlockPreparedEncryptedCampaign,
    type CampaignProvenance,
    type EncryptedCampaignSession,
    type PreparedEncryptedCampaign,
  } from '@/lib/encryptedMarketplaceConsumer';
  import { forgetCampaignUnlock } from '@/lib/encryptedMarketplaceRemember';
  import {
    rollbackTransferredEncryptedCampaignMedia,
    transferEncryptedCampaignScenarioMedia,
    type TransferEncryptedCampaignMediaResult,
  } from '@/lib/encryptedMarketplaceMedia';
  import { confirmAction } from '@/stores/confirmStore';
  import { withdrawnLifecycleSentence } from '@/lib/sourceLifecyclePresentation';
  import { ConfirmDialog } from '@/lib/ui';
  import SourceLifecycleNotice from './SourceLifecycleNotice.svelte';
  import { canonicalizeSourceUrl } from '@/lib/canonicalSourceUrl';
  import { resolveSourceName } from '@/lib/sourceName';
  import {
    createProtectedScenarioProvenance,
    readScenarioProvenance,
    saveScenarioProvenance,
  } from '@/lib/scenarioProvenance';
  import {
    selectProtectedSavedScenario,
    type ProtectedSavedScenarioSelection,
  } from '@/lib/savedScenarioSelection';
  import {
    readCampaignArrival,
    discardProtectedVisit,
    readProtectedVisit,
  } from '@/lib/protectedNavigation';
  import { createPlayerUrl } from '@/lib/playerLaunch';

  type Phase = 'loading' | 'locked' | 'unlocking' | 'unlocked' | 'source-error';
  type ImportIntent = 'add' | 'play' | 'save-current-revision';

  let phase = $state<Phase>('loading');
  let sourceUrl = $state('');
  let pendingVisit: string | undefined;
  let sourceHost = $state('');
  let focusedEntryId = $state<string | null>(null);
  let prepared = $state<PreparedEncryptedCampaign | null>(null);
  let session = $state<EncryptedCampaignSession | null>(null);
  let password = $state('');
  let remember = $state(false);
  let errorMessage = $state('');
  let sourceError = $state('');
  let busyScenarioId = $state<string | null>(null);
  let busyIntent = $state<ImportIntent | null>(null);
  let transferProgress = $state<number | null>(null);
  let rememberNotice = $state('');
  let addedNotice = $state('');
  let savedSelections = $state<Record<string, ProtectedSavedScenarioSelection>>({});
  let passwordInput = $state<HTMLInputElement | null>(null);
  let shelfElement = $state<HTMLElement | null>(null);
  let registeredSource = $state<MarketplaceSource | null>(null);

  const registeredDisplayName = $derived(
    registeredSource ? resolveSourceName(registeredSource).displayName : null
  );
  const shelfDisplayName = $derived(
    registeredDisplayName ?? session?.catalog.source.name ?? 'Protected source'
  );
  const publishedAsName = $derived(
    session && registeredDisplayName && session.catalog.source.name !== registeredDisplayName
      ? session.catalog.source.name
      : null
  );

  const visibleEntries = $derived.by(() => {
    if (!session) return [];
    if (!focusedEntryId) return session.catalog.entries;
    const focused = session.catalog.entries.find(
      (entry) => entry.ref.scenarioId === focusedEntryId
    );
    return focused ? [focused] : [];
  });

  onMount(async () => {
    // The static document owns recovery so it survives a failed bundle.
    // Never resolve a coordinate or request a bootstrap in that state.
    if (document.documentElement.matches('[data-campaign-storage-blocked], [data-campaign-reopen]'))
      return;
    const arrival = readCampaignArrival();
    focusedEntryId = arrival.entry ?? null;
    try {
      await initDeployConfig();
      const composition = getSourceComposition();
      const sources = composition.sources;
      let rawSource: string | null = null;
      // Read legacy ID links/already-open history entries only. New Sources actions never emit one.
      if (arrival.sourceId != null) {
        const effective = resolveSourceInComposition(arrival.sourceId, composition);
        registeredSource = effective?.sourceKind === 'protected' ? effective : null;
        if (!registeredSource?.url) {
          phase = 'source-error';
          sourceError =
            'This protected source is no longer registered in this browser. Reopen its participant link or add the source again.';
          return;
        }
        rawSource = registeredSource.url;
      } else if (arrival.saved != null) {
        // Navigation only inspects this sidecar; the compatibility getter may delete a corrupt one.
        const record = readScenarioProvenance(arrival.saved);
        const provenance = record.status === 'ready' ? record.provenance : null;
        if (!provenance || (focusedEntryId && provenance.originalScenarioId !== focusedEntryId)) {
          phase = 'source-error';
          sourceError =
            'The protected-source record for this saved Scenario is missing. Reopen the original participant link or open its registered source.';
          return;
        }
        rawSource = provenance.sourceUrl;
      } else if (arrival.visit != null) {
        pendingVisit = arrival.borrowed ? undefined : arrival.visit;
        rawSource = readProtectedVisit(arrival.visit);
      }
      if (!rawSource) {
        phase = 'source-error';
        sourceError =
          'This protected link is missing or has expired in this tab. Reopen the original participant link or open the registered source from Marketplace.';
        return;
      }
      sourceUrl = normalizeEncryptedCampaignSourceUrl(rawSource);
      sourceHost = new URL(sourceUrl).host;
      const canonicalUrl = canonicalizeSourceUrl(sourceUrl);
      registeredSource ??=
        sources.find(
          (source) =>
            source.sourceKind === 'protected' &&
            !!source.url &&
            canonicalizeSourceUrl(source.url) === canonicalUrl
        ) ?? null;
      const anchor = findEncryptedCampaignTrustAnchor(sourceUrl, sources);
      prepared = await prepareEncryptedCampaign(sourceUrl, { ...anchor, observeLifecycle: true });
      const restored = await restorePreparedEncryptedCampaign(prepared);
      if (restored) {
        session = restored;
        refreshAddedScenarios(restored);
        phase = 'unlocked';
        rememberNotice = 'Unlocked with a capability remembered on this browser profile.';
      } else {
        phase = 'locked';
        await tick();
        passwordInput?.focus();
      }
    } catch (error) {
      phase = 'source-error';
      sourceError = sourceFailureMessage(error);
    }
  });

  async function unlock(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!prepared || !password || phase === 'unlocking') return;
    phase = 'unlocking';
    errorMessage = '';
    rememberNotice = '';
    const submittedPassword = password;
    password = '';
    try {
      const unlocked = await unlockPreparedEncryptedCampaign(prepared, submittedPassword, {
        remember,
      });
      session = unlocked;
      refreshAddedScenarios(unlocked);
      phase = 'unlocked';
      if (remember) {
        rememberNotice = unlocked.remembered
          ? 'Unlock remembered on this browser profile.'
          : 'This browser could not store the unlock. It remains available only in this tab.';
      }
    } catch {
      phase = 'locked';
      errorMessage = 'That password or protected source could not be verified. Nothing was saved.';
      await tick();
      passwordInput?.focus();
    }
  }

  function protectedPlayerUrl(savedScenarioId: string, originalScenarioId: string): string {
    if (!session) return createPlayerUrl(savedScenarioId, { kind: 'direct' });
    return createPlayerUrl(savedScenarioId, {
      kind: 'protected-shelf',
      // A saved copy is independent of registration. If its sidecar disappeared
      // while this visit is live, the existing tab checkpoint can still return here.
      ...(readScenarioProvenance(savedScenarioId).status === 'missing' &&
      pendingVisit &&
      pendingVisit !== 'memory-only'
        ? { visit: pendingVisit }
        : { savedId: savedScenarioId }),
      entryId: originalScenarioId,
    });
  }

  async function importScenario(scenarioId: string, intent: ImportIntent): Promise<void> {
    if (!session || busyScenarioId) return;
    const activeSession = session;
    const existingSelection = savedSelections[scenarioId];
    if (intent !== 'save-current-revision' && existingSelection) {
      window.location.assign(
        intent === 'play'
          ? protectedPlayerUrl(existingSelection.scenario.id, scenarioId)
          : '/scenarios'
      );
      return;
    }
    if (
      intent === 'save-current-revision' &&
      (!existingSelection || existingSelection.revisionComparison !== 'different')
    ) {
      errorMessage = 'Reopen this protected source before saving another copy.';
      return;
    }

    busyScenarioId = scenarioId;
    busyIntent = intent;
    transferProgress = null;
    errorMessage = '';
    addedNotice = '';
    let mediaTransfer: TransferEncryptedCampaignMediaResult | null = null;
    let pendingScenarioId: string | null = null;
    try {
      const lifecycle = activeSession.prepared.lifecycleObservation;
      if (lifecycle?.status === 'declared' && lifecycle.state === 'withdrawn') {
        const confirmed = await confirmAction({
          title: 'Add from a withdrawn source?',
          message: withdrawnLifecycleSentence(lifecycle),
          confirmLabel:
            intent === 'play'
              ? 'Add & play anyway'
              : intent === 'save-current-revision'
                ? 'Save another copy anyway'
                : 'Add anyway',
          cancelLabel: 'Cancel',
        });
        if (!confirmed) return;
      }

      const inspection = await inspectEncryptedCampaignScenario(activeSession, scenarioId);
      if (!inspection.ok) {
        errorMessage =
          'This Scenario did not pass Cynario’s import safety checks. Nothing was saved.';
        return;
      }
      const media = encryptedCampaignScenarioMedia(activeSession, scenarioId);
      mediaTransfer = await transferEncryptedCampaignScenarioMedia(activeSession, scenarioId, {
        requestPersistence: media.mediaBytes > 32 * 1024 * 1024,
        onProgress(progress) {
          transferProgress = Math.min(
            100,
            Math.round(
              ((progress.assetIndex +
                progress.receivedCiphertextBytes / progress.totalCiphertextBytes) /
                progress.assetCount) *
                100
            )
          );
        },
      });
      const saved = saveScenario(inspection.scenario);
      if (!saved.persisted) {
        await rollbackTransferredEncryptedCampaignMedia(mediaTransfer);
        mediaTransfer = null;
        deleteScenario(saved.scenario.id);
        errorMessage = 'This Scenario was verified, but the browser could not save it.';
        return;
      }
      pendingScenarioId = saved.scenario.id;
      const provenance = createProtectedScenarioProvenance(
        activeSession,
        saved.scenario.id,
        scenarioId
      );
      if (!saveScenarioProvenance(provenance)) {
        deleteScenario(saved.scenario.id);
        pendingScenarioId = null;
        await rollbackTransferredEncryptedCampaignMedia(mediaTransfer);
        mediaTransfer = null;
        errorMessage =
          'This Scenario was verified, but its protected-source record could not be saved. Nothing was added.';
        return;
      }
      pendingScenarioId = null;
      mediaTransfer = null;
      refreshAddedScenarios(activeSession);
      if (intent === 'play') {
        window.location.assign(protectedPlayerUrl(saved.scenario.id, scenarioId));
      } else {
        addedNotice = `“${saved.scenario.meta.title}” was added to My scenarios with its protected-source record.`;
        if (intent === 'save-current-revision') {
          await tick();
          focusSavedCopyLink(scenarioId);
        }
      }
    } catch {
      if (pendingScenarioId) deleteScenario(pendingScenarioId);
      if (mediaTransfer) await rollbackTransferredEncryptedCampaignMedia(mediaTransfer);
      errorMessage =
        'This Scenario or its media could not be verified and added. Nothing was saved.';
    } finally {
      busyScenarioId = null;
      busyIntent = null;
      transferProgress = null;
    }
  }

  function focusSavedCopyLink(originalScenarioId: string): void {
    const cards = shelfElement?.querySelectorAll<HTMLElement>('[data-protected-scenario-card]');
    const card = [...(cards ?? [])].find(
      (candidate) => candidate.dataset.protectedScenarioCard === originalScenarioId
    );
    card?.querySelector<HTMLAnchorElement>('[data-protected-play-saved]')?.focus();
  }

  function refreshAddedScenarios(activeSession: EncryptedCampaignSession): void {
    const matches: Record<string, ProtectedSavedScenarioSelection> = {};
    const scenarios = getScenarios();
    const currentPublisherIdentity = {
      sourceId: activeSession.prepared.bootstrap.sourceId,
      revision: activeSession.prepared.bootstrap.revision,
    };
    for (const entry of activeSession.catalog.entries) {
      const selection = selectProtectedSavedScenario({
        scenarios,
        sourceUrl: activeSession.prepared.sourceUrl,
        originalScenarioId: entry.ref.scenarioId,
        currentPublisherIdentity,
      });
      if (selection) matches[entry.ref.scenarioId] = selection;
    }
    savedSelections = matches;
    // Save and play both persist provenance before this point. Prefer that durable
    // local record over retaining an address in sessionStorage or a one-use return.
    const saved = focusedEntryId ? matches[focusedEntryId] : Object.values(matches)[0];
    if (pendingVisit && saved) promoteCheckpoint({ saved: saved.scenario.id });
  }

  function promoteCheckpoint(coordinate: { saved: string }): void {
    history.replaceState(
      { campaign: { ...coordinate, entry: focusedEntryId } },
      '',
      location.pathname
    );
    discardProtectedVisit(pendingVisit);
    pendingVisit = undefined;
  }

  async function forgetRememberedUnlock(): Promise<void> {
    if (!sourceUrl) return;
    const forgotten = await forgetCampaignUnlock(sourceUrl);
    if (session) session = { ...session, remembered: false };
    rememberNotice = forgotten
      ? 'Remembered unlock removed. This tab remains open until you leave or reload.'
      : 'This browser could not remove the remembered unlock.';
  }

  function formatBytes(bytes: number): string {
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  }

  function catalogEntryMediaBytes(entry: { mediaBytes?: number }): number {
    return entry.mediaBytes ?? 0;
  }

  function provenanceLabel(provenance: CampaignProvenance): string {
    if (provenance.status === 'verified-pinned-signature') return 'Verified pinned signature';
    if (provenance.status === 'unverified-signature')
      return 'Signed, but publisher key is not pinned';
    return 'Unsigned protected source';
  }

  function provenanceTone(provenance: CampaignProvenance): string {
    return provenance.status === 'verified-pinned-signature'
      ? 'border-success/30 bg-success/10 text-success'
      : 'border-warning/30 bg-warning/10 text-warning';
  }

  function sourceFailureMessage(error: unknown): string {
    if (error instanceof EncryptedCampaignConsumerError) {
      if (error.code === 'signature-required') {
        return 'This source requires a pinned publisher signature, but the required proof is missing.';
      }
      if (error.code === 'signature-invalid') {
        return 'This source requires a pinned publisher signature, and verification failed.';
      }
      if (error.code === 'invalid-source-url') return error.message;
    }
    return 'This protected source could not be loaded safely.';
  }
</script>

<section bind:this={shelfElement} class="mx-auto w-full max-w-6xl px-4 py-8 sm:px-5 sm:py-12">
  {#if phase === 'loading'}
    <div
      class="mx-auto flex min-h-[58vh] max-w-lg flex-col items-center justify-center text-center"
    >
      <span class="h-7 w-7 animate-spin rounded-full border-2 border-border border-t-accent"></span>
      <p class="mt-4 text-sm text-fg-muted">Checking the protected source…</p>
    </div>
  {:else if phase === 'source-error'}
    <div class="mx-auto flex min-h-[58vh] max-w-xl items-center">
      <div class="w-full rounded-2xl border border-warning/35 bg-surface p-6 shadow-xl sm:p-8">
        <div class="text-xs font-bold uppercase tracking-[0.16em] text-warning">
          Protected source unavailable
        </div>
        <h1 class="mt-2 text-2xl font-bold text-fg">This protected source could not be verified</h1>
        {#if sourceHost}<p class="mt-2 font-mono text-xs text-fg-faint">{sourceHost}</p>{/if}
        <p class="mt-4 text-sm leading-relaxed text-fg-muted">{sourceError}</p>
        <p class="mt-3 text-xs text-fg-faint">No password was requested and nothing was saved.</p>
        <a
          href="/marketplace/sources"
          class="mt-6 inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-strong px-4 text-sm font-semibold text-fg hover:bg-surface-2"
        >
          Open Marketplace sources
        </a>
      </div>
    </div>
  {:else if (phase === 'locked' || phase === 'unlocking') && prepared}
    <div class="mx-auto grid min-h-[58vh] max-w-4xl items-center gap-8 lg:grid-cols-[1fr_1.05fr]">
      <div class="px-1">
        <div class="text-xs font-bold uppercase tracking-[0.16em] text-accent">
          Protected source
        </div>
        <h1 class="mt-3 text-3xl font-bold tracking-tight text-fg sm:text-4xl">
          {registeredDisplayName ?? 'Unlock on this device'}
        </h1>
        {#if registeredDisplayName}
          <p class="mt-2 text-sm font-semibold text-fg">Unlock on this device</p>
        {/if}
        <p class="mt-4 max-w-md text-sm leading-relaxed text-fg-muted sm:text-base">
          The source files are public ciphertext. Your password unlocks them locally in this tab; it
          is never accepted from the link.
        </p>
        <dl class="mt-6 space-y-3 text-sm">
          <div>
            <dt class="text-xs font-semibold uppercase tracking-wide text-fg-faint">Source host</dt>
            <dd class="mt-1 break-all font-mono text-fg">{sourceHost}</dd>
          </div>
          <div>
            <dt class="text-xs font-semibold uppercase tracking-wide text-fg-faint">Provenance</dt>
            <dd class="mt-1">
              <span
                class={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${provenanceTone(prepared.provenance)}`}
              >
                {provenanceLabel(prepared.provenance)}
              </span>
            </dd>
          </div>
        </dl>
        {#if prepared.lifecycleObservation}
          <SourceLifecycleNotice observation={prepared.lifecycleObservation} class="mt-5" />
        {/if}
      </div>

      <form
        onsubmit={unlock}
        class="rounded-2xl border border-border-strong bg-surface p-5 shadow-xl sm:p-7"
      >
        <label for="campaign-password" class="text-sm font-semibold text-fg"
          >Protected source password</label
        >
        <input
          bind:this={passwordInput}
          bind:value={password}
          id="campaign-password"
          name="campaign-password"
          type="password"
          autocomplete="current-password"
          required
          disabled={phase === 'unlocking'}
          class="mt-2 min-h-[48px] w-full rounded-xl border border-border-strong bg-inset px-3.5 text-base text-fg outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/25"
        />
        <p class="mt-2 text-xs leading-relaxed text-fg-faint">
          Default: keep unlocked only for this tab. Closing or reloading requires the password
          again.
        </p>

        <label
          class="mt-5 flex min-h-[44px] cursor-pointer items-start gap-3 rounded-xl border border-border bg-surface-2/50 p-3"
        >
          <input
            bind:checked={remember}
            type="checkbox"
            class="mt-1 h-4 w-4 rounded border-border-strong accent-[rgb(var(--accent))]"
            disabled={phase === 'unlocking'}
          />
          <span>
            <span class="block text-sm font-semibold text-fg">Remember on this browser profile</span
            >
            <span class="mt-0.5 block text-xs leading-relaxed text-fg-muted">
              Anyone controlling this browser profile and Cynario origin can use the remembered
              unlock. The password itself is never stored.
            </span>
          </span>
        </label>

        {#if errorMessage}
          <p
            class="mt-4 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2.5 text-sm text-warning"
            role="alert"
          >
            {errorMessage}
          </p>
        {/if}

        <button
          type="submit"
          disabled={!password || phase === 'unlocking'}
          class="mt-5 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-accent px-4 text-sm font-bold text-accent-fg transition hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-55"
        >
          {phase === 'unlocking' ? 'Unlocking securely…' : 'Unlock protected source'}
        </button>
      </form>
    </div>
  {:else if phase === 'unlocked' && session && focusedEntryId && visibleEntries.length === 0}
    <div class="mx-auto flex min-h-[58vh] max-w-xl items-center">
      <div class="w-full rounded-2xl border border-warning/35 bg-surface p-6 shadow-xl sm:p-8">
        <div class="text-xs font-bold uppercase tracking-[0.16em] text-warning">
          Scenario unavailable
        </div>
        <h1 class="mt-2 text-2xl font-bold text-fg">Scenario not found</h1>
        <p class="mt-4 text-sm leading-relaxed text-fg-muted">
          This participant link does not match a Scenario in the verified protected source. No other
          Scenarios were shown or saved.
        </p>
        <a
          href="/"
          class="mt-6 inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-strong px-4 text-sm font-semibold text-fg hover:bg-surface-2"
        >
          Back to home
        </a>
      </div>
    </div>
  {:else if phase === 'unlocked' && session}
    <div>
      <div
        class="flex flex-col gap-5 border-b border-border pb-6 sm:flex-row sm:items-end sm:justify-between"
      >
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-xs font-bold uppercase tracking-[0.16em] text-accent"
              >Protected source</span
            >
            <span
              class={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${provenanceTone(session.prepared.provenance)}`}
            >
              {provenanceLabel(session.prepared.provenance)}
            </span>
          </div>
          <h1 class="mt-2 text-2xl font-bold tracking-tight text-fg sm:text-3xl">
            {shelfDisplayName}
          </h1>
          {#if publishedAsName}
            <p class="mt-1 text-sm text-fg-muted" data-protected-published-as>
              Published as “{publishedAsName}”
            </p>
          {/if}
          {#if session.catalog.source.note}
            <p class="mt-3 max-w-2xl text-sm leading-relaxed text-fg-muted">
              {session.catalog.source.note}
            </p>
          {/if}
          <details class="mt-3 text-xs text-fg-faint" data-protected-security-details>
            <summary class="min-h-[32px] cursor-pointer content-center font-semibold text-fg-muted">
              Security details
            </summary>
            <dl class="mt-2 grid gap-2 rounded-lg border border-border bg-surface-2/45 p-3">
              <div class="min-w-0">
                <dt class="font-semibold">Source URL</dt>
                <dd class="mt-0.5 break-all font-mono text-fg">{sourceUrl}</dd>
              </div>
              <div class="min-w-0">
                <dt class="font-semibold">Publisher source ID</dt>
                <dd class="mt-0.5 break-all font-mono text-fg">
                  <bdi>{session.prepared.bootstrap.sourceId}</bdi>
                </dd>
              </div>
              {#if session.prepared.provenance.fingerprint}
                <div class="min-w-0">
                  <dt class="font-semibold">Verified key fingerprint</dt>
                  <dd class="mt-0.5 break-all font-mono text-fg">
                    <bdi>{session.prepared.provenance.fingerprint}</bdi>
                  </dd>
                </div>
              {/if}
            </dl>
          </details>
        </div>
        {#if session.remembered}
          <button
            type="button"
            onclick={forgetRememberedUnlock}
            class="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg border border-border-strong px-3.5 text-sm font-semibold text-fg hover:bg-surface-2"
          >
            Forget unlock
          </button>
        {/if}
      </div>

      {#if session.prepared.lifecycleObservation}
        <SourceLifecycleNotice observation={session.prepared.lifecycleObservation} class="mt-4" />
      {/if}

      {#if rememberNotice}
        <p
          class="mt-4 rounded-lg border border-border bg-surface-2 px-3 py-2.5 text-sm text-fg-muted"
          role="status"
        >
          {rememberNotice}
        </p>
      {/if}
      {#if addedNotice}
        <p
          class="mt-4 rounded-lg border border-success/30 bg-success/10 px-3 py-2.5 text-sm text-success"
          role="status"
        >
          {addedNotice}
        </p>
      {/if}
      {#if errorMessage}
        <p
          class="mt-4 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2.5 text-sm text-warning"
          role="alert"
        >
          {errorMessage}
        </p>
      {/if}

      <div class="mt-7 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 class="text-lg font-bold text-fg">Scenarios</h2>
          <p class="mt-1 text-sm text-fg-muted">
            Decrypted only when you open one, then checked through Cynario’s normal import gate.
          </p>
        </div>
        <div class="mt-2 text-xs text-fg-faint sm:mt-0">
          {visibleEntries.length}
          {visibleEntries.length === 1 ? 'scenario' : 'scenarios'}
        </div>
      </div>

      <div class="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {#each visibleEntries as entry (entry.ref.scenarioId)}
          {@const savedSelection = savedSelections[entry.ref.scenarioId]}
          {@const addedId = savedSelection?.scenario.id}
          {@const revisionDifference = savedSelection?.revisionComparison === 'different'}
          <article
            data-protected-scenario-card={entry.ref.scenarioId}
            class="flex min-w-0 flex-col rounded-2xl border border-border bg-surface p-5 shadow-sm"
          >
            <div class="flex flex-wrap items-center gap-2">
              <span
                class="rounded-full bg-surface-2 px-2.5 py-1 text-[11px] font-semibold text-fg-muted"
              >
                {entry.sceneModes.text}
              </span>
              <span class="text-xs text-fg-faint">~{entry.estimatedMinutes} min</span>
            </div>
            <h3 class="mt-4 text-lg font-bold leading-snug text-fg">{entry.title}</h3>
            {#if entry.description}
              <p class="mt-2 line-clamp-3 text-sm leading-relaxed text-fg-muted">
                {entry.description}
              </p>
            {/if}
            {#if entry.tags.length}
              <div class="mt-4 flex flex-wrap gap-1.5">
                {#each entry.tags.slice(0, 4) as tag}
                  <span class="rounded-md border border-border px-2 py-1 text-[11px] text-fg-faint"
                    >{tag}</span
                  >
                {/each}
              </div>
            {/if}
            {#if catalogEntryMediaBytes(entry) > 0}
              <p class="mt-4 text-xs leading-relaxed text-fg-faint">
                Includes {formatBytes(catalogEntryMediaBytes(entry))} of protected media. It downloads,
                verifies, and saves locally before Play opens.
              </p>
            {/if}
            {#if addedId && savedSelection}
              {#if revisionDifference}
                <div
                  data-saved-revision-notice
                  class="mt-5 rounded-xl border border-border bg-surface-2/55 px-3.5 py-3 text-sm text-fg-muted"
                >
                  <p class="leading-relaxed">
                    Your saved copy came from a different source revision.
                  </p>
                  <details class="mt-1.5">
                    <summary
                      class="min-h-[44px] cursor-pointer content-center font-semibold text-fg"
                      >Details</summary
                    >
                    <dl class="mt-2 grid gap-2 border-t border-border pt-2 text-xs">
                      <div class="min-w-0">
                        <dt class="font-semibold text-fg-faint">Saved copy</dt>
                        <dd class="mt-0.5 min-w-0">
                          <bdi class="block whitespace-pre-wrap break-all font-mono text-fg"
                            >{savedSelection.savedPublisherIdentity.revision}</bdi
                          >
                        </dd>
                      </div>
                      <div class="min-w-0">
                        <dt class="font-semibold text-fg-faint">Source now declares</dt>
                        <dd class="mt-0.5 min-w-0">
                          <bdi class="block whitespace-pre-wrap break-all font-mono text-fg"
                            >{session.prepared.bootstrap.revision}</bdi
                          >
                        </dd>
                      </div>
                    </dl>
                  </details>
                </div>
              {/if}
              <div
                class={`mt-5 grid gap-2 ${revisionDifference ? 'grid-cols-1' : 'sm:grid-cols-2'}`}
              >
                <a
                  data-protected-play-saved
                  href={protectedPlayerUrl(addedId, entry.ref.scenarioId)}
                  class="inline-flex min-h-[46px] min-w-0 items-center justify-center rounded-xl bg-accent px-4 py-2 text-center text-sm font-bold leading-snug text-accent-fg transition hover:bg-accent-strong"
                >
                  Play saved copy
                </a>
                {#if revisionDifference}
                  <button
                    type="button"
                    onclick={() => importScenario(entry.ref.scenarioId, 'save-current-revision')}
                    disabled={busyScenarioId !== null}
                    class="inline-flex min-h-[46px] w-full min-w-0 items-center justify-center rounded-xl border border-border-strong px-4 py-2 text-center text-sm font-bold leading-snug text-fg transition hover:bg-surface-2 disabled:cursor-wait disabled:opacity-60"
                  >
                    {busyScenarioId === entry.ref.scenarioId &&
                    busyIntent === 'save-current-revision'
                      ? transferProgress === null
                        ? 'Verifying…'
                        : `Downloading… ${transferProgress}%`
                      : 'Save this revision as another copy'}
                  </button>
                {/if}
                <a
                  href="/scenarios"
                  class={`inline-flex min-h-[46px] items-center justify-center rounded-xl px-4 text-sm font-semibold text-fg-muted transition hover:bg-surface-2 hover:text-fg ${revisionDifference ? 'border border-transparent' : 'border border-border-strong'}`}
                >
                  Go to My scenarios
                </a>
              </div>
            {:else}
              <div class="mt-5 grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onclick={() => importScenario(entry.ref.scenarioId, 'add')}
                  disabled={busyScenarioId !== null}
                  class="inline-flex min-h-[46px] items-center justify-center rounded-xl border border-border-strong px-4 text-sm font-bold text-fg transition hover:bg-surface-2 disabled:cursor-wait disabled:opacity-60"
                >
                  {busyScenarioId === entry.ref.scenarioId && busyIntent === 'add'
                    ? transferProgress === null
                      ? 'Verifying…'
                      : `Downloading… ${transferProgress}%`
                    : 'Add to My scenarios'}
                </button>
                <button
                  type="button"
                  onclick={() => importScenario(entry.ref.scenarioId, 'play')}
                  disabled={busyScenarioId !== null}
                  class="inline-flex min-h-[46px] items-center justify-center rounded-xl bg-accent px-4 text-sm font-bold text-accent-fg transition hover:bg-accent-strong disabled:cursor-wait disabled:opacity-60"
                >
                  {busyScenarioId === entry.ref.scenarioId && busyIntent === 'play'
                    ? transferProgress === null
                      ? 'Verifying…'
                      : `Downloading… ${transferProgress}%`
                    : 'Open & play'}
                </button>
              </div>
            {/if}
          </article>
        {/each}
      </div>
    </div>
  {/if}
</section>

<ConfirmDialog />
