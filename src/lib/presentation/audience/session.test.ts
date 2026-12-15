// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Scenario } from '@/types/scenario';
import type { PresentationRunBinding } from '../presentationEventLog';
import { createAudienceHostSession, createAudienceViewerSession } from './session';
import { makeAudienceLocalMessage, type AudienceSourceGuard } from './bridge';
import { inviteParts, base64url, decodeHeader, viewToTuple } from './codec';
import {
  createAudienceAuthority,
  deriveAudienceTransportSeed,
  importAudienceVerificationKey,
  openAudienceHostPacket,
  openAudienceRequest,
  sealAudienceHostPacket,
  sealAudienceRequest,
} from './crypto';
import type { AudienceTransportCallbacks, AudienceTransportFactory } from './transport';
import type {
  AudienceInvite,
  AudienceHostTuple,
  AudienceHostContext,
  AudienceHostState,
  AudienceViewerState,
  AudienceView,
} from './types';
import { deriveRoomCredentials } from '@/lib/p2p/roomDerivation';
const platform = webcrypto as unknown as Crypto;
beforeEach(() => {
  vi.stubGlobal('crypto', platform);
});
const disposals: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of disposals.splice(0)) await dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
interface Delivery {
  from: string;
  to: string;
  packet: Uint8Array;
  room: string;
}
function memoryNetwork() {
  const entries = new Map<string, AudienceTransportCallbacks>();
  const detached = new Map<string, AudienceTransportCallbacks>();
  const roomIds = new Map<string, string>();
  const sent: Delivery[] = [];
  const leaveCalls: string[] = [];
  const currentChecks = new Map<string, () => boolean>();
  let filter: (delivery: Delivery) => boolean = () => true;
  const deliver = (delivery: Delivery) => {
    if (roomIds.get(delivery.to) === delivery.room)
      entries.get(delivery.to)?.message(delivery.packet.slice(), delivery.from);
  };
  const factory =
    (id: string): AudienceTransportFactory =>
    async (parts, callbacks, current) => {
      const seed = await deriveAudienceTransportSeed(parts, platform, current);
      const { roomId } = await deriveRoomCredentials(seed);
      if (!current()) throw new Error('invalidated');
      const others = [...entries.entries()].filter(([peer]) => roomIds.get(peer) === roomId);
      roomIds.set(id, roomId);
      entries.set(id, callbacks);
      currentChecks.set(id, current);
      for (const [peer, other] of others) {
        callbacks.joined(peer);
        other.joined(id);
      }
      return {
        send: async (packet, peer) => {
          const delivery = { from: id, to: peer, packet: packet.slice(), room: roomId };
          sent.push(delivery);
          if (filter(delivery)) queueMicrotask(() => deliver(delivery));
        },
        leave: async () => {
          leaveCalls.push(id);
          if (entries.get(id) !== callbacks) return;
          entries.delete(id);
          for (const [peer, other] of entries) if (roomIds.get(peer) === roomId) other.left(id);
        },
      };
    };
  return {
    factory,
    sent,
    deliver,
    entries,
    roomIds,
    leaveCalls,
    current: (id: string) => currentChecks.get(id)?.() ?? false,
    setFilter: (fn: typeof filter) => {
      filter = fn;
    },
    disconnect(id: string) {
      const old = entries.get(id);
      if (!old) return;
      entries.delete(id);
      detached.set(id, old);
      for (const [peer, other] of entries)
        if (roomIds.get(peer) === roomIds.get(id)) {
          old.left(peer);
          other.left(id);
        }
    },
    reconnect(id: string) {
      const old = detached.get(id);
      if (!old) return;
      detached.delete(id);
      const others = [...entries.entries()].filter(
        ([peer]) => roomIds.get(peer) === roomIds.get(id)
      );
      entries.set(id, old);
      for (const [peer, other] of others) {
        old.joined(peer);
        other.joined(id);
      }
    },
  };
}
const binding = {
  scenarioId: '11111111-1111-4111-8111-111111111111',
  schemaVersion: '3.0',
  scenarioModified: '2026-09-08T00:00:00.000Z',
  contentFingerprint: `sha256-${'a'.repeat(64)}`,
} as PresentationRunBinding;
const visible = (body: string): AudienceView => ({
  version: 1,
  kind: 'decision',
  sceneTitle: 'Visible Scene',
  bodyHtml: `<p>${body}</p>`,
  choices: [{ label: 'Visible choice', availability: 'unavailable' }],
});
function harness(customPlatform = platform) {
  const network = memoryNetwork();
  let time = 0,
    allowed = true;
  const context: AudienceHostContext = {
    scenario: { id: binding.scenarioId } as Scenario,
    runId: '22222222-2222-4222-8222-222222222222',
    nonce: 'local-nonce',
    participantWindow: { closed: false, postMessage: vi.fn() } as unknown as Window,
  };
  const guard: AudienceSourceGuard = {
    context,
    binding,
    check: () => allowed,
    reason: () => 'protected-source',
  };
  let hostState: AudienceHostState = { status: 'idle' };
  const host = createAudienceHostSession(
    { getContext: () => context },
    {
      platform: customPlatform,
      transport: network.factory('host'),
      now: () => time,
      wallNow: () => time,
      captureSource: async () => ({ ok: true, guard }),
    }
  );
  host.subscribe((value) => {
    hostState = value;
  });
  disposals.push(() => host.dispose());
  let localGeneration = 0;
  const publish = (view: AudienceView) =>
    host.handleParticipantMessage(
      new MessageEvent('message', {
        origin: window.location.origin,
        source: context.participantWindow,
        data: makeAudienceLocalMessage(
          {
            scenarioId: binding.scenarioId,
            runId: context.runId,
            sessionNonce: context.nonce,
            binding,
          },
          { event: 'confirmed', generation: ++localGeneration, view }
        ),
      })
    );
  const viewer = (id = 'viewer', inviteOverride?: AudienceInvite) => {
    const invite = inviteOverride ?? host.getInvite();
    if (!invite) throw new Error('missing test invite');
    let state: AudienceViewerState = { status: 'idle' };
    const session = createAudienceViewerSession(
      { invite },
      { platform, transport: network.factory(id), now: () => time, wallNow: () => time }
    );
    session.subscribe((value) => {
      state = value;
    });
    disposals.push(() => session.dispose());
    return { session, state: () => state };
  };
  return {
    host,
    network,
    guard,
    publish,
    viewer,
    hostState: () => hostState,
    setTime: (value: number) => {
      time = value;
    },
    deny: () => {
      allowed = false;
    },
  };
}
async function live(viewer: { state(): AudienceViewerState }, body?: string) {
  await vi.waitFor(
    () => {
      const state = viewer.state();
      expect(state.status).toBe('live');
      if (body && state.status === 'live' && state.view.kind === 'decision')
        expect(state.view.bodyHtml).toBe(`<p>${body}</p>`);
    },
    { timeout: 3_000, interval: 10 }
  );
}
function signingControl() {
  let next: (() => Promise<void>) | null = null;
  let started = 0,
    completed = 0;
  const subtle = new Proxy(platform.subtle, {
    get(target, property) {
      const member = Reflect.get(target, property, target);
      if (typeof member !== 'function') return member;
      return (...args: unknown[]) => {
        if (property !== 'sign') return Reflect.apply(member, target, args);
        started++;
        const before = next;
        next = null;
        return (async () => {
          try {
            if (before) await before();
            return await Reflect.apply(member, target, args);
          } finally {
            completed++;
          }
        })();
      };
    },
  });
  return {
    platform: { subtle, getRandomValues: platform.getRandomValues.bind(platform) } as Crypto,
    started: () => started,
    completed: () => completed,
    rejectNext() {
      next = async () => {
        throw new Error('isolated test signing failure');
      };
    },
    holdNext() {
      let entered = false;
      let release!: () => void;
      const barrier = new Promise<void>((resolve) => {
        release = resolve;
      });
      next = () => {
        entered = true;
        return barrier;
      };
      return { entered: () => entered, release };
    },
  };
}
async function twoRecipientHost(customPlatform = platform) {
  const h = harness(customPlatform);
  expect(await h.host.start()).toEqual({ ok: true });
  expect(h.publish(visible('Before closing'))).toBe(true);
  for (const id of ['first', 'second']) {
    const viewer = h.viewer(id);
    await viewer.session.join();
    await live(viewer, 'Before closing');
  }
  const parts = inviteParts(h.host.getInvite()!);
  const key = await importAudienceVerificationKey(parts, platform);
  const expected = new Map<string, AudienceHostTuple>();
  for (const peer of ['first', 'second']) {
    const delivery = h.network.sent.find((p) => p.from === peer && p.to === 'host')!;
    const request = await openAudienceRequest(parts, delivery.packet, platform);
    if (!request) throw new Error('fixture request unavailable');
    expected.set(peer, ['end', request.value[2], peer, base64url(request.header.sender)]);
  }
  const counter = h.network.sent
    .filter((p) => p.from === 'host')
    .reduce((highest, p) => {
      const header = decodeHeader(p.packet)!;
      return header.counter > highest ? header.counter : highest;
    }, 0n);
  const before = h.network.sent.length;
  return {
    ...h,
    counter,
    attempts: () => h.network.sent.slice(before).filter((p) => p.from === 'host'),
    async verifiedCounter(delivery: Delivery) {
      const opened = await openAudienceHostPacket(parts, key, delivery.packet, platform);
      expect(opened).not.toBeNull();
      expect(opened!.value).toEqual(expected.get(delivery.to));
      expect(opened!.header.role).toBe(1);
      return opened!.header.counter;
    },
  };
}
describe('audience signed-end best-effort isolation', () => {
  it('continues after the first targeted send rejects without reusing its sealed counter', async () => {
    const h = await twoRecipientHost();
    let failures = 0;
    h.network.setFilter((delivery) => {
      if (delivery.from === 'host' && delivery.to === 'first') {
        failures++;
        throw new Error('isolated test send failure');
      }
      return true;
    });
    await h.host.stop();
    expect(failures).toBe(1);
    const attempts = h.attempts();
    expect(attempts.map((p) => p.to)).toEqual(['first', 'second']);
    expect(await h.verifiedCounter(attempts[0])).toBe(h.counter + 1n);
    expect(await h.verifiedCounter(attempts[1])).toBe(h.counter + 2n);
    expect(h.hostState()).toEqual({ status: 'ended' });
    expect(h.network.leaveCalls.filter((id) => id === 'host')).toHaveLength(1);
  });
  it('continues after the first seal rejects and skips its reserved counter', async () => {
    const signing = signingControl();
    const h = await twoRecipientHost(signing.platform);
    const started = signing.started();
    signing.rejectNext();
    await h.host.stop();
    expect(signing.started() - started).toBe(2);
    const attempts = h.attempts();
    expect(attempts.map((p) => p.to)).toEqual(['second']);
    expect(await h.verifiedCounter(attempts[0])).toBe(h.counter + 2n);
    expect(h.network.leaveCalls.filter((id) => id === 'host')).toHaveLength(1);
  });
  it.each(['stop', 'dispose'] as const)(
    'does not send a late or later-recipient end after %s exhausts the closing window',
    async (method) => {
      const signing = signingControl();
      const h = await twoRecipientHost(signing.platform);
      const started = signing.started();
      const held = signing.holdNext();
      const closing = h.host[method]();
      try {
        expect(h.hostState()).toEqual({ status: 'ended' });
        expect(h.host.getInvite()).toBeNull();
        expect(h.publish(visible('FORBIDDEN_DURING_CLOSING'))).toBe(false);
        expect(h.network.current('host')).toBe(true);
        await vi.waitFor(() => expect(held.entered()).toBe(true));
        expect(h.network.leaveCalls.filter((id) => id === 'host')).toHaveLength(0);
        await closing;
        expect(h.network.current('host')).toBe(false);
        expect(h.network.leaveCalls.filter((id) => id === 'host')).toHaveLength(1);
        expect(h.attempts()).toHaveLength(0);
        held.release();
        await vi.waitFor(() => expect(signing.completed()).toBe(started + 1));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(signing.started()).toBe(started + 1);
        expect(h.attempts()).toHaveLength(0);
        expect(h.network.leaveCalls.filter((id) => id === 'host')).toHaveLength(1);
        expect(h.hostState()).toEqual({ status: 'ended' });
      } finally {
        held.release();
        await closing;
      }
    }
  );
  it('keeps only closing transport authority until successful signed ends leave exactly once', async () => {
    const signing = signingControl();
    const h = await twoRecipientHost(signing.platform);
    const held = signing.holdNext();
    expect(h.network.current('host')).toBe(true);
    const closing = h.host.stop();
    try {
      expect(h.hostState()).toEqual({ status: 'ended' });
      expect(h.host.getInvite()).toBeNull();
      expect(h.publish(visible('FORBIDDEN_DURING_CLOSING'))).toBe(false);
      await vi.waitFor(() => expect(held.entered()).toBe(true));
      expect(h.network.current('host')).toBe(true);
      expect(h.attempts()).toHaveLength(0);
      expect(h.network.leaveCalls.filter((id) => id === 'host')).toHaveLength(0);
      held.release();
      await closing;
      const attempts = h.attempts();
      expect(attempts.map((p) => p.to)).toEqual(['first', 'second']);
      expect(await h.verifiedCounter(attempts[0])).toBe(h.counter + 1n);
      expect(await h.verifiedCounter(attempts[1])).toBe(h.counter + 2n);
      expect(h.network.current('host')).toBe(false);
      expect(h.hostState()).toEqual({ status: 'ended' });
      await h.host.stop();
      await h.host.dispose();
      expect(h.network.leaveCalls.filter((id) => id === 'host')).toHaveLength(1);
    } finally {
      held.release();
      await closing;
    }
  });
});
describe('audience session lifecycle with memory-only transport', () => {
  it('is idle until explicit Start and sends only targeted closed current views', async () => {
    const h = harness();
    expect(h.hostState()).toEqual({ status: 'idle' });
    expect(h.network.entries.size).toBe(0);
    expect(h.host.getInvite()).toBeNull();
    expect(await h.host.start()).toEqual({ ok: true });
    expect(h.publish(visible('Current only'))).toBe(true);
    const viewer = h.viewer();
    await viewer.session.join();
    await live(viewer, 'Current only');
    expect(h.network.sent.every((packet) => !!packet.to)).toBe(true);
    const parts = inviteParts(h.host.getInvite()!),
      key = await importAudienceVerificationKey(parts, platform);
    const views = await Promise.all(
      h.network.sent
        .filter((p) => p.from === 'host')
        .map(async (p) => (await openAudienceHostPacket(parts, key, p.packet, platform))?.value)
    );
    const serialized = JSON.stringify(views);
    expect(serialized).toContain('Current only');
    expect(serialized).not.toMatch(
      /scenarioId|runId|sourceMarkdown|speaker|modeAdapter|local-nonce|11111111/u
    );
    expect(viewer.state().status).toBe('live');
    await h.host.stop();
    await vi.waitFor(() => expect(['ended', 'stale']).toContain(viewer.state().status));
    expect(h.host.getInvite()).toBeNull();
  });
  it('anchors a delayed fresh proof lease to challenge creation, not receipt, and rejects replay renewal', async () => {
    const h = harness();
    await h.host.start();
    h.publish(visible('Delayed current'));
    h.network.setFilter((packet) => packet.from !== 'host');
    const viewer = h.viewer();
    await viewer.session.join();
    await vi.waitFor(() => expect(h.network.sent.some((p) => p.from === 'host')).toBe(true));
    const recorded = h.network.sent.find((p) => p.from === 'host')!;
    h.setTime(9_000);
    h.network.deliver(recorded);
    await live(viewer, 'Delayed current');
    h.setTime(15_001);
    await vi.waitFor(() => expect(viewer.state().status).toBe('stale'), { timeout: 1_000 });
    h.network.deliver(recorded);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(viewer.state()).toEqual({ status: 'stale' });
  });
  it('requires fresh reconnect proof and supplies a complete latest replacement to reconnect and late join', async () => {
    const h = harness();
    await h.host.start();
    h.publish(visible('Before disconnect'));
    const viewer = h.viewer();
    await viewer.session.join();
    await live(viewer, 'Before disconnect');
    const recorded = h.network.sent.find((p) => p.from === 'host')!;
    h.network.disconnect('viewer');
    expect(viewer.state()).toEqual({ status: 'stale' });
    h.publish(visible('Latest replacement'));
    h.setTime(5_001);
    h.network.reconnect('viewer');
    h.network.deliver(recorded);
    await live(viewer, 'Latest replacement');
    const late = h.viewer('late-viewer');
    await late.session.join();
    await live(late, 'Latest replacement');
  });
  it('does not hand off an authored packet after policy loss during async signing', async () => {
    let hold = false,
      release: (() => void) | null = null;
    const subtle = new Proxy(platform.subtle, {
      get(target, property) {
        const member = Reflect.get(target, property, target);
        if (typeof member !== 'function') return member;
        return (...args: unknown[]) => {
          if (property === 'sign' && hold) {
            hold = false;
            return new Promise((resolve, reject) => {
              release = () => {
                Promise.resolve(Reflect.apply(member, target, args)).then(resolve, reject);
              };
            });
          }
          return Reflect.apply(member, target, args);
        };
      },
    });
    const custom = { subtle, getRandomValues: platform.getRandomValues.bind(platform) } as Crypto;
    const h = harness(custom);
    await h.host.start();
    h.publish(visible('Allowed'));
    const viewer = h.viewer();
    await viewer.session.join();
    await live(viewer, 'Allowed');
    const parts = inviteParts(h.host.getInvite()!),
      key = await importAudienceVerificationKey(parts, platform);
    const before = h.network.sent.length;
    hold = true;
    h.publish(visible('FORBIDDEN_AFTER_POLICY_LOSS'));
    await vi.waitFor(() => expect(release).not.toBeNull());
    h.deny();
    release!();
    await vi.waitFor(
      () => expect(h.hostState()).toEqual({ status: 'blocked', reason: 'protected-source' }),
      { timeout: 1_000 }
    );
    const values = await Promise.all(
      h.network.sent
        .slice(before)
        .filter((p) => p.from === 'host')
        .map(async (p) => (await openAudienceHostPacket(parts, key, p.packet, platform))?.value)
    );
    expect(JSON.stringify(values)).not.toContain('FORBIDDEN_AFTER_POLICY_LOSS');
    expect(h.host.getInvite()).toBeNull();
  });
  it('stops a pending Start before any room opens', async () => {
    const h = harness();
    let release!: (value: { ok: true; guard: AudienceSourceGuard }) => void;
    const factory = vi.fn(h.network.factory('cancelled-host'));
    const host = createAudienceHostSession(
      { getContext: () => h.guard.context },
      {
        platform,
        transport: factory,
        captureSource: () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      }
    );
    disposals.push(() => host.dispose());
    const pending = host.start();
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    await host.stop();
    release({ ok: true, guard: h.guard });
    expect(await pending).toEqual({ ok: false, reason: 'disposed' });
    expect(factory).not.toHaveBeenCalled();
  });
  it('does not process a valid capability request from an untracked overflow peer', async () => {
    const h = harness();
    await h.host.start();
    const callbacks = h.network.entries.get('host')!;
    for (let i = 0; i < 25; i++) callbacks.joined(`peer-${i}`);
    const parts = inviteParts(h.host.getInvite()!);
    const packet = await sealAudienceRequest(
      parts,
      new Uint8Array(16),
      1n,
      ['challenge', base64url(new Uint8Array(32)), 'host'],
      platform
    );
    callbacks.message(packet, 'peer-24');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(h.network.sent).toHaveLength(0);
  });
});

