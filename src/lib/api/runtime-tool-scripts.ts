/**
 * Install scripts for the CLIs that are also BUILT INTO the agent computer
 * image (docs/runtime-tools.md → "Built-in CLIs"). Settings → CLI runs them
 * on the agent computer to install or update a CLI on its volume, and the
 * image build runs the very same text with `MASTRA_ROOT=/opt/agent-os/cli`,
 * which lays down the built-in copy (bin/, opt/, skills/) off the volume.
 * `apps/mastra-runtime/builtin-clis/<key>.sh` are generated from these
 * (`pnpm tsx scripts/gen-builtin-cli-installers.mts`); a test fails when the
 * two drift.
 *
 * Plain module (no `server-only`): the catalog, the generator and the drift
 * test all import it.
 */

export const LARK_CLI_INSTALL_SCRIPT = `set -uo pipefail
ROOT="\${MASTRA_ROOT:-/home/mastra}"
mkdir -p "$ROOT/bin"
export PATH="$ROOT/bin:$PATH"

if ! command -v npm >/dev/null 2>&1; then
  echo NO_NPM
  exit 0
fi

echo LARK_CLI_INSTALL_START

# The @larksuite/cli npm postinstall downloads its Go binary from GitHub and,
# on failure, falls back to a China-only mirror (registry.npmmirror.com) that
# is unreachable from our regions. To avoid that fragile chain entirely we
# resolve the published version, then fetch the matching release binary
# ourselves from a host we explicitly allow-list, with clear error markers.
VERSION="$(npm view @larksuite/cli version 2>/dev/null | tr -d '[:space:]')"
VERSION="\${VERSION%%-*}"
if [ -z "$VERSION" ]; then
  echo LARK_CLI_VERSION_FAILED
  exit 0
fi

UNAME_ARCH="$(uname -m)"
case "$UNAME_ARCH" in
  x86_64|amd64) LARK_ARCH="amd64" ;;
  aarch64|arm64) LARK_ARCH="arm64" ;;
  *) echo "LARK_CLI_ARCH_UNSUPPORTED $UNAME_ARCH"; exit 0 ;;
esac

TMP="$(mktemp -d)"
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

ASSET="lark-cli-$VERSION-linux-$LARK_ARCH.tar.gz"
BIN_ARCHIVE="$TMP/$ASSET"
BIN_URL="https://github.com/larksuite/cli/releases/download/v$VERSION/$ASSET"
if ! curl -fsSL --connect-timeout 20 --max-time 180 --retry 3 "$BIN_URL" -o "$BIN_ARCHIVE" 2>&1; then
  echo LARK_CLI_DOWNLOAD_FAILED
  exit 0
fi
if [ ! -s "$BIN_ARCHIVE" ]; then
  echo LARK_CLI_DOWNLOAD_FAILED
  exit 0
fi
if ! tar -xzf "$BIN_ARCHIVE" -C "$TMP" 2>&1; then
  echo LARK_CLI_EXTRACT_FAILED
  exit 0
fi
BIN_SRC="$TMP/lark-cli"
if [ ! -f "$BIN_SRC" ]; then
  BIN_SRC="$(find "$TMP" -maxdepth 2 -type f -name lark-cli | head -n 1)"
fi
if [ -z "$BIN_SRC" ] || [ ! -f "$BIN_SRC" ]; then
  echo LARK_CLI_BINARY_MISSING
  exit 0
fi
cp "$BIN_SRC" "$ROOT/bin/lark-cli"
chmod +x "$ROOT/bin/lark-cli"
# Sanity check the download is a real Linux ELF binary (not an HTML error page
# returned with a 200) before declaring success.
MAGIC="$(head -c 4 "$ROOT/bin/lark-cli" | od -An -tx1 2>/dev/null | tr -d ' \\n')"
if [ "$MAGIC" != "7f454c46" ]; then
  echo LARK_CLI_VERIFY_FAILED
  exit 0
fi
echo LARK_CLI_OK

ARCHIVE="$TMP/lark-cli-skills.tgz"
URL="https://codeload.github.com/larksuite/cli/tar.gz/refs/heads/main"
if command -v curl >/dev/null 2>&1; then
  if ! curl -fsSL "$URL" -o "$ARCHIVE" 2>&1; then
    echo LARK_SKILLS_FETCH_FAILED
    exit 0
  fi
elif command -v wget >/dev/null 2>&1; then
  if ! wget -q "$URL" -O "$ARCHIVE" 2>&1; then
    echo LARK_SKILLS_FETCH_FAILED
    exit 0
  fi
else
  if ! node - "$URL" "$ARCHIVE" <<'NODE'
const fs = require("node:fs/promises");
const [url, out] = process.argv.slice(2);
(async () => {
  const res = await fetch(url);
  if (!res.ok) throw new Error("HTTP " + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  await fs.writeFile(out, buf);
})().catch((err) => {
  console.error(err && err.message ? err.message : String(err));
  process.exit(1);
});
NODE
  then
    echo LARK_SKILLS_FETCH_FAILED
    exit 0
  fi
fi

if [ ! -s "$ARCHIVE" ]; then
  echo LARK_SKILLS_FETCH_FAILED
  exit 0
fi
if ! tar -xzf "$ARCHIVE" -C "$TMP" 2>&1; then
  echo LARK_SKILLS_EXTRACT_FAILED
  exit 0
fi
SKILLS_SRC="$(find "$TMP" -maxdepth 3 -type d -path "*/skills" | sort | head -n 1)"
if [ -z "$SKILLS_SRC" ] || [ ! -d "$SKILLS_SRC" ]; then
  echo LARK_SKILLS_MISSING
  exit 0
fi
mkdir -p "$ROOT/skills"
cp -R "$SKILLS_SRC"/. "$ROOT/skills"/
echo LARK_SKILLS_OK
`;

