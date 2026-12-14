<script lang="ts">
  // Independent hosting uses a signed artifact and a source index. Marketplace
  // review is a separate submission flow and does not require a signing key.
  //
  // The SIGN side is REAL today: makePublishArtifact() produces the exact
  // {content, hash, sig, publicKey} that resolveContent() verifies byte-for-byte,
  // using an on-demand publisher identity (nothing auto-signs — the user clicking
  // "Sign" is the explicit act that mints/loads the key). The publisher hosts
  // the signed JSON and adds the prepared entry to their own index.
  //
  // The COLLECTION/pack surface is OUT OF SCOPE (its naming/shape pass is pending)
  // — it appears here as one honest "In development" scaffold slot.
  import { tick } from 'svelte';
  import { Button, IconButton } from '@/lib/ui';
  import InDevelopment from './InDevelopment.svelte';
  import { ICON } from './icons';
  import {
    makePublishArtifact,
    canonicalScenarioBytes,
    deriveFields,
    shortHash,
    type PublishArtifact,
  } from '@/lib/marketplace';
  import { prepareScenarioForEmission } from '@/lib/storage';
  import { getOrCreateIdentity } from '@/lib/identity';
  import type { Scenario } from '@/types/scenario';
  import { scenarioNeedsBundle } from '@/lib/assets/scenarioBundle';
  import { acquireTransfer, prepareConsentedBundle } from '@/lib/exportConsent';
  import { activeConfirm, confirmAction } from '@/stores/confirmStore';
  import { applyProtectedTransferPolicy } from '@/lib/protectedTransferPolicy';

  let {
    open = false,
    scenario = null,
    onclose,
  }: {
    open?: boolean;
    scenario?: Scenario | null;
    onclose?: () => void;
  } = $props();

  type Step = 'review' | 'sign' | 'index';
  let step = $state<Step>('review');
  let artifact = $state<
    (Pick<PublishArtifact, 'content'> & Partial<Omit<PublishArtifact, 'content'>>) | null
  >(null);
  let signing = $state(false);
  let signError = $state('');
  let bundleError = $state('');
  let bundling = $state(false);
  let copied = $state<'file' | 'entry' | null>(null);

  let manualCopy = $state<'file' | 'entry' | null>(null);
  let copyField: HTMLTextAreaElement;
  let copyAttempt = 0;

  const derived = $derived(scenario ? deriveFields(scenario) : null);
  const hasStoredAssets = $derived(Boolean(scenario && scenarioNeedsBundle(scenario)));

  // The index entry a publisher pastes into their marketplace index, alongside
  // the hosted signed JSON. contentUrl is a placeholder the publisher fills in.
  const indexEntry = $derived(
    scenario && artifact
      ? JSON.stringify(
          {
            id: scenario.id,
            title: scenario.meta.title,
            description: scenario.meta.description || undefined,
            tags: scenario.meta.tags ?? [],
            author: scenario.meta.author || undefined,
            contentUrl: 'https://YOUR-HOST/path/to/scenario.cynario.json',
            hash: artifact.hash,
            sig: artifact.sig,
            publicKey: artifact.publicKey,
          },
          null,
          2
        )
      : ''
  );

  const unsignedNote =
    'Fingerprints need a secure page (HTTPS or localhost). This unsigned entry will show “No integrity check” to people browsing.';
  function prepareUnsigned() {
    if (!scenario || globalThis.crypto?.subtle) return;
    artifact = { content: canonicalScenarioBytes(prepareScenarioForEmission(scenario)) };
    signError = '';
    step = 'sign';
  }
  function reset() {
    step = 'review';
    artifact = null;
    signing = false;
    signError = '';
    bundleError = '';
    bundling = false;
    copied = null;
    manualCopy = null;
    copyAttempt++;
  }

  function close() {
    if (bundling || $activeConfirm) return;
    reset();
    onclose?.();
  }

  $effect(() => {
    if (open) reset();
  });

  async function sign() {
    if (!scenario) return;
    if (!globalThis.crypto?.subtle) {
      signError = 'Cannot sign on this device without a secure page (HTTPS or localhost).';
      return;
    }
    signing = true;
    signError = '';
    try {
      const identity = await getOrCreateIdentity();
      artifact = await makePublishArtifact(scenario, identity);
      step = 'sign';
    } catch {
      signError = 'Could not produce a signed JSON on this device.';
    } finally {
      signing = false;
    }
  }

  function slug(s: string): string {
    return (
      s
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || 'scenario'
    );
  }

  function downloadBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function downloadArtifact() {
    if (!artifact || !scenario) return;
    downloadBlob(
      new Blob([artifact.content], { type: 'application/json' }),
      `${slug(scenario.meta.title)}.cynario.json`
    );
  }

  async function downloadPortableBundle() {
    if (!artifact || !scenario || !hasStoredAssets || bundling) return;
    bundling = true;
    bundleError = '';
    let release: (() => void) | null = null;
    try {
      // The signed artifact, not the currently editable Scenario, owns these references.
      const snapshot = (JSON.parse(artifact.content) as { cynario: 1; scenario: Scenario })
        .scenario;
      const policy = await applyProtectedTransferPolicy({
        scenarioId: snapshot.id,
        purpose: 'export',
        confirm: (disclosure) => confirmAction(disclosure),
      });
      if (!policy.ok) {
        bundleError =
          policy.reason === 'cancelled'
            ? 'Export cancelled.'
            : 'Protected-source disclosure could not be checked.';
        return;
      }
      release = acquireTransfer();
      if (!release) {
        bundleError = 'Export cancelled.';
        return;
      }
      const result = await prepareConsentedBundle(snapshot, artifact.content);
      if (result.outcome === 'cancelled') {
        bundleError = 'Export cancelled.';
        return;
      }
      if (!result.bundle) throw new Error('No stored media references.');
      downloadBlob(result.bundle, `${slug(snapshot.meta.title)}.cynario.zip`);
    } catch {
      bundleError = 'Could not build the portable asset bundle on this device.';
    } finally {
      release?.();
      bundling = false;
    }
  }

  async function copy(text: string, which: 'file' | 'entry') {
    const attempt = ++copyAttempt;
    const fromStep = step;
    copied = null;
    manualCopy = null;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      if (attempt !== copyAttempt || step !== fromStep) return;
      manualCopy = which;
      await tick();
      copyField?.focus();
      copyField?.select();
      return;
    }
    if (attempt !== copyAttempt || step !== fromStep) return;
    copied = which;
    setTimeout(() => {
      if (attempt === copyAttempt) copied = null;
    }, 1600);
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && !$activeConfirm && !bundling) close();
  }
