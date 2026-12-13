// Read-only helper commands the Supabase and Vercel CLI installs write next to
// their wrappers, in `$ROOT/bin` (runtime-tools.ts embeds them in the install
// scripts). Both are plain Node.js — the agent computer always has node — and
// read the token the `*_pull_auth` tool staged for the calling agent, exactly
// as the wrappers do.
//
// Why they exist (both verified against live accounts, 2026-10-30):
//  - `supabase-sql`: the CLI's `db query --linked` first mints a login role,
//    which needs the `database_write` permission, so a read-only member's
//    token can't query at all. The Management API's read-only SQL endpoint
//    runs as `supabase_read_only_user` and works for that token — and the
//    server refuses every write, whatever the SQL says.
//  - `vercel-api`: the CLI always loads the token's user account first, which
//    a project-scoped token (the narrowest kind) is refused, so the CLI is
//    unusable with one. The REST API takes every token scope; GET only, and
//    environment-variable values are hidden.
//
// Kept free of backticks and `${` so each source drops verbatim into the
// install script's template literal; `String.raw` keeps its `\n` escapes.

export const SUPABASE_SQL_HELPER = String.raw`#!/usr/bin/env node
// Agent OS helper: read-only SQL against a hosted Supabase project through the
// Management API. It runs as supabase_read_only_user, so the server refuses any
// write. Works with a token from a read-only project member, which the CLI's
// "supabase db query --linked" does not (that needs database_write).
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const USAGE =
  'Usage: supabase-sql [--project-ref <ref>] ("SQL" | -f file.sql | SQL on stdin)\n' +
  "Read-only: the query runs as supabase_read_only_user, so writes are refused.\n" +
  "Without --project-ref it uses the project \"supabase link --project-ref <ref>\" saved.\n";

function fail(message, code) {
  process.stderr.write("supabase-sql: " + message + "\n");
  process.exit(code === undefined ? 1 : code);
}

const args = process.argv.slice(2);
let ref = "";
let file = "";
const sqlParts = [];
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === "-h" || arg === "--help") {
    process.stdout.write(USAGE);
    process.exit(0);
  } else if (arg === "--project-ref") ref = args[++i] || "";
  else if (arg.startsWith("--project-ref=")) ref = arg.slice("--project-ref=".length);
  else if (arg === "-f" || arg === "--file") file = args[++i] || "";
  else sqlParts.push(arg);
}

let sql = sqlParts.join(" ").trim();
if (!sql && file) {
  try {
    sql = fs.readFileSync(file, "utf8").trim();
  } catch (err) {
    fail("cannot read " + file + ": " + err.message);
  }
}
if (!sql && !file && !process.stdin.isTTY) {
  try {
    sql = fs.readFileSync(0, "utf8").trim();
  } catch {
    sql = "";
  }
}
if (!sql) fail("no SQL given.\n" + USAGE, 2);

// The project "supabase link" saved: supabase/.temp/project-ref in this folder
// or the nearest parent.
if (!ref) {
  for (let dir = process.cwd(); ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, "supabase", ".temp", "project-ref");
    if (fs.existsSync(candidate)) {
      ref = fs.readFileSync(candidate, "utf8").trim();
      break;
    }
    if (path.dirname(dir) === dir) break;
  }
}
if (!ref) {
  fail("no project. Pass --project-ref <ref>, or run \"supabase link --project-ref <ref>\" in this folder first.", 2);
}
if (!/^[a-z0-9]{20}$/.test(ref)) {
  fail('"' + ref + '" is not a Supabase project ref (20 lowercase letters and digits).', 2);
}

// Same identity as the supabase wrapper: the token supabase_pull_auth staged
// for THIS agent; an env var never overrides it.
let token = "";
const home = process.env.FUNFO_SUPABASE_HOME;
if (home) {
  try {
    token = fs.readFileSync(path.join(home, "token"), "utf8").trim();
  } catch {
    token = "";
  }
} else {
  token = (process.env.SUPABASE_ACCESS_TOKEN || "").trim();
}
if (!token) fail("no Supabase token found — call the supabase_pull_auth tool first, then retry.", 3);

(async () => {
  let res;
  try {
    res = await fetch("https://api.supabase.com/v1/projects/" + ref + "/database/query/read-only", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ query: sql }),
      signal: AbortSignal.timeout(120000),
    });
  } catch (err) {
    fail("request failed: " + err.message);
  }
  const text = await res.text();
  if (!res.ok) {
    let message = text;
    try {
      message = JSON.parse(text).message || text;
    } catch {}
    fail("HTTP " + res.status + ": " + message);
  }
  try {
    process.stdout.write(JSON.stringify(JSON.parse(text), null, 2) + "\n");
  } catch {
    process.stdout.write(text + "\n");
  }
})();
`;

