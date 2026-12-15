<script lang="ts">
  // The shared segmented-control block for a presentation ASPECT (Reading or
  // Media). It is deliberately field-generic rather than another hand-written
  // copy of DecisionPresentationControls: Decision's three controls carry their
  // own vocabulary and their own component, while Reading and Media are the same
  // override-with-provenance shape at Scene level and at Scenario level, and the
  // four surfaces must not drift apart.
  import { Segmented } from '@/lib/ui';
  import type { PresentationAspectField } from '@/lib/presentation/presentationControlOptions';

  let {
    fields,
    surface,
    onchange,
    onreset,
  }: {
    fields: readonly PresentationAspectField[];
    /** `data-presentation-aspect` value, so tests and styles can address one block. */
    surface: string;
    onchange: (field: string, value: string) => void;
    onreset?: (field: string) => void;
  } = $props();
</script>

<div class="space-y-4" data-presentation-aspect={surface}>
  {#each fields as spec (spec.field)}
    <div
      data-presentation-field={spec.field}
      class:border-l-2={spec.overridden}
      class:border-accent={spec.overridden}
      class:pl-3={spec.overridden}
    >
      <div class="mb-1.5 flex min-h-5 items-start justify-between gap-3">
        <div>
          <span class="block text-sm font-medium text-fg">{spec.label}</span>
          {#if spec.inheritedNote && !spec.overridden}
            <span class="block text-[11px] text-fg-faint">{spec.inheritedNote}</span>
          {/if}
        </div>
        {#if spec.overridden && spec.resetCopy && onreset}
          <button
            type="button"
            class="inline-flex min-h-11 items-center text-left text-[11px] font-medium text-accent hover:text-accent-strong"
            onclick={() => onreset?.(spec.field)}>{spec.resetCopy}</button
          >
        {/if}
      </div>
      <!-- Four-option groups wrap instead of squeezing: 'Comfortable' and
           'X large' do not survive a quarter of a rail at enlarged text. -->
      <Segmented
        class="w-full"
        layout={spec.options.length > 3 ? 'fit' : 'row'}
        minItemRem={6}
        value={spec.value}
        disabled={spec.disabled}
        options={[...spec.options]}
        onchange={(value) => onchange(spec.field, value)}
      />
    </div>
  {/each}
</div>
