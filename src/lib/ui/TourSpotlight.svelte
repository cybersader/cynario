<script lang="ts">
  // The Builder walkthrough spotlight. The tour teaches the real authoring loop;
  // this component only finds and frames the live control for each step.
  import { activeTourStep, tourProgress, nextTourStep, skipTour } from '@/stores/tourStore';
  import type { TourContext } from '@/lib/tours/tourRegistry';
  import { resolveTourTarget } from '@/lib/tours/tourTarget';
  import Button from './Button.svelte';

  let {
    ctx,
    onreveal,
  }: {
    ctx: TourContext;
    /** Ask the Builder/editor host to put this presentation surface on screen. */
    onreveal?: (_anchor: string) => void;
  } = $props();

  let step = $derived($activeTourStep);
  let progress = $derived($tourProgress);

  let rect = $state<DOMRect | null>(null);
  let targetState = $state<'idle' | 'pending' | 'ready' | 'missing'>('idle');
  let retryTarget = $state<(() => void) | null>(null);
  let reducedMotion = $state(false);

  $effect(() => {
    if (typeof window === 'undefined' || typeof matchMedia !== 'function') return;
    reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  // Targets can mount after the step changes (the Scene editor is lazy), move
  // between responsive variants, or sit inside a collapsed/Preview rail. Resolve
  // continuously while the step is active; a selector match with a 0×0 rect is
  // NOT a usable target.
  $effect(() => {
    const current = step;
    if (!current || current.anchor === 'center' || current.anchor === 'none') {
      rect = null;
      targetState = 'idle';
      retryTarget = null;
      return;
    }

    let stopped = false;
    let observedTarget: HTMLElement | null = null;
    let missingTimer: ReturnType<typeof setTimeout> | null = null;
    let frame: number | null = null;
    let scrolledTarget: HTMLElement | null = null;

    const resizeObserver =
      typeof ResizeObserver === 'function' ? new ResizeObserver(() => scheduleMeasure()) : null;

    function clearMissingTimer(): void {
      if (missingTimer === null) return;
      clearTimeout(missingTimer);
      missingTimer = null;
    }

    function armMissingTimer(): void {
      if (missingTimer !== null) return;
      missingTimer = setTimeout(() => {
        missingTimer = null;
        if (!stopped && !resolveTourTarget(current.anchor)) targetState = 'missing';
      }, 1800);
    }

    function observe(element: HTMLElement | null): void {
      if (element === observedTarget) return;
      resizeObserver?.disconnect();
      observedTarget = element;
      if (element) resizeObserver?.observe(element);
    }

    function measure(): void {
      if (stopped) return;
      const resolved = resolveTourTarget(current.anchor);
      if (!resolved) {
        observe(null);
        rect = null;
        if (targetState !== 'missing') targetState = 'pending';
        armMissingTimer();
        return;
      }

      clearMissingTimer();
      observe(resolved.element);
      rect = resolved.rect;
      targetState = 'ready';

      if (!resolved.inViewport && scrolledTarget !== resolved.element) {
        scrolledTarget = resolved.element;
        resolved.element.scrollIntoView?.({ block: 'center', inline: 'nearest' });
        scheduleMeasure();
      }
    }

    function scheduleMeasure(): void {
      if (stopped || frame !== null) return;
      if (typeof requestAnimationFrame !== 'function') {
        queueMicrotask(measure);
        return;
      }
      frame = requestAnimationFrame(() => {
        frame = null;
        measure();
      });
    }

    function retry(): void {
      clearMissingTimer();
      rect = null;
      targetState = 'pending';
      scrolledTarget = null;
      onreveal?.(current.anchor);
      armMissingTimer();
      scheduleMeasure();
    }

    retryTarget = retry;
    targetState = 'pending';
    onreveal?.(current.anchor);

    const mutationObserver = new MutationObserver(() => scheduleMeasure());
    mutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'hidden', 'aria-hidden', 'aria-disabled', 'disabled', 'data-tour'],
    });
    window.addEventListener('resize', scheduleMeasure);
    window.addEventListener('scroll', scheduleMeasure, true);
    armMissingTimer();
    scheduleMeasure();

    return () => {
      stopped = true;
      clearMissingTimer();
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
      window.removeEventListener('scroll', scheduleMeasure, true);
      if (frame !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
      if (retryTarget === retry) retryTarget = null;
    };
  });

  // The observe-only tie beat advances after the placement flash settles, or on
  // the next real click. It never blocks the editor underneath it.
  $effect(() => {
    if (!step?.observeOnly) return;
    const t = setTimeout(() => nextTourStep(ctx), 1500);
    const onAnyClick = () => nextTourStep(ctx);
    window.addEventListener('click', onAnyClick, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener('click', onAnyClick, true);
    };
  });

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') skipTour();
  }
