<script lang="ts">
  import { onMount } from 'svelte';
  import AudienceViewer from '../../src/components/presenter/AudienceViewer.svelte';
  import AudienceSharePanel from '../../src/components/presenter/AudienceSharePanel.svelte';
  import {
    buildAudienceSlideDocument,
    validateAudienceView,
    type AudienceHostState,
    type AudienceInvite,
    type AudienceView,
    type AudienceViewerState,
    type AudienceViewerSession,
  } from '../../src/lib/presentation/audience';
  import { createAudienceAuthority } from '../../src/lib/presentation/audience/crypto';

  // BEGIN protocol integration fixture (independent of the legacy state controls).
  import { tick } from 'svelte';
  import { createScenario, saveScenario, readSavedScenarioSnapshot } from '../../src/lib/storage';
  import { presentationRunBinding } from '../../src/lib/presentation/presentationEventLog';
  import {
    PRESENTATION_CURRENT_FORMAT,
    PRESENTATION_CURRENT_VERSION,
    presentationCurrentRunStorageKey,
    serializePresentationCurrentRun,
    readPresentationRunSelection,
  } from '../../src/lib/presentation/presentationCurrent';
  import { makeAudienceLocalMessage } from '../../src/lib/presentation/audience/bridge';
  import {
    createAudienceHostSession,
    createAudienceViewerSession,
  } from '../../src/lib/presentation/audience/session';
  import { base64url, parseAudienceInvite } from '../../src/lib/presentation/audience/codec';
  import { deriveAudienceTransportSeed } from '../../src/lib/presentation/audience/crypto';
  import {
    encodeAudienceTransportPacket,
    decodeAudienceTransportPacket,
    type AudienceTransportFactory,
    type AudienceTransportCallbacks,
  } from '../../src/lib/presentation/audience/transport';
  import type { AudienceHostSession } from '../../src/lib/presentation/audience/types';

  type ProtocolEvent = {
    kind: 'joined' | 'left' | 'muted' | 'message';
    peer: string;
    version: number;
    wrapper?: string;
  };
  type BoundRelay = (
    request:
      | { op: 'ready' | 'leave' }
      | { op: 'cancel'; ticket: number }
      | { op: 'send'; target: string; wrapper: string; ticket: number }
  ) => Promise<void>;
  type ProtocolWindow = Window & {
    __audienceProtocolRole?: 'host' | 'viewer';
    __audienceRegister?: (channel: string) => Promise<{ id: string; binding: string }>;
    __cynarioAudienceFragment?: string;
    __audienceProtocol?: typeof protocol;
  };
  let protocolMode = $state<'host' | 'viewer' | null>(null);
  let protocolReady = $state(false);
  let protocolFailed = false;
  let protocolClosed = false;
  let protocolMounted = $state(false);
  let protocolOpen = $state(false);
  let protocolHostState = $state.raw<AudienceHostState>({ status: 'idle' });
  let protocolInvite = $state.raw<AudienceInvite | null>(null);
  let producer: HTMLIFrameElement;
  let realHost: AudienceHostSession | null = null;
  let realViewer: AudienceViewerSession | null = null;
  let hostUnsubscribe: (() => void) | null = null;
  let viewerUnsubscribe: (() => void) | null = null;
  let source: ReturnType<typeof createScenario> | null = null;
  let sourceBinding: Awaited<ReturnType<typeof presentationRunBinding>> | null = null;
  let runId = '';
  let localNonce = '';
  let localGeneration = 0;
  let acceptedLocal = 0;
  let sessionCount = 0;
  let channelTag: string | null = null;
  let viewerState: AudienceViewerState = { status: 'idle' };
  // Expectations arrive from runner literals, never from the producer or observed state.
  let expectedViews: readonly AudienceView[] = [];
  let viewMismatch = false;
  let forbidden = new Set<string>();
  let violation = false;
  let requireLive: string | null = null;
  let continuityLost = false;
  let observer: MutationObserver | null = null;
  const transports = new Map<
    string,
    {
      callbacks: AudienceTransportCallbacks;
      current: () => boolean;
      links: Map<string, { version: number; enabled: boolean }>;
      leave: () => Promise<void>;
    }
  >();
  const protocolWindow = () => window as ProtocolWindow;
  function protocolCheck(value: unknown): asserts value {
    if (!value) throw new Error('audience-protocol-fixture-refused');
  }
  function marker(state: AudienceViewerState): string {
    if (state.status !== 'live') return '';
    const view = state.view;
    if (view.kind === 'unavailable') return '';
    return ['PROTO_A', 'PROTO_B', 'PROTO_C'].find((item) => view.bodyHtml.includes(item)) ?? '';
  }
  function sameProtocolValue(actual: unknown, expected: unknown): boolean {
    if (actual === expected) return true;
    if (Array.isArray(actual) || Array.isArray(expected)) {
      return (
        Array.isArray(actual) &&
        Array.isArray(expected) &&
        actual.length === expected.length &&
        expected.every((value, index) => sameProtocolValue(actual[index], value))
      );
    }
    if (
      actual === null ||
      expected === null ||
      typeof actual !== 'object' ||
      typeof expected !== 'object'
    )
      return false;
    const actualKeys = Object.keys(actual),
      expectedKeys = Object.keys(expected);
    return (
      actualKeys.length === expectedKeys.length &&
      expectedKeys.every(
        (key) =>
          Object.hasOwn(actual, key) &&
          sameProtocolValue(Reflect.get(actual, key), Reflect.get(expected, key))
      )
    );
  }
  function inspectProtocolDom() {
    const root = document.querySelector('.audience-viewer main');
    const text =
      (root?.textContent ?? '') +
      [...(root?.querySelectorAll('iframe') ?? [])].map((frame) => frame.srcdoc).join('');
    if ([...forbidden].some((item) => text.includes(item))) violation = true;
  }
  const protocolTransport: AudienceTransportFactory = async (parts, callbacks, current) => {
    protocolCheck(!protocolClosed && current());
    const seed = await deriveAudienceTransportSeed(parts, crypto, current);
    protocolCheck(!protocolClosed && current());
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(JSON.stringify(seed))
    );
    protocolCheck(!protocolClosed && current());
    const tag = base64url(new Uint8Array(digest));
    const register = protocolWindow().__audienceRegister;
    protocolCheck(register);
    const registration = await register(tag);
    const bound = (window as unknown as Record<string, unknown>)[registration.binding];
    protocolCheck(typeof bound === 'function');
    const relay = bound as BoundRelay;
    let disposed = false;
    const leave = async () => {
      if (disposed) return;
      disposed = true;
      transports.delete(registration.id);
      await relay({ op: 'leave' });
    };
    if (protocolClosed || !current()) {
      await leave();
      throw new Error('audience-protocol-fixture-refused');
    }
    protocolCheck(transports.size === 0);
    channelTag = tag;
    transports.set(registration.id, { callbacks, current, links: new Map(), leave });
    try {
      await relay({ op: 'ready' });
      protocolCheck(!protocolClosed && !disposed && current());
      let ticket = 0;
      return {
        async send(packet, peer, signal) {
          protocolCheck(!protocolClosed && !disposed && !signal?.aborted && current());
          const wrapper = encodeAudienceTransportPacket(packet);
          protocolCheck(!protocolClosed && !disposed && !signal?.aborted && current());
          const currentTicket = ++ticket;
          const cancel = () => {
            void relay({ op: 'cancel', ticket: currentTicket }).catch(() => {});
          };
          signal?.addEventListener('abort', cancel, { once: true });
          try {
            await relay({ op: 'send', target: peer, wrapper, ticket: currentTicket });
            protocolCheck(!protocolClosed && !disposed && !signal?.aborted && current());
          } finally {
            signal?.removeEventListener('abort', cancel);
          }
        },
        leave,
      };
    } catch {
      await leave();
      throw new Error('audience-protocol-fixture-refused');
    }
  };
  const protocolServices = {
    createSession({ invite }: { invite: AudienceInvite }): AudienceViewerSession {
      protocolCheck(
        !protocolClosed && protocolMode === 'viewer' && !realViewer && sessionCount < 4
      );
      sessionCount += 1;
      const session = createAudienceViewerSession({ invite }, { transport: protocolTransport });
      realViewer = session;
      viewerUnsubscribe = session.subscribe((state) => {
        viewerState = state;
        // Observe the production subscription without publishing or replacing its state.
        if (
          state.status === 'live' &&
          !expectedViews.some((expected) => sameProtocolValue(state.view, expected))
        )
          viewMismatch = true;
        if (
          state.status === 'live' &&
          [...forbidden].some((item) => JSON.stringify(state.view).includes(item))
        )
          violation = true;
        if (requireLive && (state.status !== 'live' || marker(state) !== requireLive))
          continuityLost = true;
      });
      return session;
    },
    buildDocument: buildAudienceSlideDocument,
  };
  function localMessage(event: MessageEvent) {
    if (!protocolClosed && realHost?.handleParticipantMessage(event)) acceptedLocal += 1;
  }
  async function protocolHostAction(action: 'start' | 'stop' | 'replace') {
    protocolCheck(!protocolClosed && realHost);
    const result =
      action === 'start'
        ? await realHost.start()
        : action === 'replace'
          ? await realHost.replaceLink()
          : await realHost.stop();
    protocolCheck(!protocolClosed && (!result || result.ok));
    protocolInvite = realHost.getInvite();
  }
  function hostAction(action: 'start' | 'stop' | 'replace'): Promise<void> {
    return protocolHostAction(action).catch(() => {
      protocolFailed = true;
    });
  }
  async function unloadViewer() {
    requireLive = null;
    viewerUnsubscribe?.();
    viewerUnsubscribe = null;
    const previous = realViewer;
    realViewer = null;
    protocolMounted = false;
    delete protocolWindow().__cynarioAudienceFragment;
    await previous?.dispose();
    await tick();
  }
  const protocol = {
    receive(id: string, event: ProtocolEvent): boolean {
      const entry = transports.get(id);
      if (protocolClosed || !entry) return false;
      const old = entry.links.get(event.peer);
      if (old && event.version < old.version) return false;
      if (event.kind === 'message') {
        if (!entry.current() || !old?.enabled || old.version !== event.version) return false;
        const packet = decodeAudienceTransportPacket(event.wrapper);
        protocolCheck(packet);
        entry.callbacks.message(packet, event.peer);
      } else {
        entry.links.set(event.peer, { version: event.version, enabled: event.kind === 'joined' });
        if (event.kind === 'joined' && entry.current()) entry.callbacks.joined(event.peer);
        if (event.kind === 'left') entry.callbacks.left(event.peer);
      }
      return true;
    },
    async load(inviteText: string, excluded: string[], expectations: readonly AudienceView[]) {
      protocolCheck(!protocolClosed && protocolMode === 'viewer');
      await unloadViewer();
      protocolCheck(!protocolClosed);
      const invite = parseAudienceInvite(inviteText);
      protocolCheck(invite);
      protocolCheck(expectations.length === 4);
      expectedViews = expectations.map((expected) => structuredClone(expected));
      forbidden = new Set(excluded);
      inspectProtocolDom();
      protocolWindow().__cynarioAudienceFragment = invite;
      protocolMounted = true;
      await tick();
      protocolCheck(!protocolClosed);
    },
    unload: unloadViewer,
    matchesView(expected: AudienceView): boolean {
      return viewerState.status === 'live' && sameProtocolValue(viewerState.view, expected);
    },
    arm(excluded: string[]) {
      forbidden = new Set(excluded);
      inspectProtocolDom();
    },
    watchLive(expected: string | null) {
      requireLive = expected;
      if (expected && (viewerState.status !== 'live' || marker(viewerState) !== expected))
        continuityLost = true;
    },
    invite: () =>
      protocolMode === 'host' ? (realHost?.getInvite() ?? null) : (realViewer?.getInvite() ?? null),
    channel: () => channelTag,
    message(kind: 'a' | 'b' | 'c' | 'invalidated') {
      protocolCheck(!protocolClosed && source && sourceBinding);
      const generation = ++localGeneration;
      const view: AudienceView =
        kind === 'c'
          ? {
              version: 1,
              kind: 'decision',
              sceneTitle: 'Protocol current Decision',
              bodyHtml: '<p>PROTO_C current Decision</p>',
              choices: [
                { label: 'PROTO_C_CHOICE available', availability: 'available' },
                { label: 'PROTO_C_CHOICE unavailable', availability: 'unavailable' },
              ],
            }
          : {
              version: 1,
              kind: 'slides',
              sceneTitle: 'Protocol current slide',
              bodyHtml:
                kind === 'a' ? '<h1>PROTO_A current slide</h1>' : '<h1>PROTO_B current slide</h1>',
              theme: 'briefing-v1',
              logicalWidthPx: 960,
              logicalHeightPx: 600,
            };
      return makeAudienceLocalMessage(
        { scenarioId: source.id, runId, sessionNonce: localNonce, binding: sourceBinding },
        kind === 'invalidated'
          ? { event: 'invalidated', generation }
          : { event: 'confirmed', generation, view }
      );
    },
    mutateSource() {
      protocolCheck(!protocolClosed && source);
      const changed = saveScenario({
        ...source,
        meta: { ...source.meta, title: 'Changed synthetic saved source' },
      });
      protocolCheck(changed.persisted);
    },
    snapshot() {
      inspectProtocolDom();
      return {
        ready: protocolReady,
        failed: protocolFailed,
        status: protocolMode === 'host' ? protocolHostState.status : viewerState.status,
        marker: marker(viewerState),
        pending:
          viewerState.status === 'live' &&
          viewerState.view.kind === 'unavailable' &&
          viewerState.view.reason === 'pending',
        invite: !!(protocolMode === 'host' ? realHost?.getInvite() : realViewer?.getInvite()),
        accepted: acceptedLocal,
        sessions: sessionCount,
        violation,
        viewMismatch,
        continuityLost,
        registrations: transports.size,
      };
    },
    async dispose() {
      protocolClosed = true;
      observer?.disconnect();
      observer = null;
      window.removeEventListener('message', localMessage);
      viewerUnsubscribe?.();
      hostUnsubscribe?.();
      viewerUnsubscribe = hostUnsubscribe = null;
      protocolMounted = false;
      protocolOpen = false;
      protocolInvite = null;
      requireLive = null;
      delete protocolWindow().__cynarioAudienceFragment;
      const jobs = [
        realHost?.dispose(),
        realViewer?.dispose(),
        ...[...transports.values()].map((entry) => entry.leave()),
      ];
      realHost = null;
      realViewer = null;
      source = null;
      sourceBinding = null;
      channelTag = null;
      runId = localNonce = '';
      forbidden.clear();
      expectedViews = [];
      const results = await Promise.allSettled(jobs);
      await tick();
      return results.every((result) => result.status === 'fulfilled') && transports.size === 0;
    },
  };
  async function initializeProtocol(role: 'host' | 'viewer') {
    protocolMode = role;
    await tick();
    protocolCheck(!protocolClosed);
    protocolWindow().__audienceProtocol = protocol;
    observer = new MutationObserver(inspectProtocolDom);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    if (role === 'host') {
      const fresh = createScenario('PROTO_METADATA synthetic source');
      fresh.nodes[0].data.content = 'PROTO_FUTURE unpublished source';
      fresh.nodes[0].data.presenterNotes = 'PROTO_NOTES';
      const saved = saveScenario(fresh);
      protocolCheck(saved.persisted);
      const snapshot = readSavedScenarioSnapshot(saved.scenario.id);
      protocolCheck(snapshot.status === 'ready');
      source = snapshot.scenario;
      sourceBinding = await presentationRunBinding(source);
      protocolCheck(!protocolClosed && producer?.contentWindow);
      runId = crypto.randomUUID();
      localNonce = crypto.randomUUID();
      localStorage.setItem(
        presentationCurrentRunStorageKey(source.id),
        serializePresentationCurrentRun({
          format: PRESENTATION_CURRENT_FORMAT,
          v: PRESENTATION_CURRENT_VERSION,
          binding: sourceBinding,
          runId,
          selectedAt: new Date().toISOString(),
        })
      );
      protocolCheck(readPresentationRunSelection(source.id).status === 'ok');
      realHost = createAudienceHostSession(
        {
          getContext: () =>
            source
              ? {
                  scenario: source,
                  runId,
                  nonce: localNonce,
                  participantWindow: producer?.contentWindow ?? null,
                }
              : null,
        },
        { transport: protocolTransport }
      );
      hostUnsubscribe = realHost.subscribe((state) => {
        protocolHostState = state;
        protocolInvite = realHost?.getInvite() ?? null;
      });
      window.addEventListener('message', localMessage);
    }
    protocolReady = true;
  }
  // END protocol integration fixture.

  // This component is built only into an owned temporary test directory, never app dist.
  let ready = $state(false);
  let failed = $state(false);
  let mounted = $state(true);
  let origin = $state('');
  let firstInvite = $state.raw<AudienceInvite | null>(null);
  let secondInvite = $state.raw<AudienceInvite | null>(null);
  let joins = $state(0);
  let disposals = $state(0);
  let documents = $state(0);
  let documentPending = $state(false);
  let hostPending = $state(false);
  let starts = $state(0);
  let stops = $state(0);
  let replacements = $state(0);
  let hostOpen = $state(false);
  let hostInvite = $state.raw<AudienceInvite | null>(null);
  let hostState = $state.raw<AudienceHostState>({ status: 'idle' });
  let hostGeneration = 0;
  let holdDocument = false;
  let releaseDocument: (() => void) | null = null;
  let releaseHost: (() => void) | null = null;
  let deliver: ((state: AudienceViewerState) => void) | null = null;
  let current: AudienceViewerState = { status: 'idle' };

  function slide(stock = false, delayed = false): AudienceView {
    return {
      version: 1,
      kind: 'slides',
      sceneTitle: delayed
        ? 'Delayed synthetic slide'
        : stock
          ? 'Synthetic stock slide'
          : 'Synthetic current slide',
      bodyHtml:
        '<h1>Current-only synthetic surface</h1><p class="briefing-lead">Readable current evidence.</p>' +
        '<dl class="briefing-facts"><dt>Known</dt><dd>Only the current surface.</dd></dl>' +
        Array.from(
          { length: 48 },
          (_, index) =>
            `<p>Visible evidence line ${index + 1}: enough readable text to require independent scrolling.</p>`
        ).join(''),
      theme: stock ? 'black' : 'briefing-v1',
      logicalWidthPx: 960,
      logicalHeightPx: 600,
    };
  }

  function publish(state: AudienceViewerState) {
    if (state.status === 'live') {
      const view = validateAudienceView(state.view);
      if (!view) throw new Error('fixture-view-invalid');
      state = { status: 'live', view };
    }
    current = state;
    deliver?.(state);
  }

  function decision() {
    publish({
      status: 'live',
      view: {
        version: 1,
        kind: 'decision',
        sceneTitle: 'Synthetic current Decision',
        bodyHtml: '<p>Read this complete current Decision without navigation authority.</p>',
        choices: [
          {
            label:
              'First complete choice: ' + 'bounded readable evidence '.repeat(24) + 'END-FIRST',
            availability: 'available',
          },
          {
            label:
              'Second complete choice: ' + 'another accountable review '.repeat(24) + 'END-SECOND',
            availability: 'unavailable',
          },
        ],
      },
    });
  }

  const services = {
    createSession({ invite }: { invite: AudienceInvite }): AudienceViewerSession {
      const listeners = new Set<(state: AudienceViewerState) => void>();
      let disposed = false;
      const receive = (state: AudienceViewerState) => {
        if (!disposed) for (const listener of listeners) listener(state);
      };
      deliver = receive;
      return {
        subscribe(listener) {
          listeners.add(listener);
          listener(current);
          return () => listeners.delete(listener);
        },
        async join() {
          joins += 1;
          publish({ status: 'live', view: slide() });
        },
        async dispose() {
          if (disposed) return;
          disposed = true;
          disposals += 1;
          listeners.clear();
          if (deliver === receive) deliver = null;
        },
        getInvite: () => (disposed ? null : invite),
      };
    },
    async buildDocument(view: Extract<AudienceView, { kind: 'slides' }>) {
      documents += 1;
      const held = holdDocument;
      holdDocument = false;
      const html = await buildAudienceSlideDocument(view);
      if (held) {
        await new Promise<void>((resolve) => {
          documentPending = true;
          releaseDocument = () => {
            documentPending = false;
            releaseDocument = null;
            resolve();
          };
        });
      }
      return html;
    },
  };

  function delayedSlide() {
    holdDocument = true;
    publish({ status: 'live', view: slide(false, true) });
  }

  async function startHost() {
    starts += 1;
    if (!firstInvite) throw new Error('fixture-not-ready');
    hostInvite = firstInvite;
    hostState = { status: 'sharing', participantConnections: 0 };
  }

  async function stopHost() {
    stops += 1;
    hostGeneration += 1;
    hostInvite = null;
    hostState = { status: 'ended' };
    releaseHost?.();
  }

  async function replaceHost() {
    replacements += 1;
    const generation = ++hostGeneration;
    hostInvite = null;
    hostState = { status: 'starting' };
    await new Promise<void>((resolve) => {
      hostPending = true;
      releaseHost = () => {
        hostPending = false;
        releaseHost = null;
        resolve();
      };
    });
    if (generation !== hostGeneration) return;
    hostInvite = secondInvite;
    hostState = { status: 'sharing', participantConnections: 0 };
  }

  onMount(() => {
    // BEGIN protocol-only mount; legacy initialization remains below unchanged.
    const role = protocolWindow().__audienceProtocolRole;
    if (role === 'host' || role === 'viewer') {
      origin = window.location.origin;
      void initializeProtocol(role).catch(() => {
        protocolFailed = true;
      });
      return () => {
        void protocol.dispose().catch(() => {
          protocolFailed = true;
        });
      };
    }
    // END protocol-only mount.
    let active = true;
    origin = window.location.origin;
    void Promise.all([createAudienceAuthority(), createAudienceAuthority()])
      .then(([first, second]) => {
        if (!active) return;
        firstInvite = first.invite;
        secondInvite = second.invite;
        // The existing one-shot component handoff, confined to this synthetic fixture.
        (window as Window & { __cynarioAudienceFragment?: string }).__cynarioAudienceFragment =
          first.invite;
        ready = true;
      })
      .catch(() => {
        failed = true;
      });
    return () => {
      active = false;
      hostGeneration += 1;
      releaseDocument?.();
      releaseHost?.();
    };
  });
