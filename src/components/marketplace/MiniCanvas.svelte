<script lang="ts">
  import ScenarioNarrativeMap from '@/components/scenario-map/ScenarioNarrativeMap.svelte';
  import type { Scenario } from '@/types/scenario';
  import { ICON } from './icons';

  let { scenario }: { scenario: Scenario } = $props();
</script>

<div class="relative w-full min-w-0 max-w-full overflow-hidden" data-mini-canvas>
  <span
    class="mb-2 inline-flex items-center gap-1.5 rounded-full border border-border bg-surface/85 px-2.5 py-1 text-[10.5px] font-semibold text-fg-faint backdrop-blur"
  >
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-3 w-3">
      {@html ICON.eye}
    </svg>
    Read-only preview
  </span>

  <ScenarioNarrativeMap {scenario} ariaLabel="Scenario Narrative Map preview" />
</div>