export const GWS_CLI_INSTALL_SCRIPT = `set -uo pipefail
ROOT="\${MASTRA_ROOT:-/home/mastra}"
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
# changes. \`releases/latest/download\` 302-redirects to the newest release's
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
BIN_SRC="$(find "$TMP" -maxdepth 3 -type f \\( -name gws -o -name google-workspace-cli \\) | head -n 1)"
if [ -z "$BIN_SRC" ] || [ ! -f "$BIN_SRC" ]; then
  echo GWS_CLI_BINARY_MISSING
  exit 0
fi
# The real binary lives at gws-bin; \`gws\` is a wrapper that feeds it the
# short-lived per-agent token (refreshed by the gws_pull_token tool).
cp "$BIN_SRC" "$ROOT/bin/gws-bin"
chmod +x "$ROOT/bin/gws-bin"
MAGIC="$(head -c 4 "$ROOT/bin/gws-bin" | od -An -tx1 2>/dev/null | tr -d ' \\n')"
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
if [ -z "\${GOOGLE_WORKSPACE_CLI_TOKEN:-}" ] && [ -n "\${GWS_TOKEN_FILE:-}" ] && [ -f "$GWS_TOKEN_FILE" ]; then
  GOOGLE_WORKSPACE_CLI_TOKEN="$(cat "$GWS_TOKEN_FILE")"
  export GOOGLE_WORKSPACE_CLI_TOKEN
  if [ -f "$GWS_TOKEN_FILE.expires" ]; then
    exp="$(cat "$GWS_TOKEN_FILE.expires" 2>/dev/null || echo 0)"
    now="$(date +%s)"
    if [ "$now" -ge "$exp" ] 2>/dev/null; then
      echo "gws: the Google Workspace token has expired — call the gws_pull_token tool, then retry." >&2
    fi
  fi
elif [ -z "\${GOOGLE_WORKSPACE_CLI_TOKEN:-}" ]; then
  echo "gws: no Google Workspace token found — call the gws_pull_token tool first (connect Google on the agent's page if it reports no connection)." >&2
fi
exec "$SELF_DIR/gws-bin" "$@"
GWS_WRAPPER
chmod +x "$ROOT/bin/gws"
echo GWS_CLI_OK

# Official Agent Skills: only the direct \`gws-*\` CLI skills ship — the
# repo's persona-* and recipe-* skills are deliberately excluded, as are the
# \`gws-workflow*\` recipe skills (they just restate the \`gws workflow +…\`
# helpers, which \`gws workflow --help\` already documents).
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
`;

export const CODEX_INSTALL_SCRIPT = `set -uo pipefail
ROOT="\${MASTRA_ROOT:-/home/mastra}"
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
if ! npm install --prefix "$PREFIX" --no-audit --no-fund --loglevel=error \\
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
# \`login status\` answers offline.
PROBE="$(mktemp -d)"
cat > "$PROBE/config.toml" <<'CODEX_PROBE_CONFIG'
approval_policy = "never"
sandbox_mode = "danger-full-access"
check_for_update_on_startup = false
CODEX_PROBE_CONFIG
b64url() { base64 -w0 | tr '+/' '-_' | tr -d '='; }
ID_TOKEN="$(printf '%s' '{"alg":"none","typ":"JWT"}' | b64url).$(printf '%s' '{"https://api.openai.com/auth":{"chatgpt_account_id":"agent-os-probe"}}' | b64url).probe"
printf '{"OPENAI_API_KEY":null,"tokens":{"id_token":"%s","access_token":"agent-os-probe","refresh_token":"funfo-managed","account_id":"agent-os-probe"},"last_refresh":"%s"}' \\
  "$ID_TOKEN" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$PROBE/auth.json"
LOGIN_STATUS="$(CODEX_HOME="$PROBE" "$BIN" login status 2>&1)"
rm -rf "$PROBE"
if ! printf '%s' "$LOGIN_STATUS" | grep -q "Logged in using ChatGPT"; then
  restore; echo CODEX_CONTRACT_FAILED; exit 0
fi
rm -rf "$PREV"
echo CODEX_DOWNLOADED

# The real CLI lives under opt/; \`codex\` is a wrapper that scopes the CLI's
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
if [ -n "\${FUNFO_CODEX_HOME:-}" ]; then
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
`;

