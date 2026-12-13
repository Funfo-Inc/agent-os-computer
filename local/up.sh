#!/usr/bin/env bash
# Start the local edition: the data stack, the agent computer and the web app,
# all on this machine. Safe to run again; it starts only what is not running.
#
#   local/up.sh          start everything, then print the address to open
#   local/down.sh        stop everything (data is kept)
#
# Needs Docker, Node 22 and the agent computer image (see local/README.md).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
STATE="$HERE/.state" # not in git: generated secrets, logs, process ids
mkdir -p "$STATE/logs"

WEB_PORT="${LOCAL_WEB_PORT:-3100}"
RUNTIME_PORT="${LOCAL_RUNTIME_PORT:-8181}"
API_PORT=55321 # local/supabase/config.toml
DB_PORT=55322  # local/supabase/config.toml
RUNTIME_IMAGE="${LOCAL_RUNTIME_IMAGE:-agent-os-runtime:local}"
RUNTIME_NAME="agent-os-local-runtime"
BUCKET="agent-os-local"
SUPABASE_SKIP="studio,logflare,vector,imgproxy,realtime,edge-runtime,supavisor,postgres-meta"

say() { printf '\033[1m%s\033[0m\n' "$*"; }

# --- Node 22 ---------------------------------------------------------------
# The web app's API routes fail on Node 26, so prefer a Node 22 from nvm.
NODE22_BIN="$(ls -d "$HOME"/.nvm/versions/node/v22*/bin 2>/dev/null | sort -V | tail -1 || true)"
if [ -n "$NODE22_BIN" ]; then export PATH="$NODE22_BIN:$PATH"; fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" != "22" ] && [ "$NODE_MAJOR" != "24" ]; then
  echo "Node 22 is needed for the web app (found $(node -v))." >&2
  exit 1
fi

# --- Secrets, made once -----------------------------------------------------
# Every secret here is made on this machine and never leaves it.
SECRETS="$STATE/secrets.env"
if [ ! -f "$SECRETS" ]; then
  say "Making this machine's secrets"
  umask 077
  {
    echo "LOCAL_RUNTIME_TENANT_ID=$(uuidgen | tr 'A-Z' 'a-z')"
    echo "LOCAL_RUNTIME_SECRET=$(openssl rand -hex 32)"
    echo "LOCAL_RUNTIME_ENCRYPTION_KEY=$(openssl rand -hex 32)"
    echo "FUNFO_SECRET_ENCRYPTION_KEY=$(openssl rand -hex 32)"
    echo "RUNTIME_GATEWAY_SECRET=$(openssl rand -hex 32)"
    echo "CRON_SECRET=$(openssl rand -hex 32)"
  } >"$SECRETS"
fi
# shellcheck disable=SC1090
set -a; . "$SECRETS"; set +a

# --- Data stack -------------------------------------------------------------
if ! curl -fsS -o /dev/null "http://127.0.0.1:${API_PORT}/auth/v1/health" 2>/dev/null; then
  say "Starting the database, sign-in and file storage"
  (cd "$ROOT" && npx supabase start --workdir "$HERE" -x "$SUPABASE_SKIP" >"$STATE/logs/data.log" 2>&1) || {
    tail -20 "$STATE/logs/data.log" >&2
    exit 1
  }
fi
# Bring the database up to this checkout. Not `supabase migration up`: it stops
# at a database whose history names the migrations from before the baseline,
# and one that is older than the baseline needs those run first.
(cd "$ROOT" && MIGRATE_DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:${DB_PORT}/postgres" \
  node local/vm/migrate.mjs >>"$STATE/logs/data.log" 2>&1) || {
  tail -20 "$STATE/logs/data.log" >&2
  exit 1
}

