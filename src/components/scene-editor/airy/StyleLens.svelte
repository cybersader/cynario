<script lang="ts">
  import { currentScenario, updateScenePresentation, updateNodeData } from '@/stores/scenarioStore';
  import { settings } from '@/stores/settingsStore';
  import type {
    BackPolicy,
    DecisionPresentationDensity,
    DecisionPresentationPlacement,
    DecisionPresentationWidth,
  } from '@/types/scenario';
  import DecisionPresentationControls from '@/components/DecisionPresentationControls.svelte';
  import PresentationAspectControls from '@/components/PresentationAspectControls.svelte';
  import {
    normalizePresentationByMode,
    resolveMediaPresentation,
    resolvePresentationForMode,
    resolveReadingPresentation,
    type PresentationProvenance,
    type ResolvedPresentationField,
  } from '@/lib/presentation/presentationSettings';
  import {
    MEDIA_FIELD_SPECS,
    READING_FIELD_SPECS,
    presentationOptionLabel,
    type PresentationAspectField,
    type PresentationAspectFieldSpec,
  } from '@/lib/presentation/presentationControlOptions';
  import { coerceBackPolicy, resolveBackAllowed } from '@/lib/video/watchCoverage';
  import { openScenarioDefaults } from '@/stores/lensNavStore';
  import { inferSceneMode } from './modes';

  let { nodeId }: { nodeId: string } = $props();

  const node = $derived($currentScenario?.nodes.find((candidate) => candidate.id === nodeId));
  const mode = $derived(node ? (node.data.sceneMode ?? inferSceneMode(node)) : 'custom');
  const authored = $derived(normalizePresentationByMode(node?.data.presentation));
  const resolved = $derived(
    resolvePresentationForMode({
      mode,
      userDefaults: $settings.presentationDefaults,
      scenarioDefaults: $currentScenario?.settings?.presentation,
      sceneOverrides: node?.data.presentation,
      legacyTheme: $currentScenario?.settings?.theme,
    })
  );
  const inherited = $derived(
    resolvePresentationForMode({
      mode,
      userDefaults: $settings.presentationDefaults,
      scenarioDefaults: $currentScenario?.settings?.presentation,
      legacyTheme: $currentScenario?.settings?.theme,
    })
  );

  // Reading and Media are CROSS-Mode: every Mode has prose, and any Mode can
  // carry media, so these resolve without a Mode argument and never go null the
  // way the Decision vocabulary does.
  const cascade = $derived({
    userDefaults: $settings.presentationDefaults,
    scenarioDefaults: $currentScenario?.settings?.presentation,
    sceneOverrides: node?.data.presentation,
  });
  const inheritedCascade = $derived({
    userDefaults: $settings.presentationDefaults,
    scenarioDefaults: $currentScenario?.settings?.presentation,
  });
  const reading = $derived(resolveReadingPresentation(cascade));
  const readingInherited = $derived(resolveReadingPresentation(inheritedCascade));
  const media = $derived(resolveMediaPresentation(cascade));
  const mediaInherited = $derived(resolveMediaPresentation(inheritedCascade));

  const sourceCopy: Record<PresentationProvenance, string> = {
    product: 'product default',
    user: 'this browser’s default',
    'legacy-theme': 'Scenario theme',
    scenario: 'Scenario default',
    scene: 'this Scene',
    participant: 'participant comfort',
  };

  function valueLabel(value: string): string {
    return value
      .split('-')
      .map((part) => part[0]?.toUpperCase() + part.slice(1))
      .join(' ');
  }

  function inheritedNote<T>(field: ResolvedPresentationField<T>): string {
    return `Inherited from ${sourceCopy[field.source]}`;
  }

  function resetCopy<T extends string>(field: ResolvedPresentationField<T>): string {
    return `Reset to ${sourceCopy[field.source]}: ${valueLabel(field.value)}`;
  }

  function aspectFields(
    specs: readonly PresentationAspectFieldSpec[],
    current: Record<string, ResolvedPresentationField<string>>,
    fallback: Record<string, ResolvedPresentationField<string>>,
    sceneAuthored: Record<string, unknown> | undefined
  ): PresentationAspectField[] {
    return specs.map((spec) => ({
      field: spec.field,
      label: spec.label,
      options: spec.options,
      value: current[spec.field].value,
      overridden: sceneAuthored?.[spec.field] !== undefined,
      inheritedNote: inheritedNote(current[spec.field]),
      resetCopy: `Reset to ${sourceCopy[fallback[spec.field].source]}: ${presentationOptionLabel(
        specs,
        spec.field,
        fallback[spec.field].value
      )}`,
    }));
  }

  const readingFields = $derived(
    aspectFields(
      READING_FIELD_SPECS,
      reading as unknown as Record<string, ResolvedPresentationField<string>>,
      readingInherited as unknown as Record<string, ResolvedPresentationField<string>>,
      authored?.reading as unknown as Record<string, unknown> | undefined
    )
  );
  const mediaFields = $derived(
    aspectFields(
      MEDIA_FIELD_SPECS,
      media as unknown as Record<string, ResolvedPresentationField<string>>,
      mediaInherited as unknown as Record<string, ResolvedPresentationField<string>>,
      authored?.media as unknown as Record<string, unknown> | undefined
    )
  );

  // BACK is navigation policy, not styling, but it is a per-Scene override of a
  // Scenario default and belongs beside the other per-Scene overrides. It is
  // always written explicitly — 'inherit' rather than an absent field — because
  // an undefined does not survive JSON operation serialization, and 'inherit'
  // already falls through to the Scenario setting.
  const backPolicy = $derived(coerceBackPolicy(node?.data.backPolicy) ?? 'inherit');
  const scenarioAllowsBack = $derived($currentScenario?.settings?.allowBackNavigation !== false);
  const backEffective = $derived(resolveBackAllowed(backPolicy, scenarioAllowsBack));

  function setWidth(value: DecisionPresentationWidth) {
    updateScenePresentation(nodeId, 'decision', { width: value });
  }
  function setDensity(value: DecisionPresentationDensity) {
    updateScenePresentation(nodeId, 'decision', { density: value });
  }
  function setPlacement(value: DecisionPresentationPlacement) {
    updateScenePresentation(nodeId, 'decision', { placement: value });
  }
  function reset(field: 'width' | 'density' | 'placement') {
    updateScenePresentation(nodeId, 'decision', { [field]: null });
  }
  function setReading(field: string, value: string) {
    updateScenePresentation(nodeId, 'reading', { [field]: value });
  }
  function resetReading(field: string) {
    updateScenePresentation(nodeId, 'reading', { [field]: null });
  }
  function setMedia(field: string, value: string) {
    updateScenePresentation(nodeId, 'media', { [field]: value });
  }
  function resetMedia(field: string) {
    updateScenePresentation(nodeId, 'media', { [field]: null });
  }
  function setBackPolicy(value: string) {
    updateNodeData(nodeId, { backPolicy: value as BackPolicy });
  }
