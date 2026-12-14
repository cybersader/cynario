#!/usr/bin/env bash
# Cynario test-rig — fabric container orchestrator.
#
# Builds the whole NAT topology as nested `ip netns` namespaces inside this
# one container (see the Dockerfile header for WHY: this sandbox's rootless
# Docker can't forward packets between separate Docker-managed bridge
# networks via a router container, but genuine kernel forwarding BETWEEN
# namespaces this container creates itself works fine — verified
# independently of this rig). Topology, once this script is done setting
# up:
#
#   root netns ("internet"):
#     dummy0 aliases   10.90.0.10 (tracker) 10.90.0.11 (turn) 10.90.0.12 (app)
#     veth-a-root      10.91.0.1   \_ one leg of each client's NAT hop
#     veth-b-root      10.92.0.1   /
#     SNAT: 10.91.0.0/24 -> 10.90.0.21 (client A's "public" identity)
#     SNAT: 10.92.0.0/24 -> 10.90.0.22 (client B's "public" identity)
#
#   ns-client-a (10.91.0.10/24, default route via 10.91.0.1)
#   ns-client-b (10.92.0.10/24, default route via 10.92.0.1)
#
# ns-client-a and ns-client-b have NO route to each other directly — every
# packet either sends toward the shared services, or toward the other
# client during ICE negotiation, is SNAT'd through the root netns first.
# That's the real NAT hop this rig proves traversal (or, in the
# forced-relay scenario, TURN relay) actually happens over.
set -euo pipefail

RIG_DIR=/rig
HANDOFF_DIR=/handoff
CLIENT_A_NS="ns-client-a"
CLIENT_B_NS="ns-client-b"

log() { echo "[fabric] $*"; }

# ── 1. shared-services identity (dummy0) ────────────────────────────────
log "setting up dummy0 (shared-services identity)…"
ip link add dummy0 type dummy
ip link set dummy0 up
ip addr add 10.90.0.1/24 dev dummy0
ip addr add 10.90.0.10/32 dev dummy0 # tracker
ip addr add 10.90.0.11/32 dev dummy0 # turn
ip addr add 10.90.0.12/32 dev dummy0 # static-app

# ── 2. forwarding ────────────────────────────────────────────────────────
# docker-compose.yml sets this via `sysctls:` (authoritative, applied
# before this script runs) — this both double-checks it and fails loudly
# if it somehow isn't set, rather than silently running an NAT rig that
# can't actually forward anything.
if [ "$(cat /proc/sys/net/ipv4/ip_forward)" != "1" ]; then
  echo "[fabric] ip_forward is not 1 — check docker-compose.yml's sysctls: for this service" >&2
  exit 1
fi
iptables -P FORWARD ACCEPT

# ── 3. one netns + veth pair per client ──────────────────────────────────
setup_client_netns() {
  local ns="$1" root_ip="$2" ns_ip="$3" veth_root="$4" veth_ns="$5"
  log "creating ${ns} (${ns_ip} via ${root_ip})…"
  ip netns add "${ns}"
  ip link add "${veth_root}" type veth peer name "${veth_ns}"
  ip link set "${veth_ns}" netns "${ns}"
  ip addr add "${root_ip}/24" dev "${veth_root}"
  ip link set "${veth_root}" up
  ip netns exec "${ns}" ip addr add "${ns_ip}/24" dev "${veth_ns}"
  ip netns exec "${ns}" ip link set "${veth_ns}" up
  ip netns exec "${ns}" ip link set lo up
  ip netns exec "${ns}" ip route add default via "${root_ip}"
}

setup_client_netns "${CLIENT_A_NS}" 10.91.0.1 10.91.0.10 veth-a-root veth-a-ns
setup_client_netns "${CLIENT_B_NS}" 10.92.0.1 10.92.0.10 veth-b-root veth-b-ns

# ── 4. NAT — each client gets its own distinct "public" identity ────────
log "configuring SNAT (client A -> 10.90.0.21, client B -> 10.90.0.22)…"
iptables -t nat -A POSTROUTING -s 10.91.0.0/24 ! -d 10.91.0.0/24 -j SNAT --to-source 10.90.0.21
iptables -t nat -A POSTROUTING -s 10.92.0.0/24 ! -d 10.92.0.0/24 -j SNAT --to-source 10.90.0.22