export const VERCEL_API_HELPER = String.raw`#!/usr/bin/env node
// Agent OS helper: read-only Vercel REST API calls (GET only) with this agent's
// Vercel token. Works with every token scope, including a token limited to one
// project, which the vercel CLI cannot use (the CLI always loads the token's
// user account first, and a project token is refused that). Environment
// variable values are hidden: names, targets and types only.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const USAGE =
  "Usage: vercel-api <path> [--team <team_id | team-slug>]\n" +
  "GET only: reads the Vercel REST API (https://api.vercel.com) as this agent.\n" +
  "Team and project tokens imply their scope; a Full Account token reaching a\n" +
  "team's resources needs --team. Environment variable values are hidden.\n";

function fail(message, code) {
  process.stderr.write("vercel-api: " + message + "\n");
  process.exit(code === undefined ? 1 : code);
}

const args = process.argv.slice(2);
let apiPath = "";
let team = "";
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === "-h" || arg === "--help") {
    process.stdout.write(USAGE);
    process.exit(0);
  } else if (arg === "--team" || arg === "--scope") team = args[++i] || "";
  else if (arg.startsWith("--team=")) team = arg.slice("--team=".length);
  else if (arg.startsWith("--scope=")) team = arg.slice("--scope=".length);
  else if (["-X", "--method", "--request", "-d", "--data"].includes(arg) || arg.startsWith("--method=")) {
    fail("only GET requests are allowed. Use the vercel CLI for changes, after the user confirms.", 2);
  } else if (!apiPath) apiPath = arg;
  else fail('unexpected argument "' + arg + '".\n' + USAGE, 2);
}
if (!apiPath) fail("no path given.\n" + USAGE, 2);

let url;
try {
  url = new URL(apiPath, "https://api.vercel.com");
} catch {
  fail('"' + apiPath + '" is not a valid API path.', 2);
}
if (url.protocol !== "https:" || url.hostname !== "api.vercel.com") {
  fail("only https://api.vercel.com is allowed.", 2);
}
if (url.searchParams.has("decrypt")) {
  fail("environment variable values stay hidden; decrypt is not allowed.", 2);
}
if (team) url.searchParams.set(team.startsWith("team_") ? "teamId" : "slug", team);

// Same identity as the vercel wrapper: the token vercel_pull_auth staged for
// THIS agent; an env var never overrides it.
let token = "";
const home = process.env.FUNFO_VERCEL_HOME;
if (home) {
  try {
    token = fs.readFileSync(path.join(home, "token"), "utf8").trim();
  } catch {
    token = "";
  }
} else {
  token = (process.env.VERCEL_TOKEN || "").trim();
}
if (!token) fail("no Vercel token found — call the vercel_pull_auth tool first, then retry.", 3);

// An env var object carries its value next to its key; replace every such
// value, wherever it sits in the response.
function hideEnvValues(node) {
  if (Array.isArray(node)) {
    node.forEach(hideEnvValues);
  } else if (node && typeof node === "object") {
    if ("key" in node && "value" in node) node.value = "(hidden)";
    for (const child of Object.values(node)) hideEnvValues(child);
  }
}

(async () => {
  let res;
  try {
    res = await fetch(url, {
      headers: { Authorization: "Bearer " + token },
      redirect: "error",
      signal: AbortSignal.timeout(60000),
    });
  } catch (err) {
    fail("request failed: " + err.message);
  }
  const text = await res.text();
  if (!res.ok) {
    let message = text;
    try {
      const body = JSON.parse(text);
      message = (body.error && body.error.message) || body.message || text;
    } catch {}
    fail("HTTP " + res.status + ": " + message);
  }
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    process.stdout.write(text + "\n");
    return;
  }
  if (/\/env(\/|$)/.test(url.pathname)) hideEnvValues(body);
  process.stdout.write(JSON.stringify(body, null, 2) + "\n");
})();
`;

// A shell function the Claude Code install runs on a release before keeping
// it: `claude_print_run_signs_in <path to claude>` answers 0 when a print run
// (`claude -p`, how agents start it) still signs in with the token the wrapper
// gives it.
//
// Why: Anthropic's docs say `-p` will one day start in `--bare` mode by
// default, and `--bare` never reads CLAUDE_CODE_OAUTH_TOKEN or a sign-in made
// with `claude auth login`: the run answers "Not logged in · Please run
// /login" (checked with a real token on 2.1.333, 2026-12-01). `claude auth
// status`, the install's other sign-in check, is not a print run and would
// keep passing.
//
// How: one print run with a made-up token, aimed at an address nothing listens
// on, so nothing leaves the agent computer. A release that signs in with the
// token gets as far as the request and reports the refused connection as an
// API error. Anything else fails, a sign-in message first of all: a release we
// cannot read is not one to replace a working copy with. ANTHROPIC_API_KEY and
// ANTHROPIC_AUTH_TOKEN are taken out of the run because either would sign it
// in by itself, in `--bare` mode too.
//
// Free of backticks and `${`, like the helpers above.
export const CLAUDE_CODE_PRINT_RUN_CHECK = String.raw`claude_print_run_signs_in() {
  PRINT_PROBE="$(mktemp -d)"
  PRINT_LIMIT=""
  if command -v timeout >/dev/null 2>&1; then PRINT_LIMIT="timeout 60"; fi
  PRINT_SAID="$(cd "$PRINT_PROBE" && env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN \
    CLAUDE_CONFIG_DIR="$PRINT_PROBE" CLAUDE_CODE_OAUTH_TOKEN=agent-os-probe \
    ANTHROPIC_BASE_URL=http://127.0.0.1:9 CLAUDE_CODE_MAX_RETRIES=0 \
    DISABLE_AUTOUPDATER=1 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
    $PRINT_LIMIT "$1" -p ok --no-session-persistence </dev/null 2>&1)"
  rm -rf "$PRINT_PROBE"
  if ! printf '%s' "$PRINT_SAID" | grep -qi 'not logged in' \
    && printf '%s' "$PRINT_SAID" | grep -Eq 'API Error|ECONNREFUSED'; then
    return 0
  fi
  echo "claude -p with the probe token said: $(printf '%s' "$PRINT_SAID" | head -c 200)"
  return 1
}
`;
