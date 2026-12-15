#!/bin/sh
# cynario-up.sh — one-command server bootstrap for Cynario.
#
# WHAT THIS DOES: clones (or reuses) a checkout, generates a working
# cynario.config.json + docker-compose.yml via the project's REAL guided
# wizard (scripts/setup-self-host.mjs / src/lib/selfHostSetup.ts — the exact
# module the app's own validator round-trips), then `docker compose up -d`.
# Nothing here reimplements config generation — that would fork a second,
# drift-prone config path. This script is a thin orchestration shell around
# the existing wizard, the same way the wizard is a thin shell around
# selfHostSetup.ts.
#
# INSPECT BEFORE YOU PIPE IT (do this first, not blind curl|sh):
#   curl -fsSL https://raw.githubusercontent.com/cybersader/cynario/main/scripts/bootstrap/cynario-up.sh -o cynario-up.sh
#   less cynario-up.sh          # read it — it's ~250 lines of POSIX sh, no obfuscation
#   chmod +x cynario-up.sh
#   ./cynario-up.sh
#
# ONLY once you're satisfied, the one-liner is:
#   curl -fsSL https://raw.githubusercontent.com/cybersader/cynario/main/scripts/bootstrap/cynario-up.sh | sh
#
# NON-INTERACTIVE (scripting / CI / container-host provisioning):
#   curl -fsSL .../cynario-up.sh | sh -s -- --yes --port=8080 --with-tracker
#
# Flags (all optional; env var equivalents in brackets):
#   --dir=<path>         Where to clone/reuse the checkout [CYNARIO_DIR] (default ./cynario)
#   --repo-url=<url>     Git remote to clone [CYNARIO_REPO_URL] (default the cybersader/cynario repo)
#   --ref=<branch>       Branch/tag to clone [CYNARIO_REF] (default main)
#   --port=<n>           Host port for the app [CYNARIO_PORT] (default 8080)
#   --with-sso           Put an OIDC reverse-proxy gate in front (compose flavor -> proxy-sso)
#   --with-tracker       Also stand up the self-hosted signaling tracker (relays/signaling-tracker)
#   --with-turn          Also stand up the self-hosted coturn TURN relay (relays/turn)
#   --with-room-relay    Stand up the boring relay instead (relays/room-relay -- the Excalidraw
#                        model: one tiny container, wins live-collab precedence over the tracker)
#   --all                Shorthand for --with-sso --with-tracker --with-turn (NOT room-relay --
#                        it's an alternative to the tracker, not a stackable hardening add-on)
#   --pull               Pull the published image instead of building it locally
#                        (default: build locally -- see the note below)
#   --image-ref=<ref>    Override the image ref used in the generated compose file
#   --yes                Non-interactive: accept every default / skip prompts
#   --no-color           Disable ANSI colors
#   --help               This message
#
# BUILD LOCAL BY DEFAULT, NOT --pull: the generated compose file always
# references an `image:` (never forks a second `build:`-flavored config --
# that's the wizard's own documented toggle, already commented into the
# file it writes). GHCR publishing is a manual, separate release step the
# project hasn't necessarily flipped public for every ref, so defaulting to
# a local `docker build` off the same Dockerfile the image would ship from
# makes THIS script work today, byte-identical either way once GHCR is
# public. Pass --pull once you know the ref you want is actually published.
#
# Requires: docker (with the `compose` plugin), git, curl. A JS runtime
# (bun or node) is used to run the wizard; if neither is on the host, this
# script runs the wizard inside a throwaway `oven/bun:1` container instead
# (the exact image the project's own Dockerfile already builds from) rather
# than teaching yet another install step — docker is already a hard
# requirement, so this adds zero new host dependencies.
set -eu

# ── defaults + flags ─────────────────────────────────────────────────────────

DIR="${CYNARIO_DIR:-./cynario}"
REPO_URL="${CYNARIO_REPO_URL:-https://github.com/cybersader/cynario.git}"
REF="${CYNARIO_REF:-main}"
PORT="${CYNARIO_PORT:-8080}"
WITH_SSO="${CYNARIO_WITH_SSO:-0}"
WITH_TRACKER="${CYNARIO_WITH_TRACKER:-0}"
WITH_TURN="${CYNARIO_WITH_TURN:-0}"
WITH_ROOM_RELAY="${CYNARIO_WITH_ROOM_RELAY:-0}"
NON_INTERACTIVE=0
IMAGE_REF=""
PULL=0
NO_COLOR_FLAG=0

