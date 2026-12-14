// @vitest-environment node
//
// Node environment for the same reason as relayTransport.test.ts: Node's own
// WebSocket and jsdom's Event classes do not mix.
/**
 * Relay ladder rung 1, consumer level: with `collab.relayUrl` configured, the
 * QR handoff and participant link code paths run end to end over the REAL
 * room relay (`relays/room-relay/server.mjs`, spawned here), never touching
 * WebRTC, and each reports the relay path through `transportPath.ts`.
 * Co-editing's relay path is covered by `liveSession.test.ts` (path report)
 * and the browser end to end `scripts/relay-ladder-e2e.ts`.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { __resetDeployConfigForTest, __setDeployConfigForTest } from '@/lib/deployConfig';
import { getTransportPaths } from './transportPath';

vi.mock('@/lib/storage', () => ({
  prepareScenarioForEmission: (scenario: unknown) => scenario,
  inspectImport: (json: string) => ({ ok: true, scenario: JSON.parse(json) }),
  saveScenario: (scenario: { id: string; meta: { title: string } }) => ({
    persisted: true,
    scenario,
  }),
}));

// Any import of Trystero's WebRTC strategies here would be a failure of the
// "relay always" rule, so make it loud.
const rtcConstructed = vi.hoisted(() => ({ count: 0 }));

let proc: ChildProcess;
let relayUrl: string;

beforeAll(async () => {
  const port = 9700 + Math.floor(Math.random() * 200);
  proc = spawn('bun', ['relays/room-relay/server.mjs'], {
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  relayUrl = `ws://localhost:${port}`;
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('room relay did not start')), 10_000);
    proc.stdout?.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('"event":"listening"')) {
        clearTimeout(timeout);
        resolve();
      }
    });
    proc.on('error', reject);
  });
  (globalThis as { RTCPeerConnection?: unknown }).RTCPeerConnection = class {
    constructor() {
      rtcConstructed.count += 1;
      throw new Error('WebRTC must not be used when a relay is configured');
    }
  };
}, 15_000);

afterAll(() => {
  proc?.kill();
  delete (globalThis as { RTCPeerConnection?: unknown }).RTCPeerConnection;
});

afterEach(() => {
  __resetDeployConfigForTest();
});

function capability(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
}

describe('relay always: consumers over the real room relay', () => {
  it('QR handoff completes over the relay and both sides report the relay path', async () => {
    __setDeployConfigForTest({ collab: { relayUrl } });
    const { startHandoffSender, receiveHandoff } = await import('./handoffSession');
    const cap = capability();
    const scenario = {
      id: 'sc-1',
      version: '2',
      meta: { title: 'Relay drill', created: '', modified: '' },
      nodes: [],
      edges: [],
    };
    const started = performance.now();
    const senderAbort = new AbortController();
    const sender = await startHandoffSender(
      cap,
      scenario as never,
      () => undefined,
      senderAbort.signal
    );
    expect(getTransportPaths().handoff).toEqual({
      path: 'relay',
      rung: 'cynario-relay',
      sealing: 'app-aes-gcm',
    });
    let title = '';
    const result = await receiveHandoff(cap, (t) => (title = t), new AbortController().signal);
    const elapsed = Math.round(performance.now() - started);
    expect(result).toMatchObject({ ok: true, id: 'sc-1', title: 'Relay drill' });
    expect(title).toBe('Relay drill');
    sender.close();
    expect(getTransportPaths().handoff).toBeUndefined();
    expect(rtcConstructed.count).toBe(0);
    console.info(`[relay-ladder] handoff over relay completed in ${elapsed} ms`);
  }, 15_000);

  it('participant link: presenter and participant exchange a packet over the relay', async () => {
    __setDeployConfigForTest({ collab: { relayUrl } });
    const { openAudienceTransport } = await import('@/lib/presentation/audience/transport');
    const { encodeHeader } = await import('@/lib/presentation/audience/codec');
    const bytes = (n: number, start = 0) =>
      Uint8Array.from({ length: n }, (_, i) => (i + start) % 256);
    const publicKey = new Uint8Array(65);
    publicKey[0] = 4;
    const parts = {
      session: crypto.getRandomValues(new Uint8Array(16)),
      epoch: bytes(16, 16),
      capability: crypto.getRandomValues(new Uint8Array(32)),
      publicKey,
    };

    const presenterJoined = vi.fn();
    const presenterGot: Array<{ packet: Uint8Array; peer: string }> = [];
    const started = performance.now();
    const presenter = await openAudienceTransport(
      parts,
      {
        message: (packet, peer) => presenterGot.push({ packet, peer }),
        joined: presenterJoined,
        left: vi.fn(),
        failed: vi.fn(),
      },
      () => true
    );
    const participantJoined: string[] = [];
    const participant = await openAudienceTransport(
      parts,
      {
        message: vi.fn(),
        joined: (peer) => participantJoined.push(peer),
        left: vi.fn(),
        failed: vi.fn(),
      },
      () => true
    );
    expect(getTransportPaths().audience).toEqual({
      path: 'relay',
      rung: 'cynario-relay',
      sealing: 'app-aes-gcm',
    });
    await vi.waitFor(() => expect(participantJoined.length).toBe(1));
    const packet = new Uint8Array(400);
    packet.set(
      encodeHeader({
        role: 1,
        session: parts.session,
        epoch: parts.epoch,
        sender: bytes(16, 40),
        counter: 1n,
      })
    );
    await participant.send(packet, participantJoined[0]!);
    await vi.waitFor(() => expect(presenterGot.length).toBe(1));
    const elapsed = Math.round(performance.now() - started);
    expect(presenterGot[0]!.packet).toEqual(packet);
    expect(presenterJoined).toHaveBeenCalled();
    await participant.leave();
    await presenter.leave();
    expect(getTransportPaths().audience).toBeUndefined();
    expect(rtcConstructed.count).toBe(0);
    console.info(`[relay-ladder] participant link packet over relay in ${elapsed} ms`);
  }, 15_000);
});
