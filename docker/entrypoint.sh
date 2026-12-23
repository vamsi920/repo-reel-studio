#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════════
# agent-canvas all-in-one entrypoint
#
# Starts three services (plus an optional fourth):
#   1. Agent Server   on port $AGENT_SERVER_PORT  (default 18000)
#   2. Automation     on port $AUTOMATION_PORT     (default 18001)
#   3. Static server  on port $PORT               (default 8000)
#      Routes /api/automation/* → automation, /api/* → agent-server,
#      and serves the frontend static build for everything else.
#   4. (Optional) Public-mode static server on $PUBLIC_MODE_PORT
#      Same frontend, but with --auth-required (no baked session key).
#      Used by auth-mode E2E tests. Only started when PUBLIC_MODE_PORT is set.
#
# Environment variables:
#   PORT                 – Unified entry point port (default: 8000)
#   AGENT_SERVER_PORT    – Internal agent-server port (default: 18000)
#   AUTOMATION_PORT      – Internal automation port (default: 18001)
#   AGENT_CANVAS_BASE_PATH – Static frontend mount path (default: /canvas)
#   PUBLIC_MODE_PORT     – If set, starts a second static server on this port
#                          with --auth-required (no session key injected)
#   AGENT_CANVAS_AUTH_REQUIRED – "1" keeps the session key out of the served
#                          page; visitors must enter it (public hosts)
#   OH_SECRET_KEY        – Secret key for settings encryption (auto-generated
#                          and persisted if not provided)
#   OPENHANDS_AUTOMATION_API_KEY – Override automation backend auth key
#                          (defaults to session API key — both backends
#                          use the same `X-Session-API-Key` header)
#   AUTOMATION_AGENT_SERVER_URL  – URL the automation service uses to reach the
#                          agent-server (default: http://127.0.0.1:AGENT_SERVER_PORT).
#                          Setting this enables local-mode auth so the session
#                          API key is validated internally instead of against the
#                          OpenHands cloud API.
#   FILE_STORE             – Storage backend for automation tarballs (default: local).
#                          Without this the automation backend may fall back to
#                          S3/GCS which fails without cloud credentials.
#   LOCAL_STORAGE_PATH     – Directory for local file storage (default: ~/.openhands/storage)
#   AUTOMATION_BASE_URL    – Publicly-reachable base URL for the automation
#                          service, used in callback URLs and injected into
#                          sandboxes (default: http://127.0.0.1:$PORT).
#                          Override in production when the external URL differs.
#   AUTOMATION_WORKSPACE_BASE – Directory for automation run workspaces
#                          (default: ~/.openhands/workspaces)
#   NEO_MULTI_USER       – "1" turns this host into one private stack per
#                          signed-in person behind scripts/agent-access/
#                          (see AGENTS.md, "Agent access"). This script then
#                          runs once per person, as that person's Unix user.
#   Any agent-server or automation env vars are passed through.
# ═══════════════════════════════════════════════════════════════════════════════
set -uo pipefail

log() { printf '[agent-canvas] %s\n' "$*"; }
log_error() { printf '[agent-canvas] ERROR: %s\n' "$*" >&2; }

# ── Volume ownership, then drop to the openhands user ───────────────────────
# Hosts that mount a fresh volume over ~/.openhands (Fly volumes, some
# `docker run -v` setups) mount it root-owned, so the openhands user could not
# write settings, conversations or the automation DB, and everything lived on
# the container's throwaway disk instead. The image starts as root only to fix
# ownership of the persistence directories, then re-runs this script as
# openhands with the same environment.
if [ "$(id -u)" = "0" ]; then
  APP_HOME=/home/openhands
  mkdir -p "${APP_HOME}/.openhands"
  # Only a root-owned mount (a fresh volume) is taken over; a folder the user
  # bind-mounted from their own machine keeps its ownership.
  # On a multi-user host root owns the folder on purpose (supervisor.mjs).
  if [ "${NEO_MULTI_USER:-}" != "1" ] \
    && [ "$(stat -c %u "${APP_HOME}/.openhands")" = "0" ]; then
    chown -R openhands:openhands "${APP_HOME}/.openhands"
  fi
  # The user's work -- repository checkouts and every file the agent writes
  # (relative working dirs resolve to ~/workspace/project or /workspace) --
  # lived next to the volume, not on it, so a restart kept the chat list and
  # lost the code behind it. When ~/.openhands is its own mount (a real
  # volume), keep those folders on it and leave links at the old paths. A
  # folder that is itself a mount (a Docker user's /projects) is left alone.
  on_own_mount() {
    [ "$(stat -c %d "$1")" != "$(stat -c %d "$(dirname "$1")")" ]
  }
  if on_own_mount "${APP_HOME}/.openhands"; then
    for dir in "${APP_HOME}/workspace" /workspace /projects; do
      [ -L "$dir" ] && continue
      target="${APP_HOME}/.openhands/persisted${dir}"
      mkdir -p "$target"
      if [ -d "$dir" ]; then
        on_own_mount "$dir" && continue
        cp -a "$dir/." "$target/" && rm -rf -- "$dir"
      fi
      mkdir -p "$(dirname "$dir")"
      ln -s "$target" "$dir"
      chown -h openhands:openhands "$dir"
      chown openhands:openhands "$target"
    done
  fi
  if [ "${NEO_MULTI_USER:-}" = "1" ]; then
    exec node /opt/agent-canvas/scripts/agent-access/supervisor.mjs
  fi
  export HOME="${APP_HOME}" USER=openhands LOGNAME=openhands
  exec setpriv --reuid=openhands --regid=openhands --init-groups -- "$0" "$@"
