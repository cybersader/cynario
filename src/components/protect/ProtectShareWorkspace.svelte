<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { scenarios, loadScenarios } from '@/stores/scenarioStore';
  import { Button, Input, Badge, ConfirmDialog, IconButton } from '@/lib/ui';
  import ArtifactRow from './ArtifactRow.svelte';
  import { confirmAction } from '@/stores/confirmStore';
  import { getAsset } from '@/lib/assets/assetStore';
  import { formatBytes } from '@/lib/sourceBundle';
  import { getOrCreateIdentity, loadIdentity, type Identity } from '@/lib/identity';
  import { publishProtectedSourceWithMedia } from '@/lib/encryptedMarketplacePublish';
  import { generateProtectedPassphrase } from '@/lib/protectedPassphrase';
  import { createBrowserProtectedPackageOutput } from '@/lib/protectedPackageDownload';
  import {
    buildProtectedParticipantInstructions,
    buildProtectedParticipantLink,
    createOpaqueProtectedSourceIdentifiers,
    inspectProtectedSelection,
    protectedPackageFilename,
    protectedPublisherFingerprint,
    verifyHostedProtectedSource,
    type ProtectedSelectionReport,
    type VerifyHostedProtectedSourceResult,
  } from '@/lib/protectedSourceAuthoring';

  type Stage = 1 | 2 | 3 | 4;
  type PackageState = 'idle' | 'building' | 'ready' | 'error';
  type VerifyState = 'idle' | 'checking' | 'verified' | 'error';

  let stage = $state<Stage>(1);
  let focusedScenarioId = $state<string | null>(null);
  let focusedScenarioMissing = $state(false);
  let selectedIds = $state<Set<string>>(new Set());
  let selectionReport = $state<ProtectedSelectionReport | null>(null);
  let selectionBusy = $state(false);
  let selectionError = $state('');
  let selectionVersion = 0;
  let protectedDisclosureGranted = $state(false);

  let sourceName = $state('Protected scenarios');
  let generatedPassphrase = $state('');
  let customPassword = $state(false);
  let customPassphrase = $state('');
  let customPassphraseConfirm = $state('');
  let identity = $state<Identity | null>(null);
  let identityFingerprint = $state('');
  let identityBusy = $state(false);
  let identityError = $state('');
  let signingDetailsOpen = $state(false);
  let identifiers = $state(createOpaqueProtectedSourceIdentifiers());

  let packageState = $state<PackageState>('idle');
  let packageError = $state('');
  let packageMediaBytes = $state(0);
  let packageMode = $state<'opfs' | 'memory' | null>(null);
  let packageController: AbortController | null = null;

  let hostedSourceUrl = $state('');
  let verifyState = $state<VerifyState>('idle');
  let verifyError = $state('');
  let verification = $state<VerifyHostedProtectedSourceResult | null>(null);
  let participantLink = $state('');
  let verifyController: AbortController | null = null;
  let copied = $state<string | null>(null);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;

  const selectedScenarios = $derived($scenarios.filter((scenario) => selectedIds.has(scenario.id)));
  const focusedScenario = $derived(
    focusedScenarioId
      ? ($scenarios.find((scenario) => scenario.id === focusedScenarioId) ?? null)
      : null
  );
  const isFocusedFlow = $derived(focusedScenarioId !== null);
  const passphrase = $derived(customPassword ? customPassphrase : generatedPassphrase);
  const passwordValid = $derived(
    !customPassword ||
      (Array.from(customPassphrase.normalize('NFC')).length >= 16 &&
        customPassphrase === customPassphraseConfirm)
  );
  const selectionReady = $derived(
    selectedIds.size > 0 &&
      !!selectionReport &&
      !selectionBusy &&
      selectionReport.missing.length === 0 &&
      (selectionReport.protectedScenarioIds.length === 0 || protectedDisclosureGranted)
  );
  const canLeaveChoose = $derived(selectionReady);
  const canLeaveProtect = $derived(
    selectionReady &&
      sourceName.trim().length > 0 &&
      passphrase.length >= 16 &&
      passwordValid &&
      !!identity
  );

  onMount(() => {
    loadScenarios();
    generatedPassphrase = generateProtectedPassphrase();
    const existing = loadIdentity();
    if (existing) void setIdentity(existing);
    const requestedId = new URL(window.location.href).searchParams.get('scenario');
    if (requestedId) {
      focusedScenarioId = requestedId;
      const requestedScenario = $scenarios.find((scenario) => scenario.id === requestedId);
      if (!requestedScenario) {
        focusedScenarioMissing = true;
        return;
      }
      selectedIds = new Set([requestedId]);
      sourceName = requestedScenario.meta.title;
      stage = 2;
    }
    void refreshSelection(selectedIds);
  });

  onDestroy(() => {
    packageController?.abort();
    verifyController?.abort();
    clearTimeout(copyTimer);
    generatedPassphrase = '';
    customPassphrase = '';
    customPassphraseConfirm = '';
  });

  function toggleScenario(id: string) {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    selectedIds = next;
    protectedDisclosureGranted = false;
    resetAfterSelection();
    void refreshSelection(next);
  }

  function selectAll() {
    const next = new Set($scenarios.map((scenario) => scenario.id));
    selectedIds = next;
    protectedDisclosureGranted = false;
    resetAfterSelection();
    void refreshSelection(next);
  }

  function clearSelection() {
    selectedIds = new Set();
    protectedDisclosureGranted = false;
    resetAfterSelection();
    void refreshSelection(selectedIds);
  }

  async function refreshSelection(ids: Set<string>) {
    const version = ++selectionVersion;
    selectionBusy = true;
    selectionError = '';
    try {
      const selected = $scenarios.filter((scenario) => ids.has(scenario.id));
      const report = await inspectProtectedSelection(selected);
      if (version === selectionVersion) selectionReport = report;
    } catch (error) {
      if (version === selectionVersion) {
        selectionReport = null;
        selectionError =
          error instanceof Error ? error.message : 'Could not inspect this selection.';
      }
    } finally {
      if (version === selectionVersion) selectionBusy = false;
    }
  }

  async function allowProtectedCopies() {
    const count = selectionReport?.protectedScenarioIds.length ?? 0;
    if (count === 0) return;
    const allowed = await confirmAction({
      title: 'Re-protect protected-source scenarios?',
      message: `This creates ${count === 1 ? 'a new transferable copy' : `${count} new transferable copies`} outside the original protected source. Only continue if you are allowed to redistribute the content. The new link cannot provide DRM or revoke copies already opened.`,
      confirmLabel: 'Allow this package',
    });
    protectedDisclosureGranted = allowed;
  }

  async function setIdentity(next: Identity) {
    identity = next;
    identityFingerprint = await protectedPublisherFingerprint(next.publicKey);
  }

  async function ensureIdentity() {
    identityBusy = true;
    identityError = '';
    try {
      await setIdentity(await getOrCreateIdentity());
    } catch (error) {
      identityError =
        error instanceof Error ? error.message : 'Could not create a publisher identity.';
    } finally {
      identityBusy = false;
    }
  }

  function regeneratePassphrase() {
    generatedPassphrase = generateProtectedPassphrase();
    resetPackage();
  }

  async function buildPackage() {
    if (!canLeaveProtect || selectedScenarios.length === 0 || !identity) return;
    packageController?.abort();
    packageController = new AbortController();
    packageState = 'building';
    packageError = '';
    packageMediaBytes = 0;
    packageMode = null;
    verifyState = 'idle';
    verification = null;
    participantLink = '';
    let output: Awaited<ReturnType<typeof createBrowserProtectedPackageOutput>> | null = null;
    try {
      const buildIdentifiers = {
        sourceId: identifiers.sourceId,
        revision: createOpaqueProtectedSourceIdentifiers().revision,
      };
      identifiers = buildIdentifiers;
      output = await createBrowserProtectedPackageOutput(protectedPackageFilename(sourceName));
      packageMode = output.mode;
      const result = await publishProtectedSourceWithMedia(
        selectedScenarios,
        {
          id: buildIdentifiers.sourceId,
          revision: buildIdentifiers.revision,
          name: sourceName.trim(),
          trust: 'community',
        },
        {
          passphrase,
          identity,
          keyId: `publisher-${identityFingerprint.slice(0, 16)}`,
          sink: output.sink,
          resolveAsset: getAsset,
          signal: packageController.signal,
        }
      );
      packageMediaBytes = result.mediaBytes;
      await output.finish();
      packageState = 'ready';
      stage = 4;
    } catch (error) {
      packageState = 'error';
      packageError =
        error instanceof Error ? error.message : 'The protected package could not be created.';
    } finally {
      await output?.cleanup().catch(() => undefined);
      packageController = null;
    }
  }

  function cancelPackage() {
    packageController?.abort();
  }

  async function verifyHosted() {
    if (!identity || !hostedSourceUrl.trim()) return;
    verifyController?.abort();
    verifyController = new AbortController();
    verifyState = 'checking';
    verifyError = '';
    verification = null;
    participantLink = '';
    try {
      verification = await verifyHostedProtectedSource({
        sourceUrl: hostedSourceUrl.trim(),
        passphrase,
        publicKey: identity.publicKey,
        signal: verifyController.signal,
      });
      hostedSourceUrl = verification.sourceUrl;
      participantLink = buildProtectedParticipantLink(
        verification.sourceUrl,
        undefined,
        selectedScenarios.length === 1 ? selectedScenarios[0]?.id : undefined
      );
      verifyState = 'verified';
    } catch (error) {
      verifyState = 'error';
      verifyError =
        error instanceof Error
          ? error.message
          : 'The hosted protected source could not be verified.';
    } finally {
      verifyController = null;
    }
  }

  function cancelVerify() {
    verifyController?.abort();
  }

  function targetedParticipantLink(scenarioId: string): string {
    if (!verification) return '';
    return buildProtectedParticipantLink(verification.sourceUrl, undefined, scenarioId);
  }

  async function copyParticipantInstructions(scenarioId: string): Promise<void> {
    const link = targetedParticipantLink(scenarioId);
    if (!link) return;
    await copyArtifact(`instructions:${scenarioId}`, buildProtectedParticipantInstructions(link));
  }

  async function copyArtifact(kind: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      copied = kind;
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => (copied = null), 1800);
    } catch {
      copied = null;
    }
  }

  function goToStage(next: Stage) {
    stage = next;
  }

  function resetAfterSelection() {
    resetPackage();
    identifiers = createOpaqueProtectedSourceIdentifiers();
  }

  function resetPackage() {
    packageController?.abort();
    verifyController?.abort();
    packageState = 'idle';
    packageError = '';
    packageMediaBytes = 0;
    packageMode = null;
    verifyState = 'idle';
    verifyError = '';
    verification = null;
    participantLink = '';
  }