print_help() {
  sed -n '2,55p' "$0" | sed 's/^# \{0,1\}//'
}

for arg in "$@"; do
  case "$arg" in
    --dir=*) DIR="${arg#--dir=}" ;;
    --repo-url=*) REPO_URL="${arg#--repo-url=}" ;;
    --ref=*) REF="${arg#--ref=}" ;;
    --port=*) PORT="${arg#--port=}" ;;
    --image-ref=*) IMAGE_REF="${arg#--image-ref=}" ;;
    --with-sso) WITH_SSO=1 ;;
    --with-tracker) WITH_TRACKER=1 ;;
    --with-turn) WITH_TURN=1 ;;
    --with-room-relay) WITH_ROOM_RELAY=1 ;;
    --all) WITH_SSO=1; WITH_TRACKER=1; WITH_TURN=1 ;;
    --pull) PULL=1 ;;
    --yes|--non-interactive) NON_INTERACTIVE=1 ;;
    --no-color) NO_COLOR_FLAG=1 ;;
    --help|-h) print_help; exit 0 ;;
    *)
      echo "Unrecognized argument: $arg (see --help)" >&2
      exit 1
      ;;
  esac
done

# ── colors (disabled when piped, non-tty, NO_COLOR, or --no-color) ──────────

if [ -t 1 ] && [ "$NO_COLOR_FLAG" -eq 0 ] && [ -z "${NO_COLOR:-}" ]; then
  C_RESET='\033[0m'; C_BOLD='\033[1m'; C_DIM='\033[2m'
  C_RED='\033[31m'; C_GREEN='\033[32m'; C_YELLOW='\033[33m'; C_CYAN='\033[36m'
else
  C_RESET=''; C_BOLD=''; C_DIM=''; C_RED=''; C_GREEN=''; C_YELLOW=''; C_CYAN=''
fi

say()  { printf '%b\n' "$*"; }
info() { say "${C_CYAN}${C_BOLD}==>${C_RESET} $*"; }
ok()   { say "${C_GREEN}  ok${C_RESET} $*"; }
warn() { say "${C_YELLOW}  !!${C_RESET} $*"; }
die()  { say "${C_RED}${C_BOLD}error:${C_RESET} $*" >&2; exit 1; }

# ── an interactive prompt that works even when this script is `curl | sh` ──
# stdin is the pipe in that mode, so reads must come from the controlling
# tty, not fd 0. Falls straight to the default with no prompt at all when
# there is no tty (CI, --yes, docker-piped provisioning).

ask() {
  # ask <prompt> <default> -> prints the answer
  prompt="$1"; default="$2"
  if [ "$NON_INTERACTIVE" -eq 1 ] || [ ! -r /dev/tty ]; then
    printf '%s\n' "$default"
    return 0
  fi
  printf '%b' "  ${prompt} ${C_DIM}[${default}]${C_RESET}: " >/dev/tty
  # shellcheck disable=SC3045 # /dev/tty read, not a bash-only feature here
  IFS= read -r answer </dev/tty || answer=""
  [ -n "$answer" ] && printf '%s\n' "$answer" || printf '%s\n' "$default"
}

ask_yes_no() {
  # ask_yes_no <prompt> <default: y|n> -> prints 1 or 0
  prompt="$1"; default="$2"
  if [ "$NON_INTERACTIVE" -eq 1 ] || [ ! -r /dev/tty ]; then
    case "$default" in y|Y) echo 1 ;; *) echo 0 ;; esac
    return 0
  fi
  suffix="y/N"; [ "$default" = "y" ] && suffix="Y/n"
  printf '%b' "  ${prompt} ${C_DIM}[${suffix}]${C_RESET}: " >/dev/tty
  IFS= read -r answer </dev/tty || answer=""
  [ -z "$answer" ] && answer="$default"
  case "$answer" in y|Y|yes|YES) echo 1 ;; *) echo 0 ;; esac
}

# ── banner ───────────────────────────────────────────────────────────────────

