<script lang="ts">
  // Scenario details in Settings: the author-set Scenario version (meta.contentVersion) that run
  // reports and run exports show. Saved when the field is left or Enter is pressed, so typing a
  // space mid-word is never trimmed away.
  import { Input } from '@/lib/ui';
  import { currentScenario, updateMeta } from '@/stores/scenarioStore';
  import {
    CONTENT_VERSION_MAX_LENGTH,
    normalizeContentVersion,
  } from '@/lib/scenarioContentVersion';

  let { quiet = false }: { quiet?: boolean } = $props();

  const stored = $derived($currentScenario?.meta.contentVersion ?? '');

  function commit(event: Event & { currentTarget: HTMLInputElement }) {
    const next = normalizeContentVersion(event.currentTarget.value);
    event.currentTarget.value = next ?? '';
    if ((next ?? '') === stored) return;
    updateMeta({ contentVersion: next });
  }
</script>

<section aria-label="Scenario details" data-scenario-details-settings>
  {#if !quiet}<p class="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-fg-faint">
      Scenario details
    </p>{/if}
  <label class="block max-w-[20rem] text-sm font-medium text-fg" for="scenario-content-version"
    >Version</label
  >
  <Input
    id="scenario-content-version"
    value={stored}
    maxlength={CONTENT_VERSION_MAX_LENGTH}
    autocomplete="off"
    placeholder="1.2"
    aria-describedby="scenario-content-version-hint"
    class="mt-1.5 max-w-[20rem]"
    onchange={commit}
    onkeydown={(e: KeyboardEvent) => {
      if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
    }}
    data-scenario-content-version
  />
  <p id="scenario-content-version-hint" class="mt-1.5 text-xs leading-snug text-fg-faint">
    Optional, for example 1.2 or Spring 2027. Run reports and run data show it.
  </p>
</section>