</script>

<div class="space-y-6">
  {#if focusedScenarioMissing}
    <section
      class="rounded-2xl border border-border bg-surface px-5 py-10 text-center shadow-sm sm:px-6"
    >
      <h2 class="text-xl font-semibold text-fg">Scenario not found</h2>
      <p class="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-fg-muted">
        This Protect &amp; share action points to a Scenario that is no longer in this browser's
        library. Nothing else was selected in its place.
      </p>
      <a
        href="/scenarios"
        class="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-md bg-accent px-3.5 py-2 text-sm font-semibold text-accent-fg"
        >Back to My scenarios</a
      >
    </section>
  {/if}

  {#if !focusedScenarioMissing}
    <ol
      class="grid gap-2 {isFocusedFlow ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-4'}"
      aria-label="Protect and share steps"
    >
      {#each isFocusedFlow ? [{ number: 2, label: 'Protect' }, { number: 3, label: 'Package' }, { number: 4, label: 'Verify & share' }] : [{ number: 1, label: 'Choose' }, { number: 2, label: 'Protect' }, { number: 3, label: 'Package' }, { number: 4, label: 'Verify & share' }] as item}
        <li>
          <button
            type="button"
            class="flex min-h-[44px] w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors {stage ===
            item.number
              ? 'border-accent bg-accent/10 text-fg'
              : item.number < stage
                ? 'border-success/30 bg-success/[0.05] text-fg-muted'
                : 'border-border bg-surface text-fg-faint'}"
            disabled={item.number > stage}
            onclick={() => item.number < stage && goToStage(item.number as Stage)}
          >
            <span
              class="grid h-6 w-6 flex-none place-items-center rounded-full text-xs font-bold {item.number <=
              stage
                ? 'bg-accent text-accent-fg'
                : 'bg-surface-2 text-fg-faint'}">{item.number}</span
            >
            <span class="font-medium">{item.label}</span>
          </button>
        </li>
      {/each}
    </ol>
  {/if}

  {#if !focusedScenarioMissing && stage === 1}
    <section class="rounded-2xl border border-border bg-surface shadow-sm">
      <header class="border-b border-border px-5 py-4 sm:px-6">
        <p class="text-[11px] font-bold uppercase tracking-wider text-accent-strong">Step 1</p>
        <h2 class="mt-1 text-xl font-semibold text-fg">Choose what travels</h2>
        <p class="mt-1 max-w-2xl text-sm leading-relaxed text-fg-muted">
          Cynario checks every referenced upload before protection starts. Shared media is included
          once, even when several Scenarios use it.
        </p>
      </header>

      <div class="space-y-4 p-5 sm:p-6">
        {#if $scenarios.length === 0}
          <div class="rounded-xl border border-dashed border-border px-5 py-10 text-center">
            <p class="font-medium text-fg">Your library is empty</p>
            <p class="mt-1 text-sm text-fg-muted">
              Create or import a Scenario before protecting it.
            </p>
            <a
              href="/scenarios"
              class="mt-4 inline-flex rounded-md bg-accent px-3.5 py-2 text-sm font-semibold text-accent-fg"
              >Go to My scenarios</a
            >
          </div>
        {:else}
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p class="text-sm text-fg-muted">{selectedIds.size} of {$scenarios.length} selected</p>
            <div class="flex gap-1.5">
              <Button variant="ghost" size="sm" onclick={selectAll}>Select all</Button>
              <Button variant="ghost" size="sm" onclick={clearSelection}>Clear</Button>
            </div>
          </div>

          <div class="grid gap-2 sm:grid-cols-2">
            {#each $scenarios as scenario (scenario.id)}
              <label
                class="flex min-h-[64px] cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-3 transition-colors {selectedIds.has(
                  scenario.id
                )
                  ? 'border-accent bg-accent/[0.07]'
                  : 'border-border bg-inset/40 hover:border-border-strong'}"
              >
                <input
                  type="checkbox"
                  class="mt-1 h-4 w-4 rounded border-border-strong accent-cynario-600"
                  checked={selectedIds.has(scenario.id)}
                  onchange={() => toggleScenario(scenario.id)}
                />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm font-semibold text-fg"
                    >{scenario.meta.title}</span
                  >
                  <span class="mt-0.5 block text-xs text-fg-muted">
                    {scenario.nodes.length} Scenes{#if scenario.meta.tags?.length},
                      {scenario.meta.tags.slice(0, 2).join(', ')}{/if}
                  </span>
                </span>
              </label>
            {/each}
          </div>
        {/if}

        {#if selectionBusy}
          <div class="rounded-xl border border-border bg-inset px-4 py-3 text-sm text-fg-muted">
            Checking local media…
          </div>
        {:else if selectionError}
          <div
            class="rounded-xl border border-failure/30 bg-failure/[0.06] px-4 py-3 text-sm text-failure"
          >
            {selectionError}
          </div>
        {:else if selectionReport && selectedIds.size > 0}
          <div class="grid gap-3 sm:grid-cols-3">
            <div class="rounded-xl border border-border bg-inset px-4 py-3">
              <p class="text-[11px] font-bold uppercase tracking-wider text-fg-faint">Scenarios</p>
              <p class="mt-1 text-lg font-semibold text-fg">{selectionReport.scenarioCount}</p>
            </div>
            <div class="rounded-xl border border-border bg-inset px-4 py-3">
              <p class="text-[11px] font-bold uppercase tracking-wider text-fg-faint">
                Local media
              </p>
              <p class="mt-1 text-lg font-semibold text-fg">{selectionReport.assetCount}</p>
            </div>
            <div class="rounded-xl border border-border bg-inset px-4 py-3">
              <p class="text-[11px] font-bold uppercase tracking-wider text-fg-faint">Media size</p>
              <p class="mt-1 text-lg font-semibold text-fg">
                {formatBytes(selectionReport.mediaBytes)}
              </p>
            </div>
          </div>

          {#if selectionReport.missing.length > 0}
            <div class="rounded-xl border border-failure/30 bg-failure/[0.06] px-4 py-3.5">
              <p class="text-sm font-semibold text-fg">Missing uploads block this package</p>
              <ul class="mt-2 space-y-1 text-xs text-fg-muted">
                {#each selectionReport.missing.slice(0, 6) as missing}
                  <li>
                    <b class="text-fg">{missing.scenarioTitle}</b>, Scene {missing.nodeId}, {missing.field}
                  </li>
                {/each}
              </ul>
            </div>
          {/if}

          {#if selectionReport.protectedScenarioIds.length > 0}
            <div
              class="flex flex-col gap-3 rounded-xl border border-warning/30 bg-warning/[0.06] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <p class="text-sm font-semibold text-fg">
                  {selectionReport.protectedScenarioIds.length} protected-source
                  {selectionReport.protectedScenarioIds.length === 1 ? 'Scenario' : 'Scenarios'} selected
                </p>
                <p class="mt-0.5 text-xs leading-relaxed text-fg-muted">
                  Re-protection creates a new transferable copy. Permission is advisory, not DRM.
                </p>
              </div>
              {#if protectedDisclosureGranted}
                <Badge tone="success">Allowed for this package</Badge>
              {:else}
                <Button variant="secondary" size="sm" onclick={allowProtectedCopies}
                  >Review disclosure</Button
                >
              {/if}
            </div>
          {/if}
        {/if}
      </div>

      <footer class="flex justify-end border-t border-border bg-inset/40 px-5 py-4 sm:px-6">
        <Button class="min-h-[44px]" disabled={!canLeaveChoose} onclick={() => goToStage(2)}
          >Continue to protect</Button
        >
      </footer>
    </section>
  {:else if stage === 2}
    <section class="rounded-2xl border border-border bg-surface shadow-sm">
      <header class="border-b border-border px-5 py-4 sm:px-6">
        <p class="text-[11px] font-bold uppercase tracking-wider text-accent-strong">Step 2</p>
        <h2 class="mt-1 text-xl font-semibold text-fg">Protect it locally</h2>
        <p class="mt-1 max-w-2xl text-sm leading-relaxed text-fg-muted">
          The password wraps a random package key. The publisher identity lets participants verify
          who signed the source before their browser performs password work.
        </p>
      </header>

      {#if isFocusedFlow && focusedScenario}
        <div class="border-b border-border px-5 py-4 sm:px-6" data-focused-scenario>
          <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div class="min-w-0">
              <p class="text-[11px] font-bold uppercase tracking-wider text-fg-faint">
                Protecting one Scenario
              </p>
              <p class="mt-1 truncate text-sm font-semibold text-fg">
                {focusedScenario.meta.title}
              </p>
              <p class="mt-0.5 text-xs text-fg-muted">
                {focusedScenario.nodes.length} Scenes. Only this Scenario will be packaged
              </p>
            </div>
            <a
              href="/scenarios"
              class="inline-flex min-h-[44px] flex-none items-center text-xs font-medium text-accent-strong hover:underline"
              >Choose a different Scenario</a
            >
          </div>

          {#if selectionBusy}
            <div
              class="mt-3 rounded-xl border border-border bg-inset px-4 py-3 text-sm text-fg-muted"
            >
              Checking local media…
            </div>
          {:else if selectionError}
            <div
              class="mt-3 rounded-xl border border-failure/30 bg-failure/[0.06] px-4 py-3 text-sm text-failure"
            >
              {selectionError}
            </div>
          {:else if selectionReport?.missing.length}
            <div class="mt-3 rounded-xl border border-failure/30 bg-failure/[0.06] px-4 py-3.5">
              <p class="text-sm font-semibold text-fg">Missing uploads block this package</p>
              <ul class="mt-2 space-y-1 text-xs text-fg-muted">
                {#each selectionReport.missing.slice(0, 6) as missing}
                  <li>Scene {missing.nodeId}, {missing.field}</li>
                {/each}
              </ul>
            </div>
          {:else if selectionReport?.protectedScenarioIds.length}
            <div
              class="mt-3 flex flex-col gap-3 rounded-xl border border-warning/30 bg-warning/[0.06] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <p class="text-sm font-semibold text-fg">Protected-source Scenario</p>
                <p class="mt-0.5 text-xs leading-relaxed text-fg-muted">
                  Re-protection creates a new transferable copy. Permission is advisory, not DRM.
                </p>
              </div>
              {#if protectedDisclosureGranted}
                <Badge tone="success">Allowed for this package</Badge>
              {:else}
                <Button variant="secondary" size="sm" onclick={allowProtectedCopies}
                  >Review disclosure</Button
                >
              {/if}
            </div>
          {/if}
        </div>
      {/if}

      <div class="grid gap-5 p-5 sm:p-6 lg:grid-cols-2">
        <div class="space-y-4">
          <label class="block">
            <span class="mb-1.5 block text-xs font-semibold text-fg">Source name</span>
            <Input
              value={sourceName}
              maxlength={120}
              oninput={(event) => {
                sourceName = event.currentTarget.value;
                resetPackage();
              }}
              placeholder="Security Awareness 2026"
            />
            <span class="mt-1.5 block text-[11px] text-fg-faint">
              Visible only after a participant successfully unlocks the encrypted catalog.
            </span>
          </label>

          <div>
            <div class="mb-1.5 flex items-center justify-between gap-2">
              <span class="text-xs font-semibold text-fg">Package password</span>
              <button
                type="button"
                class="text-xs font-medium text-accent-strong hover:underline"
                onclick={() => {
                  customPassword = !customPassword;
                  resetPackage();
                }}
              >
                {customPassword ? 'Use generated' : 'Use my own'}
              </button>
            </div>
            {#if customPassword}
              <div class="space-y-2">
                <Input
                  type="password"
                  autocomplete="new-password"
                  value={customPassphrase}
                  oninput={(event) => {
                    customPassphrase = event.currentTarget.value;
                    resetPackage();
                  }}
                  placeholder="At least 16 characters"
                  aria-label="Custom package password"
                />
                <Input
                  type="password"
                  autocomplete="new-password"
                  value={customPassphraseConfirm}
                  oninput={(event) => (customPassphraseConfirm = event.currentTarget.value)}
                  placeholder="Confirm password"
                  aria-label="Confirm package password"
                />
                {#if customPassphrase && !passwordValid}
                  <p class="text-xs text-failure">
                    Use at least 16 characters and enter the same value twice.
                  </p>
                {/if}
              </div>
            {:else}
              <div class="rounded-xl border border-border-strong bg-inset p-3">
                <div class="flex items-start gap-2">
                  <code class="min-w-0 flex-1 break-words text-xs leading-relaxed text-fg"
                    >{generatedPassphrase}</code
                  >
                  <IconButton
                    size="md"
                    class="-mr-1 -mt-1 flex-none !h-11 !w-11 sm:!h-8 sm:!w-8"
                    aria-label="Generate a new passphrase"
                    title="Generate a new passphrase"
                    onclick={regeneratePassphrase}
                  >
                    <svg
                      class="h-4 w-4"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <path d="M20 7v5h-5M4 17v-5h5" />
                      <path d="M6.1 9A7 7 0 0118 6l2 1M17.9 15A7 7 0 016 18l-2-1" />
                    </svg>
                  </IconButton>
                </div>
              </div>
              <p class="mt-1.5 text-[11px] leading-relaxed text-fg-faint">
                Generated from 84 bits of browser randomness. Cynario does not save it.
              </p>
            {/if}
          </div>
        </div>

        <div class="rounded-xl border border-border bg-inset/50 p-4">
          <div class="flex items-start justify-between gap-3">
            <div>
              <p class="text-xs font-semibold text-fg">Package signing</p>
              <p class="mt-1 text-xs leading-relaxed text-fg-muted">
                Helps participants confirm that the protected package came from the same browser.
              </p>
            </div>
            <div class="flex flex-none items-center gap-1">
              {#if identity}<Badge tone="success">Ready</Badge>{/if}
              <IconButton
                size="md"
                class="!h-11 !w-11 sm:!h-8 sm:!w-8"
                active={signingDetailsOpen}
                aria-label="Package signing details"
                title="Package signing details"
                aria-controls="package-signing-details"
                aria-expanded={signingDetailsOpen}
                onclick={() => (signingDetailsOpen = !signingDetailsOpen)}
              >
                <svg
                  class="h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 11v5M12 8h.01" />
                </svg>
              </IconButton>
            </div>
          </div>

          {#if !identity}
            <Button
              class="mt-4"
              variant="secondary"
              disabled={identityBusy}
              onclick={ensureIdentity}
            >
              {identityBusy ? 'Setting up…' : 'Set up package signing'}
            </Button>
          {/if}
          {#if identityError}<p class="mt-2 text-xs text-failure">{identityError}</p>{/if}

          {#if signingDetailsOpen}
            <div
              id="package-signing-details"
              class="mt-3 space-y-2 border-t border-border pt-3 text-[11px] leading-relaxed text-fg-muted"
            >
              <p>
                Cynario keeps one Ed25519 signing identity in this browser profile. There is no
                account recovery, so losing the browser profile also loses this identity.
              </p>
              {#if identity}
                <div class="rounded-lg border border-border bg-surface px-3 py-2.5">
                  <p class="text-[10px] font-bold uppercase tracking-wider text-fg-faint">
                    Signing fingerprint
                  </p>
                  <code class="mt-1 block break-all text-[11px] text-fg-muted"
                    >{identityFingerprint}</code
                  >
                </div>
              {/if}
            </div>
          {/if}
        </div>
      </div>

      <footer
        class="flex flex-wrap justify-between gap-2 border-t border-border bg-inset/40 px-5 py-4 sm:px-6"
      >
        {#if isFocusedFlow}
          <a
            href="/scenarios"
            class="inline-flex min-h-[44px] items-center justify-center rounded-md px-3.5 py-2 text-sm font-medium text-fg-muted transition-colors hover:bg-surface hover:text-fg"
            >Back to My scenarios</a
          >
        {:else}
          <Button variant="ghost" onclick={() => goToStage(1)}>Back</Button>
        {/if}
        <Button class="min-h-[44px]" disabled={!canLeaveProtect} onclick={() => goToStage(3)}
          >Continue to package</Button
        >
      </footer>
    </section>
  {:else if stage === 3}
    <section class="rounded-2xl border border-border bg-surface shadow-sm">
      <header class="border-b border-border px-5 py-4 sm:px-6">
        <p class="text-[11px] font-bold uppercase tracking-wider text-accent-strong">Step 3</p>
        <h2 class="mt-1 text-xl font-semibold text-fg">Download the protected package</h2>
        <p class="mt-1 max-w-2xl text-sm leading-relaxed text-fg-muted">
          Cynario will protect {selectedScenarios.length === 1
            ? 'this Scenario'
            : `${selectedScenarios.length} Scenarios`} and download one ZIP file.
        </p>
      </header>

      <div class="space-y-4 p-5 sm:p-6">
        {#if (selectionReport?.mediaBytes ?? 0) > 0}
          <p class="text-xs text-fg-muted">
            Includes {formatBytes(selectionReport?.mediaBytes ?? 0)} of uploaded media.
          </p>
        {/if}

        {#if packageState === 'building'}
          <div class="rounded-xl border border-accent/30 bg-accent/[0.06] px-4 py-5">
            <div class="flex items-center gap-3">
              <span
                class="h-5 w-5 animate-spin rounded-full border-2 border-accent/30 border-t-accent"
              ></span>
              <div>
                <p class="text-sm font-semibold text-fg">Encrypting and writing package…</p>
                <p class="mt-0.5 text-xs text-fg-muted">
                  Keep this tab open. Large media is handled in bounded authenticated chunks.
                </p>
              </div>
            </div>
            <Button class="mt-4" variant="ghost" size="sm" onclick={cancelPackage}>Cancel</Button>
          </div>
        {:else if packageState === 'error'}
          <div class="rounded-xl border border-failure/30 bg-failure/[0.06] px-4 py-3.5">
            <p class="text-sm font-semibold text-fg">Package not created</p>
            <p class="mt-1 text-xs leading-relaxed text-fg-muted">{packageError}</p>
          </div>
        {:else}
          <p class="text-sm leading-relaxed text-fg-muted">
            After download, extract the ZIP and upload the folder to your website or storage
            service.
          </p>
          <details class="rounded-xl border border-border bg-inset/40">
            <summary
              class="min-h-[44px] cursor-pointer px-3 py-3 text-xs font-semibold text-fg marker:text-fg-faint"
            >
              Technical package details
            </summary>
            <p class="border-t border-border px-3 py-3 text-xs leading-relaxed text-fg-muted">
              Encryption happens in this tab. The extracted folder contains
              <code>index.json</code> and opaque encrypted objects with their required relative paths.
              Do not upload the password or a private signing key.
            </p>
          </details>
        {/if}
      </div>

      <footer
        class="flex flex-wrap justify-between gap-2 border-t border-border bg-inset/40 px-5 py-4 sm:px-6"
      >
        <Button variant="ghost" disabled={packageState === 'building'} onclick={() => goToStage(2)}
          >Back</Button
        >
        <Button class="min-h-[44px]" disabled={packageState === 'building'} onclick={buildPackage}>
          {packageState === 'error' ? 'Try again' : 'Download protected package'}
        </Button>
      </footer>
    </section>
  {:else}
    <section class="rounded-2xl border border-border bg-surface shadow-sm">
      <header class="border-b border-border px-5 py-4 sm:px-6">
        <p class="text-[11px] font-bold uppercase tracking-wider text-accent-strong">Step 4</p>
        <h2 class="mt-1 text-xl font-semibold text-fg">Verify the host, then share</h2>
        <p class="mt-1 max-w-2xl text-sm leading-relaxed text-fg-muted">
          Upload the extracted static directory, paste its public <code>index.json</code> URL, and Cynario
          will verify the pinned signature, encrypted catalog, every Scenario, and authenticated edge
          chunks for declared media.
        </p>
      </header>

      <div class="space-y-5 p-5 sm:p-6">
        <div class="rounded-xl border border-success/30 bg-success/[0.05] px-4 py-3.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p class="text-sm font-semibold text-fg">Package downloaded</p>
              <p class="mt-0.5 text-xs text-fg-muted">
                {selectedScenarios.length}
                {selectedScenarios.length === 1
                  ? 'Scenario'
                  : 'Scenarios'}{#if packageMediaBytes > 0},
                  {formatBytes(packageMediaBytes)} media{/if},
                {packageMode === 'opfs' ? 'disk-backed staging' : 'bounded memory fallback'}
              </p>
            </div>
            <Badge tone="success">Signed</Badge>
          </div>
        </div>

        <label class="block">
          <span class="mb-1.5 block text-xs font-semibold text-fg">Hosted index.json URL</span>
          <div class="flex flex-col gap-2 sm:flex-row">
            <Input
              type="url"
              value={hostedSourceUrl}
              oninput={(event) => {
                hostedSourceUrl = event.currentTarget.value;
                verifyState = 'idle';
                verification = null;
                participantLink = '';
              }}
              placeholder="https://training.example/protected/index.json"
              aria-label="Hosted protected source URL"
            />
            {#if verifyState === 'checking'}
              <Button variant="secondary" onclick={cancelVerify}>Cancel</Button>
            {:else}
              <Button class="min-h-[44px]" disabled={!hostedSourceUrl.trim()} onclick={verifyHosted}
                >Verify host</Button
              >
            {/if}
          </div>
        </label>

        {#if verifyState === 'checking'}
          <div
            class="rounded-xl border border-accent/30 bg-accent/[0.06] px-4 py-4 text-sm text-fg-muted"
          >
            Verifying signature, password wrapping, catalog, Scenarios, and bounded media samples…
          </div>
        {:else if verifyState === 'error'}
          <div class="rounded-xl border border-failure/30 bg-failure/[0.06] px-4 py-3.5">
            <p class="text-sm font-semibold text-fg">Hosted source did not verify</p>
            <p class="mt-1 text-xs leading-relaxed text-fg-muted">{verifyError}</p>
          </div>
        {:else if verifyState === 'verified' && verification && identity}
          <div class="rounded-xl border border-success/30 bg-success/[0.05] px-4 py-3.5">
            <p class="text-sm font-semibold text-fg">Hosted source verified</p>
            <p class="mt-1 text-xs leading-relaxed text-fg-muted">
              {verification.scenarios} Scenarios inspected, {verification.assets} media objects,
              {verification.authenticatedMediaChunks} authenticated edge chunks. Media between those edges
              was not downloaded again during this bounded host check; participants verify every chunk
              before local playback.
            </p>
          </div>

          <div class="space-y-3">
            <ArtifactRow
              label={selectedScenarios.length === 1
                ? 'Participant link (this Scenario)'
                : 'Package link (all Scenarios)'}
              value={participantLink}
              action="Copy link"
              copied={copied === 'link'}
              oncopy={() => copyArtifact('link', participantLink)}
            />
            {#if selectedScenarios.length === 1 && selectedScenarios[0]}
              <Button
                class="min-h-[44px] w-full sm:w-auto"
                variant="secondary"
                onclick={() => copyParticipantInstructions(selectedScenarios[0].id)}
              >
                {copied === `instructions:${selectedScenarios[0].id}`
                  ? 'Participant instructions copied'
                  : 'Copy participant instructions'}
              </Button>
            {:else if selectedScenarios.length > 1}
              <details
                class="rounded-xl border border-border bg-inset/40"
                data-scenario-participant-links
              >
                <summary
                  class="flex min-h-[44px] cursor-pointer items-center px-3 py-3 text-sm font-semibold text-fg marker:text-fg-faint"
                >
                  Share one Scenario at a time
                </summary>
                <div class="space-y-3 border-t border-border p-3">
                  <p class="text-xs leading-relaxed text-fg-muted">
                    Each link opens only the chosen Scenario after the participant unlocks it.
                  </p>
                  {#each selectedScenarios as scenario (scenario.id)}
                    {@const scenarioLink = targetedParticipantLink(scenario.id)}
                    <div class="rounded-xl border border-border bg-surface p-3">
                      <p class="text-sm font-semibold text-fg">{scenario.meta.title}</p>
                      <code
                        class="mt-2 block break-all rounded-lg border border-border bg-inset px-3 py-2 text-xs text-fg-muted"
                        >{scenarioLink}</code
                      >
                      <div class="mt-2 grid gap-2 sm:grid-cols-2">
                        <Button
                          class="min-h-[44px]"
                          variant="secondary"
                          size="sm"
                          onclick={() => copyArtifact(`scenario-link:${scenario.id}`, scenarioLink)}
                        >
                          {copied === `scenario-link:${scenario.id}` ? 'Link copied' : 'Copy link'}
                        </Button>
                        <Button
                          class="min-h-[44px]"
                          variant="secondary"
                          size="sm"
                          onclick={() => copyParticipantInstructions(scenario.id)}
                        >
                          {copied === `instructions:${scenario.id}`
                            ? 'Instructions copied'
                            : 'Copy participant instructions'}
                        </Button>
                      </div>
                    </div>
                  {/each}
                </div>
              </details>
            {/if}
            <ArtifactRow
              label="Password (send separately)"
              value={passphrase}
              action="Copy password"
              copied={copied === 'password'}
              secret
              oncopy={() => copyArtifact('password', passphrase)}
            />
            <ArtifactRow
              label="Publisher pin (send separately)"
              value={identity.publicKey}
              action="Copy pin"
              copied={copied === 'pin'}
              oncopy={() => copyArtifact('pin', identity.publicKey)}
            />
          </div>

          <div
            class="rounded-xl border border-warning/30 bg-warning/[0.06] px-4 py-3.5 text-xs leading-relaxed text-fg-muted"
          >
            The link plus password is a transferable bearer capability. It does not identify a
            person, prevent copying, revoke opened content, assign training, or record completion.
          </div>
        {/if}
      </div>

      <footer
        class="flex flex-wrap justify-between gap-2 border-t border-border bg-inset/40 px-5 py-4 sm:px-6"
      >
        <Button variant="ghost" onclick={() => goToStage(3)}>Build another copy</Button>
        <a
          href="/scenarios"
          class="inline-flex min-h-[44px] items-center justify-center rounded-md border border-border-strong bg-surface/60 px-3.5 py-2 text-sm font-medium text-fg-muted transition-colors hover:bg-surface hover:text-fg"
          >Back to My scenarios</a
        >
      </footer>
    </section>
  {/if}
</div>

<ConfirmDialog />
