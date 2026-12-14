<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from './scenario-detail/RunReviewIcon.svelte';

  // The layout owns disclosure and reading order. Each caller owns its data,
  // eligibility and download behavior, including any signed result state.
  type Props = {
    label: string;
    description: string | Snippet;
    action: string;
  } & (
    | { kind: 'saved'; href: string; children?: never }
    | { kind: 'records' | 'result'; href?: never; children: Snippet }
  );

  let { kind, label, description, action, href, children }: Props = $props();
  const uid = $props.id();
  const panelId = `completion-panel-${uid}`;
  let open = $state(false);
</script>

<section
  class="row grid items-center border-b border-border text-fg"
  aria-labelledby={`completion-label-${uid}`}
  data-result-export={kind === 'result' ? '' : undefined}
>
  <p
    id={`completion-label-${uid}`}
    class="label flex items-center gap-2 text-[0.90625rem] font-semibold"
  >
    {#if kind === 'saved'}
      <span class="flex text-success"><Icon name="checked" size={17} /></span>
    {/if}
    {label}
  </p>
  <p class="description text-[0.84375rem] leading-normal text-fg-muted tabular-nums">
    {#if typeof description === 'string'}{description}{:else}{@render description()}{/if}
  </p>
  {#if kind === 'saved'}
    <a class="action text-accent" {href} data-solo-review-link>
      {action}
      <Icon name="choice" size={16} />
    </a>
  {:else}
    <button
      class="action"
      type="button"
      data-result-export-toggle={kind === 'result' ? '' : undefined}
      aria-expanded={open}
      aria-controls={panelId}
      onclick={() => (open = !open)}
    >
      {action}
      <span class="flex transition-transform {open ? '-rotate-90' : 'rotate-90'}">
        <Icon name="next" size={15} />
      </span>
    </button>
    {#if open}
      <div
        id={panelId}
        class="col-span-full min-w-0 pb-2 pt-2.5"
        data-result-export-details={kind === 'result' ? '' : undefined}
      >
        {@render children()}
      </div>
    {/if}
  {/if}
</section>

<style>
  .row {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: 'label action' 'description action';
    column-gap: 1.5rem;
    padding-block: 0.75rem;
  }
  .label {
    grid-area: label;
    align-self: end;
  }
  .description {
    grid-area: description;
    align-self: start;
    margin-top: 0.125rem;
  }
  .action {
    grid-area: action;
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    min-height: 44px;
    padding-inline: 0.75rem;
    margin-right: -0.75rem;
    border-radius: 0.5rem;
    font-size: 0.875rem;
    font-weight: 600;
  }
  .action:hover {
    background: rgb(var(--surface-2));
  }
  .action:focus-visible {
    outline: 2px solid rgb(var(--accent));
    outline-offset: 2px;
  }
  @container (max-width: 38rem) {
    .row {
      grid-template-areas: 'label action' 'description description';
      column-gap: 0.75rem;
      padding-block: 0.375rem 0.875rem;
    }
    .label {
      align-self: center;
    }
    .description {
      margin-top: 0;
    }
  }
  @container (max-width: 19rem) {
    .row {
      grid-template-columns: 1fr;
      grid-template-areas: 'label' 'description' 'action';
      padding-block: 0.75rem 0.375rem;
    }
    .action {
      justify-self: start;
      margin-inline: -0.75rem 0;
    }
  }
</style>
