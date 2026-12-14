<script lang="ts">
  import { tick } from 'svelte';
  import { currentScenario, updateOutput } from '@/stores/scenarioStore';
  import { getNodeOutputs, type Output } from '@/types/scenario';
  import { MIN_IMAGE_REGION_SIZE, imageRegionFor, imageRegionsFor } from '@/lib/image/imageScene';
  import {
    createImageRegion,
    renameImageRegion,
    selectedImageRegionId,
    updateImageRegionGeometry,
  } from '@/lib/image/imageEditing';
  import { defaultSpatialPolygon, defaultSpatialRectangle } from '@/lib/spatial/spatialGeometry';
  import SpatialGeometryEditor from '@/components/SpatialGeometryEditor.svelte';
  import {
    consumeRegionFocusRequest,
    openRegionActionMenu,
    regionFocusRequest,
  } from '@/lib/spatial/regionActions';

  let { nodeId }: { nodeId: string } = $props();

  const node = $derived(
    $currentScenario?.nodes.find((candidate) => candidate.id === nodeId) ?? null
  );
  const rows = $derived.by(() => {
    if (!node) return [];
    const regions = imageRegionsFor(node);
    return getNodeOutputs(node)
      .filter((output) => regions.has(output.id))
      .map((output) => ({ output, region: regions.get(output.id)! }));
  });
  const invalidRows = $derived.by(() => {
    if (!node) return [];
    return getNodeOutputs(node).filter(
      (output) => output.presentations?.image !== undefined && imageRegionFor(output) === null
    );
  });

  function addDefaultGeometry(kind: 'rectangle' | 'polygon') {
    const output = createImageRegion(
      nodeId,
      kind === 'rectangle' ? defaultSpatialRectangle() : defaultSpatialPolygon(),
      kind === 'rectangle' ? 'New rectangle' : 'New polygon'
    );
    selectedImageRegionId.set(output.id);
  }

  function removeInvalidPresentation(output: Output) {
    const presentations = { ...(output.presentations ?? {}) };
    delete presentations.image;
    updateOutput(nodeId, output.id, {
      presentations: Object.keys(presentations).length ? presentations : undefined,
    });
    if ($selectedImageRegionId === output.id) selectedImageRegionId.set(null);
  }

  let rootEl = $state<HTMLElement | null>(null);

  function rowFor(outputId: string): HTMLElement | null {
    return (
      [...(rootEl?.querySelectorAll<HTMLElement>('[data-image-region-row]') ?? [])].find(
        (row) => row.dataset.imageRegionRow === outputId
      ) ?? null
    );
  }

  function openActions(event: MouseEvent, outputId: string): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
    event.preventDefault();
    event.stopPropagation();
    selectedImageRegionId.set(outputId);
    openRegionActionMenu(
      { nodeId, outputId, mediaKind: 'image' },
      event.currentTarget as HTMLElement,
      { x: event.clientX, y: event.clientY }
    );
  }

  function openActionsFromButton(event: MouseEvent, outputId: string): void {
    event.stopPropagation();
    selectedImageRegionId.set(outputId);
    openRegionActionMenu(
      { nodeId, outputId, mediaKind: 'image' },
      event.currentTarget as HTMLElement
    );
  }

  $effect(() => {
    const request = $regionFocusRequest;
    if (!request || request.nodeId !== nodeId || request.mediaKind !== 'image') return;
    void tick().then(() => {
      const row = rowFor(request.outputId);
      const input = row?.querySelector<HTMLInputElement>('input[aria-label="Region label"]');
      if (!row || !input) return;
      row.scrollIntoView?.({ block: 'nearest' });
      input.focus();
      consumeRegionFocusRequest(request.nonce);
    });
  });
</script>

