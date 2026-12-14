<script lang="ts">
  import type { Scenario } from '@/types/scenario';
  import ScenarioCover from './ScenarioCover.svelte';

  type CoverScenario = Pick<Scenario, 'id' | 'meta' | 'nodes'>;

  let { initial }: { initial: CoverScenario } = $props();
  let replacement = $state<CoverScenario | null>(null);
  const scenario = $derived(replacement ?? initial);

  export function replace(next: CoverScenario) {
    replacement = next;
  }
</script>

<ScenarioCover {scenario} class="h-40 w-72" />
