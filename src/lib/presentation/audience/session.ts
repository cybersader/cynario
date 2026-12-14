import { recordDiagnostic } from '@/lib/telemetry';
import {
  AUDIENCE_LIMITS as L,
  AUDIENCE_MAX_COUNTER,
  type AudienceHostContext,
  type AudienceHostSession,
  type AudienceHostState,
  type AudienceViewerSession,
  type AudienceViewerState,
  type AudienceInvite,
  type AudienceStartResult,
  type AudienceHostTuple,
  type AudienceView,
} from './types';
import {
  base64url,
  decodeHeader,
  inviteParts,
  parseAudienceInvite,
  peerValid,
  tupleToView,
  viewToTuple,
} from './codec';
import {
  createAudienceAuthority,
  importAudienceVerificationKey,
  openAudienceHostPacket,
  openAudienceRequest,
  randomAudienceBytes,
  sealAudienceHostPacket,
  sealAudienceRequest,
} from './crypto';
import {
  acceptAudienceLocalMessage,
  captureAudienceSourceGuard,
  requestAudienceCurrentView,
  type AudienceSourceGuard,
} from './bridge';
import { audienceUnavailable } from './surface';
import {
  openAudienceTransport,
  type AudienceTransport,
  type AudienceTransportFactory,
} from './transport';

export interface AudienceSessionDependencies {
  platform?: Crypto;
  transport?: AudienceTransportFactory;
  now?: () => number;
  wallNow?: () => number;
  captureSource?: typeof captureAudienceSourceGuard;
}
type Job = { run: () => Promise<void>; cancel?: () => void };
/** One pool spans replacement epochs; old crypto cannot bypass the four-slot cap. */
class WorkPool {
  private active = 0;
  private incoming: Job[] = [];
  private outgoing = new Map<string, Job>();
  receive(run: () => Promise<void>): boolean {
    if (this.incoming.length >= L.inboundQueue) return false;
    this.incoming.push({ run });
    this.pump();
    return true;
  }
  latest(key: string, run: () => Promise<void>, cancel?: () => void): boolean {
    if (!this.outgoing.has(key) && this.outgoing.size >= L.peers) return false;
    this.outgoing.get(key)?.cancel?.();
    this.outgoing.set(key, { run, cancel });
    this.pump();
    return true;
  }
  clear(): void {
    this.incoming.splice(0).forEach((job) => job.cancel?.());
    for (const job of this.outgoing.values()) job.cancel?.();
    this.outgoing.clear();
  }
  private pump(): void {
    while (this.active < L.cryptoWorkers) {
      const first = this.outgoing.entries().next();
      const job = !first.done ? first.value[1] : this.incoming.shift();
      if (!job) break;
      if (!first.done) this.outgoing.delete(first.value[0]);
      this.active++;
      void Promise.resolve()
        .then(job.run)
        .catch(() => {})
        .finally(() => {
          this.active--;
          this.pump();
        });
    }
  }
}
function publisher<T>(initial: T) {
  let state = Object.freeze(initial);
  const listeners = new Set<(state: T) => void>();
  return {
    set(value: T) {
      state = Object.freeze(value);
      for (const listener of listeners) {
        try {
          listener(state);
        } catch {
          /* Isolate subscribers. */
        }
      }
    },
    subscribe(listener: (state: T) => void) {
      listeners.add(listener);
      listener(state);
      return () => {
        listeners.delete(listener);
      };
    },
    clear() {
      listeners.clear();
    },
  };
}
function safeNow(now: () => number): number {
  const value = now();
  return Number.isFinite(value) ? value : -1;
}
interface HostPeer {
  instance: string | null;
  requestCounter: bigint;
  requestSender: string | null;
  target: string | null;
  challenge: string | null;
  receiving: boolean;
  tokens: number;
  tokenAt: number;
  sending: boolean;
  abort: AbortController | null;
}
type Authority = Awaited<ReturnType<typeof createAudienceAuthority>>;
interface HostEpoch {
  active: boolean;
  closing: boolean;
  guard: AudienceSourceGuard | null;
  authority: Authority | null;
  transport: AudienceTransport | null;
  peers: Map<string, HostPeer>;
  view: AudienceView;
  revision: bigint;
  generation: number;
  localGeneration: number;
  localConfirmed: boolean;
  counter: bigint;
}

