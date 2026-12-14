<script lang="ts">
  // Receiving end of an encrypted share link (dd-2026-07-12). Reads the
  // fragment (never sent to any server — the browser just handed it to us),
  // decrypts client-side (src/lib/shareLink.ts → src/lib/crypto.ts), and then
  // treats the result as UNTRUSTED INPUT identical to any imported file —
  // routes through the exact same `inspectImport` safety gate used by
  // ImportModal.svelte (security-passes discipline: no parallel trust path).
  // Fail-closed throughout: a bad link gets a clear reason and NOTHING is
  // saved, loaded, or partially applied.
  import { onMount } from 'svelte';
  import { Button, Badge } from '@/lib/ui';
  import { parseShareLink } from '@/lib/shareLink';
  import {
    inspectImport,
    saveScenario,
    deleteScenario,
    type ImportInspection,
  } from '@/lib/storage';
  import { createPlayerUrl } from '@/lib/playerLaunch';

  type Phase = 'loading' | 'pass' | 'fail' | 'saved';
  let phase = $state<Phase>('loading');
  let inspection = $state<ImportInspection | null>(null);
  let linkError = $state('');
  let savedTitle = $state('');
  let isLiveInvite = $state(false);
  let liveKey = $state('');

  onMount(async () => {
    const fragment = window.location.hash;
    if (!fragment || fragment === '#') {
      phase = 'fail';
      linkError = 'This page needs a share link with content after the "#". Nothing was given.';
      return;
    }

    // Strip the fragment from the visible/history-synced URL the instant
    // it's read into memory (docs/zero-knowledge-sharing.md's required
    // mitigation — history sync uploads a still-hashed URL, key included).
    // A mitigation, not a cure for the instant before this runs, but the
    // honest baseline every receive path should carry.
    history.replaceState(null, '', window.location.pathname + window.location.search);

    const parsed = await parseShareLink(fragment);
    if (!parsed.ok || !parsed.scenarioJson) {
      phase = 'fail';
      linkError = parsed.message ?? "This link couldn't be opened.";
      return;
    }

    // Compatibility only: new live invitations use `/live#<capability>` and
    // never arrive on this self-contained snapshot receiver.
    isLiveInvite = parsed.live === true;
    liveKey = parsed.key ?? '';

    // Untrusted from here on — identical gate to opening a file (ImportModal).
    const result = inspectImport(parsed.scenarioJson, 'received via an encrypted share link');
    inspection = result;
    phase = result.ok ? 'pass' : 'fail';
    if (!result.ok) linkError = '';
  });

  function saveAndGo(destination: 'player' | 'builder') {
    if (!inspection || !inspection.ok) return;
    // saveScenario() returns { scenario, persisted } — NOT the scenario
    // itself. (Pre-existing bug found while wiring live-session join: this
    // was reading `.meta`/`.id` straight off the result wrapper, which is
    // always undefined, throwing before ever navigating. "Save & play" and
    // "Save & open in builder" were broken for every share-link recipient.)
    const { scenario: saved, persisted } = saveScenario(inspection.scenario);
    if (!persisted) {
      // saveScenario may have written the Scenario body before the library index
      // failed. Remove that partial key so a failed legacy handoff cannot leave
      // an orphaned record that normal navigation cannot reach.
      deleteScenario(saved.id);
      phase = 'fail';
      linkError = 'This browser could not save the Scenario locally. Nothing was opened.';
      return;
    }
    savedTitle = saved.meta.title;
    phase = 'saved';
    if (destination === 'builder' && isLiveInvite && liveKey) {
      // This legacy live capability travels ONE more hop via the fragment of
      // the NEXT navigation — never sent to a server (same fragment-never-
      // leaves-the-browser property as the share link itself) — and the builder
      // strips it from the URL immediately on read, same discipline as here.
      window.location.href = `/builder?id=${saved.id}&live=1#roomKey=${liveKey}`;
      return;
    }
    window.location.href =
      destination === 'player'
        ? createPlayerUrl(saved.id, { kind: 'shared-import' })
        : `/builder?id=${saved.id}`;
  }
</script>