</script>

<svelte:window onkeydown={onKeydown} />

{#if step}
  {#if step.anchor === 'center'}
    <div
      class="fixed inset-0 z-[85] flex items-center justify-center bg-black/50 p-4"
      role="presentation"
    >
      <div
        class="w-full max-w-sm rounded-xl border border-border bg-surface p-5 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label="Builder tour"
      >
        <p class="text-sm leading-relaxed text-fg">{step.copy}</p>
        <div class="mt-5 flex items-center justify-between gap-3">
          {#if step.showSkip}
            <button
              type="button"
              class="text-xs text-fg-faint underline-offset-2 hover:text-fg-muted hover:underline"
              onclick={skipTour}
            >
              Skip and explore
            </button>
          {:else}
            <span></span>
          {/if}
          <Button variant="primary" size="sm" onclick={() => nextTourStep(ctx)}>
            {step.ctaLabel ?? 'Next'}
          </Button>
        </div>
      </div>
    </div>
  {:else if step.anchor === 'none'}
    <div
      class="pointer-events-none fixed bottom-20 left-1/2 z-[85] w-[min(20rem,calc(100vw-2rem))] -translate-x-1/2 rounded-xl border border-border bg-surface px-4 py-3 text-[12.5px] leading-snug text-fg shadow-2xl"
      role="status"
    >
      {step.copy}
    </div>
  {:else}
    {#if rect && targetState === 'ready'}
      <div
        class="pointer-events-none fixed z-[85] rounded-lg ring-2 ring-accent {reducedMotion
          ? ''
          : 'transition-[top,left,width,height] duration-200'}"
        style="top: {rect.top - 6}px; left: {rect.left - 6}px; width: {rect.width +
          12}px; height: {rect.height + 12}px; box-shadow: 0 0 0 9999px rgba(0,0,0,0.55);"
      ></div>
    {/if}

    <div
      class="fixed bottom-20 left-1/2 z-[86] w-[min(20rem,calc(100vw-2rem))] -translate-x-1/2 rounded-xl border border-border bg-surface p-4 shadow-2xl"
      role="dialog"
      aria-label="Builder tour"
    >
      <p class="text-[12.5px] leading-relaxed text-fg">{step.copy}</p>

      {#if targetState === 'pending'}
        <p class="mt-2 text-[11px] text-fg-faint" role="status">Bringing that control into view…</p>
      {:else if targetState === 'missing'}
        <div class="mt-3 rounded-lg border border-warning/35 bg-warning/10 p-2.5">
          <p class="text-[11px] leading-snug text-fg-muted">
            That control is not visible yet. Try revealing this step again, or skip the walkthrough.
          </p>
          <button
            type="button"
            class="mt-2 rounded-md border border-border-strong px-2 py-1 text-[11px] font-medium text-fg-muted hover:bg-surface-2 hover:text-fg"
            onclick={() => retryTarget?.()}
          >
            Show this step
          </button>
        </div>
      {/if}

      <div class="mt-3 flex items-center justify-between gap-3">
        {#if progress}
          <span class="text-[10.5px] text-fg-faint">Step {progress.index} of {progress.total}</span>
        {/if}
        <button
          type="button"
          class="text-[11px] text-fg-faint underline-offset-2 hover:text-fg-muted hover:underline"
          onclick={skipTour}
        >
          Skip
        </button>
      </div>
    </div>
  {/if}
{/if}