fi

# ── Load centralized defaults (generated from config/defaults.json at build) ─
# shellcheck source=/dev/null
if [ -f /opt/agent-canvas/defaults.env ]; then
  # shellcheck disable=SC1091
  . /opt/agent-canvas/defaults.env
fi

PORT="${PORT:-${CONFIG_PROXY_PORT:-8000}}"
AGENT_SERVER_PORT="${AGENT_SERVER_PORT:-${CONFIG_AGENT_SERVER_PORT:-18000}}"
AUTOMATION_PORT="${AUTOMATION_PORT:-${CONFIG_AUTOMATION_PORT:-18001}}"
AGENTOPS_PORT="${AGENTOPS_PORT:-${CONFIG_AGENTOPS_PORT:-18002}}"
AGENT_CANVAS_BASE_PATH="${AGENT_CANVAS_BASE_PATH:-${CONFIG_CANVAS_BASE_PATH:-/canvas}}"

# Persistence paths — keep settings, conversations, bash history under a
# single well-known directory that the VOLUME directive exposes.
OPENHANDS_DIR="${HOME}/.openhands"
STATE_DIR="${OPENHANDS_DIR}/${CONFIG_STATE_SUBDIR:-agent-canvas}"
export OH_PERSISTENCE_DIR="${OH_PERSISTENCE_DIR:-${OPENHANDS_DIR}}"
export OH_CONVERSATIONS_PATH="${OH_CONVERSATIONS_PATH:-${OPENHANDS_DIR}/${CONFIG_CONVERSATIONS:-agent-canvas/conversations}}"
export OH_BASH_EVENTS_DIR="${OH_BASH_EVENTS_DIR:-${OPENHANDS_DIR}/${CONFIG_BASH_EVENTS:-agent-canvas/bash_events}}"

# Automation runs `uv pip install openhands-sdk` in the agent-server's shell;
# agent-client-protocol 1.0 removed `acp.helpers`, so an unpinned resolve
# crashes every run on import, and fastmcp 4.2 dropped its authlib dependency,
# which the SDK imports without declaring. uv applies UV_CONSTRAINT files to
# every `uv pip install`, and the shell inherits this environment. Only these
# three are pinned, so a user's own project installs are otherwise unaffected.
# Same rule as scripts/dev-safe.mjs (prepareRunInstallConstraints).
if [ -n "${CONFIG_ACP_CONSTRAINT:-}${CONFIG_FASTMCP_CONSTRAINT:-}${CONFIG_CRYPTOGRAPHY_CONSTRAINT:-}" ]; then
  UV_CONSTRAINT_FILE="${STATE_DIR}/uv-constraints.txt"
  if mkdir -p "${STATE_DIR}" 2>/dev/null \
    && printf '%s\n' "${CONFIG_ACP_CONSTRAINT:-}" "${CONFIG_FASTMCP_CONSTRAINT:-}" "${CONFIG_CRYPTOGRAPHY_CONSTRAINT:-}" > "${UV_CONSTRAINT_FILE}" 2>/dev/null; then
    export UV_CONSTRAINT="${UV_CONSTRAINT:+${UV_CONSTRAINT} }${UV_CONSTRAINT_FILE}"
  fi
fi