</script>

<!-- BEGIN protocol-only rendering. -->
{#if protocolMode}
  {#if protocolMode === 'host'}
    <button
      data-protocol-open
      onclick={() => {
        protocolOpen = true;
      }}>Open protocol host panel</button
    >
    <iframe
      bind:this={producer}
      data-protocol-producer
      title="Test-only trusted current-view producer"
      hidden
    ></iframe>
    <AudienceSharePanel
      open={protocolOpen}
      mode="host"
      state={protocolHostState}
      invite={protocolInvite}
      {origin}
      onstart={() => hostAction('start')}
      onstop={() => hostAction('stop')}
      onreplace={() => hostAction('replace')}
      onclose={() => {
        protocolOpen = false;
      }}
    />
  {:else if protocolMounted}
    <AudienceViewer services={protocolServices} />
  {/if}
{:else}
  <!-- END protocol-only rendering prefix. -->
  <nav aria-label="Synthetic fixture controls">
    <details>
      <summary>Test-only fixture controls</summary>
      <div class="fixture-controls">
        <button data-fixture="slide" onclick={() => publish({ status: 'live', view: slide() })}
          >Supply slide</button
        >
        <button data-fixture="stock" onclick={() => publish({ status: 'live', view: slide(true) })}
          >Supply stock slide</button
        >
        <button data-fixture="repeat" onclick={() => publish(current)}>Repeat current proof</button>
        <button data-fixture="decision" onclick={decision}>Supply Decision</button>
        <button data-fixture="stale" onclick={() => publish({ status: 'stale' })}
          >Supply stale</button
        >
        <button
          data-fixture="unavailable"
          onclick={() =>
            publish({
              status: 'live',
              view: { version: 1, kind: 'unavailable', reason: 'unsupported' },
            })}>Supply unavailable</button
        >
        <button
          data-fixture="error"
          onclick={() => publish({ status: 'error', reason: 'connection-failed' })}
          >Supply error</button
        >
        <button data-fixture="ended" onclick={() => publish({ status: 'ended' })}
          >Supply ended</button
        >
        <button data-fixture="hold-document" onclick={delayedSlide}>Hold next document</button>
        <button data-fixture="release-document" onclick={() => releaseDocument?.()}
          >Release document</button
        >
        <button
          data-fixture="unmount"
          onclick={() => {
            mounted = false;
          }}>Unmount viewer</button
        >
        <button
          data-fixture="host"
          onclick={() => {
            hostOpen = true;
          }}>Open synthetic host panel</button
        >
        <button data-fixture="release-host" onclick={() => releaseHost?.()}
          >Release host replacement</button
        >
      </div>
    </details>
    <output
      data-fixture-metrics
      data-ready={ready}
      data-failed={failed}
      data-joins={joins}
      data-disposals={disposals}
      data-documents={documents}
      data-document-pending={documentPending}
      data-host-pending={hostPending}
      data-starts={starts}
      data-stops={stops}
      data-replacements={replacements}>Synthetic test fixture</output
    >
  </nav>

  {#if ready && mounted}<AudienceViewer {services} />{/if}
  <AudienceSharePanel
    open={hostOpen}
    mode="host"
    state={hostState}
    invite={hostInvite}
    {origin}
    onstart={startHost}
    onstop={stopHost}
    onreplace={replaceHost}
    onclose={() => {
      hostOpen = false;
    }}
  />
  <!-- BEGIN protocol-only rendering suffix. -->
{/if}

<!-- END protocol-only rendering suffix. -->

<style>
  nav {
    padding: 0.25rem;
    overflow-wrap: anywhere;
  }
  .fixture-controls {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
  }
  output {
    font:
      0.75rem system-ui,
      sans-serif;
  }
</style>
