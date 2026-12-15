# Cynario room relay on Cloudflare

The hosted twin of [`../room-relay/`](../room-relay/). A Cloudflare Worker hands each
`/room/<roomId>` WebSocket to a Durable Object named after that room. The object forwards
frames to the other sockets in the room and stores nothing. It speaks the same wire protocol
as `server.mjs`, so the app's `src/lib/p2p/relayTransport.ts` works against either one
without changes, and the same conformance suite proves it.

## What the relay can and cannot see

- **Cannot see:** Scenario content, titles, names, or the share capability. Every payload is
  sealed in the browser with AES-256-GCM under a key derived from the URL fragment, and the
  fragment never reaches any server.
- **Can see:** the opaque room id, peer ids it mints, frame sizes and timing. Cloudflare, as
  the network, also sees client addresses.
- **Keeps:** nothing. No storage calls apart from the alarm clock (a time, no data), no
  `console` calls (a test enforces both), and the template turns Workers logs off.
- **Forwards:** only `msg`, `ping` and `pong` frames. Anything else is dropped, so one participant
  cannot fake the relay's own `welcome`, `join` or `leave` frames for the others. The app also
  ignores any of those three that carries `from` (relay frames never do).

### Logs can still see room ids and admit tokens

Every socket opens `/room/<roomId>?admit=<token>`. The Worker never logs, but Cloudflare can:
**`wrangler tail` and Workers Logpush (if you enable them) record the request URL**, which
includes the room id and, when `ADMISSION_SECRET` is set, the admit token. Neither reveals
content (the key is in the fragment, which never leaves the browser), but both are metadata you
said you would not keep. Keep `observability` off as the template does, do not enable Logpush
for this Worker, and use `wrangler tail` only briefly while debugging.

## Limits

Same defaults and fail-closed behaviour as the Bun server, set as wrangler `vars`:

| Variable                   | Default | When exceeded                                         |
| -------------------------- | ------- | ----------------------------------------------------- |
| `MAX_MESSAGE_BYTES`        | 17 MiB  | socket closed with 1009, frame not relayed            |
| `RATE_LIMIT_MAX`           | 60      | frames per `RATE_LIMIT_WINDOW_MS`, closed (1008)      |
| `RATE_LIMIT_BYTES`         | 64 MiB  | bytes per `RATE_LIMIT_WINDOW_MS`, closed (1008)       |
| `RATE_LIMIT_WINDOW_MS`     | 10000   |                                                       |
| `MAX_CONNECTIONS_PER_ROOM` | 16      | new socket refused, HTTP 503                          |
| `MAX_TOTAL_CONNECTIONS`    | 500     | new socket refused, HTTP 503                          |
| `ADMISSION_SECRET`         | unset   | secret; HMAC-SHA256(secret, roomId) gate              |
| `ALLOWED_ORIGINS`          | unset   | Worker only; other origins get HTTP 403               |
| `MAX_CONNECTION_AGE_S`     | 43200   | Worker only; older sockets closed                     |
| `IDLE_TIMEOUT_S`           | 120     | Worker only; silent sockets closed (4001) by an alarm |
| `LONE_TIMEOUT_S`           | 180     | socket alone in its room closed (4002), app rejoins   |
| `MAX_CONNECTIONS_PER_IP`   | 64      | per client address, all rooms; HTTP 503 (0 = off)     |
| `HEALTH_SECRET`            | unset   | secret; `/health` shows counts only with this header  |

17 MiB is the largest sealed frame the app sends (a 12 MiB payload, base64url, plus its
envelope). `ADMISSION_SECRET` is for private deployments only. A public static site cannot keep
it secret.

**Concurrent admissions.** A room counts admissions in flight before it awaits anything, and
the global ledger only adds one on admit and takes one away on close, so a burst of
simultaneous sockets cannot pass either cap (the conformance suite opens 12 at once against caps
of 2 and 3).