# Every automation run installs the SDK into its own venv under
# ~/.openhands/workspaces. uv hard-links from its cache only within one
# filesystem; with the cache on the container disk and the runs on the volume
# each run copied 449 MB, so about twenty runs filled a 10 GB volume.
export UV_CACHE_DIR="${UV_CACHE_DIR:-${OPENHANDS_DIR}/uv-cache}"

# OH_SECRET_KEY is required for settings/secrets encryption. Without it the
# agent-server refuses to return encrypted secrets → conversation creation
# fails with a 503.  Auto-generate and persist (just like the session API key)
# so the image never runs with a known default.
SECRET_KEY_FILE="${STATE_DIR}/secret-key.txt"
if [ -z "${OH_SECRET_KEY:-}" ]; then
  if [ -f "$SECRET_KEY_FILE" ]; then
    OH_SECRET_KEY="$(cat "$SECRET_KEY_FILE")"
  else
    OH_SECRET_KEY="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
    mkdir -p "$(dirname "$SECRET_KEY_FILE")"
    printf '%s' "$OH_SECRET_KEY" > "$SECRET_KEY_FILE"
    chmod 600 "$SECRET_KEY_FILE"
    log "Generated OH_SECRET_KEY (persisted to $SECRET_KEY_FILE)"
  fi
fi
export OH_SECRET_KEY

# API key — generate one if not provided so the image doesn't run wide-open
# by default. LOCAL_BACKEND_API_KEY is the single user-facing env var.
# Persisted so restarts reuse the same key.
API_KEY_FILE="${STATE_DIR}/api-key.txt"

if [ -z "${LOCAL_BACKEND_API_KEY:-}" ] && [ -z "${OH_SESSION_API_KEYS_0:-}" ]; then
  if [ -f "$API_KEY_FILE" ]; then
    LOCAL_BACKEND_API_KEY="$(cat "$API_KEY_FILE")"
  else
    LOCAL_BACKEND_API_KEY="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
    mkdir -p "$(dirname "$API_KEY_FILE")"
    printf '%s' "$LOCAL_BACKEND_API_KEY" > "$API_KEY_FILE"
    chmod 600 "$API_KEY_FILE"
    log "Generated API key (persisted to $API_KEY_FILE)"
  fi
fi

# The agent-server reads only OH_SESSION_API_KEYS_0 and runs with
# authentication OFF when it is unset. Map the key in every case: when this
# happened only for a generated key, a deployment that set
# LOCAL_BACKEND_API_KEY itself (Fly) served settings, conversations and shell
# access to anyone.
export OH_SESSION_API_KEYS_0="${OH_SESSION_API_KEYS_0:-${LOCAL_BACKEND_API_KEY}}"

# Both backends share the same API key value and the same `X-Session-API-Key`
# header for authentication.  Default OPENHANDS_AUTOMATION_API_KEY to the
# API key so a single credential secures the whole stack.
EFFECTIVE_SESSION_KEY="${OH_SESSION_API_KEYS_0}"
if [ -z "$EFFECTIVE_SESSION_KEY" ]; then
  log "ERROR: No session API key available — cannot configure automation auth"
  exit 1
fi
export OPENHANDS_AUTOMATION_API_KEY="${OPENHANDS_AUTOMATION_API_KEY:-${EFFECTIVE_SESSION_KEY}}"
export AUTOMATION_LOCAL_API_KEY="${AUTOMATION_LOCAL_API_KEY:-${EFFECTIVE_SESSION_KEY}}"
export AUTOMATION_AGENT_SERVER_API_KEY="${AUTOMATION_AGENT_SERVER_API_KEY:-${EFFECTIVE_SESSION_KEY}}"
export OPENHANDS_REMOTE_WS_READY_REQUIRED="${OPENHANDS_REMOTE_WS_READY_REQUIRED:-false}"
if [ -z "${AUTOMATION_POSTHOG_API_KEY:-}" ]; then
  if [ -n "${VITE_POSTHOG_API_KEY:-}" ]; then
    export AUTOMATION_POSTHOG_API_KEY="$VITE_POSTHOG_API_KEY"
  elif [ "${VITE_DO_NOT_TRACK:-}" != "1" ]; then
    export AUTOMATION_POSTHOG_API_KEY="${CONFIG_POSTHOG_API_KEY:-}"
  fi
fi
if [ -n "${AUTOMATION_POSTHOG_API_KEY:-}" ]; then
  export AUTOMATION_POSTHOG_HOST="${AUTOMATION_POSTHOG_HOST:-${VITE_POSTHOG_HOST:-${CONFIG_POSTHOG_HOST:-}}}"
