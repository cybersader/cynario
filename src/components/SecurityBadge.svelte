<script lang="ts">
  // Ambient trust signal — a small shield in the builder status bar. Click it for a
  // popover summarizing Cynario's posture: local-first, zero-knowledge sharing,
  // untrusted-import sandboxing.
  //
  // The popover is PORTALED to <body> with FIXED positioning (anchored above the
  // shield). The badge lives at the very bottom of the screen and the popover opens
  // upward, so any `overflow` or `z-index` stacking context on the status bar /
  // canvas would otherwise clip it or hide it behind the editor. Portalling escapes
  // all of that.

  let { compact = true } = $props();

  let open = $state(false);
  let root: HTMLDivElement | undefined = $state();
  let popoverEl: HTMLElement | undefined = $state();
  let pos = $state({ bottom: 0, right: 0 });

  function reposition() {
    if (!root) return;
    const r = root.getBoundingClientRect();
    pos = { bottom: window.innerHeight - r.top + 8, right: window.innerWidth - r.right };
  }

  // Move the popover out to <body> so it isn't trapped in the status bar's context.
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  function onDocPointer(e: PointerEvent) {
    const t = e.target as Node;
    if (open && root && !root.contains(t) && !(popoverEl && popoverEl.contains(t))) open = false;
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') open = false;
  }

  $effect(() => {
    if (!open) return;
    reposition();
    document.addEventListener('pointerdown', onDocPointer, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => {
      document.removeEventListener('pointerdown', onDocPointer, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
    };
  });

  const points = [
    'Stays in this browser: no account, no server, no telemetry.',
    'Sharing is end-to-end encrypted; the key rides in the share link, never on a server.',
    'Imported scenarios are treated as untrusted: gated and sandboxed before they run.',
  ];
</script>

<div bind:this={root} class="inline-flex">
  <button
    type="button"
    onclick={() => (open = !open)}
    aria-expanded={open}
    aria-label="Privacy &amp; security details"
    class="flex items-center gap-1 rounded px-1 py-0.5 font-medium text-success transition hover:bg-success/10 {open
      ? 'bg-success/10'
      : ''}"
  >
    <!-- shield-check -->
    <svg
      class="h-3.5 w-3.5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
    {#if !compact}
      <span>Local &amp; private</span>
    {/if}
  </button>
</div>

{#if open}
  <div
    bind:this={popoverEl}
    use:portal
    role="dialog"
    aria-label="Privacy and security"
    style="position: fixed; bottom: {pos.bottom}px; right: {pos.right}px;"
    class="z-[200] w-72 rounded-xl border border-border bg-surface p-3.5 text-left shadow-xl"
  >
    <div class="flex items-center gap-2">
      <svg
        class="h-4 w-4 text-success"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        <path d="m9 12 2 2 4-4" />
      </svg>
      <p class="text-sm font-semibold text-fg">Local &amp; private by design</p>
    </div>
    <ul class="mt-2.5 space-y-2 text-xs leading-relaxed text-fg-muted">
      {#each points as point (point)}
        <li class="flex gap-2">
          <span class="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-success"></span>
          <span>{point}</span>
        </li>
      {/each}
    </ul>
  </div>
{/if}
