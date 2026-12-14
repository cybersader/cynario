<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { FacilitationSupportDocument } from '@/types/scenario';
  import type { SupportDocumentPosition } from '@/lib/supportDocumentEditor';
  import FacilitationDocumentEditor from './FacilitationDocumentEditor.svelte';
  import PanelResizeHandle from './scene-editor/airy/PanelResizeHandle.svelte';

  let {
    document: doc,
    scenarioId,
    otherContentLength,
    position,
    saveStatus,
    lite,
    paneWidth = $bindable(460),
    inert,
    onclose,
  }: {
    document: FacilitationSupportDocument;
    scenarioId: string;
    otherContentLength: number;
    position?: SupportDocumentPosition;
    saveStatus: 'saved' | 'saving' | 'error';
    lite: boolean;
    paneWidth?: number;
    inert?: boolean;
    onclose: (position?: SupportDocumentPosition, deleted?: boolean) => void;
  } = $props();

  let pane: HTMLElement;
  let editor: ReturnType<typeof FacilitationDocumentEditor> | undefined;
  let expanded = $state(false);
  let phone = $state(false);
  let width = $state<number | null>(null);
  let viewportWidth = $state(1280);
  const maxWidth = () => Math.min(700, Math.round(viewportWidth * 0.54), viewportWidth - 420);
  const effectiveWidth = $derived(
    Math.min(Math.max(maxWidth(), 300), width ?? Math.max(300, viewportWidth * 0.36))
  );

  $effect(() => {
    paneWidth = effectiveWidth;
  });

  onMount(() => {
    const media = window.matchMedia?.('(max-width: 767px), (pointer: coarse)');
    function resize() {
      viewportWidth = window.innerWidth;
      phone = !!media?.matches || viewportWidth < 768;
    }
    resize();
    window.addEventListener('resize', resize);
    media?.addEventListener?.('change', resize);
    return () => {
      window.removeEventListener('resize', resize);
      media?.removeEventListener?.('change', resize);
    };
  });

  export function flush() {
    return editor?.flush() ?? true;
  }

  export function capturePosition() {
    return editor?.capturePosition();
  }

  export async function reveal() {
    if (phone && !expanded) await editor?.toggleCollapsed();
    await tick();
    editor?.focusWorkbench();
  }
</script>

<div class="reference-divider" style:--reference-width={`${effectiveWidth}px`} {inert}>
  <PanelResizeHandle
    label="Resize pinned reference"
    side="right"
    min={300}
    max={maxWidth}
    value={effectiveWidth}
    measure={() => pane?.getBoundingClientRect().width ?? effectiveWidth}
    onresize={(px) => (width = px)}
    oncommit={(px) => (width = px)}
    onreset={() => (width = null)}
    class="h-full"
  />
</div>
<aside
  bind:this={pane}
  {inert}
  aria-label="Pinned reference"
  data-pinned-reference={doc.id}
  data-reference-expanded={expanded}
  style:--reference-width={`${effectiveWidth}px`}
  class="reference-pane min-h-0 min-w-0 shrink-0 border-l border-border bg-surface"
  class:expanded
  class:lite
>
  <FacilitationDocumentEditor
    bind:this={editor}
    document={doc}
    {scenarioId}
    {otherContentLength}
    {position}
    {saveStatus}
    pinned
    collapsed={phone && !expanded}
    {onclose}
    ontoggle={() => (expanded = !expanded)}
  />
</aside>

<style>
  .reference-pane {
    position: fixed;
    inset: 0 0 0 auto;
    width: var(--reference-width);
  }
  .reference-divider {
    display: flex;
    position: fixed;
    inset: 0 calc(var(--reference-width) - 4px) 0 auto;
    z-index: 62;
  }
  @media (max-width: 767px), (pointer: coarse) {
    .reference-divider {
      display: none;
    }
    .reference-pane {
      @apply fixed inset-x-0 z-[75] w-full overflow-hidden rounded-t-2xl border border-border shadow-xl;
      top: auto;
      bottom: env(safe-area-inset-bottom, 0px);
      height: 3.5rem;
    }
    .reference-pane.lite {
      bottom: calc(57px + env(safe-area-inset-bottom, 0px));
    }
    .reference-pane.expanded {
      bottom: 0;
      height: min(100dvh - 3.25rem, 52rem);
      padding-bottom: env(safe-area-inset-bottom, 0px);
    }
  }
</style>