fi

# Configure product analytics for the agent-server. The SDK uses its own
# OH_TELEMETRY_* variables, so mirror the same Canvas/PostHog defaults used by
# the frontend and automation backend while preserving explicit operator
# overrides. Consent stays in persisted settings, where the backend/UI owns it.
if [ "${VITE_DO_NOT_TRACK:-}" = "1" ]; then
  export DO_NOT_TRACK="${DO_NOT_TRACK:-1}"
fi

if [ -z "${OH_TELEMETRY_POSTHOG_API_KEY:-}" ]; then
  if [ -n "${VITE_POSTHOG_API_KEY:-}" ]; then
    export OH_TELEMETRY_POSTHOG_API_KEY="$VITE_POSTHOG_API_KEY"
  elif [ "${DO_NOT_TRACK:-}" != "1" ]; then
    export OH_TELEMETRY_POSTHOG_API_KEY="${CONFIG_POSTHOG_API_KEY:-}"
  fi
fi

if [ -z "${OH_TELEMETRY_EXPORTER:-}" ] && [ -n "${OH_TELEMETRY_POSTHOG_API_KEY:-}" ]; then
  export OH_TELEMETRY_EXPORTER="posthog"
fi

if [ "${OH_TELEMETRY_EXPORTER:-}" = "posthog" ] && [ -n "${OH_TELEMETRY_POSTHOG_API_KEY:-}" ]; then
  export OH_TELEMETRY_POSTHOG_HOST="${OH_TELEMETRY_POSTHOG_HOST:-${VITE_POSTHOG_HOST:-${CONFIG_POSTHOG_HOST:-}}}"
fi

# AGENT_SERVER_URL — needed by automation sandbox callbacks.
export AGENT_SERVER_URL="${AGENT_SERVER_URL:-http://127.0.0.1:${AGENT_SERVER_PORT}}"

# AUTOMATION_AGENT_SERVER_URL — the URL the automation service uses to reach
# the agent-server REST API (tarball upload, bash dispatch, auth key minting).
# When set, ServiceSettings.is_local_mode returns True, enabling local API key
# authentication. Without this, the automation server falls back to validating
# keys against the OpenHands cloud API (app.all-hands.dev), which returns 401
# for locally-generated session keys.
export AUTOMATION_AGENT_SERVER_URL="${AUTOMATION_AGENT_SERVER_URL:-http://127.0.0.1:${AGENT_SERVER_PORT}}"

# Keep the legacy canvas_ui_tool module importable when the agent-server restores
# conversations whose persisted metadata still references its module qualname.
export OH_EXTRA_PYTHON_PATH="${OH_EXTRA_PYTHON_PATH:-/opt/agent-canvas/tools}"

# Track child PIDs so we can clean up on exit.
PIDS=()

cleanup() {
  log "Shutting down..."
  for pid in "${PIDS[@]}"; do
    kill "$pid" 2>/dev/null || true
  done
  wait 2>/dev/null || true
  exit 0
}
trap cleanup EXIT SIGINT SIGTERM

# keep_running <name> <command...>: start a backend again when it dies. One the
# kernel killed for memory used to stay down until somebody restarted the
# container: the page loaded, and every chat failed with 502. Start it with `&`
# and put $! in PIDS; a TERM to that process reaches the backend itself.
# Waits 2, 4, 8 … 60 s between starts that die within a minute.
keep_running() {
  local name=$1 child="" code began wait_s=2
  shift
  trap - EXIT
  trap 'kill "$child" 2>/dev/null; wait "$child" 2>/dev/null; exit 0' SIGTERM SIGINT
  while true; do
    began=$SECONDS
    "$@" &
    child=$!
    code=0
    wait "$child" || code=$?
    if [ $((SECONDS - began)) -ge 60 ]; then wait_s=2; fi
    log_error "$name exited with code $code; starting it again in ${wait_s}s"
    sleep "$wait_s" &
    child=$!
    wait "$child" || true
    wait_s=$((wait_s * 2 > 60 ? 60 : wait_s * 2))
  done
}

# ── 0. Install the NeoDevX agent harness ────────────────────────────────────
# Sub-agent definitions + the always-on harness skill, written into
# ~/.openhands/{agents,skills} where the agent-server loads them for every run.
node /opt/agent-canvas/install-harness.mjs /opt/agent-canvas/harness \
  || echo "[harness] install failed; continuing without it"

# ── 1. Start Agent Server ────────────────────────────────────────────────────
log "Starting agent-server on port $AGENT_SERVER_PORT..."

