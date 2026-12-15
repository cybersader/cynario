<script module lang="ts">
  // The scalable action surface: search + run any registered command. New features
  // register a command here instead of adding a button to a bar. (See
  // dd-2026-06-23-scalable-action-architecture.) Opened via Cmd/Ctrl+K or a button.
  export interface Command {
    id: string;
    label: string;
    group?: string;
    keywords?: string;
    shortcut?: string;
    icon?: string; // optional SVG path `d`
    run: () => void;
  }
</script>

<script lang="ts">
  let { commands, onclose }: { commands: Command[]; onclose: () => void } = $props();

  let query = $state('');
  let active = $state(0);
  let inputEl = $state<HTMLInputElement | undefined>();

  let filtered = $derived(
    query.trim()
      ? commands.filter((c) =>
          `${c.label} ${c.keywords ?? ''} ${c.group ?? ''}`
            .toLowerCase()
            .includes(query.toLowerCase())
        )
      : commands
  );

  // Keep the active index in range as the filter changes; focus the input on open.
  $effect(() => {
    void filtered.length;
    if (active >= filtered.length) active = 0;
  });
  $effect(() => {
    inputEl?.focus();
  });

  function run(c: Command) {
    onclose();
    c.run();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onclose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      active = Math.min(active + 1, filtered.length - 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      active = Math.max(active - 1, 0);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filtered[active]) run(filtered[active]);
    }
  }
</script>

<!-- overlay -->
<div
  class="fixed inset-0 z-[80] flex items-start justify-center bg-black/50 p-4 pt-[10vh]"
  onclick={onclose}
  role="presentation"
>
  <!-- dialog -->
  <div
    class="flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-2xl"
    role="dialog"
    aria-label="Command palette"
    onclick={(e) => e.stopPropagation()}
    {onkeydown}
  >
    <div class="flex items-center gap-2 border-b border-border px-3">
      <svg
        class="h-5 w-5 shrink-0 text-fg-faint"
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
        ><path
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2"
          d="M21 21l-4.35-4.35M11 18a7 7 0 110-14 7 7 0 010 14z"
        /></svg
      >
      <input
        bind:this={inputEl}
        bind:value={query}
        placeholder="Search commands…"
        class="h-12 w-full bg-transparent text-base text-fg placeholder:text-fg-faint focus:outline-none"
      />
    </div>
    <div class="min-h-0 flex-1 overflow-y-auto p-1.5">
      {#each filtered as c, i (c.id)}
        <button
          class="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left {i === active
            ? 'bg-surface-2 text-fg'
            : 'text-fg-muted hover:bg-surface-2'}"
          onclick={() => run(c)}
          onmouseenter={() => (active = i)}
        >
          {#if c.icon}
            <svg class="h-5 w-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"
              ><path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d={c.icon}
              /></svg
            >
          {/if}
          <span class="flex-1 text-sm">{c.label}</span>
          {#if c.group}<span class="text-xs text-fg-faint">{c.group}</span>{/if}
          {#if c.shortcut}
            <kbd
              class="rounded border border-border bg-inset px-1.5 py-0.5 font-mono text-[11px] text-fg-faint"
              >{c.shortcut}</kbd
            >
          {/if}
        </button>
      {/each}
      {#if filtered.length === 0}
        <p class="px-3 py-8 text-center text-sm text-fg-faint">No commands match “{query}”</p>
      {/if}
    </div>
  </div>
</div>
