<script lang="ts">
  import MarketplaceBoothIcon from './marketplace/MarketplaceBoothIcon.svelte';
  import { Button, IconButton } from '@/lib/ui';
  import type { Scenario } from '@/types/scenario';
  import {
    buildSourceBundle,
    downloadBundle,
    serializeBundle,
    byteSize,
    formatBytes,
    BUNDLE_VOCAB,
    BUNDLE_WARN_CHARS,
    MAX_BUNDLE_CHARS,
  } from '@/lib/sourceBundle';

  let {
    open = false,
    scenarios = [],
    onclose,
    ondone,
  }: {
    open?: boolean;
    scenarios?: Scenario[];
    onclose?: () => void;
    ondone?: () => void;
  } = $props();

  let name = $state('');
  let description = $state('');
  let author = $state('');
  let busy = $state(false);
  let error = $state('');

  const fieldClass =
    'w-full rounded-lg border border-border-strong bg-inset px-3 py-2 text-sm text-fg placeholder:text-fg-faint focus:outline-none focus:ring-2 focus:ring-accent';

  function reset() {
    name = '';
    description = '';
    author = '';
    busy = false;
    error = '';
  }

  $effect(() => {
    if (open) reset();
  });

  // Rough (unsigned) size estimate for the warn line — the real file adds a
  // small signature per entry. Cheap + sync so it can drive reactive UI.
  const estBytes = $derived(
    scenarios.length
      ? byteSize(
          serializeBundle({
            cynario: 'marketplace/1',
            source: { name, trust: 'community' },
            entries: scenarios.map((s) => ({
              id: s.id,
              title: s.meta.title,
              tags: s.meta.tags ?? [],
              source: '',
              thumbnail: { kind: 'auto' },
              content: s,
            })),
          })
        )
      : 0
  );
  const tooLarge = $derived(estBytes > MAX_BUNDLE_CHARS);
  const large = $derived(estBytes > BUNDLE_WARN_CHARS);

  function close() {
    onclose?.();
  }

  async function exportBundle() {
    if (!scenarios.length || busy) return;
    busy = true;
    error = '';
    try {
      const bundle = await buildSourceBundle(scenarios, {
        name,
        description,
        author,
      });
      downloadBundle(bundle, name || `${scenarios.length}-scenario-bundle`);
      ondone?.();
      close();
    } catch {
      error = `Could not build the ${BUNDLE_VOCAB.noun} on this device.`;
    } finally {
      busy = false;
    }
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') close();
  }
</script>

<svelte:window onkeydown={open ? onKeydown : undefined} />

{#if open}
  <div
    class="fixed inset-0 z-[80] flex items-end justify-center overflow-y-auto bg-canvas/70 p-0 backdrop-blur-sm fine:items-center fine:p-6"
    role="dialog"
    aria-modal="true"
    aria-label={BUNDLE_VOCAB.title}
  >
    <button type="button" class="absolute inset-0 cursor-default" aria-label="Close" onclick={close}
    ></button>

    <div
      class="relative z-[81] flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-border-strong bg-surface shadow-2xl fine:max-w-lg fine:rounded-2xl"
    >
      <header class="flex items-start gap-3 border-b border-border px-5 py-4">
        <span
          class="grid h-10 w-10 flex-none place-items-center rounded-xl bg-accent/12 text-accent-strong"
          aria-hidden="true"
        >
          <MarketplaceBoothIcon class="size-5" />
        </span>
        <div class="min-w-0 flex-1">
          <h2 class="text-base font-semibold text-fg">
            {BUNDLE_VOCAB.title}
          </h2>
          <p class="mt-0.5 text-xs text-fg-muted">
            Save {scenarios.length} selected scenario{scenarios.length === 1 ? '' : 's'} in one file others
            can add under Marketplace → Sources. The file is made on your device.
          </p>
        </div>
        <IconButton size="sm" aria-label="Close" onclick={close}>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            class="h-4 w-4"
          >
            <path d="M6 6l12 12M18 6L6 18"></path>
          </svg>
        </IconButton>
      </header>

      <div class="space-y-4 overflow-y-auto px-5 py-5">
        <div class="space-y-1.5">
          <label class="block text-xs font-medium text-fg-muted" for="bundle-name">Name</label>
          <input
            id="bundle-name"
            bind:value={name}
            placeholder="e.g. Phishing awareness"
            class={fieldClass}
          />
        </div>
        <div class="space-y-1.5">
          <label class="block text-xs font-medium text-fg-muted" for="bundle-desc"
            >Description</label
          >
          <input
            id="bundle-desc"
            bind:value={description}
            placeholder="What’s inside, in one line"
            class={fieldClass}
          />
        </div>
        <div class="space-y-1.5">
          <label class="block text-xs font-medium text-fg-muted" for="bundle-author">Author</label>
          <input
            id="bundle-author"
            bind:value={author}
            placeholder="Who made it"
            class={fieldClass}
          />
        </div>

        <!-- what's included -->
        <div class="overflow-hidden rounded-xl border border-border bg-inset">
          <div
            class="border-b border-border px-3.5 py-2 text-[11px] font-bold uppercase tracking-wider text-fg-faint"
          >
            Included
          </div>
          <ul class="max-h-40 divide-y divide-border overflow-auto">
            {#each scenarios as s (s.id)}
              <li class="flex items-center justify-between gap-3 px-3.5 py-2 text-xs">
                <span class="truncate text-fg">{s.meta.title}</span>
                <span class="flex-none tabular-nums text-fg-faint">{s.nodes.length} nodes</span>
              </li>
            {/each}
          </ul>
          <div class="border-t border-border px-3.5 py-2 text-[11px] text-fg-faint">
            ~{formatBytes(estBytes)}
          </div>
        </div>

        {#if tooLarge}
          <p
            class="rounded-lg border border-failure/30 bg-failure/[0.06] px-3.5 py-2.5 text-[12px] leading-relaxed text-failure"
          >
            This {BUNDLE_VOCAB.noun} is very large ({formatBytes(estBytes)}) and may be refused when
            imported. Consider splitting it into smaller {BUNDLE_VOCAB.noun}s.
          </p>
        {:else if large}
          <p
            class="rounded-lg border border-warning/30 bg-warning/[0.06] px-3.5 py-2.5 text-[12px] leading-relaxed text-warning"
          >
            Heads up: this is a large {BUNDLE_VOCAB.noun} ({formatBytes(estBytes)}). It still
            imports fine, just takes longer to move around.
          </p>
        {/if}

        {#if error}
          <p class="text-[12.5px] text-failure">{error}</p>
        {/if}
      </div>

      <footer class="flex items-center gap-2 border-t border-border bg-inset/50 px-5 py-4">
        <span class="flex-1"></span>
        <Button variant="secondary" onclick={close}>Cancel</Button>
        <Button variant="primary" disabled={!scenarios.length || busy} onclick={exportBundle}>
          {busy ? 'Building…' : `Download ${BUNDLE_VOCAB.noun}`}
        </Button>
      </footer>
    </div>
  </div>
{/if}
