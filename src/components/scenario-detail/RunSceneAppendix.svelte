<script lang="ts">
  import type { SceneAppendixMode } from './SceneAppendixOptions.svelte';
  import type { UnvisitedPages } from '@/lib/runExport/unvisitedAppendix';
  import { MAX_AUTHORED_PDF_SURFACES } from '@/lib/scenarioHome/authoredPages';

  let {
    scenes,
    mode,
    pages,
  }: {
    scenes: readonly { title: string }[];
    mode: SceneAppendixMode;
    pages?: UnvisitedPages;
  } = $props();
  // Rendered only after the facilitator asks for scene content, with the authored PDF budget.
  const content = $derived(mode === 'content' ? (pages?.() ?? 'unavailable') : null);
</script>

{#if mode !== 'off' && scenes.length}
  <section data-run-unpresented aria-label="Unvisited scenes">
    <h2>Appendix: unvisited scenes</h2>
    <p>
      These scenes were not recorded as visited in this run. Authored content is not evidence that
      it was presented.
    </p>
    {#if content === null || typeof content === 'string'}
      {#if content === 'too-large'}<p data-run-unpresented-limit>
          Scene content exceeds the {MAX_AUTHORED_PDF_SURFACES}-page print limit, so only titles are
          listed.
        </p>{:else if content === 'unavailable'}<p data-run-unpresented-limit>
          Scene content cannot be rebuilt for this saved revision, so only titles are listed.
        </p>{/if}
      <ul>
        {#each scenes as scene, index (index)}<li>
            {scene.title?.trim() || 'Untitled scene'}
          </li>{/each}
      </ul>
    {:else}
      {#each content as page, index (index)}
        {#if !index || content[index - 1].scene !== page.scene}<h3>{page.title}</h3>{/if}
        {#if page.slide}<p class="slide">{page.slide}</p>{/if}
        {#if page.html}<div class="static-report-visual">{@html page.html}</div>{/if}
        {#if page.varies}<p class="note">Run-dependent content omitted.</p>{/if}
        {#if page.mediaNote}<p class="note">{page.mediaNote}</p>{/if}
        {#if page.choices.length}<p class="note">Choices: {page.choices.join('; ')}</p>{/if}
      {/each}
    {/if}
  </section>
{/if}

<style>
  h2 {
    font-size: 1.25em;
    font-weight: 650;
  }
  h3 {
    margin-top: 1em;
    font-weight: 650;
  }
  li {
    list-style: disc;
    margin-left: 1.3em;
  }
  p,
  ul {
    margin: 0.5em 0;
  }
  .slide,
  .note {
    font-size: 0.85em;
    opacity: 0.8;
  }
  @media print {
    section {
      break-before: page;
    }
    h2,
    h3 {
      break-after: avoid;
    }
  }
</style>