</script>

{#if !node}
  <p class="text-sm text-fg-faint">This Scene is unavailable.</p>
{:else}
  <section class="space-y-5" data-style-lens>
    {#if mode === 'decision' && resolved && inherited}
      <section class="space-y-4" data-style-lens-decision>
        <div>
          <p class="text-sm font-medium text-fg">Decision presentation</p>
          <p class="mt-1 text-xs leading-relaxed text-fg-faint">
            Override only this Scene. A reset returns that control to the next source in the
            cascade. Choices placed inside the prose remain inline regardless of the
            choice-placement setting.
          </p>
        </div>

        <DecisionPresentationControls
          width={{
            value: resolved.width.value,
            overridden: authored?.decision?.width !== undefined,
            inheritedNote: inheritedNote(resolved.width),
            resetCopy: resetCopy(inherited.width),
          }}
          density={{
            value: resolved.density.value,
            overridden: authored?.decision?.density !== undefined,
            inheritedNote: inheritedNote(resolved.density),
            resetCopy: resetCopy(inherited.density),
          }}
          placement={{
            value: resolved.placement.value,
            overridden: authored?.decision?.placement !== undefined,
            inheritedNote: inheritedNote(resolved.placement),
            resetCopy: resetCopy(inherited.placement),
          }}
          onwidth={setWidth}
          ondensity={setDensity}
          onplacement={setPlacement}
          onreset={reset}
        />
      </section>
    {/if}

    <section class="space-y-4" data-style-lens-reading>
      <div>
        <p class="text-sm font-medium text-fg">Reading</p>
        <p class="mt-1 text-xs leading-relaxed text-fg-faint">
          How this Scene's prose reads, in every Mode.{#if mode === 'decision'}
            Decision width above still decides how wide the Scene itself runs.{/if}
        </p>
      </div>
      <PresentationAspectControls
        surface="reading"
        fields={readingFields}
        onchange={setReading}
        onreset={resetReading}
      />
    </section>

    <section class="space-y-4" data-style-lens-media>
      <div>
        <p class="text-sm font-medium text-fg">Media</p>
        <p class="mt-1 text-xs leading-relaxed text-fg-faint">
          How a video or image stage is framed and how tall it may grow. The whole frame is kept
          unless you ask for a crop, and height is measured against the space the Scene actually
          has.
        </p>
      </div>
      <PresentationAspectControls
        surface="media"
        fields={mediaFields}
        onchange={setMedia}
        onreset={resetMedia}
      />
    </section>

    <section class="space-y-2" data-style-lens-back>
      <div>
        <p class="text-sm font-medium text-fg">Going back</p>
        <p class="mt-1 text-xs leading-relaxed text-fg-faint">
          Whether someone may leave this Scene backwards. Inherit follows the Scenario setting,
          which is currently <span class="font-medium text-fg-muted"
            >{scenarioAllowsBack ? 'allowed' : 'denied'}</span
          >.
        </p>
      </div>
      <PresentationAspectControls
        surface="back"
        fields={[
          {
            field: 'backPolicy',
            label: 'Back from this Scene',
            value: backPolicy,
            options: [
              { value: 'inherit', label: 'Inherit' },
              { value: 'allow', label: 'Allow' },
              { value: 'deny', label: 'Deny' },
            ],
            overridden: backPolicy !== 'inherit',
            inheritedNote: `Inherited from Scenario default: ${
              scenarioAllowsBack ? 'allowed' : 'denied'
            }`,
          },
        ]}
        onchange={(_field, value) => setBackPolicy(value)}
      />
      <p class="text-[11px] text-fg-faint" data-back-effective>
        Right now someone {backEffective ? 'can' : 'cannot'} go back from this Scene.
      </p>
    </section>

    <div class="border-t border-border pt-3">
      <button
        type="button"
        class="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-2 text-left text-sm font-medium text-fg-muted transition-colors hover:bg-fg/[0.04] hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
        onclick={() => openScenarioDefaults(mode, nodeId)}
      >
        <span>Open Scenario defaults</span>
        <svg
          class="h-4 w-4 flex-none"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          aria-hidden="true"
        >
          <path stroke-linecap="round" stroke-linejoin="round" d="m9 18 6-6-6-6" />
        </svg>
      </button>
      <p class="mt-1 px-2 text-xs leading-relaxed text-fg-faint">
        Review the defaults this Scene inherits. The controls remain in Scenario Settings.
      </p>
    </div>
  </section>
{/if}