export function createAudienceHostSession(
  options: { getContext: () => AudienceHostContext | null },
  dependencies: AudienceSessionDependencies = {}
): AudienceHostSession {
  const platform = dependencies.platform ?? globalThis.crypto;
  const transportFactory = dependencies.transport ?? openAudienceTransport;
  const captureSource = dependencies.captureSource ?? captureAudienceSourceGuard;
  const now = dependencies.now ?? (() => performance.now());
  const state = publisher<AudienceHostState>({ status: 'idle' });
  const pool = new WorkPool();
  let epoch: HostEpoch | null = null,
    disposed = false;
  let startPromise: Promise<AudienceStartResult> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let cleanup: Promise<void> = Promise.resolve();
  const live = (e: HostEpoch) => !disposed && epoch === e && e.active && !!e.guard?.check();
  function reserve(e: HostEpoch): bigint {
    if (e.counter === AUDIENCE_MAX_COUNTER) throw new Error('counter-exhausted');
    return ++e.counter;
  }
  function sharing(e: HostEpoch) {
    if (live(e) && e.transport)
      state.set({
        status: 'sharing',
        participantConnections: [...e.peers.values()].filter((p) => p.instance !== null).length,
      });
  }
  function finish(next: AudienceHostState = { status: 'ended' }): Promise<void> {
    if (next.status === 'error' && next.reason === 'connection-failed') {
      recordDiagnostic('connect_failed', { reason: 'network' });
    }
    const e = epoch;
    epoch = null;
    pool.clear();
    if (timer) clearInterval(timer);
    timer = null;
    if (!e) {
      state.set(next);
      return cleanup;
    }
    e.active = false;
    e.closing = true;
    e.generation++;
    for (const peer of e.peers.values()) peer.abort?.abort();
    e.view = audienceUnavailable('pending');
    state.set(next);
    const authority = e.authority,
      transport = e.transport;
    const recipients = [...e.peers.entries()].filter(([, p]) => p.instance && p.target);
    e.peers.clear();
    e.authority = null;
    e.guard = null;
    cleanup = new Promise<void>((resolve) => {
      let completed = false;
      const close = () => {
        if (completed) return;
        completed = true;
        e.closing = false;
        void (transport?.leave() ?? Promise.resolve()).catch(() => {}).finally(resolve);
      };
      const deadline = setTimeout(close, 1_000);
      // End contains no authored bytes. It is queued through the same bounded pool.
      if (!authority || !transport || !recipients.length) {
        clearTimeout(deadline);
        close();
        return;
      }
      const accepted = pool.latest('@end', async () => {
        try {
          for (const [peer, record] of recipients) {
            if (!e.closing || e.counter === AUDIENCE_MAX_COUNTER) break;
            try {
              const packet = await sealAudienceHostPacket(
                authority.parts,
                authority.privateKey,
                authority.sender,
                reserve(e),
                ['end', record.target!, peer, record.instance!],
                platform,
                () => e.closing
              );
              if (!e.closing) break;
              await transport.send(packet, peer);
            } catch {
              /* One recipient failure must not prevent later best-effort ends. */
            }
          }
        } finally {
          clearTimeout(deadline);
          close();
        }
      });
      if (!accepted) {
        clearTimeout(deadline);
        close();
      }
    });
    return cleanup;
  }
  function verify(e: HostEpoch): boolean {
    if (epoch !== e || !e.active || disposed) return false;
    if (e.guard && !e.guard.check()) {
      void finish({ status: 'blocked', reason: e.guard.reason() });
      return false;
    }
    return true;
  }
  function queuePeer(e: HostEpoch, peerId: string): void {
    const peer = e.peers.get(peerId);
    if (!peer || !peer.instance || !peer.target || !e.transport || !live(e)) return;
    pool.latest(peerId, async () => {
      if (!live(e) || e.peers.get(peerId) !== peer || peer.sending || !e.transport || !e.authority)
        return;
      peer.sending = true;
      const generation = e.generation,
        instance = peer.instance!,
        target = peer.target!,
        challenge = peer.challenge;
      const abort = new AbortController();
      peer.abort = abort;
      const current = () =>
        live(e) &&
        e.generation === generation &&
        e.peers.get(peerId) === peer &&
        peer.instance === instance &&
        peer.target === target &&
        (!challenge || peer.challenge === challenge) &&
        !abort.signal.aborted;
      try {
        const tuple = viewToTuple(e.view);
        if (!tuple) return;
        const value: AudienceHostTuple = challenge
          ? ['proof', target, peerId, instance, challenge, e.revision.toString(), tuple]
          : ['update', target, peerId, instance, e.revision.toString(), tuple];
        const packet = await sealAudienceHostPacket(
          e.authority.parts,
          e.authority.privateKey,
          e.authority.sender,
          reserve(e),
          value,
          platform,
          current
        );
        if (!current()) return;
        await e.transport.send(packet, peerId, abort.signal);
        if (!current()) return;
        if (challenge && peer.challenge === challenge) peer.challenge = null;
      } catch {
        if (e.counter === AUDIENCE_MAX_COUNTER && epoch === e)
          void finish({ status: 'error', reason: 'counter-exhausted' });
      } finally {
        peer.sending = false;
        if (peer.abort === abort) peer.abort = null;
        if (
          verify(e) &&
          e.peers.get(peerId) === peer &&
          (e.generation !== generation || (peer.challenge && peer.challenge !== challenge))
        )
          queuePeer(e, peerId);
      }
    });
  }
  function replaceView(e: HostEpoch, view: AudienceView): void {
    if (!live(e)) return;
    if (e.revision === AUDIENCE_MAX_COUNTER) {
      void finish({ status: 'error', reason: 'counter-exhausted' });
      return;
    }
    e.view = view;
    e.revision++;
    e.generation++;
    for (const [peerId, peer] of e.peers) {
      peer.abort?.abort();
      queuePeer(e, peerId);
    }
  }
  function joined(e: HostEpoch, peerId: string): void {
    if (!verify(e) || !peerValid(peerId) || e.peers.has(peerId) || e.peers.size >= L.peers) return;
    e.peers.set(peerId, {
      instance: null,
      requestCounter: 0n,
      requestSender: null,
      target: null,
      challenge: null,
      receiving: false,
      tokens: 2,
      tokenAt: safeNow(now),
      sending: false,
      abort: null,
    });
  }
  function received(e: HostEpoch, packet: Uint8Array, peerId: string): void {
    if (!live(e) || !e.authority) return;
    const peer = e.peers.get(peerId),
      header = decodeHeader(packet);
    if (!peer || peer.receiving || !header || header.role !== 0) return;
    const time = safeNow(now);
    if (time < 0 || time < peer.tokenAt) return;
    peer.tokens = Math.min(2, peer.tokens + (time - peer.tokenAt) / L.challengeEveryMs);
    peer.tokenAt = time;
    if (peer.tokens < 1) return;
    peer.tokens--;
    peer.receiving = true;
    const accepted = pool.receive(async () => {
      try {
        if (!live(e) || e.peers.get(peerId) !== peer || !e.authority) return;
        const opened = await openAudienceRequest(
          e.authority.parts,
          packet,
          platform,
          () => live(e) && e.peers.get(peerId) === peer
        );
        if (!opened || !live(e) || e.peers.get(peerId) !== peer) return;
        const sender = base64url(opened.header.sender);
        if (peer.requestSender === sender && opened.header.counter <= peer.requestCounter) return;
        peer.requestSender = sender;
        peer.requestCounter = opened.header.counter;
        peer.instance = sender;
        peer.target = opened.value[2];
        peer.challenge = opened.value[1];
        peer.abort?.abort();
        sharing(e);
        queuePeer(e, peerId);
      } finally {
        peer.receiving = false;
        verify(e);
      }
    });
    if (!accepted) peer.receiving = false;
  }
  function start(): Promise<AudienceStartResult> {
    if (disposed) return Promise.resolve({ ok: false, reason: 'disposed' });
    if (startPromise) return startPromise;
    if (epoch?.transport && live(epoch)) return Promise.resolve({ ok: true });
    const e: HostEpoch = {
      active: true,
      closing: false,
      guard: null,
      authority: null,
      transport: null,
      peers: new Map(),
      view: audienceUnavailable('pending'),
      revision: 0n,
      generation: 0,
      localGeneration: 0,
      localConfirmed: false,
      counter: 0n,
    };
    epoch = e;
    state.set({ status: 'starting' });
    startPromise = new Promise<AudienceStartResult>((resolve) => {
      const accepted = pool.latest(
        '@start',
        async () => {
          let result: AudienceStartResult = { ok: false, reason: 'connection-failed' };
          try {
            if (epoch !== e || disposed || !e.active) {
              result = { ok: false, reason: 'disposed' };
              return;
            }
            const captured = await captureSource(options.getContext);
            if (epoch !== e || disposed || !e.active) {
              result = { ok: false, reason: 'disposed' };
              return;
            }
            if (!captured.ok) {
              result = captured;
              await finish({ status: 'blocked', reason: captured.reason });
              return;
            }
            e.guard = captured.guard;
            e.authority = await createAudienceAuthority(platform, () => live(e));
            if (!live(e)) return;
            const transport = await transportFactory(
              e.authority.parts,
              {
                joined: (peer) => joined(e, peer),
                left: (peer) => {
                  const old = e.peers.get(peer);
                  old?.abort?.abort();
                  e.peers.delete(peer);
                  sharing(e);
                },
                message: (packet, peer) => received(e, packet, peer),
                failed: () => {
                  if (epoch === e) void finish({ status: 'error', reason: 'connection-failed' });
                },
              },
              () => e.closing || live(e)
            );
            if (!live(e)) {
              await transport.leave();
              return;
            }
            e.transport = transport;
            timer = setInterval(() => {
              verify(e);
            }, 250);
            sharing(e);
            requestAudienceCurrentView(e.guard);
            for (const peer of e.peers.keys()) queuePeer(e, peer);
            result = { ok: true };
          } catch {
            if (epoch === e) await finish({ status: 'error', reason: 'connection-failed' });
          } finally {
            if (epoch === e && !live(e))
              await finish({
                status: 'blocked',
                reason: e.guard?.reason() ?? 'source-unavailable',
              });
            resolve(result);
          }
        },
        () => resolve({ ok: false, reason: 'disposed' })
      );
      if (!accepted) resolve({ ok: false, reason: 'capacity' });
    }).finally(() => {
      startPromise = null;
    });
    return startPromise;
  }
  const checkSource = () => {
    if (epoch) verify(epoch);
  };
  const pagehide = () => {
    void finish();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', checkSource);
    window.addEventListener('focus', checkSource);
    window.addEventListener('pageshow', checkSource);
    window.addEventListener('pagehide', pagehide);
  }
  return {
    subscribe: state.subscribe,
    start,
    replaceLink: async () => {
      await finish();
      return start();
    },
    handleParticipantMessage(event) {
      const e = epoch;
      if (!e?.guard || !live(e)) return false;
      const value = acceptAudienceLocalMessage(event, e.guard, e.localGeneration);
      if (!value) return false;
      if (value.generation === e.localGeneration && e.localConfirmed) return true;
      e.localGeneration = value.generation;
      e.localConfirmed = value.event === 'confirmed';
      replaceView(e, value.event === 'confirmed' ? value.view : audienceUnavailable('pending'));
      return true;
    },
    invalidateSource() {
      void finish({ status: 'blocked', reason: 'source-unavailable' });
    },
    stop: () => finish(),
    dispose: async () => {
      if (disposed) return;
      disposed = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', checkSource);
        window.removeEventListener('focus', checkSource);
        window.removeEventListener('pageshow', checkSource);
        window.removeEventListener('pagehide', pagehide);
      }
      await finish();
      state.clear();
    },
    getInvite: () => (epoch && live(epoch) ? (epoch.authority?.invite ?? null) : null),
  };
}