# The stack's own local keys. They are the CLI's fixed development keys.
STATUS_ENV="$(cd "$ROOT" && npx supabase status --workdir "$HERE" -o env 2>/dev/null)"
status_value() { printf '%s\n' "$STATUS_ENV" | sed -n "s/^$1=\"\{0,1\}\([^\"]*\)\"\{0,1\}$/\1/p" | head -1; }
ANON_KEY="$(status_value ANON_KEY)"
SERVICE_ROLE_KEY="$(status_value SERVICE_ROLE_KEY)"
S3_KEY_ID="$(status_value S3_PROTOCOL_ACCESS_KEY_ID)"
S3_KEY_SECRET="$(status_value S3_PROTOCOL_ACCESS_KEY_SECRET)"
S3_REGION="$(status_value S3_PROTOCOL_REGION)"
if [ -z "$ANON_KEY" ] || [ -z "$SERVICE_ROLE_KEY" ] || [ -z "$S3_KEY_ID" ]; then
  echo "Could not read the local stack's keys." >&2
  exit 1
fi

# One private bucket for every file. Already exists after the first start.
curl -sS -o /dev/null -X POST "http://127.0.0.1:${API_PORT}/storage/v1/bucket" \
  -H "Authorization: Bearer ${SERVICE_ROLE_KEY}" -H "apikey: ${SERVICE_ROLE_KEY}" \
  -H "Content-Type: application/json" \
  -d "{\"id\":\"${BUCKET}\",\"name\":\"${BUCKET}\",\"public\":false}" || true

# --- Agent computer ---------------------------------------------------------
if ! docker image inspect "$RUNTIME_IMAGE" >/dev/null 2>&1; then
  echo "The agent computer image '$RUNTIME_IMAGE' is not built. See local/README.md." >&2
  exit 1
fi
if ! docker ps --format '{{.Names}}' | grep -qx "$RUNTIME_NAME"; then
  say "Starting the agent computer"
  docker rm -f "$RUNTIME_NAME" >/dev/null 2>&1 || true
  # seccomp/apparmor unconfined: the per-agent command sandbox needs to make
  # its own namespaces, which Docker's default profile refuses.
  # The computer's folder is /home/agentos, as on the Mac app (the same volume
  # as before, only mounted there; apps/mastra-runtime/src/root-move.ts).
  docker run -d --name "$RUNTIME_NAME" \
    -p "127.0.0.1:${RUNTIME_PORT}:8080" \
    -v agent-os-local-runtime:/home/agentos \
    -e MASTRA_ROOT=/home/agentos \
    -e LARK_CONFIG_HOME=/home/agentos/.config/lark \
    --add-host host.docker.internal:host-gateway \
    --security-opt seccomp=unconfined --security-opt apparmor=unconfined \
    -e TENANT_ID="$LOCAL_RUNTIME_TENANT_ID" \
    -e FUNFO_GATEWAY_SECRET="$LOCAL_RUNTIME_SECRET" \
    -e MASTRA_ENCRYPTION_KEY="$LOCAL_RUNTIME_ENCRYPTION_KEY" \
    -e MASTRA_SANDBOX_ISOLATION=bwrap \
    -e AGENT_OS_EDITION=local \
    -e APP_URL="http://127.0.0.1:${WEB_PORT}" \
    -e FUNFO_AUDIT_INGEST_URL="http://127.0.0.1:${WEB_PORT}/api/audit/runtime-events" \
    -e RUNTIME_PUBLIC_URL="http://127.0.0.1:${RUNTIME_PORT}" \
    "$RUNTIME_IMAGE" >/dev/null
fi
# The agent computer calls the web app and the file store at 127.0.0.1, the
# same addresses the browser uses. Inside its container that means itself, so
# two small forwarders in its network carry those ports out to this machine.
for port in "$WEB_PORT" "$API_PORT"; do
  fwd="agent-os-local-fwd-${port}"
  if ! docker ps --format '{{.Names}}' | grep -qx "$fwd"; then
    docker rm -f "$fwd" >/dev/null 2>&1 || true
    docker run -d --name "$fwd" --network "container:${RUNTIME_NAME}" alpine/socat \
      "TCP-LISTEN:${port},fork,reuseaddr" "TCP:host.docker.internal:${port}" >/dev/null
  fi
done

