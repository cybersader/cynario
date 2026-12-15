<script lang="ts">
  import { tick } from 'svelte';
  import {
    OFFICIAL_SOURCE,
    EXAMPLES_SOURCE,
    TRUST_META,
    isProtectedSource,
    isTrusted,
    resolveEntryContentUrl,
    setSourceLocalAlias,
    setSourcePublicKey,
    setSourceTrust,
    removeSource,
    shortHash,
    type MarketplaceSource,
    type ManagedUserUrlMergeDiagnostic,
  } from '@/lib/marketplace';
  import { deriveSourceProvenance, sourceIntegrityLine } from '@/lib/marketplaceProvenance';
  import type { SourceLifecycleObservation } from '@/lib/sourceLifecycleObservation';
  import {
    sourceLifecyclePresentation,
    openSourceReplacement,
  } from '@/lib/sourceLifecyclePresentation';
  import { confirmAction } from '@/lib/confirmation';
  import { sourceOrigin, disclosedAddress, rowName } from './sourceQualifier';
  import { ICON, TIER_ICON } from './icons';

  let {
    source: s,
    count,
    missing = 0,
    error,
    observation,
    merge,
    refresh,
    afterRemove,
    removalLabel,
    ambiguousId = false,
    checkRow,
  }: {
    source: MarketplaceSource;
    count?: number;
    missing?: number;
    error?: string;
    observation?: SourceLifecycleObservation;
    merge?: ManagedUserUrlMergeDiagnostic;
    refresh: () => Promise<void>;
    afterRemove: () => void;
    removalLabel?: string;
    ambiguousId?: boolean;
    checkRow: (change?: () => void) => Promise<void>;
  } = $props();
  const localId = $props.id();
  const domId = $derived(
    !isProtectedSource(s) && /^[a-zA-Z0-9_-]{1,128}$/.test(s.id) ? s.id : localId
  );
  const name = $derived(rowName(s));
  const attributeName = $derived(
    (s.url && name.includes(s.url)) || (isProtectedSource(s) && name.includes(s.id))
      ? 'this source'
      : name
  );
  let full = $state(false),
    operationError = $state(''),
    keyBusy = $state(false);
  let verification: HTMLElement, disclosure: HTMLElement;
  const personal = $derived(
    !ambiguousId &&
      !s.builtin &&
      !s.pinned &&
      s.id !== OFFICIAL_SOURCE.id &&
      s.id !== EXAMPLES_SOURCE.id &&
      !s.id.startsWith('deploy-')
  );
  const protectedSource = $derived(isProtectedSource(s));
  const file = $derived(!s.url && !!s.bundledEntries);
  const downloadable = $derived(
    file && s.bundledEntries!.some((e) => !e.content && !!resolveEntryContentUrl(e))
  );
  const keys = $derived(personal && (!!s.publicKey || !!s.url || downloadable));
  const blockedInline = $derived(
    file && !!s.publicKey && s.bundledEntries!.some((e) => !!e.content)
  );
  const origin = $derived(sourceOrigin(s.url));
  const host = $derived(origin ? new URL(origin).host : undefined);
  const keyState = $derived(s.publicKey ? 'publisher key pinned' : 'no publisher key');
  const status = $derived(
    s.builtin
      ? 'Trusted by default'
      : `${s.pinned ? 'Managed by your org' : s.id === OFFICIAL_SOURCE.id ? 'Trusted by default' : protectedSource ? 'Registered' : isTrusted(s) ? 'Trusted by you' : 'Not trusted'}, ${keyState}`
  );
  const lifecycle = $derived(
    observation ? sourceLifecyclePresentation(observation, { mentionSavedCopies: false }) : null
  );
  const countLabel = $derived(
    count === undefined ? '' : `${count} scenario${count === 1 ? '' : 's'}`
  );
  function openPrivateSource() {
    if (!s.url) return;
    // Open without making the fragment the original typed URL of a new document.
    // Push a same-document entry (so Back still leads to Sources), then let the
    // Campaign head checkpoint and scrub it on reload, just like a participant link.
    history.pushState(null, '', `/campaign#${new URLSearchParams({ source: s.url })}`);
    location.reload();
  }
  let editing = $state(false),
    alias = $state(''),
    aliasError = $state(''),
    pinning = $state(false),
    key = $state(''),
    keyError = $state(''),
    menu = $state(false);
  let rename: HTMLButtonElement,
    field: HTMLInputElement,
    more: HTMLButtonElement,
    item: HTMLButtonElement,
    actions: HTMLElement;
  async function edit() {
    editing = true;
    alias = s.localAlias ?? name;
    aliasError = '';
    await tick();
    field?.focus();
    field?.select();
  }
  async function finish() {
    editing = false;
    await tick();
    rename?.focus();
  }
  async function save(value: string) {
    aliasError = '';
    if (
      !setSourceLocalAlias(s.id, value, (reason) => {
        aliasError = `Not renamed: ${reason}`;
      })
    ) {
      aliasError ||= 'Use a plain-text name up to 200 characters.';
      return;
    }
    await refresh();
    await finish();
  }
  async function pin(value: string | null) {
    if (keyBusy) return;
    if (value !== null && !/^[a-f0-9]{64}$/i.test(value.trim())) {
      keyError = 'Must be a 64-character hex Ed25519 public key.';
      return;
    }
    keyError = '';
    operationError = '';
    // An inline-only file loses its verification controls when its last pin is removed.
    const focusTarget = value === null && !s.url && !downloadable ? disclosure : verification;
    focusTarget?.focus();
    keyBusy = true;
    try {
      await checkRow(() => {
        if (
          !setSourcePublicKey(s.id, value, (r) => {
            operationError = `Key not changed: ${r}`;
          })
        ) {
          operationError ||= 'Key not changed.';
          return;
        }
        key = '';
        pinning = false;
      });
    } finally {
      keyBusy = false;
      // Leave focus wherever the user moved during the check.
    }
  }
  async function openMenu() {
    menu = !menu;
    if (menu) {
      await tick();
      item?.focus();
    }
  }
  async function closeMenu() {
    menu = false;
    await tick();
    more?.focus();
  }
  async function drop() {
    menu = false;
    if (
      !(await confirmAction(
        {
          title: `Remove ${removalLabel ?? name}?`,
          message: `${file ? 'This file’s listings will disappear from the Marketplace.' : protectedSource ? 'This protected source will leave your registered sources.' : 'This source and its listings will leave your Marketplace.'} Your saved scenario copies stay on this device.`,
          danger: true,
          explicitActivation: true,
          confirmLabel: 'Remove source',
        },
        more
      ))
    )
      return;
    if (
      !removeSource(s.id, (r) => {
        operationError = `Not removed: ${r}`;
      })
    )
      return;
    await refresh();
    afterRemove();
  }
  function outside(e: PointerEvent) {
    if (menu && !actions?.contains(e.target as Node)) menu = false;
  }
  function keyboard(e: KeyboardEvent) {
    if (menu && e.key === 'Escape') {
      e.preventDefault();
      void closeMenu();
    } else if (
      editing &&
      e.key === 'Escape' &&
      field?.closest('form')?.contains(e.target as Node)
    ) {
      e.preventDefault();
      void finish();
    }
  }
