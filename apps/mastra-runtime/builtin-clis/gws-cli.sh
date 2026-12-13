#!/usr/bin/env bash
# GENERATED from src/lib/api/runtime-tool-scripts.ts by
# scripts/gen-builtin-cli-installers.mts. Do not edit by hand.
# success-marker: GWS_SKILLS_OK
# smoke: bin/gws-bin --version
set -uo pipefail
ROOT="${MASTRA_ROOT:-/home/mastra}"
mkdir -p "$ROOT/bin"
export PATH="$ROOT/bin:$PATH"

echo GWS_CLI_INSTALL_START

UNAME_ARCH="$(uname -m)"
case "$UNAME_ARCH" in
  x86_64|amd64) GWS_TARGET="x86_64-unknown-linux-musl" ;;
  aarch64|arm64) GWS_TARGET="aarch64-unknown-linux-musl" ;;
  *) echo "GWS_CLI_ARCH_UNSUPPORTED $UNAME_ARCH"; exit 0 ;;
esac

TMP="$(mktemp -d)"
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

# The musl build is fully static, so it keeps working across base-image
# changes. `releases/latest/download` 302-redirects to the newest release's
# asset host; curl follows it.
ASSET="google-workspace-cli-$GWS_TARGET.tar.gz"
BIN_ARCHIVE="$TMP/$ASSET"
BIN_URL="https://github.com/googleworkspace/cli/releases/latest/download/$ASSET"
if ! curl -fsSL --connect-timeout 20 --max-time 180 --retry 3 "$BIN_URL" -o "$BIN_ARCHIVE" 2>&1; then
  echo GWS_CLI_DOWNLOAD_FAILED
  exit 0
fi
if [ ! -s "$BIN_ARCHIVE" ]; then
  echo GWS_CLI_DOWNLOAD_FAILED
  exit 0
fi
if ! tar -xzf "$BIN_ARCHIVE" -C "$TMP" 2>&1; then
  echo GWS_CLI_EXTRACT_FAILED
  exit 0
fi
BIN_SRC="$(find "$TMP" -maxdepth 3 -type f \( -name gws -o -name google-workspace-cli \) | head -n 1)"
if [ -z "$BIN_SRC" ] || [ ! -f "$BIN_SRC" ]; then
  echo GWS_CLI_BINARY_MISSING
  exit 0
fi
# The real binary lives at gws-bin; `gws` is a wrapper that feeds it the
# short-lived per-agent token (refreshed by the gws_pull_token tool).
cp "$BIN_SRC" "$ROOT/bin/gws-bin"
chmod +x "$ROOT/bin/gws-bin"
MAGIC="$(head -c 4 "$ROOT/bin/gws-bin" | od -An -tx1 2>/dev/null | tr -d ' \n')"
if [ "$MAGIC" != "7f454c46" ]; then
  echo GWS_CLI_VERIFY_FAILED
  exit 0
fi

cat > "$ROOT/bin/gws" <<'GWS_WRAPPER'
#!/usr/bin/env bash
# Agent OS wrapper for the official Google Workspace CLI. Auth comes from a
# short-lived access token minted for this agent (refresh it with the
# gws_pull_token tool); gws auth setup/login are managed by the platform.
set -u
SELF_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -z "${GOOGLE_WORKSPACE_CLI_TOKEN:-}" ] && [ -n "${GWS_TOKEN_FILE:-}" ] && [ -f "$GWS_TOKEN_FILE" ]; then
  GOOGLE_WORKSPACE_CLI_TOKEN="$(cat "$GWS_TOKEN_FILE")"
  export GOOGLE_WORKSPACE_CLI_TOKEN
  if [ -f "$GWS_TOKEN_FILE.expires" ]; then
    exp="$(cat "$GWS_TOKEN_FILE.expires" 2>/dev/null || echo 0)"
    now="$(date +%s)"
    if [ "$now" -ge "$exp" ] 2>/dev/null; then
      echo "gws: the Google Workspace token has expired — call the gws_pull_token tool, then retry." >&2
    fi
  fi
elif [ -z "${GOOGLE_WORKSPACE_CLI_TOKEN:-}" ]; then
  echo "gws: no Google Workspace token found — call the gws_pull_token tool first (connect Google on the agent's page if it reports no connection)." >&2
fi
exec "$SELF_DIR/gws-bin" "$@"
GWS_WRAPPER
chmod +x "$ROOT/bin/gws"
echo GWS_CLI_OK

# Official Agent Skills: only the direct `gws-*` CLI skills ship — the
# repo's persona-* and recipe-* skills are deliberately excluded, as are the
# `gws-workflow*` recipe skills (they just restate the `gws workflow +…`
# helpers, which `gws workflow --help` already documents).
ARCHIVE="$TMP/gws-skills.tgz"
URL="https://codeload.github.com/googleworkspace/cli/tar.gz/refs/heads/main"
if ! curl -fsSL --connect-timeout 20 --max-time 180 --retry 3 "$URL" -o "$ARCHIVE" 2>&1; then
  echo GWS_SKILLS_FETCH_FAILED
  exit 0
fi
if [ ! -s "$ARCHIVE" ]; then
  echo GWS_SKILLS_FETCH_FAILED
  exit 0
fi
if ! tar -xzf "$ARCHIVE" -C "$TMP" 2>&1; then
  echo GWS_SKILLS_EXTRACT_FAILED
  exit 0
fi
# Pick the skills dir that actually holds gws-* skills — the repo also has
# decoy skills dirs (.agent/skills) that sort first and would win a plain
# first-match.
SKILLS_SRC=""
for CAND in $(find "$TMP" -maxdepth 3 -type d -path "*/skills" | sort); do
  if [ -n "$(find "$CAND" -mindepth 1 -maxdepth 1 -type d -name 'gws-*' -print -quit)" ]; then
    SKILLS_SRC="$CAND"
    break
  fi
done
if [ -z "$SKILLS_SRC" ]; then
  echo GWS_SKILLS_MISSING
  exit 0
fi
mkdir -p "$ROOT/skills"
for dir in "$SKILLS_SRC"/gws-*/; do
  [ -d "$dir" ] || continue
  case "$(basename "$dir")" in
    gws-workflow|gws-workflow-*) continue ;;
  esac
  cp -R "$dir" "$ROOT/skills/"
done
echo GWS_SKILLS_OK
