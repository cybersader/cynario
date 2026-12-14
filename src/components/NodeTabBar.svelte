<script lang="ts">
  import type { SceneTabOverflowMode } from '@/stores/settingsStore';
  // Node tabs — VS-Code-style strip of the nodes you're working on. This is
  // BUILDER chrome (owned by ScenarioBuilder), not part of the per-node editor
  // internals, so it persists regardless of how the editor mounts. Matches the
  // `.ctabs`/`.tabstrip` design in design-catalog/2-screen-builder-mega.html and
  // 2-screen-builder-panels.html: a colored node dot, title, close ×, with the
  // active tab carrying an accent underline.
  //
  // Conventions (kept sane, VS-Code-flavored):
  //   • active tab  → highlighted (canvas bg + inset accent underline)
  //   • peek tab     → ephemeral, rendered italic; replaced by the next peek
  //   • pin a tab    → double-click (or opening via edit) makes it permanent
  //   • close        → × button, or middle-click anywhere on the tab
  //   • overflow      → one of THREE behaviours, chosen in Lab settings
  //                     (`sceneTabOverflowMode`): scroll + a menu of every tab,
  //                     wrap onto extra rows, or shrink tabs toward a minimum.
  //                     Scrolling alone was the old behaviour; a hidden scrollbar
  //                     made clipped tabs unreachable, which is why the menu is
  //                     pinned OUTSIDE the scrollport — a control that can scroll
  //                     out of view cannot be the escape hatch for scrolling.

  // A ready-to-render view of an open node (computed reactively by the host so
  // titles/colors track edits live). The host keeps the canonical ordered list.
  export type TabView = { id: string; title: string; color: string; pinned: boolean };

  let {
    tabs,
    activeId,
    onSelect,
    onClose,
    onPin,
    onRename,
    onCanvas,
    canvasActive = false,
    overflowMode = 'scroll-menu',
  }: {
    tabs: TabView[];
    activeId: string | null;
    onSelect: (_id: string) => void;
    onClose: (_id: string) => void;
    onPin: (_id: string) => void;
    onRename?: (_id: string) => void;
    // The Canvas tab is the home — clicking it returns to the graph canvas
    // (closes the editor). It's pinned by nature: never closable, never peeked.
    onCanvas: () => void;
    canvasActive?: boolean;
    /** Lab axis — how the strip behaves when it runs out of width. */
    overflowMode?: SceneTabOverflowMode;
  } = $props();

  let menuOpen = $state(false);
  const wrapping = $derived(overflowMode === 'wrap');
  const shrinking = $derived(overflowMode === 'shrink');

  function onPointerDown(e: MouseEvent, id: string) {
    // Middle-click closes the tab (browser-tab muscle memory).
    if (e.button === 1) {
      e.preventDefault();
      onClose(id);
    }
  }
</script>

<!-- Outer chrome owns the border and background so the inner strip can scroll,
     wrap or shrink without the rule moving with it. -->
<div
  class="relative flex shrink-0 items-stretch border-b border-border bg-surface/70 backdrop-blur-sm"
