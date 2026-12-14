#!/bin/sh
# cynario-status.sh — health check for a stack brought up by cynario-up.sh.
#
# Inspect before you pipe it (same posture as cynario-up.sh):
#   curl -fsSL https://raw.githubusercontent.com/cybersader/cynario/main/scripts/bootstrap/cynario-status.sh -o cynario-status.sh
#   less cynario-status.sh && chmod +x cynario-status.sh && ./cynario-status.sh
#
# Usage:
#   sh cynario-status.sh [--dir=./cynario]
#
# Checks: containers up per `docker compose ps`, the app answers on its
# host port with a 200 + the CSP header, and -- if enabled -- the
# signaling-tracker stats endpoint and a TURN STUN probe, reusing the exact
# verify commands from knowledge-base/03-reference/relay-signaling-tracker-ops.md
# and relay-turn-server-ops.md (the ones a sibling agent ran and recorded).
#
# Exit code: 0 if every applicable check passes, 1 if any fails.
#
# Flags:
#   --dir=<path>   The checkout cynario-up.sh created [CYNARIO_DIR] (default ./cynario)
#   --no-color     Disable ANSI colors
#   --help         This message
set -eu

DIR="${CYNARIO_DIR:-./cynario}"
NO_COLOR_FLAG=0

print_help() {
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
}

for arg in "$@"; do
  case "$arg" in
    --dir=*) DIR="${arg#--dir=}" ;;
    --no-color) NO_COLOR_FLAG=1 ;;
    --help|-h) print_help; exit 0 ;;
    *) echo "Unrecognized argument: $arg (see --help)" >&2; exit 1 ;;
  esac
done

if [ -t 1 ] && [ "$NO_COLOR_FLAG" -eq 0 ] && [ -z "${NO_COLOR:-}" ]; then
  C_RESET='\033[0m'; C_BOLD='\033[1m'
  C_RED='\033[31m'; C_GREEN='\033[32m'; C_CYAN='\033[36m'
else
  C_RESET=''; C_BOLD=''
  C_RED=''; C_GREEN=''; C_CYAN=''
fi

say()  { printf '%b\n' "$*"; }
info() { say "${C_CYAN}${C_BOLD}==>${C_RESET} $*"; }
pass() { say "  ${C_GREEN}PASS${C_RESET}  $*"; }
fail() { say "  ${C_RED}FAIL${C_RESET}  $*"; FAILED=1; }
die()  { say "${C_RED}${C_BOLD}error:${C_RESET} $*" >&2; exit 1; }

FAILED=0

[ -d "$DIR" ] || die "$DIR does not exist (pass --dir if you used a custom one)."
[ -f "$DIR/docker-compose.yml" ] || die "$DIR/docker-compose.yml not found -- this doesn't look like a cynario-up.sh checkout."

HAS_TRACKER=0
HAS_TURN=0
HAS_ROOM_RELAY=0
[ -f "$DIR/docker-compose.tracker.yml" ] && HAS_TRACKER=1
[ -f "$DIR/docker-compose.turn.yml" ] && HAS_TURN=1
[ -f "$DIR/docker-compose.room-relay.yml" ] && HAS_ROOM_RELAY=1

COMPOSE_FILES="-f docker-compose.yml"
[ "$HAS_TRACKER" -eq 1 ] && COMPOSE_FILES="$COMPOSE_FILES -f docker-compose.tracker.yml"
[ "$HAS_TURN" -eq 1 ] && COMPOSE_FILES="$COMPOSE_FILES -f docker-compose.turn.yml"
[ "$HAS_ROOM_RELAY" -eq 1 ] && COMPOSE_FILES="$COMPOSE_FILES -f docker-compose.room-relay.yml"

# The app's host port -- read back off the first 'HOST:CONTAINER' ports
# mapping in the generated compose file (works for both the compose flavor,
# where it's the app's own port, and proxy-sso, where it's the auth-proxy's
# public port -- either way it's the entrypoint a user actually hits).
PORT="$(grep -oE "[0-9]+:[0-9]+" "$DIR/docker-compose.yml" | head -1 | cut -d: -f1)"
[ -n "$PORT" ] || PORT=8080

info "Containers (docker compose ps)"
# shellcheck disable=SC2086
(cd "$DIR" && docker compose -p cynario $COMPOSE_FILES ps)
say ""

info "The app answers"
URL="http://localhost:${PORT}"
CODE="$(curl -s -o /dev/null -w '%{http_code}' "${URL}/" || echo '000')"
if [ "$CODE" = "200" ]; then
  pass "GET ${URL}/ -> 200"
else
  fail "GET ${URL}/ -> ${CODE} (expected 200)"
fi

if curl -sI "${URL}/" 2>/dev/null | grep -qi 'content-security-policy'; then
  pass "Content-Security-Policy header present"
else
  fail "Content-Security-Policy header missing"
fi

if [ -f "$DIR/cynario.config.json" ]; then
  CFG_CODE="$(curl -s -o /dev/null -w '%{http_code}' "${URL}/config.json" || echo '000')"
  if [ "$CFG_CODE" = "200" ]; then
    pass "GET ${URL}/config.json -> 200 (your config is mounted and served)"
  else
    fail "GET ${URL}/config.json -> ${CFG_CODE} (expected 200 -- config.json was generated but isn't loading)"
  fi
fi

if [ "$HAS_TRACKER" -eq 1 ]; then
  say ""
  info "Signaling tracker (relays/signaling-tracker verify command)"
  TPORT="$(grep -oE "[0-9]+:8000" "$DIR/docker-compose.tracker.yml" | head -1 | cut -d: -f1)"
  [ -n "$TPORT" ] || TPORT=8000
  if curl -s "http://localhost:${TPORT}/stats.json" 2>/dev/null | grep -q '"torrents"'; then
    pass "curl http://localhost:${TPORT}/stats.json -> a torrents-key JSON stats object"
  else
    fail "curl http://localhost:${TPORT}/stats.json -> no valid stats response"
  fi
fi

if [ "$HAS_TURN" -eq 1 ]; then
  say ""
  info "TURN relay (relays/turn verify command)"
  # shellcheck disable=SC2086
  if (cd "$DIR" && docker compose -p cynario $COMPOSE_FILES exec -T cynario-turn \
      turnutils_stunclient -p 3478 127.0.0.1 2>/dev/null | grep -qi 'reflexive addr'); then
    pass "turnutils_stunclient reports a UDP reflexive address"
  else
    fail "turnutils_stunclient did not report a reflexive address -- is cynario-turn healthy?"
  fi
fi

if [ "$HAS_ROOM_RELAY" -eq 1 ]; then
  say ""
  info "Boring relay (relays/room-relay verify command)"
  RPORT="$(grep -oE "[0-9]+:8787" "$DIR/docker-compose.room-relay.yml" | head -1 | cut -d: -f1)"
  [ -n "$RPORT" ] || RPORT=8787
  if curl -s "http://localhost:${RPORT}/health" 2>/dev/null | grep -q '"ok":true'; then
    pass "curl http://localhost:${RPORT}/health -> {\"ok\":true,...}"
  else
    fail "curl http://localhost:${RPORT}/health -> no healthy response"
  fi
fi

say ""
if [ "$FAILED" -eq 0 ]; then
  say "${C_GREEN}${C_BOLD}All checks passed.${C_RESET} Cynario is up at ${C_BOLD}${URL}/${C_RESET}"
  exit 0
else
  say "${C_RED}${C_BOLD}Some checks failed${C_RESET} -- see FAIL lines above."
  exit 1
fi
