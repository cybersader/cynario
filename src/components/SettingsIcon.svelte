<script module lang="ts">
  const paths = {
    sliders: 'M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-6 0v6',
    search: 'M21 21l-4.4-4.4M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',
    close: 'm6 6 12 12M18 6 6 18',
    right: 'm9 6 6 6-6 6',
    down: 'm6 9 6 6 6-6',
    back: 'M20 12H4l7 7m-7-7 7-7',
    check: 'm5 12 4 4L19 6',
    add: 'M12 5v14M5 12h14',
    book: 'M12 6a7 7 0 0 0-9-2v14a7 7 0 0 1 9 2 7 7 0 0 1 9-2V4a7 7 0 0 0-9 2Zm0 0v14',
    palette:
      'M12 3a9 9 0 1 0 0 18h1a1.5 1.5 0 0 0 1-2.6 1.5 1.5 0 0 1 1-2.6h2A4 4 0 0 0 21 12a9 9 0 0 0-9-9ZM7 11h.01M10 7h.01M15 7h.01M17 11h.01',
    image: 'M3 4h18v16H3zM3 16l5-5 4 4 3-3 6 6m-5-9h.01',
    screen: 'M3 4h18v13H3zm9 13v4m-4 0h8',
    sun: 'M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z',
    moon: 'M20.9 13.4A9 9 0 0 1 10.6 3.1 9 9 0 1 0 20.9 13.4Z',
    user: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2',
    grid: 'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
    flow: 'M3 3h6v6H3zm12 12h6v6h-6zM6 9v9h9',
    edit: 'M4 20l4.5-1L20 7.5 16.5 4 5 15.5 4 20ZM14 6.5 17.5 10',
    shield: 'm12 22 2-1c5-3 6-6 6-10V5l-8-3-8 3v6c0 4 1 7 6 10l2 1Z',
    flask: 'M9 3h6m-5 0v7l-6 9a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2l-6-9V3M8 15h8',
    help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9 9a3 3 0 1 1 4.5 2.6c-1.1.7-1.5 1.4-1.5 2.4m0 3h.01',
    map: 'm3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2V5Zm6-2v16m6-14v16',
    trash: 'M3 6h18M8 6V3h8v3m3 0-1 15H6L5 6m5 4v7m4-7v7',
    pin: 'm8 3 10 5-3 2-2 4 1 3-9-4 3-1 2-4-2-5Zm1 12-4 6',
    outline: 'M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01',
    info: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 11v6m0-10h.01',
    upload: 'M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5',
    reset: 'M3 11a9 9 0 1 1 3 7m-3-7V5m0 6h6',
    target: 'M12 3v3m0 12v3M3 12h3m12 0h3m-3 0a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z',
    play: 'm8 5 12 7-12 7V5Z',
  };
  export type SettingsIconName = keyof typeof paths;
</script>

<script lang="ts">
  let { name, class: klass = 'h-4 w-4' }: { name: SettingsIconName; class?: string } = $props();
</script>

<svg
  class={klass}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.6"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  <path d={paths[name]} />
</svg>
