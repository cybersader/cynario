<script lang="ts">
  import { tick } from 'svelte';
  import type { ImageRegionV2, ImageSceneConfig, Output } from '@/types/scenario';
  import type { GateResult } from '@/lib/runtime/playerRuntime';
  import { computeAuthoringStageSize, observeConvergentChromeHeight } from '@/lib/authoringStage';
  import { deleteAsset } from '@/lib/assets/assetStore';
  import { PASSIVE_RASTER_MIME_TYPES, MAX_PASSIVE_RASTER_BYTES } from '@/lib/assets/passiveRaster';
  import {
    putImageSceneRaster,
    resolveImageScene,
    type ResolvedImageScene,
  } from '@/lib/image/imageScene';
  import SpatialRegionOverlay, {
    type SpatialAuthoringTool,
    type SpatialHotspot,
  } from './SpatialRegionOverlay.svelte';

  let {
    mode,
    nodeId = null,
    config = null,
    resolved = null,
    resolving = false,
    hotspots = [],
    authoringViewportWidth = 0,
    authoringViewportHeight = 0,
    selectedId = null,
    interactionLocked = false,
    advanceVia,
    onCreateRegion,
    onUpdateRegion,
    onSelectRegion,
    onEditDetails,
    onSetConfig,
    onAssetStored,
  }: {
    mode: 'play' | 'edit' | 'view';
    nodeId?: string | null;
    config?: ImageSceneConfig | null;
    resolved?: ResolvedImageScene | null;
    resolving?: boolean;
    hotspots?: Array<{ output: Output; gate: GateResult; region: ImageRegionV2 }>;
    authoringViewportWidth?: number;
    authoringViewportHeight?: number;
    selectedId?: string | null;
    interactionLocked?: boolean;
    advanceVia?: (output: Output) => void;
    onCreateRegion?: (geometry: ImageRegionV2['geometry']) => void;
    onUpdateRegion?: (outputId: string, geometry: ImageRegionV2['geometry']) => void;
    onSelectRegion?: (outputId: string | null) => void;
    onEditDetails?: () => void;
    onSetConfig?: (config: ImageSceneConfig | undefined) => void;
    onAssetStored?: () => void;
  } = $props();

  let stageTool = $state<SpatialAuthoringTool>('browse');
  let fileInput = $state<HTMLInputElement | undefined>();
  let pendingFile = $state<File | null>(null);
  let accessibilityKind = $state<'described' | 'decorative'>('described');
  let description = $state('');
  let uploadError = $state<string | null>(null);
  let storing = $state(false);
  let authoringChromeEl = $state<HTMLElement | null>(null);
  let authoringChromeHeight = $state(64);
  // Stage size mode (owner, 2026-08-17, option C). Enlarging a stage is a
  // MODE-LOCAL control, not a rung on the global preview ladder: the removed
  // `Full` rung suppressed editor chrome only in one topology and did nothing in
  // the default one. Video already had this toggle; Image now matches, so the
  // option is true for BOTH spatial Modes rather than just the one.
  let authoringSizeMode = $state<'fit' | 'expanded'>('fit');
  let pendingCanvasSrc = $state<string | null>(null);
  let readyMessage = $state('');
  let detailsOpen = $state(true);
  let detailsNodeId: string | null | undefined;
  let requestSequence = 0;

  const accept = PASSIVE_RASTER_MIME_TYPES.join(',');
  const aspectRatio = $derived(
    resolved && resolved.width > 0 && resolved.height > 0
      ? resolved.width / resolved.height
      : 16 / 9
  );
  const stageSize = $derived(
    mode === 'edit'
      ? computeAuthoringStageSize({
          contentWidth: authoringViewportWidth,
          viewportHeight: authoringViewportHeight,
          chromeHeight: Math.max(72, authoringChromeHeight + 8),
          aspectRatio,
          mode: authoringSizeMode,
        })
      : { width: 0, height: 0 }
  );
  const stageStyle = $derived(
    mode === 'edit' && stageSize.width > 0
      ? `width:${stageSize.width}px;height:${stageSize.height}px`
      : `width:100%;aspect-ratio:${aspectRatio}`
  );
  const overlayHotspots = $derived<SpatialHotspot[]>(hotspots);
  const imageAlt = $derived(
    config?.accessibility.kind === 'described' ? config.accessibility.description : ''
  );
  const canCommit = $derived(
    !!pendingFile &&
      !storing &&
      (accessibilityKind === 'decorative' ||
        (description.trim().length > 0 && description.trim().length <= 1000))
  );

  $effect(() => {
    const accessibility = config?.accessibility;
    if (!accessibility) return;
    accessibilityKind = accessibility.kind;
    description = accessibility.kind === 'described' ? accessibility.description : '';
  });

  $effect(() => {
    const src = config?.src ?? null;
    if (detailsNodeId !== nodeId) {
      detailsNodeId = nodeId;
      detailsOpen = !src;
      return;
    }
    if (!src) detailsOpen = true;
  });

  $effect(() => {
    // Available width and the Browse/Draw teaching sentence can both change the
    // toolbar's wrapping. Restart convergence so a formerly wrapped toolbar may
    // shrink its reserve after the preview widens again.
    const measureKey = `${nodeId ?? ''}:${authoringViewportWidth}:${stageTool}:${resolved ? 1 : 0}`;
    measureKey;
    if (mode !== 'edit' || !authoringChromeEl) return;
    authoringChromeHeight = 64;
    return observeConvergentChromeHeight(authoringChromeEl, (height) => {
      authoringChromeHeight = height;
    });
  });

  $effect(() => {
    const expected = pendingCanvasSrc;
    if (!expected || config?.src !== expected || !resolved) return;
    void focusResolvedCanvas(expected);
  });

  async function focusResolvedCanvas(expected: string): Promise<void> {
    await tick();
    if (pendingCanvasSrc !== expected || config?.src !== expected || !resolved) return;
    stageTool = 'browse';
    authoringChromeEl
      ?.closest<HTMLElement>('[data-image-preview-scrollport]')
      ?.scrollTo({ top: 0, behavior: 'auto' });
    authoringChromeEl?.focus({ preventScroll: true });
    readyMessage = 'Image ready. Draw or select a region on the canvas.';
    pendingCanvasSrc = null;
  }

  function chooseFile(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    pendingFile = input.files?.[0] ?? null;
    uploadError = null;
  }

  async function commitImage() {
    const file = pendingFile;
    if (!file || !canCommit) return;
    const trimmed = description.trim();
    const request = ++requestSequence;
    storing = true;
    uploadError = null;
    try {
      const result = await putImageSceneRaster(file);
      if (request !== requestSequence) return;
      if ('error' in result) {
        uploadError = result.error;
        return;
      }
      const decoded = await resolveImageScene({ src: result.ref });
      if (request !== requestSequence) {
        decoded?.revoke();
        if (result.stored === 'created') await deleteAsset(result.hash);
        return;
      }
      if (!decoded) {
        if (result.stored === 'created') await deleteAsset(result.hash);
        uploadError = 'This browser could not decode the image within the supported size limits.';
        return;
      }
      decoded.revoke();
      const accessibility: ImageSceneConfig['accessibility'] =
        accessibilityKind === 'decorative'
          ? { kind: 'decorative' }
          : { kind: 'described', description: trimmed };
      stageTool = 'browse';
      pendingCanvasSrc = result.ref;
      readyMessage = '';
      detailsOpen = false;
      onSetConfig?.({ v: 1, src: result.ref, accessibility });
      pendingFile = null;
      if (fileInput) fileInput.value = '';
      onAssetStored?.();
    } catch {
      if (request === requestSequence) uploadError = 'Image could not be stored locally.';
    } finally {
      if (request === requestSequence) storing = false;
    }
  }

  function updateAccessibility() {
    if (!config) return;
    const trimmed = description.trim();
    if (accessibilityKind === 'described' && (!trimmed || trimmed.length > 1000)) {
      uploadError = 'Description must be between 1 and 1,000 characters.';
      return;
    }
    uploadError = null;
    onSetConfig?.({
      ...config,
      accessibility:
        accessibilityKind === 'decorative'
          ? { kind: 'decorative' }
          : { kind: 'described', description: trimmed },
    });
  }

  function removeImage() {
    requestSequence += 1;
    pendingFile = null;
    pendingCanvasSrc = null;
    readyMessage = '';
    uploadError = null;
    storing = false;
    detailsOpen = true;
    if (fileInput) fileInput.value = '';
    onSetConfig?.(undefined);
  }
