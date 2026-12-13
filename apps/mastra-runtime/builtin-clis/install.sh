#!/usr/bin/env bash
# Image build: lay down the built-in CLIs (Google Workspace, Lark, Codex) at
# /opt/agent-os/cli by running the very scripts Settings → CLI runs on an agent
# computer (<key>.sh, generated from src/lib/api/runtime-tool-scripts.ts), with
# MASTRA_ROOT pointed off the volume. They write bin/, opt/ and skills/ there,
# wrappers and skill filters included, exactly as a volume install would.
#
# Those scripts report failure with a marker and `exit 0` (the control plane
# reads the markers), so a build has to check for each script's success marker
# itself, then prove every CLI runs. Any miss fails the image build.
set -euo pipefail

ROOT="${BUILT_IN_CLI_ROOT:-/opt/agent-os/cli}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SCRATCH_HOME="$(mktemp -d)"
mkdir -p "$ROOT"

for key in gws-cli lark-cli codex; do
  script="$HERE/$key.sh"
  marker="$(sed -n 's/^# success-marker: //p' "$script")"
  smoke="$(sed -n 's/^# smoke: //p' "$script")"
  echo "== built-in CLI: $key"
  out="$(MASTRA_ROOT="$ROOT" HOME="$SCRATCH_HOME" bash "$script" 2>&1)" || true
  printf '%s\n' "$out"
  if ! printf '%s\n' "$out" | grep -qx "$marker"; then
    echo "built-in CLI $key failed: no $marker in its output" >&2
    exit 1
  fi
  # shellcheck disable=SC2086 # the smoke line is a command plus its arguments
  (cd "$ROOT" && HOME="$SCRATCH_HOME" CODEX_HOME="$SCRATCH_HOME/codex" ./$smoke)
done

# Readable and runnable by the unprivileged `agentos` user; nothing under here
# is written at run time (the volume copy from an Update lives in
# /home/mastra/bin and comes first on PATH).
chmod -R a+rX "$ROOT"
rm -rf "$SCRATCH_HOME"
