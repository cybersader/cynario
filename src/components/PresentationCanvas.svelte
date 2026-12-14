<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { ScenarioTheme } from '@/lib/theme/scenarioTheme';
  import type { PresentationStyleProjection } from '@/lib/presentation/presentationStyle';
  import ThemeScope from './ThemeScope.svelte';

  let {
    theme,
    projection,
    class: klass = '',
    trackClass = '',
    wideStage = false,
    probe = $bindable(null),
    children,
  }: {
    theme?: ScenarioTheme;
    projection: PresentationStyleProjection;
    class?: string;
    trackClass?: string;
    wideStage?: boolean;
    /**
     * The measurement anchor (see `lib/presentation/availableSpace.ts`). It sits
     * OUTSIDE the track, pinned to the canvas inset, and contributes nothing to
     * layout. Its WIDTH is the track's available width; its height is deliberately
     * NOT used — the available height is the viewport minus this element's top
     * edge, so the media below it can never feed back into the space it is given.
     */
    probe?: HTMLElement | null;
    children: Snippet;
  } = $props();
</script>

<ThemeScope {theme} class={`cy-presentation-canvas relative min-w-0 bg-canvas text-fg ${klass}`}>
  <div bind:this={probe} class="cy-presentation-probe" aria-hidden="true"></div>
  <div
    class={`cy-presentation-track min-w-0 ${trackClass}`}
    class:room-stage={wideStage}
    style={projection.style}
    data-presentation-mode={projection.mode}
    data-presentation-width={projection.width}
    data-presentation-density={projection.density}
    data-presentation-placement={projection.placement}
    data-presentation-reading-width={projection.readingWidth}
    data-presentation-reading-text-size={projection.readingTextSize}
    data-presentation-reading-spacing={projection.readingSpacing}
    data-presentation-media-fit={projection.mediaFit}
    data-presentation-media-aspect={projection.mediaAspect}
    data-presentation-media-height={projection.mediaHeight}
  >
    {@render children()}
  </div>
</ThemeScope>

<style>
  .cy-presentation-canvas {
    font-family: var(--font-scenario, inherit);
  }

  /* Zero-content, non-interactive, never a layout participant. */
  .cy-presentation-probe {
    position: absolute;
    inset: 0;
    pointer-events: none;
    visibility: hidden;
  }

  .cy-presentation-track {
    box-sizing: border-box;
    width: min(100%, var(--cy-presentation-track-max));
    margin-inline: auto;
    padding-inline: clamp(0.875rem, 3vw, 1.5rem);
    padding-block: var(--cy-presentation-track-pad-block);
  }

  .cy-presentation-track.room-stage {
    width: 100%;
    container: room / inline-size;
    padding-inline: clamp(0.875rem, 2.5vw, 3.5rem);
  }

  /* Let the panel's actual width, including at browser zoom, determine when the
     two reading measures fit. DOM order and the original action handlers stay intact. */
  .cy-presentation-track :global([data-standard-choice]) {
    font-size: calc(1em * var(--cy-view-choice-scale, var(--cy-view-type-scale, 1)));
  }
  @container room (min-width: 57rem) {
    .room-stage :global(main[data-room-decision]) {
      display: grid;
      flex: 0 0 auto;
      grid-template-columns: minmax(0, 1.35fr) minmax(19rem, 1fr);
      align-items: start;
      gap: 1.5rem clamp(2rem, 5cqw, 6rem);
      width: min(100%, 96rem);
      margin-inline: auto;
      padding-block: clamp(1.5rem, 4cqw, 4rem);
    }
    .room-stage :global(main[data-room-decision] > :first-child) {
      grid-column: 1 / -1;
      padding: 0;
    }
    .room-stage :global(main[data-room-decision] h2) {
      font-size: clamp(1.7rem, 3cqw, 3rem);
      line-height: 1.1;
    }
    .room-stage :global(main[data-room-decision] .markdown-content) {
      max-width: 62ch;
      font-size: calc(
        clamp(1.125rem, 1.5cqw, 1.5rem) * var(--cy-presentation-reading-scale, 1) *
          var(--cy-view-type-scale, 1)
      );
    }
    .room-stage :global(main[data-room-decision] [data-decision-choice-band]) {
      position: static;
      margin: 0;
      padding: 0;
      border: 0;
    }
    .room-stage :global(main[data-room-decision] [data-decision-choice-band] button) {
      min-height: 3.5rem;
      font-size: calc(1.1em * var(--cy-view-type-scale, 1));
    }
  }

  /* READING TRACK type. Scoped to the rendered prose block, which is the only
     element whose children size in `em` and therefore scale proportionally.
     At the product values (scale 1, leading 1.75) these are byte-identical to
     the prose defaults, so an unauthored scenario is unchanged. */
  .cy-presentation-track :global(.markdown-content) {
    font-size: calc(1rem * var(--cy-presentation-reading-scale, 1) * var(--cy-view-type-scale, 1));
    line-height: var(--cy-presentation-reading-leading, 1.75);
  }

  /* MEDIA STAGE. `--cy-presentation-media-max-h` is emitted only when the author
     chose a height other than the default, and is computed from the viewport and
     the canvas's top edge — never from this element or any ancestor box that
     contains it. */
  .cy-presentation-track :global([data-presentation-media-stage]) {
    max-height: var(--cy-presentation-media-max-h, none);
    aspect-ratio: var(--cy-presentation-media-aspect, auto);
  }

  /* The cap is carried by the MEDIA ELEMENT as well, not by the stage alone.
     The stage clips (`overflow-hidden`) and the element inside it is laid out at
     full width with its own intrinsic ratio, so a cap on the stage by itself
     CROPS the frame away instead of shrinking it: the element keeps its height
     and the stage hides the overflow. Capping the element makes the same cap a
     fit — the box shortens and `object-fit` letterboxes inside it, which is what
     an authored height has always claimed to do. The fallback is still `none`,
     so an unauthored scenario emits no cap here and is byte-identical. */
  .cy-presentation-track :global([data-presentation-media-stage] video),
  .cy-presentation-track :global([data-presentation-media-stage] img) {
    max-height: var(--cy-presentation-media-max-h, none);
    object-fit: var(--cy-presentation-media-fit, contain);
  }
</style>
