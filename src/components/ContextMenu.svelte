<script lang="ts">
  import { onMount, onDestroy } from 'svelte';

  interface MenuItem {
    label: string;
    icon?: string;
    action: () => void;
    disabled?: boolean;
    divider?: boolean;
    danger?: boolean;
  }

  interface Props {
    x: number;
    y: number;
    items: MenuItem[];
    onClose: () => void;
  }

  let { x, y, items, onClose }: Props = $props();

  let menuRef: HTMLDivElement;

  // Close on click outside or escape
  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      onClose();
    }
  }

  function handleClickOutside(e: MouseEvent) {
    if (menuRef && !menuRef.contains(e.target as Node)) {
      onClose();
    }
  }

  let clickListenerTimer: ReturnType<typeof setTimeout>;

  onMount(() => {
    window.addEventListener('keydown', handleKeyDown);
    // Defer the outside-click listener by a tick so the SAME click that opened
    // the menu (e.g. a left-click/tap on a node) doesn't immediately close it.
    clickListenerTimer = setTimeout(() => window.addEventListener('click', handleClickOutside), 0);

    // Adjust position if menu would go off screen
    if (menuRef) {
      const rect = menuRef.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;

      if (rect.right > viewportWidth) {
        menuRef.style.left = `${x - rect.width}px`;
      }
      if (rect.bottom > viewportHeight) {
        menuRef.style.top = `${y - rect.height}px`;
      }
    }
  });

  onDestroy(() => {
    clearTimeout(clickListenerTimer);
    window.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('click', handleClickOutside);
  });

  function handleItemClick(item: MenuItem) {
    if (!item.disabled) {
      item.action();
      onClose();
    }
  }
</script>

<div bind:this={menuRef} class="context-menu" style="left: {x}px; top: {y}px;">
  {#each items as item}
    {#if item.divider}
      <div class="divider"></div>
    {:else}
      <button
        class="menu-item"
        class:disabled={item.disabled}
        class:danger={item.danger}
        onclick={() => handleItemClick(item)}
        disabled={item.disabled}
      >
        {#if item.icon}
          <span class="icon">{@html item.icon}</span>
        {/if}
        <span class="label">{item.label}</span>
      </button>
    {/if}
  {/each}
</div>

<style>
  /* Token-driven (rgb channel vars auto-swap under .dark) — one rule set, no
     hardcoded light/dark pairs, matches the rest of the design system. */
  .context-menu {
    position: fixed;
    z-index: 1000;
    min-width: 180px;
    background: rgb(var(--surface));
    border: 1px solid rgb(var(--border));
    border-radius: 10px;
    box-shadow: 0 10px 25px rgba(0, 0, 0, 0.25);
    padding: 4px;
    animation: fadeIn 0.1s ease-out;
  }

  @keyframes fadeIn {
    from {
      opacity: 0;
      transform: scale(0.97);
    }
    to {
      opacity: 1;
      transform: scale(1);
    }
  }

  .menu-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 8px 12px;
    border: none;
    background: transparent;
    text-align: left;
    font-size: 13px;
    color: rgb(var(--fg-muted));
    border-radius: 6px;
    cursor: pointer;
    transition:
      background 0.1s ease,
      color 0.1s ease;
  }

  .menu-item:hover:not(.disabled) {
    background: rgb(var(--surface-2));
    color: rgb(var(--fg));
  }

  .menu-item.disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .menu-item.danger {
    color: rgb(var(--failure));
  }

  .menu-item.danger:hover:not(.disabled) {
    background: rgb(var(--failure) / 0.12);
    color: rgb(var(--failure));
  }

  .icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
  }

  .icon :global(svg) {
    width: 16px;
    height: 16px;
  }

  .label {
    flex: 1;
  }

  .divider {
    height: 1px;
    background: rgb(var(--border));
    margin: 4px 0;
  }
</style>
