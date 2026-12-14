#!/usr/bin/env bash
# Cynario NAT-realistic P2P test rig — one command, two scenarios, zero
# leftovers. See test-rig/README.md for the topology and why this rig runs
# as one `fabric` container (nested `ip netns`, not several networked
# containers — this dev sandbox's rootless Docker can't forward packets
# between separate Docker bridge networks via a router container).
#
#   bun run test:nat
#   test-rig/run.sh
#   test-rig/run.sh --scenario direct   # only the plain NAT-traversal scenario
#   test-rig/run.sh --scenario relay    # only the forced-TURN-relay scenario
#   test-rig/run.sh --keep-on-fail      # skip teardown if a scenario fails (debugging)
#
# Each scenario gets its own full `compose up` → wait → `compose down -v`
# cycle — nothing survives between scenarios or past the end of this
# script, on success or failure (unless --keep-on-fail is passed).
set -euo pipefail

RIG_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE="${RIG_DIR}/docker-compose.yml"
PROJECT_NAME="cynario-test-rig"
SCENARIO_TIMEOUT_S=180

SCENARIOS=(direct relay)
KEEP_ON_FAIL=0

while [ $# -gt 0 ]; do
  case "$1" in
    --scenario)
      SCENARIOS=("$2")
      shift 2
      ;;
    --keep-on-fail)
      KEEP_ON_FAIL=1
      shift
      ;;
    *)
      echo "unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

compose() {
  docker compose -f "${COMPOSE_FILE}" -p "${PROJECT_NAME}" "$@"
}

teardown() {
  echo "→ tearing down (the fabric container; its nested namespaces die with it)…"
  compose down --remove-orphans --timeout 10 || true
}

# Set by run_scenario when a scenario fails AND --keep-on-fail was passed —
# tells the loop to stop and tells the exit trap to skip its own teardown.
KEPT_STACK_UP=0

# Belt-and-suspenders: `compose down` is idempotent, so calling it again
# here even after run_scenario already tore down is harmless — this trap
# exists for the one case run_scenario's own teardown can't cover: a
# Ctrl-C or unexpected error while a scenario is still mid-flight.
# shellcheck disable=SC2317 # only called indirectly via `trap ... EXIT` below
on_exit() {
  if [ "${KEPT_STACK_UP}" = "1" ]; then
    echo "→ --keep-on-fail: leaving the container up for inspection (not torn down)."
    return
  fi
  teardown
}
trap on_exit EXIT

run_scenario() {
  local scenario="$1"
  local config_file="${RIG_DIR}/scenarios/config.${scenario}.json"
  if [ ! -f "${config_file}" ]; then
    echo "✗ no such scenario config: ${config_file}" >&2
    return 1
  fi

  echo ""
  echo "========================================================================"
  echo "SCENARIO: ${scenario}  (config: scenarios/config.${scenario}.json)"
  echo "========================================================================"

  export SCENARIO_CONFIG="${config_file}"
  export ASSERT_TURN_RELAY=0
  if [ "${scenario}" = "relay" ]; then
    ASSERT_TURN_RELAY=1
  fi

  echo "→ building + running the fabric container (up to ${SCENARIO_TIMEOUT_S}s)…"
  local fabric_exit=0
  timeout "${SCENARIO_TIMEOUT_S}" docker compose -f "${COMPOSE_FILE}" -p "${PROJECT_NAME}" up --build --exit-code-from fabric fabric \
    || fabric_exit=$?

  if [ "${fabric_exit}" != "0" ] && [ "${KEEP_ON_FAIL}" = "1" ]; then
    echo "✗ SCENARIO ${scenario} — FAILED (--keep-on-fail: leaving the container up, not tearing down)"
    KEPT_STACK_UP=1
    return 1
  fi

  teardown

  if [ "${fabric_exit}" != "0" ]; then
    echo "✗ SCENARIO ${scenario} — FAILED (fabric exit code ${fabric_exit})"
    return 1
  fi
  echo "✓ SCENARIO ${scenario} — GREEN"
}

overall_ok=0
for scenario in "${SCENARIOS[@]}"; do
  if ! run_scenario "${scenario}"; then
    overall_ok=1
    if [ "${KEPT_STACK_UP}" = "1" ]; then
      break
    fi
  fi
done

echo ""
echo "========================================================================"
if [ "${overall_ok}" = "0" ]; then
  echo "TEST-RIG NAT E2E — GREEN: ${SCENARIOS[*]} all passed over real (nested-netns) NAT."
else
  echo "TEST-RIG NAT E2E — FAILED (see per-scenario logs above)."
fi
echo "========================================================================"
exit "${overall_ok}"