>
  <div
    class="flex min-w-0 flex-1 items-stretch {wrapping ? 'flex-wrap' : 'overflow-x-auto'}"
    role="tablist"
    aria-label="Open nodes"
    data-tab-overflow={overflowMode}
  >
    <!-- Canvas tab — the home. A special FIRST entry that returns you to the graph
       canvas (replaces the old "Done" button). Never closable, never pinnable;
       visually distinct from node tabs (graph icon, no colored node dot, a firmer
       right divider) so it reads as "where you came from", not another node. -->
    <div
      class="group relative flex h-9 shrink-0 cursor-pointer items-center gap-2 border-r-2 border-border pl-3 pr-3 text-xs font-medium transition-colors coarse:h-8 {canvasActive
        ? 'bg-canvas text-fg shadow-[inset_0_-2px_0_rgb(var(--accent-strong))]'
        : 'text-fg-muted hover:bg-surface-2'}"
      role="tab"
      tabindex="0"
      aria-selected={canvasActive}
      title="Back to canvas"
      onclick={onCanvas}
      onkeydown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onCanvas();
        }
      }}
    >
      <svg
        class="h-3.5 w-3.5 shrink-0"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <circle cx="6" cy="6" r="2.25" />
        <circle cx="18" cy="7" r="2.25" />
        <circle cx="12" cy="18" r="2.25" />
        <path stroke-linecap="round" d="M7.7 7.3 10.7 16M16.6 8.6 13 16.4" />
      </svg>
      <span>Canvas</span>
    </div>

    {#each tabs as tab (tab.id)}
      {@const active = !canvasActive && tab.id === activeId}
      <div
        class="group relative flex h-9 items-stretch border-r border-border text-xs transition-colors coarse:h-8 {shrinking
          ? 'min-w-[5.5rem] shrink'
          : 'shrink-0'} {active
          ? 'bg-canvas text-fg shadow-[inset_0_-2px_0_rgb(var(--accent-strong))]'
          : 'text-fg-muted hover:bg-surface-2'}"
        role="presentation"
      >
        <button
          type="button"
          class="flex min-w-0 cursor-pointer items-center gap-2 pl-3 pr-1"
          role="tab"
          aria-selected={active}
          title={tab.title}
          onclick={() => onSelect(tab.id)}
          ondblclick={() => onPin(tab.id)}
          onmousedown={(e) => onPointerDown(e, tab.id)}
          onkeydown={(e) => {
            if (e.key === 'F2' && onRename) {
              e.preventDefault();
              onRename(tab.id);
            }
          }}
        >
          <span
            class="h-2 w-2 shrink-0 rounded-[2px]"
            style="background: {tab.color}"
            aria-hidden="true"
          ></span>
          <span
            class="truncate {shrinking ? 'min-w-0' : 'max-w-[12rem]'} {tab.pinned
              ? ''
              : 'italic'} coarse:max-w-[8rem]"
          >
            {tab.title}
          </span>
        </button>
        <button
          type="button"
          class="mr-2 flex h-full w-5 shrink-0 items-center justify-center rounded text-fg-faint transition-opacity hover:bg-surface-2 hover:text-fg coarse:w-8 coarse:opacity-100 {active
            ? 'opacity-100'
            : 'opacity-0 group-hover:opacity-100 focus:opacity-100'}"
          aria-label="Close {tab.title}"
          title="Close"
          onclick={() => onClose(tab.id)}
        >
          <svg
            class="h-3 w-3"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            viewBox="0 0 24 24"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    {/each}
  </div>

  <!-- Every open tab, always reachable. Pinned OUTSIDE the scrollport: the whole
       point is to reach tabs the scrollport has clipped, so a trigger that could
       itself scroll away would be useless. Not a `tab` role — that would make it
       a fifth sibling in the tablist and pollute the existing tab semantics. -->
  {#if overflowMode === 'scroll-menu'}
    <div class="relative flex flex-none items-stretch border-l border-border">
      <button
        type="button"
        class="flex w-8 items-center justify-center text-fg-faint transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
        aria-label="List all open tabs"
        title="All open tabs"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onclick={() => (menuOpen = !menuOpen)}
      >
        <svg
          class="h-3.5 w-3.5"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          viewBox="0 0 24 24"
        >
          <path stroke-linecap="round" stroke-linejoin="round" d="M6 9l6 6 6-6" />
        </svg>
      </button>

      {#if menuOpen}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="fixed inset-0 z-40"
          onclick={() => (menuOpen = false)}
          oncontextmenu={() => (menuOpen = false)}
        ></div>
        <div
          class="absolute right-0 top-full z-50 mt-1 max-h-72 w-60 overflow-y-auto rounded-lg border border-border bg-surface py-1 shadow-xl"
          role="menu"
          aria-label="Open tabs"
        >
          <button
            type="button"
            role="menuitemradio"
            aria-checked={canvasActive}
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors hover:bg-surface-2 {canvasActive
              ? 'font-semibold text-fg'
              : 'text-fg-muted'}"
            onclick={() => {
              menuOpen = false;
              onCanvas();
            }}
          >
            Canvas
          </button>
          {#each tabs as tab (tab.id)}
            {@const active = !canvasActive && tab.id === activeId}
            <button
              type="button"
              role="menuitemradio"
              aria-checked={active}
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors hover:bg-surface-2 {active
                ? 'font-semibold text-fg'
                : 'text-fg-muted'}"
              onclick={() => {
                menuOpen = false;
                onSelect(tab.id);
              }}
            >
              <span
                class="h-2 w-2 flex-none rounded-[2px]"
                style="background: {tab.color}"
                aria-hidden="true"
              ></span>
              <span class="truncate {tab.pinned ? '' : 'italic'}">{tab.title}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/if}
</div>