<div class="mx-auto flex min-h-[70vh] w-full max-w-2xl flex-col justify-center px-4 py-10">
  {#if phase === 'loading'}
    <div class="flex flex-col items-center gap-3 py-16 text-center">
      <svg class="h-6 w-6 animate-spin text-accent" fill="none" viewBox="0 0 24 24">
        <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"
        ></circle>
        <path
          class="opacity-75"
          fill="currentColor"
          d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
        />
      </svg>
      <p class="text-sm text-fg-muted">Decrypting the shared scenario…</p>
    </div>
  {:else if phase === 'fail'}
    <div class="rounded-2xl border border-border-strong bg-surface p-6 shadow-lg sm:p-8">
      <span
        class="grid h-12 w-12 place-items-center rounded-xl bg-warning/14 text-warning"
        aria-hidden="true"
      >
        <svg class="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="2">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M12 3l7 3v5c0 4.5-3 8.4-7 10-4-1.6-7-5.5-7-10V6z"
          /><path stroke-linecap="round" stroke-linejoin="round" d="M12 8.5v4M12 16h.01" />
        </svg>
      </span>
      <h1 class="mt-4 text-lg font-semibold text-fg">This link couldn't be opened</h1>
      <p class="mt-2 text-sm leading-relaxed text-fg-muted">
        {linkError ||
          (inspection && !inspection.ok ? inspection.verdictBody : 'Nothing was loaded or saved.')}
      </p>
      {#if inspection && !inspection.ok}
        <div
          class="mt-3 overflow-x-auto rounded-md border border-border bg-inset px-3 py-2 font-mono text-[11px] leading-relaxed text-fg-muted"
        >
          {inspection.detail}
        </div>
      {/if}
      <p class="mt-4 text-xs text-fg-faint">
        Nothing from this link was saved, loaded, or added to your library.
      </p>
      <Button variant="primary" class="mt-5" onclick={() => (window.location.href = '/')}
        >Back to home</Button
      >
    </div>
  {:else if phase === 'pass' && inspection?.ok}
    <div class="rounded-2xl border border-border-strong bg-surface p-6 shadow-lg sm:p-8">
      <div class="flex items-start gap-3">
        <span
          class="grid h-12 w-12 flex-none place-items-center rounded-xl text-success"
          style="background: rgb(var(--success) / 0.14);"
          aria-hidden="true"
        >
          <svg
            class="h-6 w-6"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            stroke-width="2.2"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M12 2 4 5v6c0 5 3.4 7.7 8 9 4.6-1.3 8-4 8-9V5l-8-3Z"
            /><path stroke-linecap="round" stroke-linejoin="round" d="m9 12 2 2 4-4" />
          </svg>
        </span>
        <div class="min-w-0 flex-1">
          <div class="text-[11px] font-bold uppercase tracking-wider text-success">
            Decrypted &amp; verified safe
          </div>
          <h1 class="mt-0.5 text-lg font-semibold leading-snug text-fg">
            “{inspection.summary.title}”
          </h1>
          <p class="mt-1 text-xs text-fg-muted">
            Decrypted and checked on your device. Nothing was uploaded anywhere.
          </p>
        </div>
        <Badge tone={isLiveInvite ? 'success' : 'warning'} class="flex-none">
          {isLiveInvite ? 'Live session invite' : 'Shared with you'}
        </Badge>
      </div>

      {#if isLiveInvite}
        <p class="mt-3 text-xs leading-relaxed text-fg-muted">
          This older `.live` snapshot also carries a compatible room capability. Saving it opens the
          builder and joins that session; new invitations use the shorter `/live` flow.
        </p>
      {/if}

      {#if inspection.summary.description}
        <p class="mt-4 text-sm leading-relaxed text-fg-muted">{inspection.summary.description}</p>
      {/if}

      <div class="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {#each [['Nodes', inspection.summary.nodes], ['Paths', inspection.summary.edges], ['Endings', inspection.summary.outcomes], ['Est. time', `~${inspection.summary.estimatedMinutes}m`]] as [label, value] (label)}
          <div class="rounded-lg border border-border bg-inset px-3 py-2.5 text-center">
            <div class="text-lg font-semibold tabular-nums text-fg">{value}</div>
            <div class="text-[11px] text-fg-faint">{label}</div>
          </div>
        {/each}
      </div>

      <div class="mt-6 flex flex-col gap-2 sm:flex-row">
        <Button
          variant="primary"
          class="min-h-[44px] w-full sm:w-auto"
          onclick={() => saveAndGo('player')}>Save &amp; play</Button
        >
        <Button
          variant="secondary"
          class="min-h-[44px] w-full sm:w-auto"
          onclick={() => saveAndGo('builder')}
          >{isLiveInvite ? 'Save & join live session' : 'Save & open in builder'}</Button
        >
      </div>
      <p class="mt-3 text-xs text-fg-faint">
        Saving adds it to My scenarios on this device, with a fresh copy. It won't overwrite
        anything you already have.
      </p>
    </div>
  {:else if phase === 'saved'}
    <div class="flex flex-col items-center py-16 text-center">
      <svg class="h-6 w-6 animate-spin text-accent" fill="none" viewBox="0 0 24 24">
        <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"
        ></circle>
        <path
          class="opacity-75"
          fill="currentColor"
          d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
        />
      </svg>
      <p class="mt-3 text-sm text-fg-muted">Saved “{savedTitle}”: opening…</p>
    </div>
  {/if}
</div>