interface Outstanding {
  nonce: string;
  at: number;
  wall: number;
}
interface ViewerPeer {
  outstanding: Outstanding | null;
  lastSent: number;
  receiving: boolean;
  budget: number;
  budgetAt: number;
}
export function createAudienceViewerSession(
  options: { invite: AudienceInvite },
  dependencies: AudienceSessionDependencies = {}
): AudienceViewerSession {
  const platform = dependencies.platform ?? globalThis.crypto;
  const transportFactory = dependencies.transport ?? openAudienceTransport;
  const now = dependencies.now ?? (() => performance.now());
  const wallNow = dependencies.wallNow ?? (() => Date.now());
  const state = publisher<AudienceViewerState>({ status: 'idle' });
  const pool = new WorkPool();
  let invite: AudienceInvite | null = parseAudienceInvite(options.invite);
  let transport: AudienceTransport | null = null;
  let active = false,
    disposed = false,
    terminal = false,
    generation = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  let joining: Promise<void> | null = null;
  const peers = new Map<string, ViewerPeer>();
  let authority: { peer: string; recipient: string; lease: Outstanding } | null = null;
  let hostSender: string | null = null,
    lastCounter = 0n,
    revision = 0n,
    counter = 0n;
  let sender: Uint8Array | null = null;
  let verificationKey: CryptoKey | null = null;
  let parts: ReturnType<typeof inviteParts> | null = null;
  const current = (g: number) => active && !disposed && !terminal && generation === g;
  const within = (issued: Outstanding, ms: number) => {
    const elapsed = safeNow(now) - issued.at,
      wallElapsed = safeNow(wallNow) - issued.wall;
    return elapsed >= 0 && wallElapsed >= 0 && elapsed < ms && wallElapsed < ms;
  };
  function blank(): void {
    authority = null;
    for (const peer of peers.values()) peer.outstanding = null;
    if (active && !terminal && !disposed) state.set({ status: 'stale' });
  }
  async function close(next: AudienceViewerState): Promise<void> {
    if (next.status === 'error' && next.reason === 'connection-failed') {
      recordDiagnostic('connect_failed', { reason: 'network' });
    }
    active = false;
    terminal = true;
    generation++;
    pool.clear();
    authority = null;
    peers.clear();
    parts = null;
    sender = null;
    verificationKey = null;
    if (timer) clearInterval(timer);
    timer = null;
    const old = transport;
    transport = null;
    state.set(next);
    try {
      await old?.leave();
    } catch {
      /* No stale view survives a cleanup failure. */
    }
  }
  function challenge(peerId: string, g: number): void {
    const peer = peers.get(peerId);
    if (!peer || !current(g) || !transport || !sender || !parts) return;
    if (authority && authority.peer !== peerId) return;
    if (peer.outstanding && within(peer.outstanding, L.challengeTimeoutMs)) return;
    const time = safeNow(now),
      wall = safeNow(wallNow);
    if (time < 0 || wall < 0 || time - peer.lastSent < L.challengeEveryMs) return;
    const issued: Outstanding = {
      nonce: base64url(randomAudienceBytes(32, platform)),
      at: time,
      wall,
    };
    peer.outstanding = issued;
    peer.lastSent = time;
    pool.latest(peerId, async () => {
      const valid = () =>
        current(g) &&
        peers.get(peerId) === peer &&
        peer.outstanding === issued &&
        within(issued, L.challengeTimeoutMs);
      if (!valid() || !parts || !sender || !transport) return;
      try {
        if (counter === AUDIENCE_MAX_COUNTER) {
          await close({ status: 'error', reason: 'counter-exhausted' });
          return;
        }
        const packet = await sealAudienceRequest(
          parts,
          sender,
          ++counter,
          ['challenge', issued.nonce, peerId],
          platform,
          valid
        );
        if (!valid()) return;
        await transport.send(packet, peerId);
      } catch {
        /* A missed proof expires; transport failure never extends authority. */
      }
    });
  }
  function received(packet: Uint8Array, peerId: string, g: number): void {
    const peer = peers.get(peerId),
      header = decodeHeader(packet);
    if (
      !current(g) ||
      !peer ||
      peer.receiving ||
      !header ||
      header.role !== 1 ||
      !parts ||
      !verificationKey ||
      !sender
    )
      return;
    const time = safeNow(now);
    if (time < peer.budgetAt) {
      blank();
      return;
    }
    peer.budget = Math.min(32, peer.budget + ((time - peer.budgetAt) * 16) / 1_000);
    peer.budgetAt = time;
    if (peer.budget < 1) return;
    peer.budget--;
    peer.receiving = true;
    const accepted = pool.receive(async () => {
      try {
        if (!current(g) || !parts || !verificationKey || !sender || peers.get(peerId) !== peer)
          return;
        const opened = await openAudienceHostPacket(
          parts,
          verificationKey,
          packet,
          platform,
          () => current(g) && peers.get(peerId) === peer
        );
        if (!opened || !current(g) || !sender || peers.get(peerId) !== peer) return;
        const value = opened.value,
          instance = base64url(sender),
          signedSender = base64url(opened.header.sender);
        if (
          value[1] !== peerId ||
          value[3] !== instance ||
          (hostSender !== null && signedSender !== hostSender)
        )
          return;
        if (value[0] === 'end') {
          if (authority && (authority.peer !== peerId || authority.recipient !== value[2])) return;
          if (opened.header.counter <= lastCounter) return;
          await close({ status: 'ended' });
          return;
        }
        if (value[0] === 'proof') {
          const outstanding = peer.outstanding;
          if (
            !outstanding ||
            value[4] !== outstanding.nonce ||
            !within(outstanding, L.challengeTimeoutMs) ||
            !within(outstanding, L.leaseMs) ||
            (authority && (authority.peer !== peerId || authority.recipient !== value[2])) ||
            opened.header.counter <= lastCounter ||
            BigInt(value[5]) < revision
          )
            return;
          const view = tupleToView(value[6]);
          if (!view) return;
          // Replay state changes only after signature, challenge, peer and view validation.
          hostSender = signedSender;
          lastCounter = opened.header.counter;
          revision = BigInt(value[5]);
          authority = { peer: peerId, recipient: value[2], lease: outstanding };
          peer.outstanding = null;
          for (const [other, entry] of peers) if (other !== peerId) entry.outstanding = null;
          state.set({ status: 'live', view });
          return;
        }
        if (
          !authority ||
          authority.peer !== peerId ||
          authority.recipient !== value[2] ||
          !within(authority.lease, L.leaseMs)
        ) {
          if (authority && !within(authority.lease, L.leaseMs)) blank();
          return;
        }
        if (opened.header.counter <= lastCounter || BigInt(value[4]) <= revision) return;
        const view = tupleToView(value[5]);
        if (!view) return;
        lastCounter = opened.header.counter;
        revision = BigInt(value[4]);
        state.set({ status: 'live', view });
      } finally {
        peer.receiving = false;
      }
    });
    if (!accepted) peer.receiving = false;
  }
  function tick(g: number): void {
    if (!current(g)) return;
    if (authority && !within(authority.lease, L.leaseMs)) blank();
    for (const peer of peers.keys()) challenge(peer, g);
  }
  function join(): Promise<void> {
    if (joining) return joining;
    if (disposed || terminal || active) return Promise.resolve();
    if (!invite) {
      state.set({ status: 'error', reason: 'invalid-invite' });
      return Promise.resolve();
    }
    active = true;
    const g = ++generation;
    state.set({ status: 'connecting' });
    joining = new Promise<void>((resolve) => {
      const accepted = pool.latest(
        '@join',
        async () => {
          try {
            if (!current(g) || !invite) return;
            parts = inviteParts(invite);
            sender = randomAudienceBytes(16, platform);
            verificationKey = await importAudienceVerificationKey(parts, platform, () =>
              current(g)
            );
            if (!current(g) || !parts) return;
            const opened = await transportFactory(
              parts,
              {
                joined: (peer) => {
                  if (!current(g) || !peerValid(peer) || peers.has(peer) || peers.size >= L.peers)
                    return;
                  peers.set(peer, {
                    outstanding: null,
                    lastSent: -Infinity,
                    receiving: false,
                    budget: 32,
                    budgetAt: safeNow(now),
                  });
                  challenge(peer, g);
                },
                left: (peer) => {
                  peers.delete(peer);
                  if (authority?.peer === peer) blank();
                },
                message: (packet, peer) => received(packet, peer, g),
                failed: () => {
                  if (current(g)) void close({ status: 'error', reason: 'connection-failed' });
                },
              },
              () => current(g)
            );
            if (!current(g)) {
              await opened.leave();
              return;
            }
            transport = opened;
            timer = setInterval(() => tick(g), 250);
            tick(g);
          } catch {
            if (current(g)) await close({ status: 'error', reason: 'connection-failed' });
          } finally {
            resolve();
          }
        },
        resolve
      );
      if (!accepted) {
        void close({ status: 'error', reason: 'capacity' });
        resolve();
      }
    }).finally(() => {
      joining = null;
    });
    return joining;
  }
  const visibility = () => {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') blank();
    else tick(generation);
  };
  const pagehide = () => {
    blank();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', pagehide);
    window.addEventListener('pageshow', visibility);
  }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', visibility);
  return {
    subscribe: state.subscribe,
    join,
    dispose: async () => {
      if (disposed) return;
      disposed = true;
      invite = null;
      if (typeof window !== 'undefined') {
        window.removeEventListener('pagehide', pagehide);
        window.removeEventListener('pageshow', visibility);
      }
      if (typeof document !== 'undefined')
        document.removeEventListener('visibilitychange', visibility);
      await close({ status: 'ended' });
      state.clear();
    },
    getInvite: () => (disposed ? null : invite),
  };
}
