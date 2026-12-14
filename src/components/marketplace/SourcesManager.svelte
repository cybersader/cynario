<script lang="ts">
  import { onMount, tick } from 'svelte';
  import {
    getSourceComposition,
    getSourceEntriesResult,
    hasMalformedFingerprint,
    addSourceFromUrl,
    addSourceFromFile,
    parseSourceFile,
    isProtectedSource,
    EXAMPLES_SOURCE,
    type MarketplaceSource,
    type ManagedUserUrlMergeDiagnostic,
  } from '@/lib/marketplace';
  import SourceRow from './SourceRow.svelte';
  import { removalLabels } from './sourceQualifier';
  import { initDeployConfig } from '@/lib/deployConfig';
  import { prepareEncryptedCampaign } from '@/lib/encryptedMarketplaceConsumer';
  import {
    invalidateSourceLifecycleObservation,
    type SourceLifecycleObservation,
  } from '@/lib/sourceLifecycleObservation';
  import { consumeSourceReplacementPrefill } from '@/lib/sourceLifecyclePresentation';
  import { ConfirmDialog } from '@/lib/ui';
  import { ICON } from './icons';

  const fieldClass =
    'w-full rounded-lg border border-border-strong bg-inset px-3 py-2 text-sm text-fg placeholder:text-fg-faint focus:outline-none focus:ring-2 focus:ring-accent';

  // Persisted IDs can collide. Reconcile rows across refreshes using their record
  // coordinates in memory, but key rendering and in-flight checks by a local number.
  type Slot = { key: number; source: MarketplaceSource };
  let nextKey = 1;
  let slots = $state.raw<Slot[]>([{ key: 0, source: EXAMPLES_SOURCE }]);
  const sources = $derived(slots.map((slot) => slot.source));
  const ambiguousIds = $derived.by(() => {
    const seen = new Set<string>(),
      duplicates = new Set<string>();
    for (const s of sources) {
      if (seen.has(s.id)) duplicates.add(s.id);
      seen.add(s.id);
    }
    return duplicates;
  });
  let managedMerges = $state<Record<string, ManagedUserUrlMergeDiagnostic>>({});
  let listHeading: HTMLElement;
  let loading = $state(true);

  // add-by-URL
  let newUrl = $state('');
  let newName = $state('');
  let urlError = $state('');
  let urlBusy = $state(false);
  let addUrlSection = $state<HTMLElement | null>(null);
  let addUrlInput = $state<HTMLInputElement | null>(null);

  // add-by-FILE
  let fileError = $state('');
  let fileInput: HTMLInputElement;

  onMount(() => {
    const addMarker = new URL(window.location.href).searchParams.get('add');
    const replacement = addMarker === 'replacement' ? consumeSourceReplacementPrefill() : null;
    if (replacement) {
      newUrl = replacement;
      void tick().then(() => {
        addUrlSection?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
        addUrlInput?.focus();
      });
    }
    // Warm the deploy-config cache so org-pinned sources are listed here too.
    void initDeployConfig().then(() => refresh(true));
  });

  const labels = $derived(removalLabels(sources));
  type RowResult = {
    count?: number;
    missing?: number;
    error?: string;
    observation?: SourceLifecycleObservation;
  };
  let rows = $state<Record<number, RowResult>>({});
  // Serialize checks per source. A later check supersedes the displayed result of any
  // earlier one; other rows neither refetch nor wait. Never reuse a pre-pin observation.
  const pending = new Map<number, Promise<void>>();
  const revisions = new Map<number, number>();
  function syncSources() {
    const composition = getSourceComposition();
    const identity = (s: MarketplaceSource) => JSON.stringify([s.id, s.url ?? null]);
    const reusable = new Map<string, number[]>();
    for (const { source, key } of slots) {
      const k = identity(source);
      const keys = reusable.get(k);
      if (keys) keys.push(key);
      else reusable.set(k, [key]);
    }
    slots = composition.sources.map((source) => ({
      source,
      key: reusable.get(identity(source))?.shift() ?? nextKey++,
    }));
    managedMerges = Object.fromEntries(
      composition.diagnostics.map((d) => [d.effectiveSourceId, d])
    );
  }
  function check(key: number, change?: () => void): Promise<void> {
    const rev = (revisions.get(key) ?? 0) + 1;
    revisions.set(key, rev);
    const prior = pending.get(key);
    const original = slots.find((slot) => slot.key === key)?.source;
    if (change) {
      rows[key] = {};
      invalidateSourceLifecycleObservation(original?.url);
    }
    const job = (async () => {
      if (prior) await prior;
      if (change) {
        invalidateSourceLifecycleObservation(original?.url);
        change();
        syncSources();
      }
      if (revisions.get(key) !== rev) return;
      const s = slots.find((slot) => slot.key === key)?.source;
      if (!s) return;
      let row: RowResult = {};
      if (isProtectedSource(s)) {
        if (s.url) {
          try {
            const r = await prepareEncryptedCampaign(s.url, {
              publicKey: s.publicKey,
              integrityPolicy: s.integrityPolicy,
              observeLifecycle: true,
            });
            row.observation = r.lifecycleObservation;
          } catch {
            row.error = 'Protected source unavailable. Open the source to try again.';
          }
        }
      } else {
        const r = await getSourceEntriesResult(s, { observeLifecycle: true });
        row = {
          count: r.entries.length,
          observation: r.lifecycleObservation,
          missing: r.ok
            ? r.entries.filter((e) => !e.hash && !hasMalformedFingerprint(e)).length
            : undefined,
        };
        if (!s.builtin && s.url && (!r.ok || !r.entries.length))
          row.error = r.reason ?? 'Unreachable or empty: no scenarios loaded.';
      }
      if (revisions.get(key) === rev) rows[key] = row;
    })().finally(() => {
      if (revisions.get(key) === rev) pending.delete(key);
    });
    pending.set(key, job);
    return job;
  }
  async function refresh(all = false) {
    syncSources();
    const due = slots.filter(({ key }) => all || (!rows[key] && !pending.has(key)));
    await Promise.all(due.map(({ key }) => check(key)));
    loading = false;
  }

  async function submitUrl(e: Event) {
    e.preventDefault();
    urlError = '';
    urlBusy = true;
    try {
      const result = await addSourceFromUrl(newUrl, newName || undefined);
      if (!result.ok) {
        urlError = result.reason;
        return;
      }
      newUrl = '';
      newName = '';
      await refresh(false);
    } finally {
      urlBusy = false;
    }
  }

  async function handleFile(event: Event) {
    fileError = '';
    const target = event.target as HTMLInputElement;
    const file = target.files?.[0];
    if (!file) return;
    let text: string;
    try {
      text = await file.text();
    } catch {
      fileError = 'That file could not be read.';
      target.value = '';
      return;
    }
    const result = parseSourceFile(text, file.name.replace(/\.[^.]+$/, ''));
    if (!result.ok) {
      fileError = result.reason;
      target.value = '';
      return;
    }
    const added = addSourceFromFile(result, (reason) => {
      fileError = `Not added: ${reason}`;
    });
    if (!added) {
      fileError ||= 'Nothing in that file could be imported.';
      return;
    }
    target.value = '';
    await refresh();
  }