/** Where the image build lays the built-in CLIs down: off the volume, which mounts over /home/mastra. */
export const BUILT_IN_CLI_ROOT = "/opt/agent-os/cli";

/** One script-installed CLI as the status probe sees it. */
export type ScriptToolProbe = {
  key: string;
  /** Exits 0 when the CLI is there (the catalog's `detectCommand`). */
  detectCommand: string;
  /** Prints the CLI's version (the catalog's `version.command`), when it has one. */
  versionCommand?: string;
};

/**
 * The one shell probe behind Settings → CLI, the install and update checks:
 * prints `SCRIPT_DETECT_OK <key>` or `SCRIPT_DETECT_MISSING <key>` for each
 * CLI, then `SCRIPT_VERSION <key> <output>` for each one found.
 *
 * A command the control plane runs on an agent computer gets the system's bare
 * PATH, not the image's, so the probe puts the volume's bin first and the
 * built-in copies after it, the order the image's own PATH has. Without the
 * built-in folder a CLI every agent computer has (Codex, Lark, Google
 * Workspace) read as not installed unless it had been installed again on the
 * volume: a member's Update of Codex Ada then failed, and an owner's
 * downloaded Codex again.
 */
export function scriptToolDetectScript(
  tools: readonly ScriptToolProbe[],
  builtInRoot: string = BUILT_IN_CLI_ROOT,
): string {
  const probes = tools.map((tool) => {
    const version = tool.versionCommand
      ? `
  ( cd /tmp && DISABLE_AUTOUPDATER=1 \\
      timeout 20 ${tool.versionCommand} 2>&1 | head -n 3 | tr '\\n' ' ' > "$VDIR/${tool.key}" ) &`
      : "";
    return `if (${tool.detectCommand}) >/dev/null 2>&1; then
  echo SCRIPT_DETECT_OK ${tool.key}${version}
else
  echo SCRIPT_DETECT_MISSING ${tool.key}
fi`;
  });
  return `set -uo pipefail
export PATH="\${MASTRA_ROOT:-/home/mastra}/bin:${builtInRoot}/bin:$PATH"
VDIR="$(mktemp -d)"
${probes.join("\n")}
wait
for f in "$VDIR"/*; do
  [ -f "$f" ] && echo "SCRIPT_VERSION $(basename "$f") $(cat "$f")"
done
rm -rf "$VDIR"
echo SCRIPT_DETECT_DONE
`;
}

export type BuiltInCli = {
  /** The Settings → CLI catalog key. */
  key: "gws-cli" | "lark-cli" | "codex";
  script: string;
  /** The line the script prints last on success (its catalog `successMarker`). */
  successMarker: string;
  /** Run at build time to prove the built-in copy works (relative to BUILT_IN_CLI_ROOT). */
  smoke: string;
};

/**
 * The CLIs every agent computer has from its first boot: what a person's
 * Agent Manager reaches for first (Gmail and Calendar, Lark, coding on the
 * ChatGPT subscription). `gh` is baked separately (apt, Dockerfile). The rest
 * of Settings → CLI stays an on-demand install.
 */
export const BUILT_IN_CLIS: readonly BuiltInCli[] = [
  { key: "gws-cli", script: GWS_CLI_INSTALL_SCRIPT, successMarker: "GWS_SKILLS_OK", smoke: "bin/gws-bin --version" },
  { key: "lark-cli", script: LARK_CLI_INSTALL_SCRIPT, successMarker: "LARK_SKILLS_OK", smoke: "bin/lark-cli --version" },
  { key: "codex", script: CODEX_INSTALL_SCRIPT, successMarker: "CODEX_OK", smoke: "opt/codex/node_modules/.bin/codex --version" },
];

/** The committed `apps/mastra-runtime/builtin-clis/<key>.sh` for one built-in CLI. */
export function builtInCliInstaller(cli: BuiltInCli): string {
  return [
    "#!/usr/bin/env bash",
    "# GENERATED from src/lib/api/runtime-tool-scripts.ts by",
    "# scripts/gen-builtin-cli-installers.mts. Do not edit by hand.",
    `# success-marker: ${cli.successMarker}`,
    `# smoke: ${cli.smoke}`,
    cli.script,
  ].join("\n");
}
