<script lang="ts">
  import type { ScenarioNode } from '@/types/scenario';
  import { settings, updateSetting } from '@/stores/settingsStore';
  import {
    applyParticipantComfortPatch,
    normalizeParticipantComfort,
    resolveSlidesDisplayLayout,
    resolveDecisionChoiceLayout,
    type DecisionChoiceLayout,
    type SlidesDisplayLayout,
  } from '@/lib/presentation/presentationSettings';
  import RuntimeDisplayControl from './RuntimeDisplayControl.svelte';
  import PlayerViewControl from './PlayerViewControl.svelte';

  let {
    activeMode,
    align = 'right',
    allowRoom = false,
    touchFrame = false,
    scenarioId = null,
    sceneId = null,
    slideChoices = false,
  }: {
    slideChoices?: boolean;
    scenarioId?: string | null;
    sceneId?: string | null;
    allowRoom?: boolean;
    touchFrame?: boolean;
    activeMode: NonNullable<ScenarioNode['data']['sceneMode']> | null;
    align?: 'left' | 'right';
  } = $props();

  const comfort = $derived(normalizeParticipantComfort($settings.participantComfort));
  const decisionAvailable = $derived(activeMode === 'decision');

  function updateWidth(width: Parameters<typeof applyParticipantComfortPatch>[1]['width']): void {
    updateSetting(
      'participantComfort',
      applyParticipantComfortPatch($settings.participantComfort, { width })
    );
  }

  function updateChoiceLayout(choiceLayout: DecisionChoiceLayout): void {
    updateSetting(
      'participantComfort',
      applyParticipantComfortPatch($settings.participantComfort, { choiceLayout })
    );
  }

  function updateSlidesLayout(slidesLayout: SlidesDisplayLayout): void {
    updateSetting(
      'participantComfort',
      applyParticipantComfortPatch($settings.participantComfort, { slidesLayout })
    );
  }

  function updateDensity(
    density: Parameters<typeof applyParticipantComfortPatch>[1]['density']
  ): void {
    updateSetting(
      'participantComfort',
      applyParticipantComfortPatch($settings.participantComfort, { density })
    );
  }
</script>

{#if allowRoom}
  <PlayerViewControl {touchFrame} {activeMode} {align} {scenarioId} {sceneId} {slideChoices} />
{:else}
  <RuntimeDisplayControl
    width={comfort.enabled ? (comfort.decision?.width ?? null) : null}
    density={comfort.enabled ? (comfort.decision?.density ?? null) : null}
    onWidthChange={updateWidth}
    onDensityChange={updateDensity}
    choiceLayout={resolveDecisionChoiceLayout($settings.participantComfort)}
    onChoiceLayoutChange={decisionAvailable ? updateChoiceLayout : undefined}
    slidesLayout={resolveSlidesDisplayLayout($settings.participantComfort)}
    onSlidesLayoutChange={activeMode === 'slides' ? updateSlidesLayout : undefined}
    baselineLabel="Authored"
    effectCopy="Only this browser. Your Display choices do not change the Scenario or the presenter’s view."
    disabled={!decisionAvailable}
    disabledCopy="Width and spacing currently apply to Decision Scenes. Your saved Display choices remain available when you return to one."
    {align}
  />
{/if}
