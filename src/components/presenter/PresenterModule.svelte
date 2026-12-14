<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { PresenterModuleId } from '@/lib/presentation/presenterModules';

  let {
    id,
    label,
    collapsed,
    canMoveUp,
    canMoveDown,
    oncollapse,
    onhide,
    onmove,
    children,
  }: {
    id: PresenterModuleId;
    label: string;
    collapsed: boolean;
    canMoveUp: boolean;
    canMoveDown: boolean;
    oncollapse: () => void;
    onhide: () => void;
    onmove: (direction: -1 | 1) => void;
    children: Snippet;
  } = $props();
</script>

<section
  class="border-border bg-surface min-w-0 rounded-xl border"
  style:padding="var(--workspace-panel-padding, 1rem)"
  role={id === 'world-reference' ? 'group' : undefined}
  aria-label={label}
  data-presenter-module={id}
>
  <div class="flex flex-wrap items-center justify-between gap-2">
    <h2 class="text-sm font-semibold">{label}</h2>
    <div class="flex flex-wrap gap-1" role="group" aria-label={`${label} arrangement`}>
      <button
        type="button"
        class="module-action"
        aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${label}`}
        aria-expanded={!collapsed}
        aria-controls={`presenter-module-${id}-body`}
        onclick={oncollapse}>{collapsed ? 'Expand' : 'Collapse'}</button
      >
      <button
        type="button"
        class="module-action"
        aria-label={`Move ${label} up`}
        disabled={!canMoveUp}
        onclick={() => onmove(-1)}>Up</button
      >
      <button
        type="button"
        class="module-action"
        aria-label={`Move ${label} down`}
        disabled={!canMoveDown}
        onclick={() => onmove(1)}>Down</button
      >
      <button type="button" class="module-action" aria-label={`Hide ${label}`} onclick={onhide}
        >Hide</button
      >
    </div>
  </div>
  <div id={`presenter-module-${id}-body`} hidden={collapsed} class="mt-2">
    {@render children()}
  </div>
</section>

<style>
  .module-action {
    min-height: 2.75rem;
    border: 1px solid rgb(var(--border-strong));
    border-radius: 0.5rem;
    padding: 0.25rem 0.5rem;
    color: rgb(var(--fg));
    font-size: 0.75rem;
    font-weight: 600;
  }

  .module-action:hover:not(:disabled) {
    background: rgb(var(--surface-2));
  }

  .module-action:focus-visible {
    outline: 3px solid rgb(var(--accent) / 0.35);
    outline-offset: 2px;
  }

  .module-action:disabled {
    cursor: not-allowed;
    opacity: 0.45;
  }
</style>
