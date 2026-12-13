#!/usr/bin/env bash
# Stop the local edition. Everything it stored is kept for the next start.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
STATE="$HERE/.state"
WEB_PORT="${LOCAL_WEB_PORT:-3100}"

NODE22_BIN="$(ls -d "$HOME"/.nvm/versions/node/v22*/bin 2>/dev/null | sort -V | tail -1 || true)"
if [ -n "$NODE22_BIN" ]; then export PATH="$NODE22_BIN:$PATH"; fi

# The clock.
if [ -f "$STATE/clock.pid" ]; then
  kill "$(cat "$STATE/clock.pid")" 2>/dev/null || true
  rm -f "$STATE/clock.pid"
fi

# The web app: the process we started, and anything it left on its port.
if [ -f "$STATE/web.pid" ]; then
  # It leads its own process group, so this stops its helpers with it.
  kill -- "-$(cat "$STATE/web.pid")" 2>/dev/null || kill "$(cat "$STATE/web.pid")" 2>/dev/null || true
  rm -f "$STATE/web.pid"
fi
for pid in $(lsof -ti "tcp:${WEB_PORT}" -sTCP:LISTEN 2>/dev/null); do
  # Only stop a web app that was started from this checkout.
  if ps -o command= -p "$pid" | grep -q "$ROOT"; then kill "$pid" 2>/dev/null || true; fi
done

# The agent computer and its two forwarders. Its data volume stays.
for name in $(docker ps -a --format '{{.Names}}' | grep -E '^agent-os-local-(runtime|fwd-[0-9]+)$'); do
  docker rm -f "$name" >/dev/null 2>&1 || true
done

(cd "$ROOT" && npx supabase stop --workdir "$HERE" >/dev/null 2>&1) || true
echo "Stopped. Data is kept; local/up.sh starts it again."
