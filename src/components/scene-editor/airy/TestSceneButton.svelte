<script lang="ts">
  // "Test this scene ▸" — the scene-workspace affordance (roadmap: TEST THIS
  // SCENE). Authors don't want to spin up the whole scenario to try one scene;
  // this launches an EPHEMERAL Test run that ENTERS at the open scene, optionally
  // "with these variables" — a small overrides sheet lets the declared initials
  // be tweaked for THIS run only. Untouched fields = declared initials; the
  // player sanitizes the blob fail-closed before it seeds any state, so this
  // button only ever produces a hint, never trusted data.
  //
  // Popover idiom matches the house pattern (BuilderAppMenu): body-portaled,
  // fixed-positioned off the trigger rect, viewport-clamped, dismiss on
  // Escape/scroll/resize/outside-click. Styling reads from the calm token set.
  import type { Scenario } from '@/types/scenario';
  import { initVars } from '@/lib/runtime/playerRuntime';
  import { portal, popoverPosition, popoverDismiss } from '@/lib/ui/popoverPortal';

  let {
    scenario,
    nodeId,
    onLaunch,
  }: {
    /** The owning scenario — supplies the declared variables + their initials. */
    scenario: Scenario;
    /** The open scene: the run's entry node. */
    nodeId: string;
    /** Host launches the run (save unsaved work, stash overrides, open player). */
    onLaunch: (nodeId: string, overrides: Record<string, unknown>) => void;
  } = $props();

  const vars = $derived(scenario.variables ?? []);

  let open = $state(false);
  let triggerEl = $state<HTMLButtonElement | undefined>(undefined);
  let panelEl = $state<HTMLElement | undefined>(undefined);
  let panelStyle = $state('');
  let openUp = $state(false);

  // Per-field edit values for THIS run, seeded from the declared initials. A
  // `list` var is edited as comma-separated text (converted back to an array on
  // launch); everything else binds to its natural control. Reseeded each open so
  // a variable edited in the builder since last open shows its current initial.
  let values = $state<Record<string, unknown>>({});

  function seed() {
    const init = initVars(scenario);
    const next: Record<string, unknown> = {};
    for (const v of vars) {
      const iv = init[v.id];
      next[v.id] = v.type === 'list' ? (Array.isArray(iv) ? iv.join(', ') : '') : iv;
    }
    values = next;
  }

  function toggle() {
    if (open) {
      open = false;
      return;
    }
    seed();
    const placement = popoverPosition(triggerEl?.getBoundingClientRect(), {
      maxWidth: 320,
      maxHeight: 460,
      gap: 6,
      align: 'right',
    });
    panelStyle = placement.style;
    openUp = placement.openUp;
    open = true;
  }

  // Build the override blob from the edited fields. `list` splits its text into a
  // trimmed, empty-dropped array; everything else passes its typed value. The
  // player re-sanitizes fail-closed, so junk here is dropped there — this side
  // only needs to shape the obvious cases.
  function collectOverrides(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const v of vars) {
      const raw = values[v.id];
      if (v.type === 'list') {
        out[v.id] =
          typeof raw === 'string'
            ? raw
                .split(',')
                .map((s) => s.trim())
                .filter((s) => s.length > 0)
            : [];
      } else {
        out[v.id] = raw;
      }
    }
    return out;
  }

  function launch() {
    open = false;
    onLaunch(nodeId, collectOverrides());
  }

  $effect(() => {
    if (!open) return;
    return popoverDismiss({
      inside: () => [triggerEl, panelEl],
      panel: () => panelEl,
      onDismiss: () => {
        open = false;
      },
    });
  });
</script>

<button
  type="button"
  data-tour="test-scene"
  bind:this={triggerEl}
  onclick={toggle}
  aria-haspopup="dialog"
  aria-expanded={open}
  title="Test just this scene: enter here, optionally with tweaked variables"
  class="ml-auto flex shrink-0 items-center gap-1 rounded-md border border-transparent px-2 py-1 text-[12px] font-medium text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg"
