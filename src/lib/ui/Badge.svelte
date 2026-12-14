<script lang="ts">
  import type { Snippet } from 'svelte';

  // Semantic node identity + status colors (stable across the project).
  type Tone =
    | 'neutral'
    | 'accent'
    | 'success'
    | 'failure'
    | 'warning'
    | 'info'
    | 'start'
    | 'decision';

  let {
    tone = 'neutral',
    class: klass = '',
    children,
  }: { tone?: Tone; class?: string; children?: Snippet } = $props();

  const tones: Record<Tone, string> = {
    neutral: 'bg-surface-2 text-fg-muted',
    accent: 'bg-accent/15 text-accent-strong',
    success: 'bg-success/15 text-success',
    failure: 'bg-failure/15 text-failure',
    warning: 'bg-warning/15 text-warning',
    info: 'bg-info/15 text-info',
    start: 'bg-[#a855f7]/15 text-[#c084fc]',
    decision: 'bg-info/15 text-info',
  };
</script>

<span
  class="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide {tones[
    tone
  ]} {klass}"
>
  {@render children?.()}
</span>
