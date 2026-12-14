<script lang="ts" module>
  /**
   * One icon language for every View option. A frame stands for the window or
   * slide; the filled shape inside shows what the option does to the content.
   */
  export type ViewIcon =
    | 'size-shape'
    | 'size-fill'
    | 'size-fit-all'
    | 'text-1'
    | 'text-2'
    | 'text-3'
    | 'colors-slide'
    | 'colors-app'
    | 'column-narrow'
    | 'column-medium'
    | 'column-wide'
    | 'column-authored'
    | 'choices-list'
    | 'choices-cards'
    | 'spacing-authored'
    | 'spacing-compact'
    | 'spacing-relaxed';
</script>

<script lang="ts">
  let { name }: { name: ViewIcon } = $props();
  // Letter A drawn as strokes (no <text>, so option labels stay the only text).
  const letter = { 'text-1': 8, 'text-2': 11, 'text-3': 14 } as Record<string, number>;
  const column = { 'column-narrow': 6, 'column-medium': 10, 'column-wide': 16 } as Record<
    string,
    number
  >;
</script>

<svg
  aria-hidden="true"
  width="20"
  height="16"
  viewBox="0 0 20 16"
  fill="none"
  stroke="currentColor"
  stroke-linecap="round"
  stroke-linejoin="round"
  class="shrink-0"
>
  {#if name in letter}
    {@const h = letter[name]}
    {@const w = h * 0.8}
    <path
      d="M{10 - w / 2} 14 L10 {14 - h} L{10 + w / 2} 14 M{10 - w / 4} {14 - h * 0.38} H{10 + w / 4}"
      stroke-width="1.4"
    />
  {:else}
    <rect x=".5" y=".5" width="19" height="15" rx="2" opacity=".55" />
    {#if name === 'size-shape'}
      <rect x="5" y="5" width="10" height="6" rx="1" fill="currentColor" stroke="none" />
    {:else if name === 'size-fill'}
      <rect x="2" y="2" width="16" height="12" rx="1" fill="currentColor" stroke="none" />
    {:else if name === 'size-fit-all'}
      <rect x="4" y="3.5" width="12" height="9" rx="1" />
      <rect x="6.5" y="5.5" width="7" height="5" rx=".5" fill="currentColor" stroke="none" />
    {:else if name === 'colors-slide'}
      <rect x="2" y="2" width="16" height="4" rx="1" fill="currentColor" stroke="none" />
      <path d="M4 9h8M4 11.5h5" />
    {:else if name === 'colors-app'}
      <path
        d="M2 14 L14 2 H17 a1 1 0 0 1 1 1 V13 a1 1 0 0 1 -1 1 Z"
        fill="currentColor"
        stroke="none"
        opacity=".8"
      />
    {:else if name in column}
      {@const w = column[name]}
      <rect x={10 - w / 2} y="2" width={w} height="12" rx="1" fill="currentColor" stroke="none" />
    {:else if name === 'column-authored'}
      <rect x="5" y="2.5" width="10" height="11" rx="1" stroke-dasharray="2 1.5" />
    {:else if name === 'choices-list'}
      <rect x="3" y="3" width="14" height="2.5" rx=".75" fill="currentColor" stroke="none" />
      <rect x="3" y="6.75" width="14" height="2.5" rx=".75" fill="currentColor" stroke="none" />
      <rect x="3" y="10.5" width="14" height="2.5" rx=".75" fill="currentColor" stroke="none" />
    {:else if name === 'choices-cards'}
      <rect x="3" y="3" width="6.5" height="4.5" rx=".75" fill="currentColor" stroke="none" />
      <rect x="10.5" y="3" width="6.5" height="4.5" rx=".75" fill="currentColor" stroke="none" />
      <rect x="3" y="8.5" width="6.5" height="4.5" rx=".75" fill="currentColor" stroke="none" />
      <rect x="10.5" y="8.5" width="6.5" height="4.5" rx=".75" fill="currentColor" stroke="none" />
    {:else if name === 'spacing-compact'}
      <path d="M4 4.5h12M4 7h12M4 9.5h12M4 12h8" />
    {:else if name === 'spacing-relaxed'}
      <path d="M4 4h12M4 8h12M4 12h8" />
    {:else if name === 'spacing-authored'}
      <path d="M4 4.5h12M4 8h12M4 11.5h8" stroke-dasharray="2 1.5" />
    {/if}
  {/if}
</svg>