</script>

<svelte:window onkeydown={open ? onKeydown : undefined} />

{#snippet manualField(text: string, label: string)}
  <p role="status">Could not copy automatically. Copy it manually from the selected text below.</p>
  <textarea
    bind:this={copyField}
    readonly
    value={text}
    aria-label={label}
    rows="6"
    class="w-full rounded border border-border bg-inset p-3 font-mono text-xs text-fg"
  ></textarea>
{/snippet}

{#if open}
  <div
    class="fixed inset-0 z-[80] flex items-end justify-center overflow-y-auto bg-canvas/70 p-0 backdrop-blur-sm fine:items-center fine:p-6"
    role="dialog"
    aria-modal="true"
    aria-label="Host a scenario yourself"
  >
    <button type="button" class="absolute inset-0 cursor-default" aria-label="Close" onclick={close}
    ></button>

    <div
      class="relative z-[81] flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-border-strong bg-surface shadow-2xl fine:max-w-xl fine:rounded-2xl"
    >
      <!-- header + step rail -->
      <header class="flex items-start gap-3 border-b border-border px-5 py-4">
        <span
          class="grid h-10 w-10 flex-none place-items-center rounded-xl bg-accent/12 text-accent-strong"
          aria-hidden="true"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            class="h-5 w-5">{@html ICON.fork}</svg
          >
        </span>
        <div class="min-w-0 flex-1">
          <h2 class="text-base font-semibold text-fg">Host a scenario yourself</h2>
          <p class="mt-0.5 text-xs text-fg-muted">
            Turn a scenario into a signed entry others can add. Everything happens on your device.
          </p>
        </div>
        <IconButton size="sm" aria-label="Close" onclick={close}>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            class="h-4 w-4"
          >
            <path d="M6 6l12 12M18 6L6 18"></path>
          </svg>
        </IconButton>
      </header>

      <div
        class="flex items-center gap-1.5 border-b border-border bg-inset/40 px-5 py-2 text-[11px]"
      >
        {#each [['review', '1. Review'], ['sign', '2. Sign'], ['index', '3. Your index']] as [key, label] (key)}
          <span
            class={`rounded-full px-2 py-0.5 font-semibold ${
              step === key ? 'bg-accent/12 text-accent-strong' : 'text-fg-faint'
            }`}>{label}</span
          >
        {/each}
      </div>

      <div class="space-y-5 overflow-y-auto px-5 py-5">
        {#if !scenario}
          <p class="text-sm text-fg-muted">No scenario selected to publish.</p>
        {:else if step === 'review'}
          <!-- ── STEP 1. review what gets published ── -->
          <div class="rounded-xl border border-border bg-inset">
            <div
              class="border-b border-border px-3.5 py-2.5 text-[11px] font-bold uppercase tracking-wider text-fg-faint"
            >
              What gets published
            </div>
            <div class="p-3.5">
              <p class="text-sm font-semibold text-fg">{scenario.meta.title}</p>
              {#if scenario.meta.description}
                <p class="mt-0.5 line-clamp-2 text-xs leading-relaxed text-fg-muted">
                  {scenario.meta.description}
                </p>
              {/if}
              {#if derived}
                <div class="mt-3 grid grid-cols-3 gap-2 text-center">
                  {#each [[`${derived.nodes}`, 'nodes'], [`${derived.edges}`, 'paths'], [`${derived.outcomes}`, 'endings']] as [n, l] (l)}
                    <div class="rounded-lg border border-border bg-surface py-2">
                      <div class="text-sm font-bold tabular-nums text-fg">{n}</div>
                      <div class="text-[10px] uppercase tracking-wide text-fg-faint">{l}</div>
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          </div>

          <div class="flex gap-3 rounded-lg border border-accent/25 bg-accent/[0.06] px-3.5 py-3">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              class="mt-0.5 h-4 w-4 flex-none text-accent-strong">{@html ICON.shieldCheck}</svg
            >
            <p class="text-[12.5px] leading-relaxed text-fg-muted">
              Publishing signs the canonical <b class="text-fg">Scenario JSON</b> plus an index entry.
              Anyone who adds it still opens it sandboxed and integrity-checked: your signature proves
              those JSON bytes weren’t altered after you published them.
            </p>
          </div>

          {#if hasStoredAssets}
            <p
              class="rounded-lg border border-warning/30 bg-warning/[0.06] px-3.5 py-3 text-[12.5px] leading-relaxed text-fg-muted"
            >
              This Scenario references stored artwork or media. The signed JSON remains the signing
              subject and does <b class="text-fg">not</b> contain those bytes. The next step offers
              a separate portable <code class="rounded bg-surface-2 px-1">.cynario.zip</code> carrying
              the same canonical JSON plus verified assets. If a referenced file is unavailable on this
              device, you must cancel or explicitly choose to export without it. The ZIP retains the reference
              but lacks the file; recipients may see a placeholder or generated fallback instead.
            </p>
          {/if}

          <!-- collection publish: honest scaffold slot (naming/shape pass pending) -->
          <InDevelopment
            note="Bundle several scenarios into one pack and publish them together: a collection generates a source file others import as one."
          >
            <div class="flex items-center gap-3">
              <span
                class="grid h-9 w-9 flex-none place-items-center rounded-lg bg-surface-2 text-fg-muted"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  class="h-4 w-4">{@html ICON.list}</svg
                >
              </span>
              <div class="min-w-0 flex-1">
                <div class="text-sm font-medium text-fg">Publish a collection</div>
                <div class="text-[11px] text-fg-faint">Select scenarios → one shareable pack</div>
              </div>
              <button
                type="button"
                disabled
                class="rounded-md border border-border-strong bg-surface/60 px-3 py-1.5 text-xs font-medium text-fg-muted"
                >Publish pack</button
              >
            </div>
          </InDevelopment>
        {:else if step === 'sign'}
          <!-- ── STEP 2. the signed artifact (REAL) ── -->
          {#if artifact}
            {#if artifact.sig && artifact.hash && artifact.publicKey}<div
                class="flex gap-3 rounded-lg border border-success/30 bg-success/[0.06] px-3.5 py-3"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  class="mt-0.5 h-4 w-4 flex-none text-success">{@html ICON.shieldCheck}</svg
                >
                <p class="text-[12.5px] leading-relaxed text-fg-muted">
                  Signed on your device with your publisher key. This canonical JSON is the exact
                  signing subject a downloader hashes and verifies: byte for byte. Artwork and media
                  are separate assets.
                </p>
              </div>

              <div class="overflow-hidden rounded-xl border border-border bg-inset">
                {#each [['sha-256', shortHash(artifact.hash)], ['signature', shortHash(artifact.sig)], ['your key', shortHash(artifact.publicKey)]] as [label, value] (label)}
                  <div
                    class="flex items-center justify-between gap-2 border-t border-border px-3.5 py-2 text-xs first:border-t-0"
                  >
                    <span class="text-fg-muted">{label}</span>
                    <span class="font-mono text-[11px] text-fg">{value}</span>
                  </div>
                {/each}
              </div>
            {:else}<p>{unsignedNote}</p>{/if}
            <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <Button variant="primary" class="w-full sm:w-auto" onclick={downloadArtifact}
                >{artifact.sig ? 'Download signed JSON' : 'Download unsigned JSON'}</Button
              >
              <Button
                variant="secondary"
                class="w-full sm:w-auto"
                onclick={() => copy(artifact!.content, 'file')}
                >{copied === 'file'
                  ? 'Copied ✓'
                  : artifact.sig
                    ? 'Copy signed JSON'
                    : 'Copy unsigned JSON'}</Button
              >
              {#if hasStoredAssets}
                <Button
                  variant="secondary"
                  class="w-full sm:w-auto"
                  disabled={bundling}
                  onclick={downloadPortableBundle}
                  >{bundling ? 'Building bundle…' : 'Download portable asset bundle'}</Button
                >
              {/if}
            </div>
            {#if manualCopy === 'file'}{@render manualField(artifact.content, 'Scenario JSON')}{/if}
            {#if bundleError}
              <p class="text-[12px] text-failure">{bundleError}</p>
            {/if}
            <p class="text-[11.5px] leading-relaxed text-fg-faint">
              Host the JSON anywhere static. Its URL becomes the entry’s
              <code class="rounded bg-surface-2 px-1">contentUrl</code>. The JSON does not contain
              artwork; use the portable bundle with
              <code class="rounded bg-surface-2 px-1">federation:publish</code>
              when the public listing should carry its verified cover asset too.
            </p>
          {/if}
        {:else if step === 'index'}
          {#if !artifact?.sig}<p role="note">{unsignedNote}</p>{/if}
          <div class="rounded-xl border border-border bg-inset p-3.5">
            <div class="text-sm font-semibold text-fg">Publish to your own index</div>
            <ol class="mt-2 space-y-1.5 text-[12.5px] leading-relaxed text-fg-muted">
              <li>
                1. Host your {artifact?.sig ? 'signed' : 'unsigned'} JSON (previous step) at a public
                or intranet URL.
              </li>
              <li>2. Copy the entry below and set <code>contentUrl</code> to that URL.</li>
              <li>3. Add the entry to your community or organization’s index file.</li>
            </ol>
          </div>

          <div class="overflow-hidden rounded-xl border border-border">
            <div
              class="flex items-center justify-between border-b border-border bg-surface-2 px-3.5 py-2"
            >
              <span class="text-[11px] font-bold uppercase tracking-wider text-fg-faint"
                >Your index entry</span
              >
              <button
                type="button"
                onclick={() => copy(indexEntry, 'entry')}
                class="text-[11px] font-semibold text-accent-strong hover:underline"
                >{copied === 'entry' ? 'Copied ✓' : 'Copy'}</button
              >
            </div>
            {#if manualCopy === 'entry'}{@render manualField(indexEntry, 'Your index entry')}
            {:else}<pre
                class="max-h-52 overflow-auto bg-inset px-3.5 py-3 font-mono text-[11px] leading-relaxed text-fg-muted">{indexEntry}</pre>{/if}
          </div>

          <p class="text-[12.5px] leading-relaxed text-fg-muted">
            You control who can access your index. These steps do not submit your scenario to
            Cynario for review.
          </p>
        {/if}
      </div>

      <!-- footer nav -->
      <footer class="flex items-center gap-2 border-t border-border bg-inset/50 px-5 py-4">
        {#if step === 'sign'}
          <Button variant="ghost" size="sm" onclick={() => (step = 'review')}>Back</Button>
        {:else if step === 'index'}
          <Button variant="ghost" size="sm" onclick={() => (step = 'sign')}>Back</Button>
        {/if}
        {#if signError}
          <span class="text-[12px] text-failure">{signError}</span>
        {/if}
        <span class="flex-1"></span>
        {#if step === 'review'}
          <Button variant="secondary" onclick={close}>Cancel</Button>
          {#if !globalThis.crypto?.subtle}<Button variant="secondary" onclick={prepareUnsigned}
              >Prepare unsigned entry</Button
            >{/if}
          <Button variant="primary" disabled={!scenario || signing} onclick={sign}
            >{signing ? 'Signing…' : 'Sign scenario'}</Button
          >
        {:else if step === 'sign'}
          <Button variant="primary" onclick={() => (step = 'index')}>Next: your index</Button>
        {:else}
          <Button variant="primary" onclick={close}>Done</Button>
        {/if}
      </footer>
    </div>
  </div>
{/if}