# One chat that would not close froze the whole server (2026-12-21), and no
# chat could be opened while a command ran in one of them (2026-12-23).
AGENT_SERVER_ARGS=(
  --port "$AGENT_SERVER_PORT"
  --extra-python-path /opt/agent-canvas/tools
  --import-modules neodevex_bounded_close,neodevex_busy_reads,neodevex_terminal_commands
)

if command -v openhands-agent-server >/dev/null 2>&1; then
  # Binary build (production image)
  keep_running "Agent server" openhands-agent-server "${AGENT_SERVER_ARGS[@]}" &
elif [ -x /agent-server/.venv/bin/python ]; then
  # Source build (development image)
  keep_running "Agent server" /agent-server/.venv/bin/python -m openhands.agent_server "${AGENT_SERVER_ARGS[@]}" &
else
  log_error "Cannot find agent-server binary or source venv."
  exit 1
fi
PIDS+=($!)

# ── 2. Start Automation Server ───────────────────────────────────────────────
log "Starting automation server on port $AUTOMATION_PORT..."

# File storage — use local filesystem unless the user has configured cloud
# storage.  Without FILE_STORE=local the automation backend may fall back
# to a cloud provider (S3/GCS) which will fail without credentials, causing
# tarball-based presets (preset/prompt, preset/plugin) to silently error.
export FILE_STORE="${FILE_STORE:-local}"
export LOCAL_STORAGE_PATH="${LOCAL_STORAGE_PATH:-${OPENHANDS_DIR}/storage}"
mkdir -p "$LOCAL_STORAGE_PATH"

# AUTOMATION_BASE_URL — the publicly-reachable base URL for the automation
# service.  Appended to callback URLs and injected into each sandbox as
# AUTOMATION_API_URL.  Defaults to the unified ingress.
export AUTOMATION_BASE_URL="${AUTOMATION_BASE_URL:-http://127.0.0.1:${PORT}}"

# AUTOMATION_WORKSPACE_BASE — where automation runs unpack tarballs.
export AUTOMATION_WORKSPACE_BASE="${AUTOMATION_WORKSPACE_BASE:-${OPENHANDS_DIR}/workspaces}"
mkdir -p "$AUTOMATION_WORKSPACE_BASE"
# Each automation run leaves a full repo copy behind; prune stale ones so the
# volume does not fill up (AUTOMATION_RUN_RETENTION_DAYS, default 3, 0 = off).
node /opt/agent-canvas/prune-automation-runs.mjs \
  "$AUTOMATION_WORKSPACE_BASE/automation-runs" || true

# Default to SQLite so the automation server works out of the box without
# an external PostgreSQL instance. Users can override AUTOMATION_DB_URL to
# point at a real Postgres for production deployments.
if [ -z "${AUTOMATION_DB_URL:-}" ]; then
  AUTOMATION_DB_FILE="${OPENHANDS_DIR}/${CONFIG_AUTOMATION_DB:-automation/automations.db}"
  mkdir -p "$(dirname "$AUTOMATION_DB_FILE")"
  export AUTOMATION_DB_URL="sqlite+aiosqlite:///${AUTOMATION_DB_FILE}"
  log "Using SQLite database: $AUTOMATION_DB_URL"
fi

# Secret the GitHub event bridge signs events with and the automation backend
# verifies them with. Persisted like the session key so restarts keep it.
if [ -z "${AUTOMATION_WEBHOOK_SECRET:-}" ]; then
  WEBHOOK_SECRET_FILE="${STATE_DIR}/automation-webhook-secret.txt"
  if [ -f "$WEBHOOK_SECRET_FILE" ]; then
    AUTOMATION_WEBHOOK_SECRET="$(cat "$WEBHOOK_SECRET_FILE")"
  else
    AUTOMATION_WEBHOOK_SECRET="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
    mkdir -p "$(dirname "$WEBHOOK_SECRET_FILE")"
    printf '%s' "$AUTOMATION_WEBHOOK_SECRET" > "$WEBHOOK_SECRET_FILE"
    chmod 600 "$WEBHOOK_SECRET_FILE"
  fi
fi
export AUTOMATION_WEBHOOK_SECRET

