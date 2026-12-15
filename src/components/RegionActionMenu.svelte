<script lang="ts">
  import { tick } from 'svelte';
  import { portal, popoverDismiss, popoverPosition } from '@/lib/ui/popoverPortal';
  import {
    closeRegionActionMenu,
    deleteRegionTarget,
    duplicateRegionTarget,
    editRegionTarget,
    regionActionMenu,
  } from '@/lib/spatial/regionActions';

  let panelEl = $state<HTMLElement | null>(null);
  let activeIndex = $state(0);
  let placementStyle = $derived(
    popoverPosition($regionActionMenu?.anchor, {
      maxWidth: 192,
      maxHeight: 168,
      gap: 4,
      align: 'left',
    }).style
  );

  const actions = [
    { id: 'edit', label: 'Edit', danger: false },
    { id: 'duplicate', label: 'Duplicate', danger: false },
    { id: 'delete', label: 'Delete', danger: true },
  ] as const;
  const OPENING_SCROLL_GRACE_MS = 50;

  $effect(() => {
    if (!$regionActionMenu || !panelEl) return;
    const openedAt = performance.now();
    activeIndex = 0;
    void tick().then(() =>
      panelEl?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({ preventScroll: true })
    );
    return popoverDismiss({
      inside: () => [$regionActionMenu?.trigger, panelEl],
      panel: () => panelEl,
      onDismiss: (reason) => {
        // Context-menu triggers and the initial focus transfer can leave a
        // queued scroll event behind. Ignore only that opening-frame residue;
        // later outer scrolling still dismisses the fixed-position menu.
        if (reason === 'scroll' && performance.now() - openedAt < OPENING_SCROLL_GRACE_MS) return;
        closeRegionActionMenu(true);
      },
    });
  });

  function menuItems(): HTMLButtonElement[] {
    return panelEl ? [...panelEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')] : [];
  }

  function moveFocus(event: KeyboardEvent): void {
    const items = menuItems();
    if (!items.length) return;
    if (event.key === 'Tab') {
      event.preventDefault();
      closeRegionActionMenu(true);
      return;
    }
    let next = activeIndex;
    if (event.key === 'ArrowDown') next = (activeIndex + 1) % items.length;
    else if (event.key === 'ArrowUp') next = (activeIndex - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else return;
    event.preventDefault();
    activeIndex = next;
    items[next]?.focus({ preventScroll: true });
  }

  async function run(action: (typeof actions)[number]['id']): Promise<void> {
    const state = $regionActionMenu;
    if (!state) return;
    closeRegionActionMenu(false);
    if (action === 'edit') await editRegionTarget(state.target);
    else if (action === 'duplicate') await duplicateRegionTarget(state.target);
    else await deleteRegionTarget(state.target, state.trigger);
  }
</script>

{#if $regionActionMenu}
  <div
    use:portal
    bind:this={panelEl}
    role="menu"
    tabindex="-1"
    aria-label="Region actions"
    style={placementStyle}
    onkeydown={moveFocus}
    class="fixed z-[1000] w-48 rounded-lg border border-border bg-surface p-1 shadow-xl"
    data-region-action-menu
  >
    {#each actions as action, index}
      <button
        type="button"
        role="menuitem"
        tabindex={activeIndex === index ? 0 : -1}
        onfocus={() => (activeIndex = index)}
        onclick={() => run(action.id)}
        class="flex min-h-11 w-full items-center rounded-md px-3 text-left text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent {action.danger
          ? 'text-failure hover:bg-failure/10'
          : 'text-fg-muted hover:bg-inset hover:text-fg'}"
      >
        {action.label}
      </button>
    {/each}
  </div>
{/if}
