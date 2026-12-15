<script lang="ts">
  import { tick } from 'svelte';
  import type { DecisionPresentationDensity, DecisionPresentationWidth } from '@/types/scenario';
  import type {
    DecisionChoiceLayout,
    SlidesDisplayLayout,
    RoomLayout,
  } from '@/lib/presentation/presentationSettings';
  import Segmented from '@/lib/ui/Segmented.svelte';
  import { portal, popoverDismiss, popoverPosition } from '@/lib/ui/popoverPortal';

  const BASELINE = '__baseline__';

  let {
    width,
    density,
    onWidthChange,
    onDensityChange,
    choiceLayout = 'list',
    onChoiceLayoutChange,
    room = 'reading',
    onRoomChange,
    slidesLayout = 'fit',
    onSlidesLayoutChange,
    baselineLabel = 'Authored',
    effectCopy,
    disabled = false,
    disabledCopy = 'Width and spacing currently apply to Decision Scenes.',
    align = 'right',
  }: {
    width: DecisionPresentationWidth | null;
    density: DecisionPresentationDensity | null;
    onWidthChange: (value: DecisionPresentationWidth | null) => void;
    onDensityChange: (value: DecisionPresentationDensity | null) => void;
    choiceLayout?: DecisionChoiceLayout;
    onChoiceLayoutChange?: (value: DecisionChoiceLayout) => void;
    slidesLayout?: SlidesDisplayLayout;
    room?: RoomLayout;
    onRoomChange?: (room: RoomLayout) => void;
    /** Omit for text-only Presenter previews and non-Slides surfaces. */
    onSlidesLayoutChange?: (value: SlidesDisplayLayout) => void;
    baselineLabel?: 'Authored' | 'Default';
    effectCopy: string;
    disabled?: boolean;
    disabledCopy?: string;
    align?: 'left' | 'right';
  } = $props();

  let open = $state(false);
  let triggerRoot = $state<HTMLElement | undefined>(undefined);
  let activeTrigger = $state<HTMLButtonElement | undefined>(undefined);
  let panelEl = $state<HTMLElement | undefined>(undefined);
  let panelStyle = $state('');
  let panelMaxHeight = $state('calc(100dvh - 1rem)');
  let openUp = $state(false);

  const widthOptions = $derived([
    { value: BASELINE, label: baselineLabel },
    { value: 'narrow', label: 'Narrow' },
    { value: 'comfortable', label: 'Comfortable' },
    { value: 'wide', label: 'Wide' },
  ]);
  const densityOptions = $derived([
    { value: BASELINE, label: baselineLabel },
    { value: 'compact', label: 'Compact' },
    { value: 'relaxed', label: 'Relaxed' },
  ]);

  function close(returnFocus = false): void {
    if (!open) return;
    open = false;
    if (returnFocus) {
      const trigger = activeTrigger;
      void tick().then(() => trigger?.focus());
    }
  }

  /**
   * Position the panel off its trigger. `measured` carries the panel's real
   * rendered box on the second pass (see `toggle`): this panel is sized in rem
   * (`w-[22rem]`, capped `max-w-[calc(100vw-1rem)]`), so at enlarged browser
   * text its real width is NOT the 352px literal the first pass predicts — on a
   * 390px viewport at 150% text the box resolves to 366px, the clamp reserved
   * only 352, and the panel landed 6px past the right edge. Re-placing off the
   * measured box removes the overrun at its cause instead of nudging the offset.
   * `available` keeps its original meaning: the gap (8) plus an 8px margin.
   */
  function place(rect: DOMRect, measured?: { width: number; height: number }): void {
    const placement = popoverPosition(rect, {
      maxWidth: 352,
      maxHeight: 430,
      gap: 8,
      align,
      measured,
    });
    panelStyle = placement.style;
    openUp = placement.openUp;
    const available = placement.openUp ? rect.top - 16 : window.innerHeight - rect.bottom - 16;
    panelMaxHeight = `${Math.max(1, Math.floor(available))}px`;
  }

  function toggle(event: MouseEvent): void {
    const trigger = event.currentTarget;
    if (!(trigger instanceof HTMLButtonElement)) return;
    activeTrigger = trigger;
    if (open) {
      close();
      return;
    }
    place(trigger.getBoundingClientRect());
    open = true;
    void tick().then(() => {
      if (!open || !panelEl) return;
      const box = panelEl.getBoundingClientRect();
      place(trigger.getBoundingClientRect(), { width: box.width, height: box.height });
    });
  }

  function changeWidth(value: string): void {
    if (disabled) return;
    onWidthChange(value === BASELINE ? null : (value as DecisionPresentationWidth));
  }

  function changeDensity(value: string): void {
    if (disabled) return;
    onDensityChange(value === BASELINE ? null : (value as DecisionPresentationDensity));
  }

  $effect(() => {
    if (!open) return;
    return popoverDismiss({
      inside: () => [triggerRoot, panelEl],
      panel: () => panelEl,
      onDismiss: (reason) => close(reason === 'escape'),
    });
  });

  $effect(() => {
    if (!open) return;
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (triggerRoot?.contains(target) || panelEl?.contains(target)) return;
      close();
    };
    window.addEventListener('focusin', onFocusIn);
    void tick().then(() => {
      if (!open) return;
      const first = panelEl?.querySelector<HTMLButtonElement>('button:not(:disabled)');
      (first ?? panelEl)?.focus();
    });
    return () => window.removeEventListener('focusin', onFocusIn);
  });
</script>

