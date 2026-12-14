<script lang="ts">
  import type { AuthoredPdfPage } from '@/lib/scenarioHome/authoredPdf';

  let { title, version, pages }: { title: string; version?: string; pages: AuthoredPdfPage[] } =
    $props();
</script>

{#each pages as page, index (index)}
  <article data-slide-theme={page.theme ?? undefined}>
    <header>
      <p>Authored Scenario{version ? `, version ${version}` : ''}</p>
      <h1>{title}</h1>
      {#if index === 0}
        <p class="scope">
          Current scenes across all branches, with slides in their final reveal state. No run
          history or presenter notes.
        </p>
      {/if}
    </header>
    <p class="location">Scene {page.scene}{page.slide ? `, ${page.slide}` : ''}</p>
    <h2>{page.title}</h2>
    {#if page.html}
      <div class="static-report-visual">{@html page.html}</div>
    {:else if !page.mediaNote && !page.varies}
      <p>No printable content on this page.</p>
    {/if}
    {#if page.varies}<p class="scope">
        Run-dependent content is omitted. Open a saved run to see its recorded view.
      </p>{/if}
    {#if page.mediaNote}<p>{page.mediaNote}</p>{/if}
    {#if page.choices.length}
      <h3>Choices</h3>
      <ul>
        {#each page.choices as label}<li>{label}</li>{/each}
      </ul>
    {/if}
  </article>
{:else}
  <article>
    <header>
      <p>Authored Scenario</p>
      <h1>{title}</h1>
    </header>
    <p>No Scenes.</p>
  </article>
{/each}

<style>
  :global(body > .authored-pdf-job) {
    display: none;
  }
  @page authored-scenario {
    margin: 14mm;
  }
  @media print {
    /* Print only this projection, never the rest of Scenario Home or its other local records. */
    :global(body.printing-authored-pdf > :not(.authored-pdf-job)) {
      display: none !important;
    }
    :global(body > .authored-pdf-job) {
      display: block !important;
      page: authored-scenario;
      color-scheme: light;
      background: white;
      color: #152635;
      font:
        11pt/1.45 'Inter',
        sans-serif;
      overflow-wrap: anywhere;
      print-color-adjust: exact;
    }
    article + article {
      break-before: page;
    }
    header {
      border-bottom: 1px solid #a4b6be;
      padding-bottom: 0.5rem;
    }
    header p,
    .location {
      font-size: 9pt;
      color: #3c5260;
    }
    header p,
    header h1,
    h2 {
      margin: 0;
    }
    header h1 {
      font-size: 14pt;
      font-weight: 650;
    }
    .scope {
      margin-top: 0.25rem;
    }
    .location {
      margin: 1rem 0 0.15rem;
      font-weight: 650;
    }
    h2 {
      font-size: 19pt;
      line-height: 1.18;
      font-weight: 700;
      margin-bottom: 0.75rem;
    }
    header,
    .location,
    h2,
    h3 {
      break-after: avoid-page;
    }
    h3 {
      font-size: 12pt;
      margin: 0.75rem 0 0.25rem;
    }
    ul {
      list-style: disc;
      padding-left: 1.3rem;
    }
  }
</style>