# Start schedules within seconds of coming due instead of up to a minute
# late: openhands-automation hard-codes a 60 s per-automation poll, so the
# Python entry point below lowers it before running uvicorn's CLI (same
# entry point as scripts/dev-with-automation.mjs::AUTOMATION_SERVER_ENTRY).
export AUTOMATION_SCHEDULER_INTERVAL_SECONDS="${AUTOMATION_SCHEDULER_INTERVAL_SECONDS:-5}"
export AUTOMATION_DISPATCHER_INTERVAL_SECONDS="${AUTOMATION_DISPATCHER_INTERVAL_SECONDS:-2}"

# One automation run at a time per 2 GB of memory. Every run installs and
# imports its own copy of the SDK (~410 MB resident before it does any work)
# next to the agent-server, and the dispatcher starts every pending run at
# once: two runs on the 2 GB host took the whole server down (2026-12-15).
# Runs over the limit stay PENDING and start when one finishes. 0 = no limit.
if [ -z "${NEODEVEX_MAX_CONCURRENT_RUNS:-}" ]; then
  MEMORY_KB="$(awk '/^MemTotal:/ { print $2 }' "${MEMINFO_FILE:-/proc/meminfo}" 2>/dev/null || true)"
  NEODEVEX_MAX_CONCURRENT_RUNS=$(( ${MEMORY_KB:-0} / 2000000 ))
  [ "$NEODEVEX_MAX_CONCURRENT_RUNS" -ge 1 ] || NEODEVEX_MAX_CONCURRENT_RUNS=1
fi
export NEODEVEX_MAX_CONCURRENT_RUNS
AUTOMATION_SERVER_BOOT="import os, sys, uvicorn
try:
    import openhands.automation.scheduler as scheduler
    if hasattr(scheduler, 'POLL_INTERVAL_SECONDS'):
        scheduler.POLL_INTERVAL_SECONDS = int(os.environ.get('NEODEVEX_SCHEDULE_POLL_SECONDS', '5'))
except Exception as error:
    print('neodevex: scheduler poll patch skipped:', error, file=sys.stderr)
try:
    import runpy
    fixes = '/opt/agent-canvas/scripts/automation-schedule-fixes.py'
    if os.path.exists(fixes):
        runpy.run_path(fixes, run_name='__main__')
except Exception as error:
    print('neodevex: schedule fixes skipped:', error, file=sys.stderr)
try:
    import openhands.automation.dispatcher as dispatcher
    from openhands.automation.models import AutomationRun, AutomationRunStatus
    from sqlalchemy import func, select
    limit = int(os.environ.get('NEODEVEX_MAX_CONCURRENT_RUNS', '0'))
    poll = dispatcher._poll_pending_runs
    async def poll_within_limit(session, batch_size):
        running = (await session.execute(select(func.count()).select_from(AutomationRun).where(AutomationRun.status == AutomationRunStatus.RUNNING))).scalar_one()
        free = limit - running
        return await poll(session, min(batch_size, free)) if free > 0 else []
    if limit > 0:
        dispatcher._poll_pending_runs = poll_within_limit
except Exception as error:
    print('neodevex: run limit skipped:', error, file=sys.stderr)
try:
    public = os.environ.get('NEO_PUBLIC_WEBHOOK_URL', '').rstrip('/')
    if public:
        import openhands.automation.webhook_router as webhook_router
        getattr(webhook_router, '_build_webhook_url')
        webhook_router._build_webhook_url = lambda org_id, source: f'{public}/api/automation/v1/events/{org_id}/{source}'
except Exception as error:
    print('neodevex: public webhook address skipped:', error, file=sys.stderr)
uvicorn.main(args=['openhands.automation.app:app', *sys.argv[1:]])"

# The automation server uses uvicorn. Set AUTOMATION_PORT via its CLI.
if python -c "import openhands.automation, uvicorn" 2>/dev/null; then
  keep_running "Automation server" python -c "$AUTOMATION_SERVER_BOOT" \
    --host 0.0.0.0 \
    --port "$AUTOMATION_PORT" &
  PIDS+=($!)
elif command -v uvicorn >/dev/null 2>&1; then
  keep_running "Automation server" uvicorn openhands.automation.app:app \
    --host 0.0.0.0 \
    --port "$AUTOMATION_PORT" &
  PIDS+=($!)
elif python -c "import openhands.automation" 2>/dev/null; then
  keep_running "Automation server" python -m uvicorn openhands.automation.app:app \
    --host 0.0.0.0 \
    --port "$AUTOMATION_PORT" &
  PIDS+=($!)
else
  log "WARNING: Automation server not found, skipping."
fi

