<script lang="ts">
  /** The Player's one Back control. It lives at the left of the quiet rail. */
  let {
    target,
    onBack,
  }: {
    /** Title of the scene Back returns to, when known. */
    target?: string;
    onBack: () => void;
  } = $props();
  const hint = $derived(target?.trim() || undefined);
</script>

<button
  type="button"
  class="player-back"
  aria-label={hint ? `Back to ${hint}` : 'Back'}
  title={hint ? `Back to ${hint}` : 'Back'}
  data-player-back
  onclick={onBack}
>
  <svg
    width="16"
    height="16"
    viewBox="0 0 16 16"
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    stroke-linecap="round"
    stroke-linejoin="round"><path d="M5.5 3 2.5 6l3 3" /><path d="M2.5 6h7a4 4 0 0 1 0 8H7" /></svg
  >
  <span class="label">Back</span>
  {#if hint}<span class="hint" aria-hidden="true">{hint}</span>{/if}
</button>

<style>
  .player-back {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-width: 44px;
    min-height: 44px;
    max-width: 100%;
    padding: 0 0.6rem;
    border: 0;
    border-radius: 0.5rem;
    background: transparent;
    color: rgb(var(--fg));
    font-size: 0.875rem;
    cursor: pointer;
  }
  .player-back:hover {
    background: rgb(var(--surface-2));
  }
  .player-back:focus-visible {
    outline: 2px solid rgb(var(--accent));
    outline-offset: 2px;
  }
  svg {
    flex: none;
  }
  .label {
    font-weight: 600;
  }
  .hint {
    min-width: 0;
    overflow: hidden;
    color: rgb(var(--fg-muted));
    font-size: 0.75rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* The hint is optional detail: phones keep the icon and the word. */
  @media (max-width: 30rem) {
    .hint {
      display: none;
    }
  }
</style>
