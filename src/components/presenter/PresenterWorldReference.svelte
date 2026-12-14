<script lang="ts">
  import type { FacilitationSupportDocument } from '@/types/scenario';

  let {
    documents = [],
    sceneTitle = null,
    perspective = '',
    guidance = '',
    oncopy,
    embedded = false,
  }: {
    documents?: readonly FacilitationSupportDocument[];
    sceneTitle?: string | null;
    perspective?: string;
    guidance?: string;
    oncopy?: () => void;
    embedded?: boolean;
  } = $props();

  const hasSceneContext = $derived(!!perspective.trim() || !!guidance.trim());
</script>

<section
  class={embedded ? 'min-w-0' : 'border-border bg-surface min-w-0 rounded-xl border p-4'}
  aria-label="World reference"
  data-world-reference
>
  <div class="flex flex-wrap items-center justify-between gap-2">
    {#if !embedded}<h2 class="text-sm font-semibold">World reference</h2>{/if}
    {#if oncopy}
      <button
        type="button"
        class="min-h-11 rounded-lg border border-border-strong px-3 text-sm font-semibold hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        onclick={oncopy}>Copy World Reference</button
      >
    {/if}
  </div>
  <p class="text-muted mt-1 text-xs">
    Read-only reference in this Presenter tab. Opening it does not send content to participants or
    an outside service. Authored reference may include future events.
  </p>

  {#if hasSceneContext}
    {#key sceneTitle + perspective + guidance}
      <details class="border-border mt-3 border-t pt-3" data-current-scene-guidance>
        <summary class="cursor-pointer text-sm font-medium"
          >Current Scene guidance{sceneTitle ? `: ${sceneTitle}` : ''}</summary
        >
        {#if perspective.trim()}
          <h3 class="mt-3 text-xs font-semibold">Perspective</h3>
          <p class="reference-text mt-2 text-sm">{perspective}</p>
        {/if}
        {#if guidance.trim()}
          <h3 class="mt-3 text-xs font-semibold">Facilitation guidance</h3>
          <p class="reference-text mt-2 text-sm">{guidance}</p>
        {/if}
      </details>
    {/key}
  {/if}

  {#if documents.length > 0}
    <details class="border-border mt-3 border-t pt-3" data-world-documents>
      <summary class="cursor-pointer text-sm font-medium"
        >Support documents ({documents.length})</summary
      >
      <div class="mt-3 space-y-3">
        {#each documents as document (document.id)}
          <details class="border-border rounded-lg border p-3" data-world-document>
            <summary class="cursor-pointer break-words text-sm font-medium"
              >{document.title}</summary
            >
            {#if document.content.trim()}
              <p class="reference-text mt-3 text-sm">{document.content}</p>
            {:else}
              <p class="text-muted mt-3 text-sm">This reference has no content yet.</p>
            {/if}
          </details>
        {/each}
      </div>
    </details>
  {:else if !hasSceneContext}
    <p class="text-muted mt-3 text-sm">
      No world reference or current Scene guidance was supplied.
    </p>
  {/if}
</section>

<style>
  .reference-text {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-height: 28rem;
    overflow-y: auto;
  }
  summary {
    min-height: 2.75rem;
    align-content: center;
  }
  summary:focus-visible {
    outline: 3px solid rgb(var(--accent) / 0.35);
    outline-offset: 2px;
  }
</style>
