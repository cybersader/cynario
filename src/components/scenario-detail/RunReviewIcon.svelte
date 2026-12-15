<script lang="ts">
  import { RUN_REVIEW_ICON_PATHS as paths } from '@/lib/runExport/runReviewIcons';

  let { name, size = 20 }: { name: keyof typeof paths; size?: number } = $props();
</script>

<svg
  aria-hidden="true"
  focusable="false"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.7"
  stroke-linecap="round"
  stroke-linejoin="round"><path d={paths[name]} /></svg
>

<style>
  svg {
    flex-shrink: 0;
    display: inline-block;
    vertical-align: middle;
  }
</style>
