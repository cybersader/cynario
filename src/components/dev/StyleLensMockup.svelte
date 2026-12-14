<script lang="ts">
  /**
   * DEV MOCKUP — the Player presentation model (dd-2026-08-10), experienceable.
   *
   * NOT wired to any store, schema, or the real Player: every value lives in
   * local state so the owner can feel the three wave-1 knobs (width, density,
   * choice placement) cascading product → scenario → scene, and react to TWO
   * candidate treatments for showing provenance in the Style lens. Reactions
   * feed the real build; this file ships nothing and renders only on the
   * dev route.
   */

  type Width = 'narrow' | 'comfortable' | 'wide';
  type Density = 'compact' | 'relaxed';
  type Choices = 'docked' | 'after-content';

  interface Knobs {
    width: Width;
    density: Density;
    choices: Choices;
  }

  /** The cascade's lower layers (mocked): product defaults + scenario defaults. */
  const PRODUCT: Knobs = { width: 'comfortable', density: 'relaxed', choices: 'after-content' };
  let scenario = $state<Partial<Knobs>>({ density: 'compact' });
  /** Scene overrides — starts empty so everything visibly cascades in. */
  let scene = $state<Partial<Knobs>>({});

  const resolved = $derived<Knobs>({ ...PRODUCT, ...scenario, ...scene });
  function provenance(key: keyof Knobs): 'scene' | 'scenario' | 'product' {
    if (scene[key] !== undefined) return 'scene';
    if (scenario[key] !== undefined) return 'scenario';
    return 'product';
  }

  /** Which provenance treatment the lens shows — the open design question. */
  let treatment = $state<'badge' | 'accent'>('badge');

  /** Simulated participant comfort overlay (opt-in, bounded). */
  let comfortOpen = $state(false);
  let participantDensity = $state<Density | null>(null);
  const effectiveDensity = $derived(participantDensity ?? resolved.density);

  const KNOB_DEFS: {
    key: keyof Knobs;
    label: string;
    options: { value: string; label: string }[];
  }[] = [
    {
      key: 'width',
      label: 'Content width',
      options: [
        { value: 'narrow', label: 'Narrow' },
        { value: 'comfortable', label: 'Comfortable' },
        { value: 'wide', label: 'Wide' },
      ],
    },
    {
      key: 'density',
      label: 'Density',
      options: [
        { value: 'compact', label: 'Compact' },
        { value: 'relaxed', label: 'Relaxed' },
      ],
    },
    {
      key: 'choices',
      label: 'Choices',
      options: [
        { value: 'docked', label: 'Docked' },
        { value: 'after-content', label: 'After content' },
      ],
    },
  ];

  function setScene(key: keyof Knobs, value: string) {
    scene = { ...scene, [key]: value as never };
  }
  function clearScene(key: keyof Knobs) {
    const { [key]: _drop, ...rest } = scene;
    scene = rest;
  }
  function setScenario(key: keyof Knobs, value: string) {
    scenario = { ...scenario, [key]: value as never };
  }

  const WIDTH_CLASS: Record<Width, string> = {
    narrow: 'max-w-[34rem]',
    comfortable: 'max-w-[42rem]',
    wide: 'max-w-[54rem]',
  };

  const PROV_LABEL = {
    scene: 'Scene override',
    scenario: 'Scenario default',
    product: 'Cynario default',
  };

  const PARA = [
    'You arrive at the SOC just as the overnight shift hands off. Three alerts fired against the payments cluster in the last hour, and the on-call engineer looks like they have been awake far too long.',
    'The first alert is a failed login burst from a residential IP range. The second is an outbound transfer to a host nobody recognises. The third might be noise, or might be the part that matters.',
    'The handoff notes are thin, and the ticket history thinner. Two of the three alerts reference the same service account, which either means something or means the account is simply everywhere, the way service accounts always are.',
    'Whatever you decide next sets the tone for the whole incident: move fast on the loudest alert, or slow down and build the timeline first.',
    'Your analyst is waiting on you. The clock in the corner of the dashboard keeps counting.',
  ];
</script>

<!-- ── MOCKUP HARNESS — controls the mockup itself, NOT part of the design ── -->
<div
  class="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-dashed border-warning/60 bg-warning/5 px-3 py-2"
