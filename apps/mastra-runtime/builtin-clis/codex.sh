#!/usr/bin/env bash
# GENERATED from src/lib/api/runtime-tool-scripts.ts by
# scripts/gen-builtin-cli-installers.mts. Do not edit by hand.
# success-marker: CODEX_OK
# smoke: opt/codex/node_modules/.bin/codex --version
set -uo pipefail
ROOT="${MASTRA_ROOT:-/home/mastra}"
mkdir -p "$ROOT/bin" "$ROOT/opt"
export PATH="$ROOT/bin:$PATH"

echo CODEX_INSTALL_START

# Always the latest release; Settings → CLI updates by running this again. The
# previous copy is kept until the new one passes the checks below, so a broken
# release never replaces a working one. The npm package resolves the right
# per-platform native binary via optionalDependencies.
PREFIX="$ROOT/opt/codex"
PREV="$ROOT/opt/codex.prev"
restore() { rm -rf "$PREFIX"; if [ -d "$PREV" ]; then mv "$PREV" "$PREFIX"; fi; }

rm -rf "$PREV"
if [ -d "$PREFIX" ]; then mv "$PREFIX" "$PREV"; fi
mkdir -p "$PREFIX"
if ! npm install --prefix "$PREFIX" --no-audit --no-fund --loglevel=error \
  "@openai/codex@latest"; then
  restore; echo CODEX_DOWNLOAD_FAILED; exit 0
fi
BIN="$PREFIX/node_modules/.bin/codex"
if [ ! -x "$BIN" ]; then restore; echo CODEX_BINARY_MISSING; exit 0; fi
if ! CODEX_HOME="$PREFIX/.smoke" "$BIN" --version >/dev/null 2>&1; then
  restore; echo CODEX_VERIFY_FAILED; exit 0
fi
rm -rf "$PREFIX/.smoke"
# The codex_pull_token tool gives each agent this config.toml (keep the keys in
# step with MANAGED_CONFIG_TOML in apps/mastra-runtime/src/tools/codex-cli.ts)
# and an auth.json of this shape. Check this release still loads both:
# `login status` answers offline.
PROBE="$(mktemp -d)"
cat > "$PROBE/config.toml" <<'CODEX_PROBE_CONFIG'
approval_policy = "never"
sandbox_mode = "danger-full-access"
check_for_update_on_startup = false
CODEX_PROBE_CONFIG
b64url() { base64 -w0 | tr '+/' '-_' | tr -d '='; }
ID_TOKEN="$(printf '%s' '{"alg":"none","typ":"JWT"}' | b64url).$(printf '%s' '{"https://api.openai.com/auth":{"chatgpt_account_id":"agent-os-probe"}}' | b64url).probe"
printf '{"OPENAI_API_KEY":null,"tokens":{"id_token":"%s","access_token":"agent-os-probe","refresh_token":"funfo-managed","account_id":"agent-os-probe"},"last_refresh":"%s"}' \
  "$ID_TOKEN" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$PROBE/auth.json"
LOGIN_STATUS="$(CODEX_HOME="$PROBE" "$BIN" login status 2>&1)"
rm -rf "$PROBE"
if ! printf '%s' "$LOGIN_STATUS" | grep -q "Logged in using ChatGPT"; then
  restore; echo CODEX_CONTRACT_FAILED; exit 0
fi
rm -rf "$PREV"
echo CODEX_DOWNLOADED

# The real CLI lives under opt/; `codex` is a wrapper that scopes the CLI's
# home (auth, config, sessions) to the calling agent — CODEX_HOME is the
# CLI's native switch, fed from FUNFO_CODEX_HOME, injected per agent by the
# sandbox env — and blocks runs with no credential file so agents get an
# actionable message instead of an interactive login prompt.
cat > "$ROOT/bin/codex" <<'CODEX_WRAPPER'
#!/bin/sh
# Agent OS wrapper for the Codex CLI. Auth comes from the per-agent auth.json
# written by the codex_pull_token tool (a short-lived ChatGPT-subscription
# credential); codex login/logout are managed by the platform.
set -eu
SELF_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -n "${FUNFO_CODEX_HOME:-}" ]; then
  export CODEX_HOME="$FUNFO_CODEX_HOME"
  AUTH_FILE="$CODEX_HOME/auth.json"
  if [ ! -f "$AUTH_FILE" ]; then
    echo "codex: no ChatGPT credential found — call the codex_pull_token tool first (an agent computer admin connects ChatGPT under Settings if it reports no connection)." >&2
    exit 1
  fi
  if [ -f "$AUTH_FILE.expires" ]; then
    exp="$(cat "$AUTH_FILE.expires" 2>/dev/null || echo 0)"
    now="$(date +%s)"
    if [ "$now" -ge "$exp" ] 2>/dev/null; then
      echo "codex: the ChatGPT credential has expired — call the codex_pull_token tool, then retry." >&2
    fi
  fi
fi
exec "$SELF_DIR/../opt/codex/node_modules/.bin/codex" "$@"
CODEX_WRAPPER
chmod +x "$ROOT/bin/codex"
echo CODEX_OK