{#if node}
  <div bind:this={rootEl} class="space-y-3" data-image-regions-lens>
    <div
      class="rounded-lg border border-border bg-inset/40 px-3 py-2 text-[11px] leading-relaxed text-fg-muted"
    >
      Regions are ordinary Outputs with an Image presentation. Use <b>Paths</b> for destinations and
      <b>Rules</b> for visibility, guards, and effects.
    </div>

    <div class="flex flex-wrap gap-2" aria-label="Add image region">
      <button
        type="button"
        onclick={() => addDefaultGeometry('rectangle')}
        class="min-h-11 rounded-md border border-border bg-surface px-3 text-xs font-medium text-fg hover:border-accent hover:text-accent-strong"
        >Add rectangle</button
      >
      <button
        type="button"
        onclick={() => addDefaultGeometry('polygon')}
        class="min-h-11 rounded-md border border-border bg-surface px-3 text-xs font-medium text-fg hover:border-accent hover:text-accent-strong"
        >Add polygon</button
      >
    </div>

    {#if rows.length === 0 && invalidRows.length === 0}
      <p class="text-xs italic text-fg-faint">
        No regions yet. Use the stage tools or add a keyboard-ready default shape above.
      </p>
    {/if}

    {#each rows as { output, region } (output.id)}
      {@const selected = $selectedImageRegionId === output.id}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <section
        class="rounded-xl border p-3 {selected
          ? 'border-accent bg-accent/[0.06] ring-1 ring-inset ring-accent/35'
          : 'border-border bg-surface'}"
        data-image-region-row={output.id}
        data-region-selection-keep
        tabindex="-1"
        onfocusin={() => selectedImageRegionId.set(output.id)}
        oncontextmenu={(event) => openActions(event, output.id)}
      >
        <div class="flex items-center gap-2">
          <button
            type="button"
            onclick={() => selectedImageRegionId.set(output.id)}
            class="min-h-11 min-w-11 rounded-md border border-border bg-inset text-xs font-semibold text-accent-strong hover:border-accent"
            aria-label="Select region {output.label || 'Choice'} on image stage"
            aria-pressed={selected}>▣</button
          >
          <input
            value={output.label ?? ''}
            aria-label="Region label"
            placeholder="Region label"
            onfocus={() => selectedImageRegionId.set(output.id)}
            onchange={(event) => renameImageRegion(nodeId, output.id, event.currentTarget.value)}
            class="min-h-11 min-w-0 flex-1 rounded-md border border-border bg-canvas px-3 text-sm font-medium text-fg focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/15"
          />
          <button
            type="button"
            onclick={(event) => openActionsFromButton(event, output.id)}
            class="min-h-11 min-w-11 rounded-md px-3 text-lg leading-none text-fg-faint hover:bg-inset hover:text-fg"
            aria-label="Actions for region {output.label || 'Choice'}"
            aria-haspopup="menu">⋯</button
          >
        </div>

        <SpatialGeometryEditor
          geometry={region.geometry}
          minimumSpan={MIN_IMAGE_REGION_SIZE}
          label={output.label || 'region'}
          onCommit={(geometry) => updateImageRegionGeometry(nodeId, output, geometry)}
        />
      </section>
    {/each}

    {#if invalidRows.length}
      <section class="space-y-2 border-t border-border pt-3">
        <p class="text-[11px] font-semibold uppercase tracking-wider text-fg-faint">
          Invalid presentations
        </p>
        {#each invalidRows as output (output.id)}
          <div
            class="flex items-center gap-2 rounded-lg border border-dashed border-warning/50 bg-warning/[0.05] px-3 py-2"
          >
            <span class="min-w-0 flex-1 text-xs text-fg-muted">
              <b class="text-fg">{output.label || 'Choice'}</b> has malformed Image geometry and currently
              falls back to an ordinary button.
            </span>
            <button
              type="button"
              onclick={() => removeInvalidPresentation(output)}
              class="min-h-11 shrink-0 rounded-md px-3 text-xs font-medium text-failure hover:bg-failure/10"
              >Remove geometry</button
            >
          </div>
        {/each}
      </section>
    {/if}
  </div>
{/if}
