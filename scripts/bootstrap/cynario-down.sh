#!/bin/sh
# cynario-down.sh — tear down a stack brought up by cynario-up.sh.
#
# Inspect before you pipe it (same posture as cynario-up.sh):
#   curl -fsSL https://raw.githubusercontent.com/cybersader/cynario/main/scripts/bootstrap/cynario-down.sh -o cynario-down.sh
#   less cynario-down.sh && chmod +x cynario-down.sh && ./cynario-down.sh
#
# Usage:
#   sh cynario-down.sh [--dir=./cynario] [--volumes] [--yes]
#
# Flags:
#   --dir=<path>   The checkout cynario-up.sh created [CYNARIO_DIR] (default ./cynario)
#   --volumes      Also remove any named volumes (docker compose down -v).
#                  Cynario's own compose files use bind mounts, not named
#                  volumes, so this is usually a no-op for the app itself --
#                  it matters if you've layered your own volumes on top.
#                  Always confirmed unless --yes is also given.
#   --yes          Skip the confirmation prompt (required for volume removal
#                  in non-interactive/CI use).
#   --no-color     Disable ANSI colors
#   --help         This message
set -eu

DIR="${CYNARIO_DIR:-./cynario}"
WITH_VOLUMES=0
ASSUME_YES=0
NO_COLOR_FLAG=0

print_help() {
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
}

for arg in "$@"; do
  case "$arg" in
    --dir=*) DIR="${arg#--dir=}" ;;
    --volumes) WITH_VOLUMES=1 ;;
    --yes|-y) ASSUME_YES=1 ;;
    --no-color) NO_COLOR_FLAG=1 ;;
    --help|-h) print_help; exit 0 ;;
    *) echo "Unrecognized argument: $arg (see --help)" >&2; exit 1 ;;
  esac
done

if [ -t 1 ] && [ "$NO_COLOR_FLAG" -eq 0 ] && [ -z "${NO_COLOR:-}" ]; then
  C_RESET='\033[0m'; C_BOLD='\033[1m'
  C_RED='\033[31m'; C_GREEN='\033[32m'; C_YELLOW='\033[33m'; C_CYAN='\033[36m'
else
  C_RESET=''; C_BOLD=''
  C_RED=''; C_GREEN=''; C_YELLOW=''; C_CYAN=''
fi

say()  { printf '%b\n' "$*"; }
info() { say "${C_CYAN}${C_BOLD}==>${C_RESET} $*"; }
ok()   { say "${C_GREEN}  ok${C_RESET} $*"; }
die()  { say "${C_RED}${C_BOLD}error:${C_RESET} $*" >&2; exit 1; }

[ -d "$DIR" ] || die "$DIR does not exist -- nothing to tear down (pass --dir if you used a custom one)."
[ -f "$DIR/docker-compose.yml" ] || die "$DIR/docker-compose.yml not found -- this doesn't look like a cynario-up.sh checkout."

COMPOSE_FILES="-f docker-compose.yml"
[ -f "$DIR/docker-compose.tracker.yml" ] && COMPOSE_FILES="$COMPOSE_FILES -f docker-compose.tracker.yml"
[ -f "$DIR/docker-compose.turn.yml" ] && COMPOSE_FILES="$COMPOSE_FILES -f docker-compose.turn.yml"
[ -f "$DIR/docker-compose.room-relay.yml" ] && COMPOSE_FILES="$COMPOSE_FILES -f docker-compose.room-relay.yml"

if [ "$WITH_VOLUMES" -eq 1 ] && [ "$ASSUME_YES" -eq 0 ]; then
  printf '%b' "${C_YELLOW}This will run 'docker compose down -v', removing any named volumes. Continue? [y/N]: ${C_RESET}"
  if [ -r /dev/tty ]; then
    IFS= read -r reply </dev/tty || reply=""
  else
    IFS= read -r reply || reply=""
  fi
  case "$reply" in
    y|Y|yes|YES) : ;;
    *) die "aborted -- re-run without --volumes to keep volumes, or with --yes to skip this prompt." ;;
  esac
fi

if [ "$WITH_VOLUMES" -eq 1 ]; then
  info "docker compose down -v in $DIR"
else
  info "docker compose down in $DIR"
fi
if [ "$WITH_VOLUMES" -eq 1 ]; then
  # shellcheck disable=SC2086
  (cd "$DIR" && docker compose -p cynario $COMPOSE_FILES down -v)
else
  # shellcheck disable=SC2086
  (cd "$DIR" && docker compose -p cynario $COMPOSE_FILES down)
fi
ok "stack stopped and containers removed"
say ""
say "${C_GREEN}${C_BOLD}Done.${C_RESET} The checkout at ${C_BOLD}${DIR}${C_RESET} is untouched -- bring it back up any time with cynario-up.sh (same --dir)."