</script>

<svelte:window onpointerdown={outside} onkeydown={keyboard} />
{#snippet icon(k: keyof typeof ICON)}<svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round">{@html ICON[k]}</svg
  >{/snippet}
<article class="row" data-source-row={domId}>
  <div class="heading">
    <h3>{name}</h3>
    {#if personal}<button
        class="icon-btn"
        bind:this={rename}
        aria-label={`Rename ${attributeName} on this device`}
        data-source-name-control="toggle"
        data-source-alias={domId}
        onclick={edit}>{@render icon('pencil')}</button
      >{/if}
  </div>
  {#if editing}<form
      class="editor"
      onsubmit={(e) => {
        e.preventDefault();
        void save(alias);
      }}
    >
      <label for={`${localId}-name`}>Name on this device</label><input
        id={`${localId}-name`}
        bind:this={field}
        bind:value={alias}
        maxlength="200"
      />
      <div class="buttons">
        <button class="secondary" data-source-name-control="save">Save</button><button
          type="button"
          data-source-name-control="cancel"
          onclick={finish}>Cancel</button
        >{#if s.localAlias}<button
            type="button"
            data-source-name-control="clear"
            onclick={() => save('')}>Use original name</button
          >{/if}
      </div>
      {#if aliasError}<p role="alert">{aliasError}</p>{/if}
    </form>{/if}
  <div class="facts">
    <span
      >{@render icon(s.builtin ? 'file' : TIER_ICON[s.trust])}{s.builtin
        ? 'Built-in Examples'
        : `${TRUST_META[s.trust].label} source`}</span
    >{#if host || file}<span>{host ?? 'Source file'}</span>{/if}{#if countLabel && !error}<span
        ><span data-source-count>{countLabel}</span></span
      >{/if}
  </div>
  <div class="state">{status}</div>
  <details
    ontoggle={(e) => {
      if (!e.currentTarget.open) full = false;
    }}
  >
    <summary bind:this={disclosure} aria-label={`Details for ${attributeName}`}
      >{@render icon('chevronRight')} Details</summary
    >
    <div class="panel">
      <p><strong>Source name</strong><br />{name}</p>
      <div class="topic">
        {s.builtin
          ? 'Included with the app'
          : protectedSource
            ? 'Protected catalog'
            : 'File fingerprints and publisher signatures'}
      </div>
      {#if protectedSource}<p>Protected catalog. Open it to unlock scenarios locally.</p>
        <p>
          {s.publicKey
            ? `Publisher key ${shortHash(s.publicKey)} pinned, bootstrap signature required before unlock.`
            : 'Bootstrap is validated before unlock, no publisher key is pinned.'}
        </p>
      {:else}<p>{sourceIntegrityLine(deriveSourceProvenance(s))}</p>{/if}
      {#if personal && !protectedSource && !isTrusted(s)}<p>
          Its scenarios stay hidden from your browse until you trust it.
        </p>{/if}
      {#if s.pinned}<p data-managed-source-explanation>
          Configured by your organization. Its registered name and publisher verification
          requirements are managed for participants.
        </p>
        {#if s.publicKey}<p>Organization publisher key, {shortHash(s.publicKey)}</p>{/if}{/if}
      {#if countLabel && !error}<p>
          <strong>Scenarios:</strong>
          {count}
        </p>{/if}{#if missing > 0 && !s.builtin && !error}<p>
          {missing} of {count} scenario{count === 1 ? '' : 's'}
          {missing === 1 ? 'has' : 'have'} no fingerprint.
        </p>{/if}
      {#if origin}<p><strong>Source origin</strong><br />{origin}</p>
        <button aria-expanded={full} onclick={() => (full = !full)}
          >{full ? 'Hide full address' : 'Show full address'}</button
        >
        {#if full}<p>This address may contain an access token. Keep it private.</p>
          <p>{disclosedAddress(s.url!)}</p>{/if}{/if}
      {#if keys}<details data-publisher-verification={domId}>
          <summary bind:this={verification} data-source-name-control="publisher-verification"
            >{@render icon('chevronRight')} Advanced publisher verification</summary
          >
          <p>
            Only pin a publisher key received through an independent distribution channel. A key
            from the source itself cannot prove who published it.
          </p>
          {#if s.publicKey}<p>Publisher key pinned, {shortHash(s.publicKey)}</p>
            <button class="secondary" disabled={keyBusy} onclick={() => pin(null)}>Unpin</button>
          {:else if pinning}<form
              onsubmit={(e) => {
                e.preventDefault();
                void pin(key);
              }}
            >
              <label for={`${localId}-key`}>Ed25519 public key</label><input
                id={`${localId}-key`}
                bind:value={key}
                placeholder="ed25519 public key (64 hex chars)"
              />
              <div class="buttons">
                <button class="secondary" disabled={keyBusy}>Pin key</button><button
                  type="button"
                  onclick={() => (pinning = false)}>Cancel</button
                >
              </div>
              {#if keyError}<p role="alert">{keyError}</p>{/if}
            </form>
          {:else}<button onclick={() => (pinning = true)}>Pin a publisher key…</button>{/if}
        </details>{/if}
    </div>
  </details>
  {#if operationError}<p class="notice" role="alert">{operationError}</p>{/if}
  {#if error}<p class="notice" data-source-error>
      {@render icon('shieldAlert')}<span>{error}</span>{#if s.url}<button onclick={() => checkRow()}
          >Retry</button
        >{/if}
    </p>{/if}
  {#if blockedInline}<p class="notice" data-inline-pin-warning>
      {@render icon('shieldAlert')}<span
        >Inline scenarios cannot load with a publisher key pinned. Choose Unpin in Details to load
        them without a signature check.</span
      >
    </p>{/if}
  {#if lifecycle}<div
      class="notice"
      data-source-lifecycle={observation?.state ?? observation?.status}
    >
      {@render icon('shieldAlert')}
      <div>
        <strong>{lifecycle.label}</strong>. {lifecycle.sentence}{#if observation?.claimBasis === 'source-address' && !s.publicKey}
          {' No publisher key authenticates this notice.'}{/if}{#if lifecycle.successorUrl}<p>
            {sourceOrigin(lifecycle.successorUrl)}
          </p>
          <button
            data-open-source-replacement
            onclick={() => openSourceReplacement(lifecycle!.successorUrl!)}>Open replacement</button
          >{/if}
      </div>
    </div>{/if}
  {#if merge}<p class="notice" data-managed-source-merge>
      {@render icon('building')}<span
        >{merge.userCheckWasStricter
          ? 'You also added this URL yourself; your organization is not requiring the content check you chose while it remains pinned.'
          : 'You also added this URL yourself; your organization’s settings are in use while it remains pinned.'}</span
      >
    </p>{/if}
  {#if personal || protectedSource}<div
      class="actions"
      bind:this={actions}
      onfocusout={(e) => {
        if (menu && e.relatedTarget && !actions.contains(e.relatedTarget as Node)) menu = false;
      }}
    >
      {#if protectedSource}<button data-open-protected-source={domId} onclick={openPrivateSource}
          >Open protected source</button
        >
      {:else}<button
          data-trust-action
          class={isTrusted(s) ? 'quiet' : 'primary'}
          onclick={() => {
            operationError = '';
            if (
              !setSourceTrust(s.id, !isTrusted(s), (r) => {
                operationError = `Trust not changed: ${r}`;
              })
            )
              return;
            void refresh();
          }}>{isTrusted(s) ? 'Stop trusting' : 'Trust'}</button
        >{/if}
      {#if personal}<div class="more">
          <button
            class="icon-btn"
            data-source-more
            aria-label={`More actions for ${attributeName}`}
            aria-expanded={menu}
            aria-haspopup="menu"
            bind:this={more}
            onclick={openMenu}
            onkeydown={(e) => {
              if (e.key === 'ArrowDown' && !menu) {
                e.preventDefault();
                void openMenu();
              }
            }}>{@render icon('more')}</button
          >{#if menu}<div role="menu" aria-label={`More actions for ${attributeName}`}>
              <button role="menuitem" bind:this={item} onclick={drop}
                >{@render icon('trash')} Remove source</button
              >
            </div>{/if}
        </div>{/if}
    </div>{/if}
</article>

<style>
  .row {
    position: relative;
    padding: 1rem 1.25rem;
    color: rgb(var(--fg));
    font: inherit;
    font-size: 0.875rem;
    line-height: 1.5;
    overflow-wrap: anywhere;
    min-width: 0;
  }
  .row + .row {
    border-top: 1px solid rgb(var(--border));
  }
  .heading,
  .facts,
  .buttons,
  .actions,
  .notice,
  summary,
  button,
  a,
  .facts > span {
    display: flex;
    align-items: center;
    gap: 0.45rem;
  }
  .heading h3 {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    font-size: 1rem;
    font-weight: 600;
    line-height: 1.35;
  }
  .heading {
    min-height: 44px;
  }
  .facts,
  .buttons,
  .actions {
    flex-wrap: wrap;
  }
  .facts,
  summary,
  .quiet,
  .icon-btn,
  .panel {
    color: rgb(var(--fg-muted));
  }
  .facts {
    gap: 0.4rem;
  }
  /* Keep the status beside the summary while the open panel uses the full row. */
  .state {
    float: inline-start;
    display: flex;
    align-items: center;
    min-height: 44px;
    margin-inline-end: 0.35rem;
  }
  .row button,
  .row summary,
  .row a {
    min-width: 44px;
    min-height: 44px;
    cursor: pointer;
    border-radius: 0.45rem;
    justify-content: center;
    padding: 0.35rem 0.6rem;
    max-width: 100%;
  }
  .row :is(button, a, summary):hover {
    background: rgb(var(--surface-2));
    color: rgb(var(--fg));
  }
  .row :is(button, a, summary, input):focus-visible {
    outline: 2px solid rgb(var(--accent));
    outline-offset: 2px;
  }
  .icon-btn {
    padding: 0 !important;
  }
  .row svg {
    width: 1rem;
    height: 1rem;
    flex: none;
  }
  .row :global(summary::-webkit-details-marker) {
    display: none;
  }
  .row summary {
    list-style: none;
    width: fit-content;
    justify-content: flex-start;
  }
  .row details[open] > summary :global(svg) {
    transform: rotate(90deg);
  }
  @media (prefers-reduced-motion: no-preference) {
    summary :global(svg) {
      transition: transform 0.15s ease;
    }
  }
  .panel,
  .editor {
    background: rgb(var(--inset));
    padding: 0.85rem 1rem;
    border-radius: 0.6rem;
    margin: 0.25rem 0 0.5rem;
    min-width: 0;
  }
  .panel p + p,
  .panel > p,
  .editor input {
    margin-top: 0.4rem;
  }
  .topic,
  strong,
  label {
    font-weight: 600;
    color: rgb(var(--fg));
  }
  .row input {
    display: block;
    width: 100%;
    min-width: 0;
    min-height: 44px;
    background: rgb(var(--surface));
    border: 1px solid rgb(var(--border-strong));
    border-radius: 0.4rem;
    padding: 0.4rem 0.6rem;
  }
  .buttons,
  .notice {
    margin-top: 0.5rem;
  }
  .notice {
    align-items: baseline;
  }
  .notice > button {
    flex: none;
  }
  .notice svg {
    align-self: flex-start;
    margin-top: 0.15rem;
  }
  .row .secondary {
    border: 1px solid rgb(var(--border-strong));
  }
  .row .primary {
    background: rgb(var(--accent-action));
    color: rgb(var(--accent-action-fg));
    font-weight: 600;
  }
  .actions {
    gap: 0.35rem;
  }
  .more {
    position: relative;
  }
  .more [role='menu'] {
    position: absolute;
    z-index: 5;
    left: 0;
    top: 100%;
    background: rgb(var(--surface));
    border: 1px solid rgb(var(--border));
    border-radius: 0.6rem;
    padding: 0.25rem;
    box-shadow: 0 5px 18px #0002;
    width: max-content;
    max-width: 60vw;
  }
  .actions a {
    color: rgb(var(--accent-strong));
  }
  .row :is(.heading, .facts) {
    min-width: 0;
  }
  @media (min-width: 640px) {
    .row:has(.actions) :is(.heading, .facts) {
      padding-right: 14rem;
    }
    .actions {
      position: absolute;
      top: 1rem;
      right: 1rem;
      max-width: 14rem;
    }
    .more [role='menu'] {
      left: auto;
      right: 0;
    }
  }
  @media (max-width: 639px) {
    .row {
      padding: 0.8rem;
    }
    .actions {
      margin-top: 0.25rem;
    }
  }
</style>
