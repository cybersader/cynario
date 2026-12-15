# Cynario NAT-realistic P2P test rig

Proves the thing that can't be proven on one host: that live-collaboration
P2P sessions (`src/lib/p2p/`) actually traverse NAT, and that a self-hosted
TURN relay (`relays/turn/`) actually gets used when direct/STUN paths are
unavailable — not just "configured," but _used_, verified against real
coturn server logs.

```bash
bun run test:nat                      # both scenarios, teardown, exit 0/1
test-rig/run.sh --scenario direct     # only the plain NAT-traversal scenario
test-rig/run.sh --scenario relay      # only the forced-TURN-relay scenario
test-rig/run.sh --keep-on-fail        # leave the container up on failure, for debugging
```

Nothing here is used by, or leaks into, the app's own production Dockerfile
or images — this is a self-contained sibling to `relays/`.

## The two scenarios

1. **`direct`** — client A starts a live session, client B joins via the
   share link, both browsers run over the rig's real NAT topology (see
   below). Asserts bidirectional live sync: A edits the title, B's input
   updates without B doing anything, then the reverse.
2. **`relay`** — identical flow, but the deploy config sets
   `collab.testOnlyIceTransportPolicy: 'relay'` (a test-only hook added to
   `src/lib/deployConfig.ts`/`collabTransport.ts`, default OFF everywhere
   else), forcing every `RTCPeerConnection` to relay-only ICE candidates.
   The session can **only** complete if TURN relay genuinely works — with
   this policy set, a direct or STUN-reflexive path isn't even attempted.
   `run.sh`'s TURN-relay proof additionally greps coturn's own log for
   distinct sessions that completed a real `ALLOCATE` — requires **≥2**
   (one per peer). Both checks have to pass: the sync succeeding under a
   forced-relay policy, _and_ coturn's log showing the allocations that
   made it possible.

## The topology (as designed)

```
  internet (an isolated network)
    ├── tracker      self-hosted signaling tracker (relays/signaling-tracker/)
    ├── turn         coturn TURN relay (relays/turn/, same image family)
    ├── static-app   the built app, served over nginx
    └── nat-gateway-a / nat-gateway-b   two small NAT-gateway containers
          (plain iptables MASQUERADE — the whole job a home router does)

  client-a-lan                         client-b-lan
    └── client-a (Playwright)            └── client-b (Playwright)
```

`client-a` and `client-b` are never on the same network and never on
`internet` directly — every packet either sends to the tracker, TURN
server, static app, or (crucially) to _each other_ during ICE negotiation
crosses its own NAT gateway's MASQUERADE first. That NAT hop is the whole
point: it's what makes this NAT-_realistic_ rather than same-host loopback
(`scripts/collab-e2e.ts`, which is real but has both peers on one machine
with no NAT in the path at all).

## How this actually runs (read this before changing the topology)

**The design above is NOT what `docker-compose.yml` builds.** It's kept
here as the intended shape for a normal (rootful) Docker host — a real
Linux server, most CI runners, Docker Desktop's own VM. This repo's dev
sandbox runs **rootless Docker** (`docker info` → `Context: rootless`,
`rootlesskit --net=slirp4netns`), and its userspace network backend does
**not** forward IP packets between two separate Docker-managed bridge
networks via a third (router) container.

This was verified independently of this rig, not assumed: a minimal
3-container reproduction — one router container with legs on two
plain `docker network create` networks, MASQUERADE configured and
confirmed present, `ip_forward=1` confirmed set — showed the ICMP/TCP
packet leaving the sender's own interface (`tcpdump` on the sender's
`eth0` sees it go out) and simply never arriving at the router container's
matching interface (`tcpdump` there sees nothing, on any protocol, with or
without `internal: true` on the networks). ARP resolves fine (pure L2). A
direct address on the router's own IP works fine (single-bridge, no
forwarding needed). Only the case that requires this sandbox's rootlesskit
to forward a packet from one of its bridges to another, through a
container, fails — silently, no error, no log, just packet loss.

What **does** work in the same sandbox: real Linux network namespaces
(`ip netns add`) created **inside** one container's own namespace tree,
wired with veth pairs and routed with real `iptables` `SNAT`/MASQUERADE —
0% packet loss, genuine kernel forwarding, confirmed with the same
ICMP/tcpdump method. The namespaces just have to be nested inside a
container's own PID/mount/net namespace hierarchy (needs `CAP_SYS_ADMIN`
for `ip netns add` itself, plus `CAP_NET_ADMIN`/`CAP_NET_RAW` for the
veth/iptables work) rather than being separate Docker-managed bridges the
rootless backend has to stitch together.

So `test-rig/fabric/` builds the diagram above as **nested namespaces
inside one privileged container** instead of as five networked containers:

