/**
 * Pure configuration and protocol constants for the Cloudflare room relay.
 * Kept apart from `index.mjs` (which imports `cloudflare:workers`) so tests
 * running outside workerd can read the same defaults the Worker uses.
 */

/** The only client frame types the relay forwards. Matches server.mjs. */
export const FORWARDED_TYPES = new Set(['msg', 'ping', 'pong']);

/** Exact text of the client keepalive and its reply. Matches relayTransport.ts. */
export const HEARTBEAT_FRAME = '{"type":"heartbeat"}';
export const HEARTBEAT_ACK = '{"type":"heartbeat-ack"}';

/** Header that unlocks counts on /health when HEALTH_SECRET is set. */
export const HEALTH_HEADER = 'x-cynario-health-key';

/** Read one numeric limit from env with the Bun server's default. */
function num(env, key, fallback) {
  const raw = env?.[key];
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function secret(env, key) {
  return typeof env?.[key] === 'string' && env[key].trim() ? env[key].trim() : null;
}

export function readConfig(env) {
  return {
    maxMessageBytes: num(env, 'MAX_MESSAGE_BYTES', 17 * 1024 * 1024),
    maxConnectionsPerRoom: num(env, 'MAX_CONNECTIONS_PER_ROOM', 16),
    maxTotalConnections: num(env, 'MAX_TOTAL_CONNECTIONS', 500),
    rateLimitMax: num(env, 'RATE_LIMIT_MAX', 60),
    rateLimitWindowMs: num(env, 'RATE_LIMIT_WINDOW_MS', 10_000),
    rateLimitBytes: num(env, 'RATE_LIMIT_BYTES', 64 * 1024 * 1024),
    maxConnectionAgeMs: num(env, 'MAX_CONNECTION_AGE_S', 12 * 60 * 60) * 1000,
    idleTimeoutMs: num(env, 'IDLE_TIMEOUT_S', 120) * 1000,
    loneTimeoutMs: num(env, 'LONE_TIMEOUT_S', 180) * 1000,
    maxConnectionsPerIp: num(env, 'MAX_CONNECTIONS_PER_IP', 64),
    admissionSecret: secret(env, 'ADMISSION_SECRET'),
    healthSecret: secret(env, 'HEALTH_SECRET'),
    allowedOrigins:
      typeof env?.ALLOWED_ORIGINS === 'string' && env.ALLOWED_ORIGINS.trim()
        ? env.ALLOWED_ORIGINS.split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : null,
  };
}

/** How often a room with sockets wakes to sweep idle, aged and lone ones. */
export function sweepIntervalMs(config) {
  const idle = config.idleTimeoutMs || 120_000;
  const lone = config.loneTimeoutMs || idle;
  return Math.min(60_000, Math.max(250, Math.floor(Math.min(idle, lone) / 2)));
}

/** Close code for a socket left alone in its room past LONE_TIMEOUT_S. Matches server.mjs and relayTransport.ts. */
export const LONE_CLOSE_CODE = 4002;

/**
 * Exact UTF-8 size of a frame, the same number Bun's Buffer.byteLength gives,
 * so both relays charge the frame cap and the byte budget alike. A string
 * whose UTF-16 length already exceeds `limit` is over it in bytes too, so it
 * is refused without encoding.
 */
const utf8 = new TextEncoder();
export function frameBytes(raw, limit) {
  if (typeof raw !== 'string') return raw.byteLength;
  if (raw.length > limit) return raw.length;
  return utf8.encode(raw).byteLength;
}
