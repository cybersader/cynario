<script lang="ts">
  let { class: klass = 'size-4' }: { class?: string } = $props();
</script>

<svg
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.65"
  stroke-linecap="round"
  stroke-linejoin="round"
  class="shrink-0 {klass}"
  aria-hidden="true"
  focusable="false"
>
  <path d="M3 8.5 5.1 4h13.8L21 8.5v.7a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z" />
  <path d="M9 9.2 9.8 4m5.2 5.2L14.2 4M5 12v4m14-4v4" />
  <rect x="3.75" y="16" width="16.5" height="4.5" rx="1" />
</svg>
