<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import Icon from './RunReviewIcon.svelte';
  let {
    icon,
    label,
    hint,
    open = false,
  }: {
    icon: ComponentProps<typeof Icon>['name'];
    label: string;
    hint: string;
    open?: boolean;
  } = $props();
</script>

<span class="disclosure-label"
  ><Icon name={icon} size={18} /><span class="label">{label}</span><small>{hint}</small><span
    class="caret"
    class:open><Icon name="next" size={14} /></span
  ></span
>

<style>
  .disclosure-label {
    width: 100%;
    min-width: 0;
    display: inline-flex;
    align-items: center;
    gap: 0.55rem;
    text-align: left;
    flex-wrap: wrap;
    overflow-wrap: anywhere;
  }
  .label {
    font-weight: 650;
  }
  .disclosure-label small {
    font-size: 0.78rem;
    font-weight: 450;
    color: var(--muted);
  }
  .caret {
    color: var(--muted);
    opacity: 0.7;
    margin-inline-start: auto;
    display: inline-flex;
  }
  .caret.open,
  :global(details[open] > summary) .caret {
    transform: rotate(90deg);
  }
  @media (prefers-reduced-motion: no-preference) {
    .caret {
      transition: transform 0.14s ease;
    }
  }
  @media print {
    .caret,
    .disclosure-label small {
      display: none;
    }
  }
</style>