>
  <span class="text-[10px] font-bold uppercase tracking-wider text-warning">Mockup control</span>
  <span class="text-[11.5px] text-fg-muted">How should the lens show where a value comes from?</span
  >
  <div class="flex overflow-hidden rounded-md border border-border-strong text-[11px] leading-none">
    <button
      class="px-2.5 py-1.5 transition-colors {treatment === 'badge'
        ? 'bg-accent/15 font-medium text-fg'
        : 'text-fg-faint hover:text-fg-muted'}"
      onclick={() => (treatment = 'badge')}>A: label on every knob</button
    >
    <button
      class="border-l border-border-strong px-2.5 py-1.5 transition-colors {treatment === 'accent'
        ? 'bg-accent/15 font-medium text-fg'
        : 'text-fg-faint hover:text-fg-muted'}"
      onclick={() => (treatment = 'accent')}>B: quiet accent bar</button
    >
  </div>
  <span class="text-[10.5px] text-fg-faint"
    >Everything below is the design under review; this strip is not.</span
  >
</div>

<div class="flex h-full min-h-0 flex-col gap-4 md:flex-row">
  <!-- ── The fake Player, live-reacting to the resolved cascade ─────────── -->
  <section
    class="relative flex h-[30rem] min-w-0 flex-1 flex-col self-start overflow-hidden rounded-xl border border-border bg-inset shadow-sm md:h-[33rem]"
    aria-label="Player preview (mock)"
  >
    <header class="flex shrink-0 items-center gap-3 border-b border-border bg-surface/60 px-4 py-2">
      <span class="min-w-0 truncate text-[13px] font-semibold text-fg"
        >Incident Handoff: mock scenario</span
      >
      <span class="ml-auto h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-surface-2"
        ><span class="block h-full w-3/5 rounded-full bg-accent"></span></span
      >
      <!-- participant comfort entry point: in the chrome, never over the prose -->
      <div class="relative shrink-0">
        <button
          class="rounded-md border border-border-strong px-2 py-1 text-[11px] font-medium text-fg-muted hover:bg-surface-2 hover:text-fg"
          title="Reading comfort (participant, opt-in)"
          aria-expanded={comfortOpen}
          onclick={() => (comfortOpen = !comfortOpen)}
        >
          Aa
        </button>
        {#if comfortOpen}
          <div
            class="absolute right-0 top-full z-10 mt-1.5 w-52 rounded-lg border border-border bg-surface p-3 shadow-lg"
          >
            <span class="block text-[10px] font-semibold uppercase tracking-wider text-fg-faint"
              >Your reading comfort</span
            >
            <label class="mt-2 flex items-center gap-2 text-[12px] text-fg-muted">
              <input
                type="checkbox"
                checked={participantDensity !== null}
                onchange={(e) => (participantDensity = e.currentTarget.checked ? 'relaxed' : null)}
              />
              Relax the spacing
            </label>
            <p class="mt-2 text-[10.5px] leading-snug text-fg-faint">
              Yours only: never changes the author's design.
            </p>
          </div>
        {/if}
      </div>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto">
      <div
        class="mx-auto px-6 {WIDTH_CLASS[resolved.width]} {effectiveDensity === 'compact'
          ? 'space-y-2.5 py-5 text-[13.5px] leading-normal'
          : 'space-y-5 py-8 text-[15px] leading-relaxed'}"
      >
        <h2
          class="font-serif {effectiveDensity === 'compact'
            ? 'text-lg'
            : 'text-2xl'} font-semibold tracking-tight text-fg"
        >
          The Handoff
        </h2>
        {#each PARA as p (p)}
          <p class="text-fg-muted">{p}</p>
        {/each}

        {#if resolved.choices === 'after-content'}
          <div class="flex flex-wrap gap-2.5 pt-3" data-mock-choices="after-content">
            <button
              class="rounded-lg border border-accent/60 bg-accent/10 px-4 py-2 text-[13.5px] font-medium text-fg shadow-sm transition-colors hover:bg-accent/20"
            >
              Chase the outbound transfer
            </button>
            <button
              class="rounded-lg border border-border-strong px-4 py-2 text-[13.5px] font-medium text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg"
            >
              Build the timeline first
            </button>
          </div>
        {/if}
        <div class="h-2"></div>
      </div>
    </div>

    {#if resolved.choices === 'docked'}
      <footer
        class="flex shrink-0 flex-wrap justify-center gap-2.5 border-t border-border bg-surface/95 px-6 py-3.5 backdrop-blur"
        data-mock-choices="docked"
      >
        <button
          class="rounded-lg border border-accent/60 bg-accent/10 px-4 py-2 text-[13.5px] font-medium text-fg shadow-sm transition-colors hover:bg-accent/20"
        >
          Chase the outbound transfer
        </button>
        <button
          class="rounded-lg border border-border-strong px-4 py-2 text-[13.5px] font-medium text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg"
        >
          Build the timeline first
        </button>
      </footer>
    {/if}
  </section>

  <!-- ── The Style lens mock ────────────────────────────────────────────── -->
  <aside class="w-full shrink-0 space-y-3 md:w-[19rem]" aria-label="Style lens (mock)">
    <div class="rounded-xl border border-border bg-surface p-3.5 shadow-sm">
      <div class="mb-3 flex items-center justify-between gap-2">
        <span class="text-[10px] font-semibold uppercase tracking-wider text-fg-faint"
          >Style, this scene</span
        >
      </div>

      <div class="space-y-3.5">
        {#each KNOB_DEFS as knob (knob.key)}
          {@const prov = provenance(knob.key)}
          <div
            class={treatment === 'accent'
              ? `-ml-1 border-l-2 pl-3 ${prov === 'scene' ? 'border-accent' : 'border-transparent'}`
              : ''}
          >
            <div class="mb-1 flex items-baseline justify-between gap-2">
              <span class="text-[11.5px] font-medium text-fg">{knob.label}</span>
              {#if treatment === 'badge'}
                <span
                  class="rounded-full px-1.5 py-px text-[9.5px] {prov === 'scene'
                    ? 'bg-accent/15 font-medium text-fg'
                    : 'text-fg-faint'}">{PROV_LABEL[prov]}</span
                >
              {:else if prov !== 'scene'}
                <span class="text-[9.5px] italic text-fg-faint">{PROV_LABEL[prov]}</span>
              {/if}
            </div>
            <div
              class="inline-flex overflow-hidden rounded-lg border border-border-strong text-[11.5px] leading-none"
              role="group"
              aria-label={knob.label}
            >
              {#each knob.options as opt, i (opt.value)}
                <button
                  class="px-2.5 py-1.5 transition-colors {i > 0
                    ? 'border-l border-border-strong'
                    : ''} {resolved[knob.key] === opt.value
                    ? 'bg-accent/15 font-medium text-fg'
                    : 'text-fg-muted hover:bg-surface-2 hover:text-fg'}"
                  onclick={() => setScene(knob.key, opt.value)}>{opt.label}</button
                >
              {/each}
            </div>
            {#if prov === 'scene'}
              <button
                class="mt-1 block text-[10px] text-fg-faint underline-offset-2 hover:text-fg hover:underline"
                onclick={() => clearScene(knob.key)}
              >
                ↩ Reset to {scenario[knob.key] !== undefined
                  ? 'Scenario default'
                  : 'Cynario default'}
              </button>
            {/if}
          </div>
        {/each}
      </div>
    </div>

    <div class="rounded-xl border border-border bg-surface p-3.5 shadow-sm">
      <span class="mb-2.5 block text-[10px] font-semibold uppercase tracking-wider text-fg-faint"
        >Scenario defaults <span class="normal-case text-fg-faint/70">(settings panel mock)</span
        ></span
      >
      <div class="space-y-2">
        {#each KNOB_DEFS as knob (knob.key)}
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11.5px] text-fg-muted">{knob.label}</span>
            <select
              class="rounded-md border border-border-strong bg-inset px-1.5 py-1 text-[11.5px] text-fg"
              value={scenario[knob.key] ?? ''}
              onchange={(e) => setScenario(knob.key, e.currentTarget.value)}
            >
              <option value="">Inherit</option>
              {#each knob.options as opt (opt.value)}
                <option value={opt.value}>{opt.label}</option>
              {/each}
            </select>
          </div>
        {/each}
      </div>
      <p class="mt-2.5 text-[10px] leading-relaxed text-fg-faint">
        Cynario default → Scenario default → Scene override; most-specific wins. The lens shows
        where each value comes from.
      </p>
    </div>
  </aside>
</div>