```
  fabric container
    root netns ("internet"):
      dummy0 aliases: 10.90.0.10 (tracker) 10.90.0.11 (turn) 10.90.0.12 (app)
      veth-a-root 10.91.0.1  \_ one leg of each client's NAT hop
      veth-b-root 10.92.0.1  /
      SNAT: 10.91.0.0/24 -> 10.90.0.21  (client A's "public" identity)
      SNAT: 10.92.0.0/24 -> 10.90.0.22  (client B's "public" identity)
    ns-client-a  10.91.0.10/24, default route via 10.91.0.1, runs client A's
                 Playwright session (`ip netns exec ns-client-a node ...`)
    ns-client-b  10.92.0.10/24, default route via 10.92.0.1, same for B
```

`ns-client-a` and `ns-client-b` have no route to each other — every packet
either namespace sends toward the shared services, or toward the other
client during ICE negotiation, is SNAT'd through the root namespace first.
That's still a real NAT hop, real iptables `SNAT` (not a generic
MASQUERADE, so each client gets a distinct, stable apparent "public"
address — closer to how two different home routers would look, and
clearer in logs than an interface-dependent MASQUERADE would be), and a
real coturn TURN relay — the same properties the original design has, just
inside one container's namespace tree instead of five networked ones.

If this rig is ever run on a normal rootful Docker host, the original
multi-container design is very likely to work as documented above and
would be the better default there (smaller, more auditable, more clearly
capability-scoped per container) — this fabric-container adaptation is
specifically a workaround for what this sandbox's rootless networking
can't do, not a claim that it's the better design in general.

## Two things this pass had to work around

Both fixed in `test-rig/fabric/nat-session.mjs` — worth knowing if this
rig ever needs debugging again.

- **Web Crypto needs a secure context.** The app's share-link encryption
  (`src/lib/crypto.ts`) uses `crypto.subtle`, which browsers only expose in
  a secure context — `https:`, or Chromium's special-cased `http://localhost`.
  This rig serves the app from a private test IP over plain
  `http://`, so without help `crypto.subtle` is `undefined` and the Share
  modal's "Start live session" button silently never renders (its `build()`
  throws, `phase` never reaches `'ready'`). Fixed by launching Chromium
  with `--unsafely-treat-insecure-origin-as-secure=<the app's origin>` —
  Chromium's own supported escape hatch for exactly this situation.
- **Playwright's default headless launch doesn't honor that flag.** This
  Playwright version's `chromium.launch()` resolves to a separate
  "headless shell" binary by default, which ignores
  `--unsafely-treat-insecure-origin-as-secure` even though it accepts the
  argument without error. Confirmed by direct comparison in this exact
  image: identical args, the headless-shell binary leaves `crypto.subtle`
  undefined, the full `chrome` binary doesn't. Fixed by requesting
  `channel: 'chromium'` in `chromium.launch()`, which forces the full
  binary.

## Files

- `docker-compose.yml` — one service, `fabric`.
- `fabric/Dockerfile` — multi-stage: reuses the project's own build stage
  (`bun install` + `astro build`, byte-identical to production) then layers
  nginx/coturn/the tracker/Playwright onto the base image.
- `fabric/entrypoint.sh` — builds the nested-namespace topology, starts the
  three shared services, runs both browser sessions, asserts, exits with
  the combined result. This is the file to read to understand exactly what
  the rig does.
- `fabric/nat-session.mjs` — one browser session's half of the flow (role
  `A` or `B`, chosen by env var), coordinating with its counterpart via
  files under `/handoff` (a plain directory inside the one container — not
  network traffic, since the whole point is that these two "clients" can't
  reach each other except through the NAT/TURN path being tested).
- `fabric/nginx-fabric.conf`, `fabric/turnserver.conf` — trimmed configs
  for the two servers, addressed per the topology above.
- `scenarios/config.direct.json`, `scenarios/config.relay.json` — the
  `cynario.config.json`-shaped deploy config mounted at
  `/var/www/cynario/config.json` for each scenario; `config.relay.json` is
  the only one that sets `testOnlyIceTransportPolicy: 'relay'`.
- `run.sh` — one command, both scenarios, teardown, `bun run test:nat`'s
  target.

## Gates this gives you

- `bun run test:nat` green (both scenarios) — real bidirectional live sync
  over genuine kernel NAT, and real forced-TURN-relay sync with coturn log
  confirmation.
- `scripts/collab-e2e.ts` (`bun run test:collab`) stays the same-host proof
  it always was — this rig doesn't replace it, it adds the cross-network
  case that test structurally cannot cover on one machine.
- `docs-site/src/content/docs/guides/self-hosting/turn-server.mdx`'s "what
  was tested" section is updated to point at this rig as the closed loop on
  its previously-named gap ("an actual relayed session between two peers on
  two real, separate networks").
