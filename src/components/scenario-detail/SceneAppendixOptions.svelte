<script lang="ts" module>
  export type SceneAppendixMode = 'off' | 'titles' | 'content';
</script>

<script lang="ts">
  let {
    mode,
    mapEnabled = false,
    onmap,
    onchange,
    disabled = false,
  }: {
    mode?: SceneAppendixMode;
    mapEnabled?: boolean;
    onmap?: (v: boolean) => void;
    onchange: (mode: SceneAppendixMode) => void;
    disabled?: boolean;
  } = $props();
</script>

{#if onmap || mode}<fieldset {disabled}>
    <legend>Readable PDF</legend>
    {#if onmap}<label
        ><input
          type="checkbox"
          checked={mapEnabled}
          onchange={(e) => onmap?.(e.currentTarget.checked)}
        /> Include narrative map with all scene titles</label
      >{/if}
    {#if mode}
      <label
        ><input
          type="checkbox"
          checked={mode !== 'off'}
          onchange={(event) => onchange(event.currentTarget.checked ? 'titles' : 'off')}
        /> Add unvisited scenes at the end</label
      >
      {#if mode !== 'off'}
        <label
          >Appendix detail <select
            value={mode}
            onchange={(event) =>
              onchange(event.currentTarget.value === 'content' ? 'content' : 'titles')}
            ><option value="titles">Scene titles only</option><option value="content"
              >Titles and scene content</option
            ></select
          ></label
        >
      {/if}
    {/if}
  </fieldset>{/if}

<style>
  fieldset {
    border: 0;
    padding: 0;
    margin: 0.55rem 0;
    min-width: 0;
  }
  legend {
    font-size: 0.78rem;
    font-weight: 650;
  }
  label {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.45rem;
    min-height: 44px;
    font-size: 0.9rem;
  }
  select {
    max-width: 100%;
    padding: 0.4rem;
    font: inherit;
    color: inherit;
    /* Hosts redefine --surface as a full colour; sit on the host's own surface. */
    background: transparent;
    border: 1px solid rgb(var(--border-strong));
    border-radius: 0.4rem;
  }
  @media print {
    fieldset {
      display: none !important;
    }
  }
</style>