# --- Web app ----------------------------------------------------------------
# LOCAL_WEB_MODE=dev   (default) the development server: starts at once, and
#                      each page is slow the first time it opens.
# LOCAL_WEB_MODE=prod  a built web app: fast, but built once per version, which
#                      takes a few minutes.
WEB_MODE="${LOCAL_WEB_MODE:-dev}"
web_env() {
  export RUNTIME_VM_PROVIDER=local
  export LOCAL_RUNTIME_URL="http://127.0.0.1:${RUNTIME_PORT}"
  # How the web app runs a command on the agent computer: through Docker.
  export LOCAL_RUNTIME_CONTAINER="$RUNTIME_NAME"
  export APP_URL="http://127.0.0.1:${WEB_PORT}"
  export NEXT_PUBLIC_SUPABASE_URL="http://127.0.0.1:${API_PORT}"
  export NEXT_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY"
  export SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY"
  # File storage: the local store, through the same module as the cloud's.
  export STORAGE_S3_ENDPOINT="http://127.0.0.1:${API_PORT}/storage/v1/s3"
  export STORAGE_S3_REGION="${S3_REGION:-local}"
  export R2_ACCOUNT_ID=local
  export R2_ACCESS_KEY_ID="$S3_KEY_ID"
  export R2_SECRET_ACCESS_KEY="$S3_KEY_SECRET"
  export R2_BUCKET="$BUCKET"
  # Settings the app still insists on but a local edition does not use.
  export OPENAI_API_KEY="${OPENAI_API_KEY:-not-set-in-the-local-edition}"
}
if ! curl -fsS -o /dev/null "http://127.0.0.1:${WEB_PORT}/login" 2>/dev/null; then
  cd "$ROOT"
  web_env
  if [ "$WEB_MODE" = "prod" ]; then
    # Built once per version of the web app's own files, as committed. A change
    # that is not committed needs the stamp (local/.state/web-build.stamp) removed.
    HEAD_NOW="$(git ls-tree HEAD src public package.json pnpm-lock.yaml next.config.ts tsconfig.json 2>/dev/null | shasum | cut -d' ' -f1)"
    if [ ! -f .next/BUILD_ID ] || [ "$(cat "$STATE/web-build.stamp" 2>/dev/null)" != "$HEAD_NOW" ]; then
      say "Building the web app (a few minutes, once per version)"
      if ! ./node_modules/.bin/next build >"$STATE/logs/web-build.log" 2>&1; then
        tail -30 "$STATE/logs/web-build.log" >&2
        exit 1
      fi
      echo "$HEAD_NOW" >"$STATE/web-build.stamp"
    fi
    say "Starting the web app"
    # A new session, so the web app outlives the terminal that started it.
    perl -MPOSIX -e 'setsid(); exec @ARGV' -- \
      ./node_modules/.bin/next start -H 127.0.0.1 -p "$WEB_PORT" \
      >"$STATE/logs/web.log" 2>&1 </dev/null &
  else
    say "Starting the web app"
    perl -MPOSIX -e 'setsid(); exec @ARGV' -- \
      ./node_modules/.bin/next dev --turbopack -H 127.0.0.1 -p "$WEB_PORT" \
      >"$STATE/logs/web.log" 2>&1 </dev/null &
  fi
  echo $! >"$STATE/web.pid"
  for _ in $(seq 1 90); do
    if curl -fsS -o /dev/null "http://127.0.0.1:${WEB_PORT}/login" 2>/dev/null; then break; fi
    sleep 2
  done
fi

# --- Record what is running --------------------------------------------------
# The web app writes down the agent computer's version, which Settings shows.
curl -sS -o /dev/null -m 60 -X POST -H "Authorization: Bearer ${CRON_SECRET}" \
  "http://127.0.0.1:${WEB_PORT}/api/local/sync" || true

# --- Clock ------------------------------------------------------------------
if [ ! -f "$STATE/clock.pid" ] || ! kill -0 "$(cat "$STATE/clock.pid")" 2>/dev/null; then
  LOCAL_WEB_PORT="$WEB_PORT" perl -MPOSIX -e 'setsid(); exec @ARGV' -- \
    bash "$HERE/clock.sh" >"$STATE/logs/clock.log" 2>&1 </dev/null &
  echo $! >"$STATE/clock.pid"
fi

say "Agent OS is running on this machine"
echo "  Open:            http://127.0.0.1:${WEB_PORT}"
echo "  Agent computer:  http://127.0.0.1:${RUNTIME_PORT}/health"
echo "  Logs:            $STATE/logs"
echo "  Stop:            local/down.sh"