describe('audience epoch isolation and adversarial proof validation', () => {
  it('derives separate replacement rooms and denies old invites access to the new epoch', async () => {
    const h = harness();
    await h.host.start();
    h.publish(visible('Old current'));
    const oldInvite = h.host.getInvite()!;
    const previous = h.viewer();
    await previous.session.join();
    await live(previous, 'Old current');
    const oldRoom = h.network.roomIds.get('host');
    const oldPacket = h.network.sent.find((packet) => packet.from === 'host')!;
    expect(await h.host.replaceLink()).toEqual({ ok: true });
    expect(h.host.getInvite()).not.toBe(oldInvite);
    expect(h.network.roomIds.get('host')).not.toBe(oldRoom);
    h.publish(visible('New epoch only'));
    const oldJoin = h.viewer('old-rejoin', oldInvite);
    await oldJoin.session.join();
    expect(h.network.roomIds.get('old-rejoin')).toBe(oldRoom);
    const fresh = h.viewer('fresh-viewer');
    await fresh.session.join();
    await live(fresh, 'New epoch only');
    h.network.deliver({ ...oldPacket, to: 'fresh-viewer' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(oldJoin.state().status).not.toBe('live');
    await live(fresh, 'New epoch only');
  });
  it.each(['challenge', 'selected-peer', 'forged-signer', 'forged-counter'] as const)(
    'rejects %s high-counter packets without poisoning a later valid proof',
    async (invalid) => {
      const f = await controlledViewer();
      const value: AudienceHostTuple = [
        'proof',
        'host',
        'recipient',
        f.instance,
        f.challenge,
        '1',
        viewToTuple(visible('Accepted current'))!,
      ];
      const invalidValue: AudienceHostTuple =
        invalid === 'challenge'
          ? [
              'proof',
              'host',
              'recipient',
              f.instance,
              base64url(new Uint8Array(32)),
              '99',
              viewToTuple(visible('Rejected current'))!,
            ]
          : value;
      const otherAuthority =
        invalid === 'forged-signer' ? await createAudienceAuthority(platform) : null;
      const bad = await sealAudienceHostPacket(
        f.authority.parts,
        otherAuthority?.privateKey ?? f.authority.privateKey,
        f.authority.sender,
        50_000n,
        invalidValue,
        platform
      );
      if (invalid === 'forged-counter') bad[60] ^= 1;
      if (invalid === 'selected-peer') f.callbacks.joined('other-peer');
      f.callbacks.message(bad, invalid === 'selected-peer' ? 'other-peer' : 'host');
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(f.state().status).not.toBe('live');
      const good = await sealAudienceHostPacket(
        f.authority.parts,
        f.authority.privateKey,
        f.authority.sender,
        1n,
        value,
        platform
      );
      f.callbacks.message(good, 'host');
      await live(f, 'Accepted current');
    }
  );
  it('rejects wrong-recipient and replayed updates without poisoning a valid lower counter', async () => {
    const f = await controlledViewer();
    const proof = await sealAudienceHostPacket(
      f.authority.parts,
      f.authority.privateKey,
      f.authority.sender,
      1n,
      ['proof', 'host', 'recipient', f.instance, f.challenge, '1', viewToTuple(visible('Pinned'))!],
      platform
    );
    f.callbacks.message(proof, 'host');
    await live(f, 'Pinned');
    const wrong = await sealAudienceHostPacket(
      f.authority.parts,
      f.authority.privateKey,
      f.authority.sender,
      50_000n,
      [
        'update',
        'host',
        'other-recipient',
        f.instance,
        '50',
        viewToTuple(visible('Wrong recipient'))!,
      ],
      platform
    );
    f.callbacks.message(wrong, 'host');
    await new Promise((resolve) => setTimeout(resolve, 30));
    await live(f, 'Pinned');
    const good = await sealAudienceHostPacket(
      f.authority.parts,
      f.authority.privateKey,
      f.authority.sender,
      2n,
      ['update', 'host', 'recipient', f.instance, '2', viewToTuple(visible('Next current'))!],
      platform
    );
    f.callbacks.message(good, 'host');
    await live(f, 'Next current');
    f.callbacks.message(proof, 'host');
    await new Promise((resolve) => setTimeout(resolve, 30));
    await live(f, 'Next current');
  });
});
async function controlledViewer() {
  const authority = await createAudienceAuthority(platform);
  let callbacks!: AudienceTransportCallbacks;
  const sent: { packet: Uint8Array; peer: string }[] = [];
  const factory: AudienceTransportFactory = async (_parts, next) => {
    callbacks = next;
    next.joined('host');
    return {
      send: async (packet, peer) => {
        sent.push({ packet, peer });
      },
      leave: async () => {},
    };
  };
  let state: AudienceViewerState = { status: 'idle' };
  const viewer = createAudienceViewerSession(
    { invite: authority.invite },
    { platform, transport: factory, now: () => 0, wallNow: () => 0 }
  );
  viewer.subscribe((next) => {
    state = next;
  });
  disposals.push(() => viewer.dispose());
  await viewer.join();
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  const request = await openAudienceRequest(authority.parts, sent[0].packet, platform);
  if (!request) throw new Error('fixture request unavailable');
  return {
    authority,
    callbacks,
    state: () => state,
    instance: base64url(request.header.sender),
    challenge: request.value[1],
  };
}