</script>

<div class="space-y-3" data-image-scene data-image-mode={mode}>
  {#if mode === 'edit'}
    <div
      bind:this={authoringChromeEl}
      tabindex="-1"
      class="z-10 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface/95 p-2 shadow-sm backdrop-blur focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      data-image-authoring-toolbar
      data-image-stage-size={authoringSizeMode}
    >
      <div
        class="inline-flex flex-wrap rounded-md border border-border bg-inset p-0.5"
        role="group"
        aria-label="Image stage tool"
      >
        {#each [['browse', 'Browse'], ['rectangle', 'Rectangle'], ['polygon', 'Polygon'], ['lasso', 'Lasso']] as [tool, label]}
          <button
            type="button"
            aria-pressed={stageTool === tool}
            disabled={!resolved && tool !== 'browse'}
            onclick={() => (stageTool = tool as SpatialAuthoringTool)}
            class="min-h-11 rounded px-3 text-xs font-medium {stageTool === tool
              ? tool === 'browse'
                ? 'bg-surface text-fg shadow-sm'
                : 'bg-accent text-accent-fg shadow-sm'
              : 'text-fg-muted hover:text-fg'} disabled:cursor-not-allowed disabled:opacity-45"
            >{label}</button
          >
        {/each}
      </div>
      <button
        type="button"
        onclick={onEditDetails}
        class="min-h-11 rounded-md px-3 text-xs font-medium text-accent-strong hover:bg-accent/10"
        >Manage regions</button
      >
      <button
        type="button"
        class="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-inset hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        aria-label={authoringSizeMode === 'fit' ? 'Expand image stage' : 'Fit image stage'}
        title={authoringSizeMode === 'fit' ? 'Expand image stage' : 'Fit image stage'}
        data-image-stage-toggle
        onclick={() => (authoringSizeMode = authoringSizeMode === 'fit' ? 'expanded' : 'fit')}
      >
        <svg
          class="h-3.5 w-3.5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          {#if authoringSizeMode === 'fit'}
            <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
          {:else}
            <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M10 14l-7 7" />
          {/if}
        </svg>
      </button>
      <span class="ml-auto text-[11px] text-fg-faint">
        {stageTool === 'rectangle'
          ? 'Drag or touch-drag to place a rectangle.'
          : stageTool === 'lasso'
            ? 'Draw a freehand outline; release to close it.'
            : stageTool === 'polygon'
              ? 'Click or tap points. Enter finishes; Backspace undoes; Escape cancels.'
              : 'Select a region to edit it.'}
      </span>
    </div>
    <p class="sr-only" role="status" aria-live="polite">{readyMessage}</p>
  {/if}

  {#if resolved}
    <div
      class="mx-auto w-fit max-w-full overflow-hidden rounded-xl border border-border bg-black shadow-sm"
      data-image-stage-shell
    >
      <!-- The decorated shell is deliberately OUTSIDE the normalized coordinate
           plane. Border/radius changes can never alter raster/overlay geometry. -->
      <div
        class="relative overflow-hidden bg-black"
        data-image-stage
        data-image-media-plane
        data-presentation-media-stage={mode === 'edit' ? undefined : ''}
        data-intrinsic-width={resolved.width}
        data-intrinsic-height={resolved.height}
        style={stageStyle}
      >
        <img
          src={resolved.url}
          alt={imageAlt}
          draggable="false"
          class="block h-full w-full select-none object-contain"
          data-image-stage-raster
        />
        <SpatialRegionOverlay
          {mode}
          {nodeId}
          hotspots={overlayHotspots}
          {selectedId}
          authoringTool={mode === 'edit' ? stageTool : 'browse'}
          {interactionLocked}
          {advanceVia}
          {onSelectRegion}
          {onUpdateRegion}
          onCreateRegion={(geometry) => {
            onCreateRegion?.(geometry);
            stageTool = 'browse';
          }}
        />
      </div>
    </div>
  {:else if resolving}
    <div
      class="flex min-h-48 items-center justify-center rounded-xl border border-border bg-inset text-sm text-fg-muted"
      role="status"
    >
      Loading image…
    </div>
  {:else if config}
    <div
      class="flex min-h-48 flex-col items-center justify-center rounded-xl border border-dashed border-border-strong bg-inset px-5 text-center"
    >
      <p class="text-sm font-medium text-fg">This image is unavailable on this device</p>
      <p class="mt-1 max-w-md text-xs leading-relaxed text-fg-muted">
        Its regions remain ordinary choices below, so the Scene stays usable. Upload the original
        file again to restore the stage.
      </p>
    </div>
  {/if}

  {#if mode === 'edit'}
    <details
      bind:open={detailsOpen}
      class="group rounded-xl border border-border bg-surface"
      data-image-source-editor
    >
      <summary
        class="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 text-xs font-semibold text-fg marker:content-none"
      >
        <span>Image details</span>
        <span class="text-[11px] font-normal text-fg-faint">
          {config ? 'Replace, remove, or update accessibility' : 'Choose a local image'}
        </span>
      </summary>
      <div class="border-t border-border p-3">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p class="text-xs font-semibold text-fg">Image source and accessibility</p>
            <p class="mt-0.5 text-[11px] leading-snug text-fg-muted">
              PNG, JPEG, WebP, or AVIF; local files only; maximum 25 MiB.
            </p>
          </div>
          {#if config}
            <button
              type="button"
              onclick={removeImage}
              class="min-h-11 rounded-md px-3 text-xs font-medium text-failure hover:bg-failure/10"
              >Remove image</button
            >
          {/if}
        </div>

        <div class="mt-3 grid gap-3 lg:grid-cols-[minmax(12rem,0.8fr)_minmax(16rem,1.2fr)]">
          <label
            class="flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-border-strong bg-inset px-3 text-xs font-medium text-fg-muted hover:border-accent hover:text-fg"
          >
            {pendingFile?.name ?? (config ? 'Choose replacement image' : 'Choose image')}
            <input
              bind:this={fileInput}
              type="file"
              {accept}
              disabled={storing}
              onchange={chooseFile}
              class="sr-only"
              aria-label={config
                ? 'Choose replacement Image Scene file'
                : 'Choose Image Scene file'}
            />
          </label>

          <fieldset class="space-y-2">
            <legend class="text-[11px] font-medium text-fg-muted">Accessibility declaration</legend>
            <label
              class="flex min-h-11 items-center gap-2 rounded-md px-2 text-xs text-fg-muted hover:bg-inset"
            >
              <input type="radio" bind:group={accessibilityKind} value="described" />
              Describe the meaningful image
            </label>
            {#if accessibilityKind === 'described'}
              <textarea
                bind:value={description}
                maxlength="1000"
                rows="3"
                placeholder="What should someone who cannot see the image know?"
                aria-label="Image description"
                class="w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-fg placeholder:text-fg-faint focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/15"
              ></textarea>
              <p class="text-right text-[10px] tabular-nums text-fg-faint">
                {description.length}/1000
              </p>
            {/if}
            <label
              class="flex min-h-11 items-center gap-2 rounded-md px-2 text-xs text-fg-muted hover:bg-inset"
            >
              <input type="radio" bind:group={accessibilityKind} value="decorative" />
              Decorative; no description needed
            </label>
          </fieldset>
        </div>

        <div class="mt-3 flex flex-wrap items-center gap-2">
          {#if pendingFile}
            <button
              type="button"
              disabled={!canCommit}
              onclick={commitImage}
              class="min-h-11 rounded-md bg-accent px-4 text-xs font-semibold text-accent-fg hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50"
              >{storing
                ? 'Checking and storing…'
                : config
                  ? 'Replace image'
                  : 'Use this image'}</button
            >
          {:else if config}
            <button
              type="button"
              onclick={updateAccessibility}
              class="min-h-11 rounded-md border border-border-strong px-4 text-xs font-semibold text-fg-muted hover:bg-inset hover:text-fg"
              >Save accessibility</button
            >
          {/if}
          <span class="text-[11px] text-fg-faint"
            >Encoded limit: {MAX_PASSIVE_RASTER_BYTES / 1024 / 1024} MiB</span
          >
        </div>
        {#if uploadError}<p class="mt-2 text-xs text-failure" role="alert">{uploadError}</p>{/if}
      </div>
    </details>
  {/if}
</div>
