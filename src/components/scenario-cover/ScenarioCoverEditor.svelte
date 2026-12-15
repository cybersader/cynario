<script lang="ts">
  import type { Scenario, ScenarioCover } from '@/types/scenario';
  import {
    COVER_IMAGE_MIME_TYPES,
    normalizeCoverFocalPoint,
    putCoverImage,
  } from '@/lib/assets/cover';
  import ScenarioCoverView from './ScenarioCover.svelte';
  import SettingsIcon from '../SettingsIcon.svelte';
  import { onDestroy } from 'svelte';

  interface Props {
    quiet?: boolean;
    scenario: Pick<Scenario, 'id' | 'meta' | 'nodes'>;
    onupdate: (cover: ScenarioCover | undefined) => void;
  }

  let { scenario, onupdate, quiet = false }: Props = $props();

  let uploading = $state(false);
  let uploadError = $state<string | null>(null);
  let requestSequence = 0;
  let fileInput: HTMLInputElement | undefined = $state();

  onDestroy(() => {
    requestSequence += 1;
  });

  const hasCover = $derived(Boolean(scenario.meta.cover));
  const focalPoint = $derived(normalizeCoverFocalPoint(scenario.meta.cover?.focalPoint));
  const accept = COVER_IMAGE_MIME_TYPES.join(',');

  async function handleUpload(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    const request = ++requestSequence;
    uploadError = null;
    uploading = true;

    try {
      const result = await putCoverImage(file);
      if (request !== requestSequence) return;
      if ('error' in result) {
        uploadError = result.error;
        return;
      }

      const existingFocalPoint = scenario.meta.cover?.focalPoint;
      onupdate({
        image: result.ref,
        ...(existingFocalPoint ? { focalPoint: normalizeCoverFocalPoint(existingFocalPoint) } : {}),
      });
    } catch {
      if (request === requestSequence) uploadError = 'Cover image could not be stored.';
    } finally {
      if (request === requestSequence) uploading = false;
      input.value = '';
    }
  }

  function removeCover() {
    requestSequence += 1;
    uploading = false;
    uploadError = null;
    if (fileInput) fileInput.value = '';
    onupdate(undefined);
  }

  function updateFocalPoint(axis: 'x' | 'y', value: string) {
    const cover = scenario.meta.cover;
    if (!cover) return;
    const next = normalizeCoverFocalPoint({
      ...focalPoint,
      [axis]: Number(value) / 100,
    });
    onupdate({ ...cover, focalPoint: next });
  }

  function centerFocalPoint() {
    const cover = scenario.meta.cover;
    if (!cover) return;
    onupdate({ ...cover, focalPoint: { x: 0.5, y: 0.5 } });
  }
</script>

<section data-scenario-cover-editor="">
  {#if !quiet}
    <p class="mb-1 text-[11px] font-semibold uppercase tracking-wider text-fg-faint">
      Scenario cover
    </p>
    <p class="mb-2.5 text-xs leading-snug text-fg-muted">
      A private-library preview that travels with exported scenario bundles. Local image files only.
    </p>
  {/if}

  <ScenarioCoverView
    {scenario}
    class={quiet
      ? 'h-36 w-full rounded-xl border border-border sm:h-44'
      : 'aspect-[16/9] w-full rounded-xl border border-border'}
  />

  <div class="mt-3 flex flex-wrap items-center gap-2">
    <label
      class="inline-flex min-h-11 cursor-pointer items-center rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-within:ring-2 focus-within:ring-accent {quiet
        ? 'text-fg-muted hover:bg-surface-2 hover:text-fg'
        : 'bg-accent text-accent-fg hover:bg-accent-strong'}"
      title={hasCover ? 'Replace scenario cover image' : 'Upload scenario cover image'}
      class:cursor-wait={uploading}
      class:opacity-70={uploading}
    >
      {#if quiet}<SettingsIcon name="upload" />{:else}{uploading
          ? 'Storing image…'
          : hasCover
            ? 'Replace image'
            : 'Upload image'}{/if}
      <input
        bind:this={fileInput}
        type="file"
        {accept}
        onchange={handleUpload}
        disabled={uploading}
        class="sr-only"
        aria-label={hasCover ? 'Replace scenario cover image' : 'Upload scenario cover image'}
      />
    </label>
    {#if hasCover}
      <button
        type="button"
        class="min-h-11 rounded-md border border-border-strong px-3 py-1.5 text-xs font-medium text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg"
        class:border-0={quiet}
        aria-label={quiet ? 'Remove scenario cover image' : undefined}
        title={quiet ? 'Remove scenario cover image' : undefined}
        onclick={removeCover}
      >
        {#if quiet}<SettingsIcon name="trash" />{:else}Remove{/if}
      </button>
    {/if}
    {#if uploading}
      <span class="text-xs text-fg-muted" role="status">Checking and storing locally…</span>
    {/if}
  </div>

  {#if uploadError}
    <p class="mt-2 text-xs leading-snug text-failure" role="alert">{uploadError}</p>
  {/if}

  {#if hasCover}
    <details class="mt-3 border-t border-border pt-3">
      <summary class="cursor-pointer select-none text-xs font-medium text-fg-muted hover:text-fg">
        Adjust crop focus
      </summary>
      <div class="mt-3 space-y-3" data-cover-focal-controls="">
        <label class="grid grid-cols-[5rem_1fr_2.5rem] items-center gap-2 text-xs text-fg-muted">
          <span>Horizontal</span>
          <input
            type="range"
            min="0"
            max="100"
            step="1"
            value={Math.round(focalPoint.x * 100)}
            aria-label="Cover horizontal focal point"
            onchange={(event) => updateFocalPoint('x', event.currentTarget.value)}
            class="w-full accent-accent"
          />
          <span class="text-right tabular-nums text-fg-faint"
            >{Math.round(focalPoint.x * 100)}%</span
          >
        </label>
        <label class="grid grid-cols-[5rem_1fr_2.5rem] items-center gap-2 text-xs text-fg-muted">
          <span>Vertical</span>
          <input
            type="range"
            min="0"
            max="100"
            step="1"
            value={Math.round(focalPoint.y * 100)}
            aria-label="Cover vertical focal point"
            onchange={(event) => updateFocalPoint('y', event.currentTarget.value)}
            class="w-full accent-accent"
          />
          <span class="text-right tabular-nums text-fg-faint"
            >{Math.round(focalPoint.y * 100)}%</span
          >
        </label>
        <button
          type="button"
          class="min-h-11 rounded-md px-2 py-1 text-xs font-medium text-accent-strong hover:bg-surface-2"
          aria-label={quiet ? 'Center cover focus' : undefined}
          title={quiet ? 'Center cover focus' : undefined}
          onclick={centerFocalPoint}
        >
          {#if quiet}<SettingsIcon name="target" />{:else}Center focus{/if}
        </button>
      </div>
    </details>
  {/if}
</section>
