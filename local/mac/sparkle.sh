#!/usr/bin/env bash
# Sparkle (https://sparkle-project.org), which the Mac app replaces itself
# with: fetched once, at this version, checked against the checksum GitHub
# publishes for it, and kept in local/.state/sparkle. Prints the folder that
# holds Sparkle.framework and its LICENSE.
#
#   local/mac/sparkle.sh        -> local/.state/sparkle/Sparkle-<version>
#
# build.sh puts the framework in the app; notices.py lists its licence.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VERSION="2.10.1"
SHA256="1a856d2a9edb8e628de88121d7be04cf0e2167f8641650b78fca00b14244cf27"
FOLDER="$(cd "$HERE/.." && pwd)/.state/sparkle/Sparkle-$VERSION"

if [ ! -d "$FOLDER/Sparkle.framework" ] || [ ! -f "$FOLDER/LICENSE" ]; then
  echo "Fetching Sparkle $VERSION" >&2
  FETCH="$(mktemp -d)"
  trap 'rm -rf "$FETCH"' EXIT
  curl -fsSL -o "$FETCH/sparkle.tar.xz" \
    "https://github.com/sparkle-project/Sparkle/releases/download/$VERSION/Sparkle-$VERSION.tar.xz"
  echo "$SHA256  $FETCH/sparkle.tar.xz" | shasum -a 256 -c - >/dev/null || {
    echo "sparkle.sh: the Sparkle download is not the file its checksum names" >&2
    exit 1
  }
  mkdir -p "$FETCH/out"
  tar -xf "$FETCH/sparkle.tar.xz" -C "$FETCH/out" ./Sparkle.framework ./LICENSE
  mkdir -p "$(dirname "$FOLDER")"
  rm -rf "$FOLDER"
  mv "$FETCH/out" "$FOLDER"
fi
echo "$FOLDER"
