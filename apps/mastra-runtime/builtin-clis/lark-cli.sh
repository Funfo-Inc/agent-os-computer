#!/usr/bin/env bash
# GENERATED from src/lib/api/runtime-tool-scripts.ts by
# scripts/gen-builtin-cli-installers.mts. Do not edit by hand.
# success-marker: LARK_SKILLS_OK
# smoke: bin/lark-cli --version
set -uo pipefail
ROOT="${MASTRA_ROOT:-/home/mastra}"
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
VERSION="${VERSION%%-*}"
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
MAGIC="$(head -c 4 "$ROOT/bin/lark-cli" | od -An -tx1 2>/dev/null | tr -d ' \n')"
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