say ""
say "${C_CYAN}  ------------------------------------------------------------${C_RESET}"
say "${C_CYAN}  ${C_RESET}${C_BOLD}Cynario${C_RESET} ${C_CYAN}-- one-command server bootstrap${C_RESET}"
say "${C_CYAN}  ------------------------------------------------------------${C_RESET}"
say "${C_DIM}  Zero infrastructure cost, maximum privacy. This clones the app,${C_RESET}"
say "${C_DIM}  runs the guided config wizard non-interactively, and brings the${C_RESET}"
say "${C_DIM}  stack up with docker compose. Re-run any time -- it's idempotent.${C_RESET}"
say ""

# ── preflight: docker ────────────────────────────────────────────────────────

info "Checking prerequisites"

if ! command -v docker >/dev/null 2>&1; then
  die "docker is not installed. Install Docker Engine first: https://docs.docker.com/engine/install/ (then re-run this script)."
fi

if ! docker compose version >/dev/null 2>&1; then
  die "docker is installed but the 'compose' plugin is missing. Install it: https://docs.docker.com/compose/install/ (then re-run this script)."
fi
ok "docker + docker compose found"

if ! command -v git >/dev/null 2>&1; then
  die "git is not installed. Cynario's guided setup wizard lives in the repo itself (never forked into a shell-only copy), so a checkout is required. Install git and re-run."
fi
ok "git found"

JS_RUNNER=""
if command -v bun >/dev/null 2>&1; then
  JS_RUNNER="bun"
elif command -v node >/dev/null 2>&1 && node "$(dirname "$0")"/../setup-self-host.mjs --help >/dev/null 2>&1; then
  JS_RUNNER="node"
fi
if [ -n "$JS_RUNNER" ]; then
  ok "$JS_RUNNER found -- will run the wizard directly"
else
  warn "no usable bun/node on this host -- will run the wizard inside a throwaway oven/bun:1 container (docker is already required, so this adds no new host dependency)"
  JS_RUNNER="docker-bun"
fi

# ── prompts (skipped entirely under --yes / non-interactive / no tty) ──────

info "A few questions (Enter accepts the default)"
DIR="$(ask "Install directory" "$DIR")"
PORT="$(ask "Host port" "$PORT")"
[ "$WITH_SSO" -eq 0 ] && WITH_SSO="$(ask_yes_no "Put an SSO/OIDC reverse-proxy gate in front?" "n")"
[ "$WITH_ROOM_RELAY" -eq 0 ] && WITH_ROOM_RELAY="$(ask_yes_no "Self-host the boring relay for live collab (Excalidraw model, one tiny container)?" "n")"
[ "$WITH_ROOM_RELAY" -eq 0 ] && [ "$WITH_TRACKER" -eq 0 ] && WITH_TRACKER="$(ask_yes_no "Self-host a signaling tracker (P2P relay) instead?" "n")"
[ "$WITH_TURN" -eq 0 ] && WITH_TURN="$(ask_yes_no "Self-host a TURN relay (hard-NAT WebRTC)?" "n")"

# ── clone or reuse ──────────────────────────────────────────────────────────

info "Preparing the checkout at $DIR"
if [ -f "$DIR/scripts/setup-self-host.mjs" ]; then
  ok "reusing existing checkout ($DIR already has the wizard)"
else
  if [ -e "$DIR" ]; then
    die "$DIR exists but doesn't look like a Cynario checkout (no scripts/setup-self-host.mjs). Pick a different --dir or remove it."
  fi
  git clone --depth 1 --branch "$REF" "$REPO_URL" "$DIR"
  ok "cloned $REPO_URL@$REF -> $DIR"
fi

# Canonicalize to an absolute path NOW, before anything below both `cd`s
# into it AND passes it as --out-dir -- a relative $DIR combined with a
# `cd "$DIR"` subshell would otherwise resolve --out-dir a second time
# relative to the new cwd (writing into $DIR/$DIR instead of $DIR).
DIR="$(cd "$DIR" && pwd)"

# ── run the EXISTING wizard, non-interactively, into that checkout ─────────

FLAVOR="compose"
[ "$WITH_SSO" -eq 1 ] && FLAVOR="proxy-sso"

# See the BUILD LOCAL BY DEFAULT note in the header: default to a ref this
# script builds itself, unless --pull says the ref is really published.
if [ -z "$IMAGE_REF" ] && [ "$PULL" -eq 0 ]; then
  IMAGE_REF="cynario:local"
fi

