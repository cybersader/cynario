<script lang="ts">
  import type { Component } from 'svelte';
  import { ICON } from '@/components/marketplace/icons';
  import {
    buildNarrativeTopology,
    type NarrativeSceneKind,
    type NarrativeTopology,
  } from '@/lib/scenarioTopology';
  import type { Scenario } from '@/types/scenario';
  import NarrativeSceneGlyph from './NarrativeSceneGlyph.svelte';

  let {
    scenario,
    ariaLabel = 'Scenario Narrative Map',
  }: { scenario: Scenario; ariaLabel?: string } = $props();
  const id = $props.id();
  const topology = $derived(buildNarrativeTopology(scenario));
  const scenesById = $derived(new Map(topology.scenes.map((scene) => [scene.id, scene])));
  const hasParallelChoices = $derived(topology.paths.some((path) => path.count > 1));
  const hasLoops = $derived(topology.paths.some((path) => path.loop));
  const kindLabels: Record<NarrativeSceneKind, string> = {
    decision: 'Decision',
    slides: 'Slides',
    other: 'Other mode',
    start: 'Start',
    ending: 'Ending',
    failure: 'Failure ending',
  };
  const legend = $derived(
    (Object.keys(kindLabels) as NarrativeSceneKind[]).filter((kind) =>
      topology.scenes.some((scene) => scene.kind === kind)
    )
  );
  let section: HTMLElement;
  let showDiagram = $state(false);
  let diagramFailed = $state(false);
  let Diagram = $state<Component<{ topology: NarrativeTopology; ariaLabel: string }>>();

  function jumpTo(chapter: number) {
    const details = section.querySelector<HTMLDetailsElement>(
      `[data-narrative-chapter="${chapter}"]`
    );
    if (!details) return;
    details.open = true;
    details.querySelector('summary')?.focus({ preventScroll: true });
    details.scrollIntoView({ block: 'start' });
  }

  async function toggleDiagram() {
    showDiagram = !showDiagram;
    if (!showDiagram || Diagram) return;
    diagramFailed = false;
    try {
      Diagram = (await import('./NarrativeDiagram.svelte')).default;
    } catch {
      diagramFailed = true;
    }
  }
</script>

