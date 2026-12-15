<script lang="ts">
  import { Select, Switch } from '@/lib/ui';
  import type { SettingsSection } from '@/lib/builderSettingsSections';
  import type { AuthoredPresentationMode } from '@/stores/lensNavStore';

  import {
    applyScenarioPresentationPreset,
    currentScenario,
    updateScenarioPresentation,
    updateSettings,
  } from '@/stores/scenarioStore';
  import { settings, updateSetting } from '@/stores/settingsStore';
  import type {
    DecisionPresentationDensity,
    DecisionPresentationPlacement,
    DecisionPresentationWidth,
  } from '@/types/scenario';
  import DecisionPresentationControls from './DecisionPresentationControls.svelte';
  import PresentationAspectControls from './PresentationAspectControls.svelte';
  import {
    applyPresentationOperationPatch,
    normalizePresentationByMode,
    resolveMediaPresentation,
    resolvePresentationForMode,
    resolveReadingPresentation,
    PRESENTATION_PRESETS,
    type PresentationPreset,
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

  let {
    section,
    targetMode,
  }: { section?: SettingsSection; targetMode?: AuthoredPresentationMode } = $props();

  const sourceCopy: Record<PresentationProvenance, string> = {
    product: 'product default',
    user: 'this browser’s default',
    'legacy-theme': 'Scenario theme',
    scenario: 'Scenario default',
    scene: 'Scene override',
    participant: 'participant comfort',
  };

  const userAuthored = $derived(
    normalizePresentationByMode($settings.presentationDefaults)?.decision
  );
  const userResolved = $derived(
    resolvePresentationForMode({
      mode: 'decision',
      userDefaults: $settings.presentationDefaults,
    })!
  );
  const userInherited = $derived(resolvePresentationForMode({ mode: 'decision' })!);

  const scenarioAuthored = $derived(
    normalizePresentationByMode($currentScenario?.settings?.presentation)?.decision
  );
  const scenarioResolved = $derived(
    resolvePresentationForMode({
      mode: 'decision',
      userDefaults: $settings.presentationDefaults,
      scenarioDefaults: $currentScenario?.settings?.presentation,
      legacyTheme: $currentScenario?.settings?.theme,
    })!
  );
  const scenarioInherited = $derived(
    resolvePresentationForMode({
      mode: 'decision',
      userDefaults: $settings.presentationDefaults,
      legacyTheme: $currentScenario?.settings?.theme,
    })!
  );

  const comfortDecision = $derived($settings.participantComfort.decision);
  const comfortWidth = $derived(comfortDecision?.width ?? scenarioResolved.width.value);
  const comfortDensity = $derived(comfortDecision?.density ?? scenarioResolved.density.value);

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

  function setUserField(
    field: 'width' | 'density' | 'placement',
    value:
      | DecisionPresentationWidth
      | DecisionPresentationDensity
      | DecisionPresentationPlacement
      | null
  ) {
    updateSetting(
      'presentationDefaults',
      applyPresentationOperationPatch($settings.presentationDefaults, {
        mode: 'decision',
        updates: { [field]: value },
      })
    );
  }

  function setScenarioField(
    field: 'width' | 'density' | 'placement',
    value:
      | DecisionPresentationWidth
      | DecisionPresentationDensity
      | DecisionPresentationPlacement
      | null
  ) {
    updateScenarioPresentation('decision', { [field]: value });
  }

  // Reading and Media are cross-Mode: they resolve without a Mode argument and
  // apply to every Scene, so they sit beside the Decision block rather than
  // inside it.
  const scenarioAuthoredByMode = $derived(
    normalizePresentationByMode($currentScenario?.settings?.presentation)
  );
  const scenarioCascade = $derived({
    userDefaults: $settings.presentationDefaults,
    scenarioDefaults: $currentScenario?.settings?.presentation,
  });
  const userCascade = $derived({ userDefaults: $settings.presentationDefaults });
  const scenarioReading = $derived(resolveReadingPresentation(scenarioCascade));
  const scenarioReadingInherited = $derived(resolveReadingPresentation(userCascade));
  const scenarioMedia = $derived(resolveMediaPresentation(scenarioCascade));
  const scenarioMediaInherited = $derived(resolveMediaPresentation(userCascade));

  function aspectFields(
    specs: readonly PresentationAspectFieldSpec[],
    current: Record<string, ResolvedPresentationField<string>>,
    fallback: Record<string, ResolvedPresentationField<string>>,
    authored: Record<string, unknown> | undefined
  ): PresentationAspectField[] {
    return specs.map((spec) => ({
      field: spec.field,
      label: spec.label,
      options: spec.options,
      value: current[spec.field].value,
      overridden: authored?.[spec.field] !== undefined,
      inheritedNote: inheritedNote(current[spec.field]),
      resetCopy: `Reset to ${sourceCopy[fallback[spec.field].source]}: ${presentationOptionLabel(
        specs,
        spec.field,
        fallback[spec.field].value
      )}`,
    }));
  }

  const scenarioReadingFields = $derived(
    aspectFields(
      READING_FIELD_SPECS,
      scenarioReading as unknown as Record<string, ResolvedPresentationField<string>>,
      scenarioReadingInherited as unknown as Record<string, ResolvedPresentationField<string>>,
      scenarioAuthoredByMode?.reading as unknown as Record<string, unknown> | undefined
    )
  );
  const scenarioMediaFields = $derived(
    aspectFields(
      MEDIA_FIELD_SPECS,
      scenarioMedia as unknown as Record<string, ResolvedPresentationField<string>>,
      scenarioMediaInherited as unknown as Record<string, ResolvedPresentationField<string>>,
      scenarioAuthoredByMode?.media as unknown as Record<string, unknown> | undefined
    )
  );

  function setScenarioReading(field: string, value: string | null) {
    updateScenarioPresentation('reading', { [field]: value });
  }
  function setScenarioMedia(field: string, value: string | null) {
    updateScenarioPresentation('media', { [field]: value });
  }

  // A preset is a WRITE ACTION, never a stored identifier: it stamps concrete
  // field values through the same patches the controls use, in one undo step.
  function applyPreset(preset: PresentationPreset) {
    applyScenarioPresentationPreset(preset);
  }

  // The Scenario-wide Back default. Absent means allowed, so every Scenario
  // authored before the setting existed behaves exactly as it did.
  const scenarioAllowsBack = $derived($currentScenario?.settings?.allowBackNavigation !== false);
  function setScenarioAllowBack(allowed: boolean) {
    updateSettings({ allowBackNavigation: allowed });
  }

  function setComfortEnabled(enabled: boolean) {
    updateSetting('participantComfort', { ...$settings.participantComfort, enabled });
  }

  function setComfortField(
    field: 'width' | 'density',
    value: DecisionPresentationWidth | DecisionPresentationDensity | null
  ) {
    const decision = { ...($settings.participantComfort.decision ?? {}) };
    if (value === null) delete decision[field];
    else (decision as Record<string, unknown>)[field] = value;
    updateSetting('participantComfort', {
      ...$settings.participantComfort,
      decision: Object.keys(decision).length ? decision : undefined,
    });
  }
</script>

{#if !section || section === 'player-defaults'}
  <section data-browser-presentation-defaults>
    {#if !section}
      <p class="mb-1 text-[11px] font-semibold uppercase tracking-wider text-fg-faint">
        Player defaults on this browser
      </p>
      <p class="mb-3 text-xs leading-snug text-fg-muted">
        Your authoring defaults on this browser. They stay out of Scenario files, exports, packages,
        play logs, and collaboration.
      </p>
    {/if}
    <DecisionPresentationControls
      quiet={!!section}
      width={{
        value: userResolved.width.value,
        overridden: userAuthored?.width !== undefined,
        inheritedNote: inheritedNote(userResolved.width),
        resetCopy: resetCopy(userInherited.width),
      }}
      density={{
        value: userResolved.density.value,
        overridden: userAuthored?.density !== undefined,
        inheritedNote: inheritedNote(userResolved.density),
        resetCopy: resetCopy(userInherited.density),
      }}
      placement={{
        value: userResolved.placement.value,
        overridden: userAuthored?.placement !== undefined,
        inheritedNote: inheritedNote(userResolved.placement),
        resetCopy: resetCopy(userInherited.placement),
      }}
      onwidth={(value) => setUserField('width', value)}
      ondensity={(value) => setUserField('density', value)}
      onplacement={(value) => setUserField('placement', value)}
      onreset={(field) => setUserField(field, null)}
    />
  </section>
{/if}

{#if !section || section === 'participant-comfort'}
  <section data-participant-comfort>
    <div class="flex items-start justify-between gap-3">
      <div>
        <p class="text-[11px] font-semibold uppercase tracking-wider text-fg-faint">
          Enable participant comfort overrides
        </p>
        <p class="mt-1 text-xs leading-snug text-fg-muted">
          Optional width and density overrides for Player use on this browser. Choice placement
          stays authored.
        </p>
      </div>
      <Switch
        class="mt-0.5"
        checked={$settings.participantComfort.enabled}
        aria-label="Enable participant comfort overrides"
        onchange={(event) => setComfortEnabled(event.currentTarget.checked)}
      />
    </div>
    <div class="mt-3">
      <DecisionPresentationControls
        quiet={!!section}
        width={{
          value: comfortWidth,
          overridden: comfortDecision?.width !== undefined,
          inheritedNote: 'Uses the resolved authored width until overridden',
          resetCopy: `Reset to authored width: ${valueLabel(scenarioResolved.width.value)}`,
          disabled: !$settings.participantComfort.enabled,
        }}
        density={{
          value: comfortDensity,
          overridden: comfortDecision?.density !== undefined,
          inheritedNote: 'Uses the resolved authored density until overridden',
          resetCopy: `Reset to authored density: ${valueLabel(scenarioResolved.density.value)}`,
          disabled: !$settings.participantComfort.enabled,
        }}
        onwidth={(value) => setComfortField('width', value)}
        ondensity={(value) => setComfortField('density', value)}
        onreset={(field) => {
          if (field !== 'placement') setComfortField(field, null);
        }}
      />
    </div>
  </section>
{/if}

{#if $currentScenario && (!section || section === 'scenario-presentation')}
  <section
    id="scenario-presentation-settings"
    data-scenario-presentation-defaults
    class="scroll-mt-6"
    tabindex="-1"
    aria-labelledby="scenario-presentation-heading"
  >
    <h2
      id="scenario-presentation-heading"
      class={section
        ? 'sr-only'
        : 'mb-1 text-[11px] font-semibold uppercase tracking-wider text-fg-faint'}
    >
      Scenario presentation
    </h2>
    <p class={section ? 'sr-only' : 'mb-3 text-xs leading-snug text-fg-muted'}>
      Defaults saved with this Scenario. Reading and Media apply to every Mode; Decision settings
      apply to Decision Scenes. Scenes can override individual controls in the Style lens.
    </p>

    {#if section}
      <div
        class="mb-5 flex flex-wrap items-center justify-between gap-2 border-y border-border py-3"
        data-presentation-presets
      >
        <label for="scenario-presentation-preset">
          <span class="block text-sm font-medium text-fg">Apply a preset</span>
          <span class="text-xs text-fg-muted"
            >Writes the settings below once, as one undoable change.</span
          >
        </label>
        <Select
          id="scenario-presentation-preset"
          value=""
          onchange={(event) => {
            const select = event.currentTarget;
            const preset = PRESENTATION_PRESETS.find((option) => option.id === select.value);
            if (preset) applyPreset(preset);
            select.value = '';
          }}
        >
          <option value="" disabled>Choose preset</option>
          {#each PRESENTATION_PRESETS as preset (preset.id)}
            <option value={preset.id}>{preset.label}</option>
          {/each}
        </Select>
      </div>
    {:else}
      <div class="mb-3" data-presentation-presets>
        <p class="mb-1.5 text-xs font-medium text-fg">Start from a preset</p>
        <div class="flex flex-wrap gap-2">
          {#each PRESENTATION_PRESETS as preset (preset.id)}
            <button
              type="button"
              data-presentation-preset={preset.id}
              onclick={() => applyPreset(preset)}
              title={preset.blurb}
              class="min-h-11 rounded-md border border-border bg-surface px-3 text-xs font-medium text-fg transition-colors hover:border-accent hover:text-accent-strong"
              >{preset.label}</button
            >
          {/each}
        </div>
        <p class="mt-1.5 text-[11px] leading-snug text-fg-faint">
          A preset writes the settings below once, as a single undoable change. Nothing stays linked
          to it afterwards, so every control remains yours to adjust.
        </p>
      </div>
    {/if}

    <div class="space-y-3">
      <div
        id="scenario-presentation-decision"
        class={section ? 'py-3' : 'scroll-mt-6 rounded-lg border border-border px-3 py-3'}
        tabindex="-1"
        aria-labelledby="scenario-presentation-decision-heading"
      >
        <h3 id="scenario-presentation-decision-heading" class="mb-3 text-sm font-semibold text-fg">
          Decision defaults
        </h3>
        <DecisionPresentationControls
          quiet={!!section}
          width={{
            value: scenarioResolved.width.value,
            overridden: scenarioAuthored?.width !== undefined,
            inheritedNote: inheritedNote(scenarioResolved.width),
            resetCopy: resetCopy(scenarioInherited.width),
          }}
          density={{
            value: scenarioResolved.density.value,
            overridden: scenarioAuthored?.density !== undefined,
            inheritedNote: inheritedNote(scenarioResolved.density),
            resetCopy: resetCopy(scenarioInherited.density),
          }}
          placement={{
            value: scenarioResolved.placement.value,
            overridden: scenarioAuthored?.placement !== undefined,
            inheritedNote: inheritedNote(scenarioResolved.placement),
            resetCopy: resetCopy(scenarioInherited.placement),
          }}
          onwidth={(value) => setScenarioField('width', value)}
          ondensity={(value) => setScenarioField('density', value)}
          onplacement={(value) => setScenarioField('placement', value)}
          onreset={(field) => setScenarioField(field, null)}
        />
      </div>
      <details
        id="scenario-presentation-reading"
        class="scroll-mt-6 border-t border-border pb-3"
        open={!section || targetMode === 'slides'}
        tabindex="-1"
        aria-labelledby="scenario-presentation-reading-heading"
      >
        <summary
          id="scenario-presentation-reading-heading"
          class="min-h-11 cursor-pointer content-center text-sm font-semibold text-fg"
        >
          Reading defaults
        </summary>
        <p class="mb-3 text-xs leading-snug text-fg-muted">
          How prose reads in every Mode. On a Decision Scene the Decision width above still decides
          how wide the Scene runs.
        </p>
        <PresentationAspectControls
          surface="reading"
          fields={scenarioReadingFields}
          onchange={setScenarioReading}
          onreset={(field) => setScenarioReading(field, null)}
        />
      </details>

      <details
        id="scenario-presentation-media"
        class="scroll-mt-6 border-t border-border pb-3"
        open={!section || targetMode === 'image' || targetMode === 'video'}
        tabindex="-1"
        aria-labelledby="scenario-presentation-media-heading"
      >
        <summary
          id="scenario-presentation-media-heading"
          class="min-h-11 cursor-pointer content-center text-sm font-semibold text-fg"
        >
          Media defaults
        </summary>
        <p class="mb-3 text-xs leading-snug text-fg-muted">
          How a video or image stage is framed and how tall it may grow. The whole frame is kept
          unless you ask for a crop, and height is measured against the space a Scene actually has.
        </p>
        <PresentationAspectControls
          surface="media"
          fields={scenarioMediaFields}
          onchange={setScenarioMedia}
          onreset={(field) => setScenarioMedia(field, null)}
        />
      </details>

      <div
        id="scenario-navigation-back"
        class="scroll-mt-6 rounded-lg border border-border px-3 py-3"
        data-scenario-back-default
        tabindex="-1"
      >
        <label class="flex cursor-pointer items-start justify-between gap-3">
          <span class="min-w-0">
            <span class="block text-sm font-semibold text-fg">Allow going back</span>
            <span class="block text-xs leading-snug text-fg-muted"
              >The default for every Scene. A Scene can still deny it on its own in the Style lens,
              and a Scene that is holding a watch gate refuses forward paths regardless.</span
            >
          </span>
          <Switch
            class="mt-0.5"
            checked={scenarioAllowsBack}
            aria-label="Allow going back"
            onchange={(event) => setScenarioAllowBack(event.currentTarget.checked)}
          />
        </label>
      </div>

      <p class="text-xs leading-relaxed text-fg-faint" data-unsupported-mode-presentation>
        Slides, Quiz, Video, Image, and Custom have no Mode-specific vocabulary beyond Reading and
        Media. Anything they own will appear here when it is defined.
      </p>
    </div>
  </section>
{/if}