WIZARD_ARGS="--non-interactive --force --flavor=${FLAVOR} --port=${PORT} --out-dir=${DIR}"
[ "$WITH_TRACKER" -eq 1 ] && WIZARD_ARGS="$WIZARD_ARGS --with-tracker"
[ "$WITH_TURN" -eq 1 ] && WIZARD_ARGS="$WIZARD_ARGS --with-turn"
[ "$WITH_ROOM_RELAY" -eq 1 ] && WIZARD_ARGS="$WIZARD_ARGS --with-room-relay"
[ -n "$IMAGE_REF" ] && WIZARD_ARGS="$WIZARD_ARGS --image-ref=${IMAGE_REF}"

info "Generating config + compose files via the guided wizard"
case "$JS_RUNNER" in
  bun)
    # shellcheck disable=SC2086 # word-splitting is intentional (a flag list)
    (cd "$DIR" && bun run scripts/setup-self-host.mjs $WIZARD_ARGS)
    ;;
  node)
    # shellcheck disable=SC2086
    (cd "$DIR" && node scripts/setup-self-host.mjs $WIZARD_ARGS)
    ;;
  docker-bun)
    # shellcheck disable=SC2086
    docker run --rm -v "$(cd "$DIR" && pwd)":/repo -w /repo oven/bun:1 \
      bun run scripts/setup-self-host.mjs $WIZARD_ARGS
    ;;
esac

# ── the proxy-sso flavor needs real OIDC values a script can't invent ──────

if [ "$WITH_SSO" -eq 1 ]; then
  if [ -f "$DIR/.env.example" ] && [ ! -f "$DIR/.env" ]; then
    cp "$DIR/.env.example" "$DIR/.env"
  fi
  warn "SSO gate generated with PLACEHOLDER OIDC values in $DIR/.env -- edit it with your real issuer URL/client id/secret before this actually authenticates anyone. See docs-site guides/self-hosting/docker#sso--tls-in-front."
fi

# ── bring the stack up ──────────────────────────────────────────────────────

COMPOSE_FILES="-f docker-compose.yml"
[ "$WITH_TRACKER" -eq 1 ] && COMPOSE_FILES="$COMPOSE_FILES -f docker-compose.tracker.yml"
[ "$WITH_TURN" -eq 1 ] && COMPOSE_FILES="$COMPOSE_FILES -f docker-compose.turn.yml"
[ "$WITH_ROOM_RELAY" -eq 1 ] && COMPOSE_FILES="$COMPOSE_FILES -f docker-compose.room-relay.yml"

if [ "$WITH_TURN" -eq 1 ] && [ ! -f "$DIR/turnserver.conf" ]; then
  die "expected the wizard to write $DIR/turnserver.conf -- something went wrong above."
fi

if [ "$PULL" -eq 0 ]; then
  info "Building the app image locally as ${IMAGE_REF} (pass --pull to pull a published ref instead) -- this runs the full bun+astro build, a minute or two on first run"
  docker build -t "$IMAGE_REF" "$DIR"
  ok "built ${IMAGE_REF}"
fi

info "docker compose up -d --build"
# shellcheck disable=SC2086 # COMPOSE_FILES is a deliberate flag list
(cd "$DIR" && docker compose -p cynario $COMPOSE_FILES up -d --build)
ok "stack is up"

# ── verify + next steps ──────────────────────────────────────────────────────

URL="http://localhost:${PORT}"
[ "$FLAVOR" = "proxy-sso" ] && URL="http://localhost:${PORT}"

say ""
info "Verify it"
say "  ${C_CYAN}\$${C_RESET} curl -s -o /dev/null -w '%{http_code}\\n' ${URL}/     ${C_DIM}# expect 200${C_RESET}"
say "  ${C_CYAN}\$${C_RESET} curl -sI ${URL}/ | grep -i content-security-policy   ${C_DIM}# expect a CSP header${C_RESET}"
say "  ${C_CYAN}\$${C_RESET} open ${URL}/ in a browser"
say ""
say "  Or just run the status script, which runs all of the above (and the"
say "  relay probes, if enabled):"
say "  ${C_CYAN}\$${C_RESET} sh $(dirname "$0")/cynario-status.sh --dir=${DIR}"
say ""
say "${C_GREEN}${C_BOLD}Done.${C_RESET} Cynario is running at ${C_BOLD}${URL}${C_RESET}"
say "Tear it down any time with: ${C_CYAN}sh $(dirname "$0")/cynario-down.sh --dir=${DIR}${C_RESET}"
say ""
