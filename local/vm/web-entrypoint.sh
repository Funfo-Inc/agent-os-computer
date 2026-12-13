#!/bin/sh
# Start the web app in the local edition's VM: put this machine's public
# sign-in key into the built pages, bring the database up to this version,
# then serve.
set -eu

# The key the browser signs in with is different on every machine, but the
# pages are built once for all of them, with a stand-in where the key goes.
# Swap it for this machine's key; `.next/.key` remembers what is in place, so
# a later start with another key swaps again. An empty `.next/.key` is what a
# VM that was cut off can leave behind: it says nothing, so the stand-in is
# looked for. (Looking for "" would match every file, and `sed` stops on it.)
STAND_IN="agent-os-anon-key-set-when-the-container-starts"
IN_PLACE="$(cat .next/.key 2>/dev/null || true)"
[ -n "$IN_PLACE" ] || IN_PLACE="$STAND_IN"
if [ "$IN_PLACE" != "$NEXT_PUBLIC_SUPABASE_ANON_KEY" ]; then
  grep -rl -- "$IN_PLACE" .next | while read -r file; do
    sed -i "s|$IN_PLACE|$NEXT_PUBLIC_SUPABASE_ANON_KEY|g" "$file"
  done
  printf '%s' "$NEXT_PUBLIC_SUPABASE_ANON_KEY" > .next/.key
fi

node local/vm/migrate.mjs

# The standalone server reads HOSTNAME and PORT.
export HOSTNAME=0.0.0.0 PORT="${PORT:-3100}"
exec node server.js
