<script lang="ts">
  import { Segmented } from '@/lib/ui';
  import {
    addFacilitationDocument,
    currentScenario,
    updateFacilitation,
  } from '@/stores/scenarioStore';
  import {
    FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH as LIMIT,
    FACILITATION_SUPPORT_DOCUMENT_MAX_COUNT as MAX_COUNT,
    resolveFacilitationRuntimeSharingDefault,
    unicodeCodePointLength,
    type FacilitationRuntimeSharingDefault,
  } from '@/types/scenario';
  import SettingsIcon from './SettingsIcon.svelte';

  let { onopendocument }: { onopendocument?: (id: string, startEditing?: boolean) => void } =
    $props();
  const documents = $derived($currentScenario?.facilitation?.supportDocuments ?? []);
  const rows = $derived(
    documents.map((doc) => ({ doc, size: unicodeCodePointLength(doc.content) }))
  );
  const aggregate = $derived(rows.reduce((sum, row) => sum + row.size, 0));
  const runtimeDefault = $derived(
    resolveFacilitationRuntimeSharingDefault($currentScenario?.facilitation)
  );
  let message = $state('');

  function setRuntimeDefault(value: string) {
    const next = value as FacilitationRuntimeSharingDefault;
    message = updateFacilitation({
      runtimeSharingDefault: next === 'participant-visible' ? null : next,
    })
      ? ''
      : 'The runtime-sharing default could not be updated.';
  }

  function addDocument() {
    const document = addFacilitationDocument({ title: 'New support document', content: '' });
    if (document) {
      message = '';
      onopendocument?.(document.id, true);
    } else
      message = `Cynario supports up to ${MAX_COUNT} support documents within the scenario size limits.`;
  }
</script>

<section
  id="scenario-facilitation-settings"
  data-facilitation-settings
  class="min-w-0 space-y-6 focus:outline-none"
  tabindex="-1"
  aria-label="Facilitation"
>
  <div>
    <div class="flex flex-wrap items-center justify-between gap-x-2">
      <h3
        class="flex flex-wrap items-baseline gap-x-3 text-xl font-semibold tracking-tight text-fg"
      >
        Support documents <span class="text-xs font-normal tracking-normal text-fg-muted"
          >{rows.length} of {MAX_COUNT}</span
        >
      </h3>
      <button
        class="inline-flex h-11 w-11 items-center justify-center rounded-md text-accent-strong hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
        type="button"
        data-add-facilitation-document
        aria-label="Add document"
        title="Add document"
        disabled={rows.length >= MAX_COUNT}
        onclick={addDocument}><SettingsIcon name="add" class="h-5 w-5" /></button
      >
    </div>
    <p class="mb-3 text-sm text-fg-muted">Open a Markdown document to read, search or edit it.</p>
    {#if !rows.length}
      <p
        class="rounded-lg border border-dashed border-border-strong py-5 text-center text-sm text-fg-muted"
      >
        No support documents yet.
      </p>
    {:else}
      <ul class="space-y-1" aria-label="Support documents">
        {#each rows as { doc, size } (doc.id)}
          <li>
            <button
              type="button"
              data-facilitation-document={doc.id}
              onclick={() => onopendocument?.(doc.id)}
              class="flex min-h-16 w-full min-w-0 items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span class="rounded-md bg-accent/10 p-2.5 text-accent-strong"
                ><SettingsIcon name="map" class="h-5 w-5" /></span
              >
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-semibold text-fg">{doc.title}</span>
                <span class="mt-0.5 block text-xs tabular-nums text-fg-muted"
                  >Markdown, {size.toLocaleString()} characters</span
                >
              </span>
              <span class="text-fg-muted"><SettingsIcon name="right" /></span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    <p data-support-document-budget class="mt-3 text-xs tabular-nums text-fg-muted">
      {aggregate.toLocaleString()} of {LIMIT.toLocaleString()} content characters
    </p>
  </div>

  <div
    class="flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-3 text-xs leading-relaxed text-fg-muted"
  >
    <span class="mt-0.5 shrink-0 text-warning"><SettingsIcon name="info" /></span>
    <div>
      <strong class="text-fg">Not confidential.</strong> The ordinary Player omits these documents.
      Anyone with a complete scenario file or package can inspect them.
      <details class="mt-1">
        <summary class="min-h-8 cursor-pointer content-center font-medium hover:text-fg"
          >Where do they travel?</summary
        >
        <p>
          Complete scenario files, forks, sharing payloads, public source, Marketplace artifacts,
          edit kits, and SCORM packages can include the documents.
        </p>
      </details>
    </div>
  </div>

  <div>
    <h3 class="text-xl font-semibold tracking-tight text-fg">Runtime sharing</h3>
    <p class="mb-3 mt-1 text-sm text-fg-muted">
      Choose a default for future facilitator review. Nothing is sent now.
    </p>
    <Segmented
      class="w-fit"
      value={runtimeDefault}
      options={[
        { value: 'none', label: 'None' },
        { value: 'participant-visible', label: 'Participant-visible' },
        { value: 'full', label: 'Full runtime' },
      ]}
      onchange={setRuntimeDefault}
    />
    <details class="mt-2 text-xs leading-relaxed text-fg-muted">
      <summary class="min-h-11 cursor-pointer content-center font-medium hover:text-fg"
        >What can a runtime include?</summary
      >
      <p>
        Full runtime may include captured inputs, decisions, variables, rolls, timers, and results.
        A facilitator can override this default only after reviewing a fresh disclosure preview.
      </p>
    </details>
  </div>
  {#if message}<p class="text-xs text-warning" role="status">{message}</p>{/if}
</section>