>
  <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
    <path
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width="2"
      d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z"
    />
    <path
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width="2"
      d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
    />
  </svg>
  <span class="whitespace-nowrap">Test this scene</span>
  <svg
    class="h-3 w-3 text-fg-faint transition-transform {open ? 'rotate-90' : ''}"
    fill="none"
    stroke="currentColor"
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
  </svg>
</button>

{#if open}
  <div
    role="dialog"
    aria-label="Test this scene"
    tabindex="-1"
    use:portal
    bind:this={panelEl}
    style={panelStyle}
    class="fixed z-[100] w-80 max-w-[calc(100vw-24px)] overflow-hidden rounded-xl border border-border bg-surface shadow-lg {openUp
      ? 'origin-bottom-right'
      : 'origin-top-right'}"
  >
    <div class="border-b border-border px-3.5 py-2.5">
      <p class="text-[12.5px] font-semibold text-fg">Test this scene</p>
      <p class="mt-0.5 text-[11.5px] leading-snug text-fg-faint">
        Play from here in a throwaway run. Nothing is saved to real progress.
      </p>
    </div>

    {#if vars.length > 0}
      <div class="max-h-[300px] overflow-y-auto px-3.5 py-2.5">
        <p class="mb-1.5 text-[10.5px] font-medium uppercase tracking-wider text-fg-faint">
          Starting variables
        </p>
        <div class="flex flex-col gap-2">
          {#each vars as v (v.id)}
            <label class="flex items-center justify-between gap-3 text-[12px]">
              <span class="min-w-0 flex-1 truncate text-fg-muted" title={v.label ?? v.id}
                >{v.label ?? v.id}</span
              >
              {#if v.type === 'boolean'}
                <input
                  type="checkbox"
                  checked={values[v.id] === true}
                  onchange={(e) => (values[v.id] = e.currentTarget.checked)}
                  class="h-4 w-4 shrink-0 accent-accent"
                />
              {:else if v.type === 'number'}
                <input
                  type="number"
                  value={values[v.id] as number}
                  oninput={(e) => (values[v.id] = e.currentTarget.valueAsNumber)}
                  class="w-24 shrink-0 rounded-md border border-border bg-surface-2 px-2 py-1 text-right text-[12px] text-fg focus:border-accent focus:outline-none"
                />
              {:else if v.type === 'enum'}
                <select
                  value={values[v.id] as string}
                  onchange={(e) => (values[v.id] = e.currentTarget.value)}
                  class="w-32 shrink-0 rounded-md border border-border bg-surface-2 px-2 py-1 text-[12px] text-fg focus:border-accent focus:outline-none"
                >
                  {#each v.enumValues ?? [] as opt (opt)}
                    <option value={opt}>{opt}</option>
                  {/each}
                </select>
              {:else}
                <input
                  type="text"
                  value={(values[v.id] as string) ?? ''}
                  oninput={(e) => (values[v.id] = e.currentTarget.value)}
                  placeholder={v.type === 'list' ? 'a, b, c' : ''}
                  class="w-32 shrink-0 rounded-md border border-border bg-surface-2 px-2 py-1 text-[12px] text-fg placeholder:text-fg-faint focus:border-accent focus:outline-none"
                />
              {/if}
            </label>
          {/each}
        </div>
      </div>
    {:else}
      <div class="px-3.5 py-2.5 text-[12px] text-fg-faint">
        No variables declared: this scene tests with its plain content.
      </div>
    {/if}

    <div class="flex items-center justify-end gap-2 border-t border-border px-3.5 py-2.5">
      <button
        type="button"
        onclick={() => (open = false)}
        class="rounded-md px-2.5 py-1 text-[12px] text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg"
      >
        Cancel
      </button>
      <button
        type="button"
        onclick={launch}
        class="rounded-md bg-accent-action px-3 py-1 text-[12px] font-medium text-accent-action-fg transition-opacity hover:opacity-90"
      >
        Launch test
      </button>
    </div>
  </div>
{/if}
