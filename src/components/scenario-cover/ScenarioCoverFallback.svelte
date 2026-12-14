<script lang="ts">
  import type { Scenario } from '@/types/scenario';
  import { scenarioCoverFallbackDescriptor } from '@/lib/scenarioCoverFallback';

  interface Props {
    scenario: Pick<Scenario, 'id' | 'nodes'>;
    class?: string;
  }

  let { scenario, class: className = '' }: Props = $props();

  const cover = $derived(scenarioCoverFallbackDescriptor(scenario));

  const background = $derived(
    `linear-gradient(${cover.angle}deg, hsl(${cover.hueA} ${cover.saturationA}% 16%) 0%, hsl(${cover.hueB} ${cover.saturationB}% 29%) 58%, hsl(${cover.hueA} ${cover.accentSaturation}% 20%) 100%)`
  );
</script>

<div
  class="relative isolate overflow-hidden {className}"
  style:background
  aria-hidden="true"
  data-cover-fallback=""
  data-cover-fallback-signature={cover.signature}
  data-cover-modes={cover.modes.join(',')}
>
  <div
    class="absolute h-[72%] w-[48%] rounded-[18%] bg-white/10 blur-xl"
    style={`left:${cover.orbX}%; top:${cover.orbY}%; transform:translate(-50%,-50%) rotate(${cover.angle}deg);`}
  ></div>
  <div
    class="absolute aspect-square w-[43%] rounded-[20%] border border-white/20"
    style={`left:${cover.ringX}%; top:${cover.ringY}%; transform:translate(-50%,-50%) rotate(${cover.angle - 150}deg);`}
  ></div>
  <div
    class="absolute -bottom-[48%] -right-[8%] aspect-square w-[74%] rounded-[24%] border-[14px] border-white/[0.07]"
  ></div>
  <div
    class="absolute inset-y-0 left-[18%] w-px rotate-[18deg] bg-gradient-to-b from-transparent via-white/20 to-transparent"
  ></div>
  <div class="absolute bottom-3 left-3 flex items-center gap-1.5">
    {#each cover.modes as mode (mode)}
      <span
        class="h-2.5 w-2.5 border border-white/40 shadow-sm"
        class:rounded-full={mode === 'decision'}
        class:rounded-sm={mode === 'slides' || mode === 'video'}
        class:rotate-45={mode === 'quiz'}
        class:rounded-[3px]={mode === 'custom'}
        style={`background:hsl(${cover.accentHue} ${cover.accentSaturation}% 72%);`}
        data-cover-mode={mode}
      ></span>
    {/each}
  </div>
</div>