**Idle sweep.** The app sends `{"type":"heartbeat"}` every 30 seconds. The runtime answers it
(`{"type":"heartbeat-ack"}`) without waking the room. A room with sockets sets an alarm every
`IDLE_TIMEOUT_S / 2` seconds (at most 60) that closes sockets silent for longer than
`IDLE_TIMEOUT_S`, frees their slots, and re-states the room's count to the ledger. Abandoned
sockets therefore cannot hold the global cap.

**Lone sweep.** Heartbeats keep a socket from looking dead, so a script could park heartbeating
sockets in junk rooms. The same alarm (every `min(IDLE_TIMEOUT_S, LONE_TIMEOUT_S) / 2` seconds,
at most 60) closes a socket that has been the only one in its room for longer than
`LONE_TIMEOUT_S`, with code 4002. The time it became alone lives in the socket's attachment, so
it survives hibernation. The app treats 4002 as "rejoin": a host waiting for others opens a new
socket after a short pause and stays reachable. This frees abandoned lone sockets; it does not
stop a script that pairs its own sockets, which is what the per-address cap is for.

**Per-address cap.** A Durable Object only sees its own room, so the per-address count lives in
the global ledger next to the total. On each reserve the room passes Cloudflare's
`CF-Connecting-IP`; the ledger keys the count by HMAC-SHA256 under a random salt it creates in
memory at start, and returns that opaque key for the socket's attachment. The address itself is
never stored, written to storage or logged, and keys cannot be linked across ledger restarts.
Trade-offs: everyone behind one NAT (a school) shares one count, so keep the cap above your
largest room; after a ledger restart, sockets admitted earlier still count under their old key
until they close, so for a while one address can hold up to twice the cap. An edge rate limiting
rule (below) still helps against connection churn, which this cap does not see.

**Ledger cost.** One ledger call per connect, one per disconnect, one per room per alarm. Plain
`/health` does not touch the ledger. At the default 500 connections one ledger object is far
from its limits; shard it only if you raise `MAX_TOTAL_CONNECTIONS` into the thousands.

**Health.** `GET /health` returns `{"ok":true}`. With `HEALTH_SECRET` set
(`bunx wrangler secret put HEALTH_SECRET`), a request carrying the same value in the
`x-cynario-health-key` header also gets `rooms` and `connections`.

### Recommended Cloudflare rate limiting rule

The per-address cap above limits open sockets, not how fast an address opens them. Add one rate
limiting rule on the relay's hostname (Security, WAF, Rate limiting rules; one rule is free):

- **If incoming requests match:** `(http.host eq "relay.example.org" and starts_with(http.request.uri.path, "/room/"))`
- **With the same characteristics:** IP
- **When rate exceeds:** 60 requests per 10 seconds
- **Then take action:** Block, for 10 seconds (the longest the Free plan allows)

60 per 10 seconds leaves room for a classroom joining at once from one office address (many
people can share one public IP). Lower it if your audiences are never behind a shared address.

## Run it locally

```sh
cd relays/room-relay-cloudflare
bun install
bun test conformance.test.ts        # the shared protocol suite, in Miniflare
bun local.ts 8788                   # a local relay at ws://127.0.0.1:8788
```

## Deploy to your own Cloudflare account

```sh
cp wrangler.template.jsonc wrangler.jsonc   # set ALLOWED_ORIGINS and your route
bunx wrangler login
bunx wrangler deploy --config wrangler.jsonc
```

Then point the app at it in `config.json`: `{ "collab": { "relayUrl": "wss://relay.example.org" } }`.
`wrangler.jsonc` is git-ignored so account details never land in the repository.

Without a relay or a relay-required build, absent `config.json` (404 or an unredirected SPA
shell) preserves direct WebRTC. Failed fetches, non-404 HTTP errors, malformed config or a
rejected relay URL block sharing even before the hosted relay is enabled. Once configured,
an unavailable relay does not silently fall back to direct WebRTC. Verify the deployed
endpoint and all three sharing flows across two real networks before enabling it for users.

## Costs

On the Workers Free plan, exceeding a daily limit stops relaying until 00:00 UTC; it never
creates a charge. Idle rooms hibernate and bill no duration.