# ── 2b. Start the Neo AgentOps Control Tower collector ──────────────────
# Neo-owned observability + governance over the agent-server. It tails the
# agent-server's REST API server-side, so runs, spans, budgets, approvals and
# the audit log are recorded whether or not anyone has the UI open. It does not
# modify or wrap the agent-server.
log "Starting AgentOps collector on port $AGENTOPS_PORT..."
# AGENTOPS_STORE_DIR only matters for the local JSONL fallback store. If
# SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are exported in the container's
# environment (e.g. via `docker run -e SUPABASE_URL=... -e
# SUPABASE_SERVICE_ROLE_KEY=...`), the collector uses the real Postgres store
# instead — no entrypoint change needed, since they inherit through
# automatically (this VAR=value prefix form only adds vars, it doesn't clear
# the rest of the exported environment).
export AGENTOPS_STORE_DIR="${AGENTOPS_STORE_DIR:-${OPENHANDS_DIR}/agentops}"
mkdir -p "$AGENTOPS_STORE_DIR"
AGENTOPS_PORT="$AGENTOPS_PORT" \
AGENT_SERVER_URL="http://127.0.0.1:${AGENT_SERVER_PORT}" \
LOCAL_BACKEND_API_KEY="$EFFECTIVE_SESSION_KEY" \
  keep_running "AgentOps collector" node /opt/agent-canvas/scripts/agentops-server.mjs &
PIDS+=($!)

# ── 2c. GitHub event bridge + automation run recovery ───────────────────
# Polls GitHub for repos that GitHub/CI-triggered automations watch and posts
# signed events to the automation backend (a container has no public webhook
# URL GitHub could call), resumes runs that died on a transient LLM error, and
# enforces automation spend caps / rate limits and sends failure alerts.
log "Starting GitHub event bridge..."
AUTOMATION_URL="http://127.0.0.1:${AUTOMATION_PORT}" \
AGENT_SERVER_URL="http://127.0.0.1:${AGENT_SERVER_PORT}" \
SESSION_API_KEY="$EFFECTIVE_SESSION_KEY" \
GITHUB_BRIDGE_STATE="${STATE_DIR}/github-bridge-state.json" \
NEODEVEX_APP_URL="${NEODEVEX_APP_URL:-http://localhost:${PORT:-8000}}" \
  keep_running "GitHub event bridge" node /opt/agent-canvas/scripts/github-event-bridge.mjs &
PIDS+=($!)

# ── 3. Wait for backends to be ready ─────────────────────────────────────────
wait_for_port() {
  local port=$1 name=$2 max_wait=${3:-30}
  local elapsed=0
  while ! (echo >/dev/tcp/127.0.0.1/"$port") 2>/dev/null; do
    sleep 1
    elapsed=$((elapsed + 1))
    if [ "$elapsed" -ge "$max_wait" ]; then
      log "WARNING: $name on port $port did not become ready within ${max_wait}s"
      return 1
    fi
  done
  log "$name is ready on port $port"
}

wait_for_port "$AGENT_SERVER_PORT" "Agent Server" 60 &
WAIT_PID1=$!
wait_for_port "$AUTOMATION_PORT" "Automation Server" 60 &
WAIT_PID2=$!
wait "$WAIT_PID1" "$WAIT_PID2"

# ── 4. Start static server (frontend + proxy) ────────────────────────────────
log "Starting frontend + proxy on port $PORT..."

# Describe the local runtime services so the frontend can populate the agent's
# <RUNTIME_SERVICES> system-prompt block (without it the agent does not know how
# to reach the local automation backend and falls back to the cloud API). These
# URLs are runtime config (overridable at `docker run`), so build the JSON here
# from the sandbox-facing URLs the entrypoint already exports. static-server.mjs
# appends it to /server_info as runtime_services and also injects the legacy
# window global for older frontend bundles.
RUNTIME_SERVICES_INFO="$(node /opt/agent-canvas/runtime-services-info.mjs \
  --mode docker \
  --agent-host-alias 127.0.0.1 \
  --agent-server-url "$AGENT_SERVER_URL" \
  --automation-url "$AUTOMATION_BASE_URL" \
  --agentops-url "http://127.0.0.1:${PORT}")"

# EFFECTIVE_SESSION_KEY is set above from LOCAL_BACKEND_API_KEY or the persisted api-key.txt.
# By default it is injected into the page (a container on your own machine).
# AGENT_CANVAS_AUTH_REQUIRED=1 keeps it out, for a host anyone can open: the
# page then asks for the key instead of handing it to every visitor.
if [ "${AGENT_CANVAS_AUTH_REQUIRED:-}" = "1" ]; then
  FRONTEND_AUTH_ARGS=(--auth-required)