# ── 5. start the shared "internet" services in the root netns ──────────
mkdir -p /handoff /var/log
log "starting nginx (static app, 10.90.0.12:80)…"
nginx -c /etc/nginx/nginx-fabric.conf

log "starting the signaling tracker (10.90.0.10:8000)…"
bittorrent-tracker --ws --http --port 8000 --stats >/var/log/tracker.log 2>&1 &

log "starting coturn (10.90.0.11:3478)…"
# Redirect coturn's own stdout straight to the file the TURN-relay proof
# greps below — more reliable than coturn's `log-file=` directive, which
# in testing left the configured file empty (a buffering/flush timing gap)
# even though the exact same session-summary lines appear on stdout
# immediately.
turnserver -c /etc/turnserver.conf >/var/log/turnserver.log 2>&1 &

wait_for_tcp() {
  local host="$1" port="$2" label="$3"
  local i=0
  while ! curl -s --max-time 1 -o /dev/null "http://${host}:${port}/" 2>/dev/null; do
    i=$((i + 1))
    if [ "${i}" -ge 30 ]; then
      echo "[fabric] ${label} (${host}:${port}) never came up" >&2
      return 1
    fi
    sleep 1
  done
  log "${label} is up."
}
wait_for_tcp 10.90.0.12 80 "static-app"
wait_for_tcp 10.90.0.10 8000 "tracker"

# ── 6. run both browser sessions, each confined to its own netns ───────
log "starting client A session (ns-client-a)…"
ip netns exec "${CLIENT_A_NS}" env ROLE=A STATIC_APP_URL=http://10.90.0.12 HANDOFF_DIR="${HANDOFF_DIR}" \
  node "${RIG_DIR}/nat-session.mjs" >/var/log/client-a.log 2>&1 &
A_PID=$!

log "starting client B session (ns-client-b)…"
ip netns exec "${CLIENT_B_NS}" env ROLE=B STATIC_APP_URL=http://10.90.0.12 HANDOFF_DIR="${HANDOFF_DIR}" \
  node "${RIG_DIR}/nat-session.mjs" >/var/log/client-b.log 2>&1 &
B_PID=$!

A_EXIT=0
B_EXIT=0
wait "${A_PID}" || A_EXIT=$?
wait "${B_PID}" || B_EXIT=$?

echo "--- client A log ---"
cat /var/log/client-a.log
echo "--- client B log ---"
cat /var/log/client-b.log
log "client A exit: ${A_EXIT}  client B exit: ${B_EXIT}"

# ── 7. the TURN-relay proof (relay scenario only) ───────────────────────
TURN_OK=0
if [ "${ASSERT_TURN_RELAY:-0}" = "1" ]; then
  echo "--- coturn log ---"
  cat /var/log/turnserver.log 2>/dev/null || true
  echo "-------------------"
  # Real coturn log format (confirmed against this exact build): a
  # successful Allocate request logs "session <id>: realm=<r> user=<u>:
  # incoming packet ALLOCATE processed, success". Count DISTINCT session
  # ids (not raw line matches — coturn logs some lines twice, and a
  # session can re-ALLOCATE on refresh) so this counts allocations, not
  # log verbosity. Two distinct allocating sessions (one per peer) is the
  # minimum a genuine two-party relayed connection produces.
  allocations="$(
    grep 'ALLOCATE processed, success' /var/log/turnserver.log 2>/dev/null \
      | grep -oE 'session [0-9a-f]+' | sort -u | wc -l
  )"
  log "coturn distinct allocating sessions found: ${allocations:-0}"
  if [ "${allocations:-0}" -lt 2 ]; then
    echo "[fabric] TURN-relay proof FAILED — expected >=2 allocations (one per peer)." >&2
    TURN_OK=1
  else
    log "TURN-relay proof: coturn logged ${allocations} allocation(s) for this forced-relay session."
  fi
fi

if [ "${A_EXIT}" != "0" ] || [ "${B_EXIT}" != "0" ] || [ "${TURN_OK}" != "0" ]; then
  log "SCENARIO FAILED."
  exit 1
fi
log "SCENARIO GREEN."