{#snippet glyph(name: keyof typeof ICON, classes = '')}
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    class={`size-4 shrink-0 ${classes}`}
  >
    {@html ICON[name]}
  </svg>
{/snippet}

<section bind:this={section} class="min-w-0" aria-labelledby={`${id}-heading`}>
  <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
    <h2 id={`${id}-heading`} class="flex items-center gap-2 text-lg font-semibold text-fg">
      {@render glyph('map')} Narrative Map
    </h2>
    {#if topology.scenes.length}
      <button
        type="button"
        class="map-toggle"
        aria-controls={`${id}-diagram`}
        aria-expanded={showDiagram}
        onclick={() => void toggleDiagram()}
      >
        {@render glyph(showDiagram ? 'list' : 'graph')}
        {showDiagram ? 'Show as outline' : 'Show as diagram'}
      </button>
    {/if}
  </div>

  {#if topology.scenes.length}
    <p class="text-sm text-fg-muted">
      {topology.scenes.length}
      {topology.scenes.length === 1 ? 'scene' : 'scenes'},
      {topology.pathCount}
      {topology.pathCount === 1 ? 'path' : 'paths'},
      {topology.chapters.length}
      {topology.chapters.length === 1 ? 'chapter' : 'chapters'}
    </p>
    <ul
      class="mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-2 text-xs text-fg-muted"
      aria-label="Map legend"
    >
      {#each legend as kind (kind)}
        <li class="flex items-center gap-1.5"><NarrativeSceneGlyph {kind} />{kindLabels[kind]}</li>
      {/each}
      {#if hasParallelChoices}
        <li class="flex items-center gap-1.5">
          <span class="count-mark" aria-hidden="true">3×</span>Several choices, same next scene
        </li>
      {/if}
      {#if hasLoops}
        <li class="flex items-center gap-1.5">
          <span class="loop-mark" aria-hidden="true"></span>Loop back
        </li>
      {/if}
    </ul>

    <div hidden={showDiagram} data-narrative-outline>
      {#key scenario.id}
        {#if topology.chapters.length > 1}
          <nav class="chapter-strip mt-4" aria-label="Jump to a chapter">
            {#each topology.chapters as chapter, index (chapter.scenes[0].id)}
              <button
                type="button"
                class="strip-chapter"
                style:flex-grow={chapter.scenes.length}
                aria-label={`Chapter ${index + 1}: ${chapter.name}`}
                aria-controls={`${id}-chapter-${index}`}
                title={chapter.name}
                onclick={() => jumpTo(index)}
              >
                <span class="block text-xs font-bold text-accent-strong">{index + 1}</span>
                <span class="hidden truncate text-xs font-semibold text-fg sm:block"
                  >{chapter.name}</span
                >
                <span class="chapter-marks" aria-hidden="true">
                  {#each chapter.scenes as scene (scene.id)}<NarrativeSceneGlyph
                      kind={scene.kind}
                      size={7}
                    />{/each}
                </span>
              </button>
            {/each}
          </nav>
        {/if}
        <div class="mt-3 grid gap-1">
          {#each topology.chapters as chapter, index (chapter.scenes[0].id)}
            {@const decisions = chapter.scenes.filter(({ kind }) => kind === 'decision').length}
            <details
              id={`${id}-chapter-${index}`}
              data-narrative-chapter={index}
              class="chapter group"
              open={index < 2}
            >
              <summary class="chapter-summary">
                <span class="chapter-number" aria-hidden="true">{index + 1}</span>
                <span class="min-w-0 break-words">
                  <span class="block font-semibold text-fg">{chapter.name}</span>
                  <span class="chapter-marks sm:hidden" aria-hidden="true">
                    {#each chapter.scenes as scene (scene.id)}<NarrativeSceneGlyph
                        kind={scene.kind}
                        size={7}
                      />{/each}
                  </span>
                </span>
                <span class="hidden text-right text-xs text-fg-muted sm:block">
                  {chapter.scenes.length}
                  {chapter.scenes.length === 1 ? 'scene' : 'scenes'}, {decisions}
                  {decisions === 1 ? 'decision' : 'decisions'}
                </span>
                {@render glyph(
                  'chevronDown',
                  'ml-auto text-fg-muted transition-transform group-open:rotate-180 motion-reduce:transition-none'
                )}
              </summary>
              <ol start={chapter.scenes[0].step} class="pb-2">
                {#each chapter.scenes as scene (scene.id)}
                  <li
                    class="scene-row"
                    class:optional={scene.optional}
                    title={scene.preview === scene.title ? undefined : scene.preview}
                  >
                    <span
                      class="pt-0.5 text-right text-xs tabular-nums text-fg-muted"
                      aria-hidden="true">{scene.step}</span
                    >
                    <span class="pt-1"><NarrativeSceneGlyph kind={scene.kind} size={9} /></span>
                    <div class="min-w-0 [overflow-wrap:anywhere]">
                      <p class="text-sm font-medium text-fg">
                        <span class="sr-only">{kindLabels[scene.kind]}: </span>{scene.title}
                        {#if scene.optional}<span class="optional-label">Optional</span>{/if}
                      </p>
                      {#if scene.outgoing.length}
                        <ul
                          class="mt-0.5 flex flex-wrap gap-x-3 gap-y-1 text-xs leading-relaxed text-fg-muted"
                        >
                          {#each scene.outgoing as path (path.target)}
                            <li
                              class="min-w-0"
                              class:loop={path.loop}
                              title={path.labels.length ? path.labels.join(', ') : undefined}
                            >
                              {#if path.loop}
                                <span class="text-loop"
                                  >Loops back to {scenesById.get(path.target)?.title}{path.count > 1
                                    ? ` (${path.count} choices)`
                                    : ''}</span
                                >
                              {:else}
                                <span class="inline-flex items-baseline gap-0.5">
                                  {@render glyph('chevronRight', 'relative top-0.5 !size-3')}
                                  <span
                                    >{path.count > 1
                                      ? `${path.count} choices to `
                                      : ''}{scenesById.get(path.target)?.title}</span
                                  >
                                </span>
                              {/if}
                            </li>
                          {/each}
                        </ul>
                      {:else}
                        <p class="mt-0.5 text-xs text-fg-muted">
                          {scene.terminal ? 'Ending' : 'No connected choices'}
                        </p>
                      {/if}
                    </div>
                  </li>
                {/each}
              </ol>
            </details>
          {/each}
        </div>
      {/key}
    </div>

    <div id={`${id}-diagram`} hidden={!showDiagram} class="mt-4">
      {#if showDiagram}
        {#if Diagram}
          <Diagram {topology} {ariaLabel} />
        {:else}
          <p
            role="status"
            class="rounded-xl border border-border bg-surface px-4 py-6 text-sm text-fg-muted"
          >
            {diagramFailed
              ? 'The diagram could not load. Switch back to the outline to keep reading.'
              : 'Loading diagram…'}
          </p>
        {/if}
      {/if}
    </div>
  {:else}
    <p class="mt-2 rounded-xl border border-border bg-surface p-4 text-sm text-fg-muted">
      No scenes to map yet.
    </p>
  {/if}
</section>

<style>
  section {
    --map-loop: #7e22ce;
  }
  :global(.dark) section {
    --map-loop: #c084fc;
  }
  .map-toggle {
    @apply inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-xs font-semibold text-fg hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent;
  }
  .count-mark {
    @apply rounded-full border border-border-strong bg-surface px-1 text-[9px] font-semibold leading-none;
  }
  .loop-mark {
    @apply w-3.5 border-b-2 border-dashed;
    border-color: var(--map-loop);
  }
  .chapter-strip {
    @apply grid grid-cols-4 gap-1 sm:flex sm:flex-wrap;
  }
  .strip-chapter {
    @apply min-h-11 min-w-0 rounded-lg bg-surface-2 p-2 text-left hover:bg-accent/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent;
    flex-basis: 4rem;
  }
  .chapter-marks {
    @apply mt-1 flex flex-wrap items-center gap-[3px];
  }
  .chapter[open] {
    @apply rounded-xl bg-surface-2/45;
  }
  .chapter[open] .chapter-marks {
    display: none;
  }
  .chapter-summary {
    @apply grid min-h-[52px] cursor-pointer list-none grid-cols-[26px_minmax(0,1fr)_18px] items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent sm:grid-cols-[26px_minmax(0,1fr)_auto_18px];
  }
  .chapter-summary::-webkit-details-marker {
    display: none;
  }
  .chapter {
    scroll-margin-top: 5rem;
  }
  .chapter-number {
    @apply grid size-[26px] place-items-center rounded-lg bg-accent/15 text-xs font-bold text-accent-strong;
  }
  .scene-row {
    @apply grid grid-cols-[22px_14px_minmax(0,1fr)] items-start gap-x-2 px-2.5 py-1.5 sm:grid-cols-[26px_16px_minmax(0,1fr)] sm:pl-4;
  }
  .optional {
    @apply ml-4 border-l-2 border-border-strong sm:ml-6;
  }
  .optional-label {
    @apply ml-1.5 inline-block rounded-full bg-warning/15 px-1.5 text-[10px] font-semibold text-fg;
  }
  .loop {
    flex-basis: 100%;
  }
  .text-loop {
    color: var(--map-loop);
  }
</style>