<span bind:this={triggerRoot} class="inline-flex shrink-0" data-runtime-display-trigger>
  <button
    type="button"
    onclick={toggle}
    aria-haspopup="dialog"
    aria-expanded={open}
    class="hidden min-h-11 items-center justify-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 text-sm font-semibold text-fg transition-colors hover:bg-surface-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:inline-flex"
  >
    <span aria-hidden="true" class="font-serif text-base leading-none">Aa</span>
    <span>Display</span>
  </button>
  <button
    type="button"
    onclick={toggle}
    aria-label="Display"
    aria-haspopup="dialog"
    aria-expanded={open}
    class="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-border-strong bg-surface font-serif text-base font-semibold text-fg transition-colors hover:bg-surface-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:hidden"
  >
    Aa
  </button>
</span>

{#if open}
  <div
    bind:this={panelEl}
    use:portal
    role="dialog"
    aria-label="Display"
    tabindex="-1"
    style={panelStyle}
    data-runtime-display-panel
    class="fixed z-[110] w-[22rem] max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-xl border border-border bg-surface text-fg shadow-xl focus:outline-none {openUp
      ? 'origin-bottom-right'
      : 'origin-top-right'}"
    style:max-height={panelMaxHeight}
  >
    <div class="flex items-start gap-2 border-b border-border px-4 py-3">
      <div class="min-w-0 flex-1">
        <h2 class="text-sm font-semibold">Display</h2>
        <p class="mt-1 text-xs leading-relaxed text-fg-muted">{effectCopy}</p>
      </div>
      <button
        type="button"
        aria-label="Close Display"
        onclick={() => close(true)}
        class="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-xl text-fg-muted hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>

    {#if disabled}
      <div
        class="border-b border-border bg-surface-2 px-4 py-3 text-sm text-fg-muted"
        role="status"
      >
        {disabledCopy}
      </div>
    {/if}

    <div class="space-y-5 px-4 py-4">
      {#if onRoomChange}
        <fieldset class="min-w-0">
          <legend class="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-muted"
            >Player layout</legend
          >
          <Segmented
            value={room === 'reading' ? 'reading' : 'room'}
            options={[
              { value: 'reading', label: 'Reading' },
              { value: 'room', label: 'Blended Room' },
            ]}
            onchange={(v) => onRoomChange?.(v === 'room' ? 'blended' : 'reading')}
            layout="fit"
            minItemRem={8}
          />
          <p class="mt-2 text-xs leading-relaxed text-fg-muted">
            For a shared screen: larger slides and choices beside the briefing when space allows.
          </p>
          {#if room !== 'reading'}
            <label class="mt-2 flex min-h-11 items-center gap-2 text-sm"
              ><input
                type="checkbox"
                checked={room === 'blended'}
                onchange={(e) => onRoomChange?.(e.currentTarget.checked ? 'blended' : 'authored')}
              /> Match compatible slides to the Player</label
            >
          {/if}
        </fieldset>
      {/if}
      {#if onSlidesLayoutChange}
        <fieldset class="min-w-0">
          <legend class="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
            Slides
          </legend>
          <Segmented
            value={slidesLayout}
            options={[
              { value: 'readable', label: 'Readable' },
              { value: 'fit', label: 'Fit slide' },
              { value: 'fit-all', label: 'Fit all' },
            ]}
            onchange={(value) => {
              if (value === 'readable' || value === 'fit' || value === 'fit-all')
                onSlidesLayoutChange?.(value);
            }}
            layout="fit"
            minItemRem={8}
          />
          <p class="mt-2 text-xs leading-relaxed text-fg-muted">
            Fit slide is the default: the whole 16:9 slide fits the window; slide content may still
            need scrolling. Short windows keep a readable frame with page scrolling. Readable sizes
            the frame to the page width instead. Fit all shrinks the whole slide to fit the window,
            so nothing needs scrolling.
          </p>
        </fieldset>
      {/if}

      {#if onChoiceLayoutChange}
        <fieldset class="min-w-0">
          <legend class="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
            Choices
          </legend>
          <Segmented
            value={choiceLayout}
            options={[
              { value: 'list', label: 'List' },
              { value: 'cards', label: 'Cards' },
            ]}
            onchange={(value) => {
              if (value === 'list' || value === 'cards') onChoiceLayoutChange?.(value);
            }}
            layout="fit"
            minItemRem={8}
          />
          <p class="mt-2 text-xs leading-relaxed text-fg-muted">
            List is the default. Cards show choices in an ordered grid. Numbers are visual markers,
            not keyboard shortcuts.
          </p>
        </fieldset>
      {/if}

      <fieldset {disabled} class="min-w-0 disabled:opacity-60">
        <legend class="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
          Width
        </legend>
        <!-- 'fit': four Width labels in a 22rem panel get ~74.5px each in a
             single row, which clips "Comfortable" (80px) and every label at
             enlarged text. Intrinsic columns give two readable ones instead —
             same options, same order, same aria-pressed buttons. -->
        <Segmented
          value={width ?? BASELINE}
          options={widthOptions}
          onchange={changeWidth}
          {disabled}
          layout="fit"
          minItemRem={8}
        />
      </fieldset>

      <fieldset {disabled} class="min-w-0 disabled:opacity-60">
        <legend class="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
          Density
        </legend>
        <!-- Three shorter labels: a 5rem cell keeps the normal single row and
             still wraps rather than clipping when the text is enlarged. -->
        <Segmented
          value={density ?? BASELINE}
          options={densityOptions}
          onchange={changeDensity}
          {disabled}
          layout="fit"
          minItemRem={5}
        />
      </fieldset>
    </div>
  </div>
{/if}