else
  FRONTEND_AUTH_ARGS=(--session-api-key "$EFFECTIVE_SESSION_KEY")
fi
node /opt/agent-canvas/static-server.mjs \
  --port "$PORT" \
  --host "${LISTEN_HOST:-::}" \
  --dir /opt/agent-canvas/frontend \
  --base-path "$AGENT_CANVAS_BASE_PATH" \
  "${FRONTEND_AUTH_ARGS[@]}" \
  --runtime-services-info "$RUNTIME_SERVICES_INFO" \
  --route "/api/automation=http://127.0.0.1:${AUTOMATION_PORT}" \
  --route "/api/agentops=http://127.0.0.1:${AGENTOPS_PORT}" \
  --route "/api=http://127.0.0.1:${AGENT_SERVER_PORT}" \
  --route "/server_info=http://127.0.0.1:${AGENT_SERVER_PORT}" \
  --route "/sockets=http://127.0.0.1:${AGENT_SERVER_PORT}" \
  --route "/alive=http://127.0.0.1:${AGENT_SERVER_PORT}" \
  --route "/health=http://127.0.0.1:${AGENT_SERVER_PORT}" \
  --route "/ready=http://127.0.0.1:${AGENT_SERVER_PORT}" \
  --route "/docs=http://127.0.0.1:${AGENT_SERVER_PORT}" \
  --route "/redoc=http://127.0.0.1:${AGENT_SERVER_PORT}" \
  --route "/openapi.json=http://127.0.0.1:${AGENT_SERVER_PORT}" &
STATIC_PID=$!
PIDS+=("$STATIC_PID")

# ── 5. (Optional) Public-mode static server ─────────────────────────────────
# When PUBLIC_MODE_PORT is set, start a second static-server instance that
# serves the same frontend WITHOUT injecting the session key into the HTML
# (--auth-required). This is used by auth-mode E2E tests to verify the
# ApiKeyEntryScreen gate, key rotation recovery, etc.
if [ -n "${PUBLIC_MODE_PORT:-}" ]; then
  log "Starting public-mode frontend on port $PUBLIC_MODE_PORT (--auth-required)..."
  node /opt/agent-canvas/static-server.mjs \
    --port "$PUBLIC_MODE_PORT" \
    --host :: \
    --dir /opt/agent-canvas/frontend \
    --base-path "$AGENT_CANVAS_BASE_PATH" \
    --auth-required \
    --runtime-services-info "$RUNTIME_SERVICES_INFO" \
    --route "/api/automation=http://127.0.0.1:${AUTOMATION_PORT}" \
    --route "/api=http://127.0.0.1:${AGENT_SERVER_PORT}" \
    --route "/server_info=http://127.0.0.1:${AGENT_SERVER_PORT}" \
    --route "/sockets=http://127.0.0.1:${AGENT_SERVER_PORT}" \
    --route "/alive=http://127.0.0.1:${AGENT_SERVER_PORT}" \
    --route "/health=http://127.0.0.1:${AGENT_SERVER_PORT}" \
    --route "/ready=http://127.0.0.1:${AGENT_SERVER_PORT}" \
    --route "/docs=http://127.0.0.1:${AGENT_SERVER_PORT}" \
    --route "/redoc=http://127.0.0.1:${AGENT_SERVER_PORT}" \
    --route "/openapi.json=http://127.0.0.1:${AGENT_SERVER_PORT}" &
  PIDS+=($!)
fi

log "All services started. Unified entry point: http://0.0.0.0:${PORT}/"

# Keep the container alive while the static-server (ingress) is running.
# Backend crashes (agent-server, automation) are tolerated — the proxy
# returns 502 until keep_running has the service up again, matching the
# non-Docker path (spawnService in dev-with-automation.mjs).
#
# Pattern: `sleep & wait $!` makes `wait` (a bash builtin) the foreground
# operation.  Unlike a bare `sleep`, the builtin `wait` is interrupted
# immediately when a trapped signal (SIGTERM/SIGINT) arrives, so cleanup()
# fires without delay.  cleanup() calls `exit 0` to terminate after the
# trap returns.  The loop re-checks the static-server PID every 10 s so the
# container exits promptly if the ingress process dies on its own.
while kill -0 "$STATIC_PID" 2>/dev/null; do
  sleep 10 & wait $!
done
log_error "Static server (PID $STATIC_PID) exited"
exit 1