</script>

{#snippet icon(k: keyof typeof ICON)}<svg
    aria-hidden="true"
    class="size-4 shrink-0"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round">{@html ICON[k]}</svg
  >{/snippet}
<div class="manager space-y-8">
  <section aria-labelledby="source-list">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 id="source-list" bind:this={listHeading} tabindex="-1">
        Your sources <span class="ml-1 text-sm font-normal text-fg-muted">{sources.length}</span>
      </h2>
      <a
        class="inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-sm text-accent-strong"
        href="#add-source">{@render icon('plus')} Add source</a
      >
    </div>
    <p class="mb-3 text-sm text-fg-muted">Removing a source keeps your saved scenario copies.</p>
    <div class="sources rounded-xl border border-border bg-surface">
      {#each slots as { source: s, key } (key)}<SourceRow
          ambiguousId={ambiguousIds.has(s.id)}
          source={s}
          count={rows[key]?.count}
          missing={rows[key]?.missing}
          error={rows[key]?.error}
          observation={rows[key]?.observation}
          removalLabel={labels.get(s.id)}
          checkRow={(change) => check(key, change)}
          merge={managedMerges[s.id]}
          refresh={() => refresh(false)}
          afterRemove={() => listHeading?.focus()}
        />{/each}
    </div>
  </section>
  <section id="add-source" aria-labelledby="add-heading">
    <h2 id="add-heading">Add a source</h2>
    <div class="mt-3 grid gap-3 md:grid-cols-2">
      <section class="adder" bind:this={addUrlSection}>
        <h3>{@render icon('link')} From a URL</h3>
        <p>Connect a catalog by its index address.</p>
        <form onsubmit={submitUrl}>
          <label for="source-url">Source URL</label>
          <div class="inputrow">
            <input
              id="source-url"
              bind:this={addUrlInput}
              bind:value={newUrl}
              type="url"
              placeholder="https://example.com/cynario-index.json"
              class={fieldClass}
            /><button type="submit" disabled={urlBusy}>{urlBusy ? 'Adding…' : 'Add'}</button>
          </div>
          <details>
            <summary>{@render icon('chevronRight')}What can I add?</summary>
            <p>
              Use a Marketplace index or protected source bootstrap. Cynario checks the format
              first; unknown JSON is refused. Plaintext sources are added not trusted; protected
              sources open through the local unlock flow.
            </p>
            <label for="source-name">Name (optional)</label><input
              id="source-name"
              bind:value={newName}
              placeholder="Name (optional)"
              class={fieldClass}
            />
          </details>
          {#if urlError}<p class="text-failure" role="alert">{urlError}</p>{/if}
        </form>
      </section>
      <section class="adder">
        <h3>{@render icon('file')} From a file</h3>
        <p>Add a Marketplace source file (.json) from this device.</p>
        <button type="button" onclick={() => fileInput.click()}>Choose file</button><input
          type="file"
          accept=".json,application/json"
          bind:this={fileInput}
          onchange={handleFile}
          hidden
        />
        <details>
          <summary>{@render icon('chevronRight')}How import works</summary>
          <p>
            The file is checked on your device and added not trusted. Its scenarios stay hidden
            until you trust the source.
          </p>
        </details>
        {#if fileError}<p class="text-failure" role="alert">{fileError}</p>{/if}
      </section>
    </div>
  </section>
  {#if loading}<p role="status" class="text-sm text-fg-muted">Checking sources…</p>{/if}
</div>
<ConfirmDialog />

<style>
  .manager h2,
  .adder h3 {
    font-size: 1rem;
    font-weight: 600;
  }
  .sources :global(article + article) {
    border-top: 1px solid rgb(var(--border));
  }
  .adder {
    background: rgb(var(--surface));
    border: 1px solid rgb(var(--border));
    border-radius: 0.75rem;
    padding: 1rem;
    font-size: 0.875rem;
    min-width: 0;
  }
  .adder h3,
  .adder summary,
  .inputrow {
    display: flex;
    gap: 0.45rem;
    align-items: center;
  }
  .adder p {
    margin: 0.3rem 0 0.7rem;
    color: rgb(var(--fg-muted));
  }
  .adder label {
    display: block;
    margin: 0.55rem 0 0.25rem;
    font-weight: 600;
  }
  .inputrow {
    flex-wrap: wrap;
  }
  .inputrow input {
    min-width: 0;
    flex: 1 1 10rem;
  }
  .adder :is(button, input, summary) {
    min-height: 44px;
    min-width: 44px;
  }
  .adder button {
    border: 1px solid rgb(var(--border-strong));
    border-radius: 0.5rem;
    padding: 0.3rem 0.8rem;
  }
  .adder button:hover {
    background: rgb(var(--surface-2));
  }
  .adder summary {
    width: fit-content;
    cursor: pointer;
    list-style: none;
    color: rgb(var(--fg-muted));
  }
  .adder details[open] > summary :global(svg) {
    transform: rotate(90deg);
  }
  .manager :is(button, input, summary, a):focus-visible {
    outline: 2px solid rgb(var(--accent));
    outline-offset: 2px;
  }
  .adder .text-failure {
    color: rgb(var(--failure));
  }
</style>
