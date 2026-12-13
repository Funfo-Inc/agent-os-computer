#!/usr/bin/env bash
# Build the web app's image for the VM without building the web app inside
# Docker, which needs more memory than a small Docker has: build it on this
# machine, then package the output. See web.Dockerfile.
#
#   local/vm/build-web-image.sh            -> image agent-os-web:local
#
# Needs Node 22 and this checkout's packages installed (pnpm install).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
NODE22_BIN="$(ls -d "$HOME"/.nvm/versions/node/v22*/bin 2>/dev/null | sort -V | tail -1 || true)"
if [ -n "$NODE22_BIN" ]; then export PATH="$NODE22_BIN:$PATH"; fi

# The same settings as the build inside the image (web.Dockerfile).
export NEXT_TELEMETRY_DISABLED=1
export NEXT_OUTPUT_STANDALONE=1
export RUNTIME_VM_PROVIDER=local
export NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55331
export NEXT_PUBLIC_SUPABASE_ANON_KEY=agent-os-anon-key-set-when-the-container-starts
# It runs behind the VM's front door, which carries the data API and the agent
# computer's sockets on the page's own address (behindFrontDoor() in
# src/lib/local-edition.ts).
export NEXT_PUBLIC_LOCAL_FRONT_DOOR=1
rm -rf .next
node_modules/.bin/next build
rm -rf .next/cache

docker build -f local/vm/web.Dockerfile --build-arg NEXT_BUILD=prebuilt -t "${1:-agent-os-web:local}" .
