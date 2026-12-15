/**
 * Boot the Cloudflare relay locally in Miniflare (the workerd runtime that
 * `wrangler dev` uses). No network, no Cloudflare account. Used by the
 * conformance suite and by `scripts/relay-ladder-e2e.ts`.
 */
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import type { RelayOverrides } from '../room-relay/conformance';

export const workerScriptPath = fileURLToPath(new URL('./src/index.mjs', import.meta.url));

function bindingsFor(overrides: RelayOverrides): Record<string, string> {
  const b: Record<string, string> = {};
  if (overrides.maxMessageBytes !== undefined)
    b.MAX_MESSAGE_BYTES = String(overrides.maxMessageBytes);
  if (overrides.rateLimitMax !== undefined) b.RATE_LIMIT_MAX = String(overrides.rateLimitMax);
  if (overrides.rateLimitWindowMs !== undefined)
    b.RATE_LIMIT_WINDOW_MS = String(overrides.rateLimitWindowMs);
  if (overrides.maxConnectionsPerRoom !== undefined)
    b.MAX_CONNECTIONS_PER_ROOM = String(overrides.maxConnectionsPerRoom);
  if (overrides.maxTotalConnections !== undefined)
    b.MAX_TOTAL_CONNECTIONS = String(overrides.maxTotalConnections);
  if (overrides.admissionSecret !== undefined) b.ADMISSION_SECRET = overrides.admissionSecret;
  if (overrides.rateLimitBytes !== undefined) b.RATE_LIMIT_BYTES = String(overrides.rateLimitBytes);
  if (overrides.healthSecret !== undefined) b.HEALTH_SECRET = overrides.healthSecret;
  if (overrides.loneTimeoutS !== undefined) b.LONE_TIMEOUT_S = String(overrides.loneTimeoutS);
  if (overrides.maxConnectionsPerIp !== undefined)
    b.MAX_CONNECTIONS_PER_IP = String(overrides.maxConnectionsPerIp);
  return b;
}

export async function bootWorkerRelay(
  overrides: RelayOverrides = {},
  extra: Record<string, string> = {},
  port = 0
) {
  const lines: string[] = [];
  const collect = (stream: NodeJS.ReadableStream) =>
    stream.on('data', (chunk: Buffer) => lines.push(chunk.toString()));
  const mf = new Miniflare({
    modules: true,
    scriptPath: workerScriptPath,
    compatibilityDate: '2026-07-01',
    durableObjects: { ROOMS: 'RoomRelay', LEDGER: 'RelayLedger' },
    bindings: { ...bindingsFor(overrides), ...extra },
    host: '127.0.0.1',
    port,
    handleRuntimeStdio(stdout, stderr) {
      collect(stdout);
      collect(stderr);
    },
  });
  const url = await mf.ready;
  const httpBase = url.origin;
  return {
    mf,
    wsBase: httpBase.replace(/^http/, 'ws'),
    httpBase,
    logs: () => lines.join(''),
    stop: () => mf.dispose(),
    /** Run a room's sweep now: every request to a room sweeps it first (see RoomRelay.fetch). */
    nudge: async (roomId: string) => {
      await (await fetch(`${httpBase}/room/${roomId}`)).arrayBuffer();
    },
  };
}

if (import.meta.main) {
  const port = Number(process.argv[2] ?? 8788);
  const relay = await bootWorkerRelay({}, {}, port);
  console.log(JSON.stringify({ event: 'listening', url: relay.wsBase }));
}
