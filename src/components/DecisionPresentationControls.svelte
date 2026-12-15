<script lang="ts">
  import { Segmented } from '@/lib/ui';
  import SettingsIcon from './SettingsIcon.svelte';
  import type {
    DecisionPresentationDensity,
    DecisionPresentationPlacement,
    DecisionPresentationWidth,
  } from '@/types/scenario';

  export interface PresentationControlState<T extends string> {
    value: T;
    overridden?: boolean;
    inheritedNote?: string;
    resetCopy?: string;
    disabled?: boolean;
  }

  let {
    width,
    quiet = false,
    density,
    placement = null,
    onwidth,
    ondensity,
    onplacement,
    onreset,
  }: {
    quiet?: boolean;
    width: PresentationControlState<DecisionPresentationWidth>;
    density: PresentationControlState<DecisionPresentationDensity>;
    placement?: PresentationControlState<DecisionPresentationPlacement> | null;
    onwidth: (value: DecisionPresentationWidth) => void;
    ondensity: (value: DecisionPresentationDensity) => void;
    onplacement?: (value: DecisionPresentationPlacement) => void;
    onreset?: (field: 'width' | 'density' | 'placement') => void;
  } = $props();
</script>

<div class="space-y-4" data-decision-presentation-controls>
  <div
    class:border-l-2={width.overridden}
    class:border-accent={width.overridden}
    class:pl-3={width.overridden}
  >
    <div class="mb-1.5 flex min-h-5 items-start justify-between gap-3">
      <div>
        <span class="block text-sm font-medium text-fg">Width</span>
        {#if width.inheritedNote && !width.overridden}
          <span class="block text-[11px] text-fg-faint">{width.inheritedNote}</span>
        {/if}
      </div>
      {#if width.overridden && width.resetCopy && onreset}
        <button
          type="button"
          class="inline-flex min-h-11 items-center text-left text-[11px] font-medium text-accent hover:text-accent-strong"
          aria-label={width.resetCopy}
          title={width.resetCopy}
          class:w-11={quiet}
          class:justify-center={quiet}
          onclick={() => onreset?.('width')}
          >{#if quiet}<SettingsIcon name="reset" />{:else}{width.resetCopy}{/if}</button
        >
      {/if}
    </div>
    <Segmented
      class={quiet ? 'w-fit max-w-full' : 'w-full'}
      value={width.value}
      disabled={width.disabled}
      options={[
        { value: 'narrow', label: 'Narrow' },
        { value: 'comfortable', label: 'Comfortable' },
        { value: 'wide', label: 'Wide' },
      ]}
      onchange={(value) => onwidth(value as DecisionPresentationWidth)}
    />
  </div>

  <div
    class:border-l-2={density.overridden}
    class:border-accent={density.overridden}
    class:pl-3={density.overridden}
  >
    <div class="mb-1.5 flex min-h-5 items-start justify-between gap-3">
      <div>
        <span class="block text-sm font-medium text-fg">Density</span>
        {#if density.inheritedNote && !density.overridden}
          <span class="block text-[11px] text-fg-faint">{density.inheritedNote}</span>
        {/if}
      </div>
      {#if density.overridden && density.resetCopy && onreset}
        <button
          type="button"
          class="inline-flex min-h-11 items-center text-left text-[11px] font-medium text-accent hover:text-accent-strong"
          aria-label={density.resetCopy}
          title={density.resetCopy}
          class:w-11={quiet}
          class:justify-center={quiet}
          onclick={() => onreset?.('density')}
          >{#if quiet}<SettingsIcon name="reset" />{:else}{density.resetCopy}{/if}</button
        >
      {/if}
    </div>
    <Segmented
      class={quiet ? 'w-fit max-w-full' : 'w-full'}
      value={density.value}
      disabled={density.disabled}
      options={[
        { value: 'compact', label: 'Compact' },
        { value: 'relaxed', label: 'Relaxed' },
      ]}
      onchange={(value) => ondensity(value as DecisionPresentationDensity)}
    />
  </div>

  {#if placement}
    <div
      class:border-l-2={placement.overridden}
      class:border-accent={placement.overridden}
      class:pl-3={placement.overridden}
    >
      <div class="mb-1.5 flex min-h-5 items-start justify-between gap-3">
        <div>
          <span class="block text-sm font-medium text-fg">Choice placement</span>
          {#if placement.inheritedNote && !placement.overridden}
            <span class="block text-[11px] text-fg-faint">{placement.inheritedNote}</span>
          {/if}
        </div>
        {#if placement.overridden && placement.resetCopy && onreset}
          <button
            type="button"
            class="inline-flex min-h-11 items-center text-left text-[11px] font-medium text-accent hover:text-accent-strong"
            aria-label={placement.resetCopy}
            title={placement.resetCopy}
            class:w-11={quiet}
            class:justify-center={quiet}
            onclick={() => onreset?.('placement')}
            >{#if quiet}<SettingsIcon name="reset" />{:else}{placement.resetCopy}{/if}</button
          >
        {/if}
      </div>
      <Segmented
        class={quiet ? 'w-fit max-w-full' : 'w-full'}
        value={placement.value}
        disabled={placement.disabled}
        options={[
          { value: 'docked', label: 'Docked' },
          { value: 'after-content', label: 'After content' },
        ]}
        onchange={(value) => onplacement?.(value as DecisionPresentationPlacement)}
      />
    </div>
  {/if}
</div>
