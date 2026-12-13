import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import {
  CLAUDE_CODE_PRINT_RUN_CHECK,
  SUPABASE_SQL_HELPER,
  VERCEL_API_HELPER,
} from "./runtime-tools-cli-helpers";

// The helpers are written to disk exactly as the install scripts write them and
// run with node. `fetch` is stubbed through a preloaded data: module, so no test
// touches the network: the stub records each request on stderr and answers
// with a canned response.

const dir = mkdtempSync(join(tmpdir(), "cli-helpers-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const supabaseSql = join(dir, "supabase-sql");
const vercelApi = join(dir, "vercel-api");
writeFileSync(supabaseSql, SUPABASE_SQL_HELPER, { mode: 0o755 });
writeFileSync(vercelApi, VERCEL_API_HELPER, { mode: 0o755 });

const SUPABASE_HOME = join(dir, "supabase-home");
const VERCEL_HOME = join(dir, "vercel-home");
mkdirSync(SUPABASE_HOME);
mkdirSync(VERCEL_HOME);
writeFileSync(join(SUPABASE_HOME, "token"), "sbp_test_token_value_0123456789\n");
writeFileSync(join(VERCEL_HOME, "token"), "vcp_test_token_value_0123456789\n");

const REF = "abcdefghijklmnopqrst";

function fetchStub(status: number, body: unknown): string {
  const code = `globalThis.fetch = async (url, init = {}) => {
    process.stderr.write("FETCH " + JSON.stringify({ url: String(url), method: init.method || "GET", auth: (init.headers || {}).Authorization || null, body: init.body || null }) + "\\n");
    return new Response(${JSON.stringify(JSON.stringify(body))}, { status: ${status} });
  };`;
  return `data:text/javascript,${encodeURIComponent(code)}`;
}

type Run = { status: number | null; stdout: string; stderr: string; request: Record<string, string | null> | null };

function run(
  script: string,
  args: string[],
  opts: { env?: Record<string, string>; cwd?: string; respond?: { status: number; body: unknown } } = {},
): Run {
  const preload = opts.respond ? ["--import", fetchStub(opts.respond.status, opts.respond.body)] : [];
  const result = spawnSync(process.execPath, [...preload, script, ...args], {
    cwd: opts.cwd ?? dir,
    // Only PATH and what the case sets: no ambient token leaks into a run.
    env: { PATH: process.env.PATH ?? "", ...opts.env } as unknown as NodeJS.ProcessEnv,
    input: "",
    encoding: "utf8",
  });
  const line = result.stderr.split("\n").find((l) => l.startsWith("FETCH "));
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    request: line ? JSON.parse(line.slice("FETCH ".length)) : null,
  };
}

test("both helpers are valid scripts that drop verbatim into a template literal", () => {
  for (const [name, source] of [
    ["supabase-sql", SUPABASE_SQL_HELPER],
    ["vercel-api", VERCEL_API_HELPER],
  ] as const) {
    assert.ok(source.startsWith("#!/usr/bin/env node\n"), `${name}: shebang`);
    assert.ok(!source.includes("`") && !source.includes("${"), `${name}: would break the install script`);
    const check = spawnSync(process.execPath, ["--check", join(dir, name)], { encoding: "utf8" });
    assert.equal(check.status, 0, `${name}: ${check.stderr}`);
  }
});

test("supabase-sql posts the query to the read-only endpoint with the staged token", () => {
  const out = run(supabaseSql, ["--project-ref", REF, "select", "1"], {
    env: { FUNFO_SUPABASE_HOME: SUPABASE_HOME, SUPABASE_ACCESS_TOKEN: "sbp_env_must_not_win" },
    respond: { status: 201, body: [{ n: 1 }] },
  });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.request?.url, `https://api.supabase.com/v1/projects/${REF}/database/query/read-only`);
  assert.equal(out.request?.method, "POST");
  assert.equal(out.request?.auth, "Bearer sbp_test_token_value_0123456789");
  assert.deepEqual(JSON.parse(out.request?.body ?? "{}"), { query: "select 1" });
  assert.deepEqual(JSON.parse(out.stdout), [{ n: 1 }]);
});

test("supabase-sql finds the project `supabase link` saved in a parent folder", () => {
  const repo = join(dir, "repo");
  mkdirSync(join(repo, "supabase", ".temp"), { recursive: true });
  mkdirSync(join(repo, "app", "src"), { recursive: true });
  writeFileSync(join(repo, "supabase", ".temp", "project-ref"), `${REF}\n`);
  const out = run(supabaseSql, ["select 2"], {
    cwd: join(repo, "app", "src"),
    env: { FUNFO_SUPABASE_HOME: SUPABASE_HOME },
    respond: { status: 201, body: [] },
  });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.request?.url ?? "", new RegExp(`/projects/${REF}/`));
});

test("supabase-sql surfaces the server's refusal of a write", () => {
  const out = run(supabaseSql, ["--project-ref", REF, "create table t(id int)"], {
    env: { FUNFO_SUPABASE_HOME: SUPABASE_HOME },
    respond: {
      status: 400,
      body: { message: "Failed to run sql query: ERROR:  25006: cannot execute CREATE TABLE in a read-only transaction" },
    },
  });
  assert.equal(out.status, 1);
  assert.match(out.stderr, /HTTP 400: .*read-only transaction/);
});

test("supabase-sql refuses to run without SQL, a project, or a token", () => {
  const noSql = run(supabaseSql, ["--project-ref", REF], { env: { FUNFO_SUPABASE_HOME: SUPABASE_HOME } });
  assert.equal(noSql.status, 2);
  assert.match(noSql.stderr, /no SQL given/);

  const noProject = run(supabaseSql, ["select 1"], { env: { FUNFO_SUPABASE_HOME: SUPABASE_HOME } });
  assert.equal(noProject.status, 2);
  assert.match(noProject.stderr, /no project/);

  const badRef = run(supabaseSql, ["--project-ref", "../../etc", "select 1"], {
    env: { FUNFO_SUPABASE_HOME: SUPABASE_HOME },
  });
  assert.equal(badRef.status, 2);
  assert.match(badRef.stderr, /not a Supabase project ref/);

  // An agent with no token staged never falls back to an env var.
  const noToken = run(supabaseSql, ["--project-ref", REF, "select 1"], {
    env: { FUNFO_SUPABASE_HOME: join(dir, "empty-home"), SUPABASE_ACCESS_TOKEN: "sbp_env_token" },
    respond: { status: 201, body: [] },
  });
  assert.equal(noToken.status, 3);
  assert.match(noToken.stderr, /supabase_pull_auth/);
  assert.equal(noToken.request, null);
});

test("vercel-api sends a GET with the staged token and adds the team", () => {
  const out = run(vercelApi, ["/v9/projects?limit=2", "--team", "team_abc"], {
    env: { FUNFO_VERCEL_HOME: VERCEL_HOME, VERCEL_TOKEN: "vcp_env_must_not_win" },
    respond: { status: 200, body: { projects: [] } },
  });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.request?.method, "GET");
  assert.equal(out.request?.auth, "Bearer vcp_test_token_value_0123456789");
  assert.equal(out.request?.url, "https://api.vercel.com/v9/projects?limit=2&teamId=team_abc");

  const slug = run(vercelApi, ["/v9/projects", "--team", "acme"], {
    env: { FUNFO_VERCEL_HOME: VERCEL_HOME },
    respond: { status: 200, body: {} },
  });
  assert.equal(slug.request?.url, "https://api.vercel.com/v9/projects?slug=acme");
});

test("vercel-api hides environment variable values, and only there", () => {
  const envs = {
    envs: [
      { key: "DATABASE_URL", value: "postgres://secret", target: ["production"], type: "encrypted" },
      { key: "PUBLIC_FLAG", value: "on", target: ["preview"], type: "plain" },
    ],
  };
  const out = run(vercelApi, ["/v9/projects/prj_1/env"], {
    env: { FUNFO_VERCEL_HOME: VERCEL_HOME },
    respond: { status: 200, body: envs },
  });
  assert.equal(out.status, 0, out.stderr);
  const body = JSON.parse(out.stdout);
  assert.deepEqual(
    body.envs.map((e: { key: string; value: string }) => [e.key, e.value]),
    [
      ["DATABASE_URL", "(hidden)"],
      ["PUBLIC_FLAG", "(hidden)"],
    ],
  );
  assert.ok(!out.stdout.includes("postgres://secret"));

  const one = run(vercelApi, ["/v1/projects/prj_1/env/env_1"], {
    env: { FUNFO_VERCEL_HOME: VERCEL_HOME },
    respond: { status: 200, body: { key: "DATABASE_URL", value: "postgres://secret" } },
  });
  assert.equal(JSON.parse(one.stdout).value, "(hidden)");

  // A deployment's own fields named key/value elsewhere are left alone.
  const other = run(vercelApi, ["/v13/deployments/dpl_1"], {
    env: { FUNFO_VERCEL_HOME: VERCEL_HOME },
    respond: { status: 200, body: { meta: { key: "k", value: "v" } } },
  });
  assert.equal(JSON.parse(other.stdout).meta.value, "v");
});

test("vercel-api refuses writes, other hosts, decrypt, and running without a token", () => {
  const env = { FUNFO_VERCEL_HOME: VERCEL_HOME };
  for (const args of [
    ["-X", "POST", "/v9/projects"],
    ["--method=DELETE", "/v9/projects/prj_1"],
    ["-d", "{}", "/v9/projects"],
  ]) {
    const out = run(vercelApi, args, { env, respond: { status: 200, body: {} } });
    assert.equal(out.status, 2, args.join(" "));
    assert.match(out.stderr, /only GET/);
    assert.equal(out.request, null);
  }
  for (const target of ["https://example.com/v9/projects", "//example.com/v9/projects", "http://api.vercel.com/v9/projects"]) {
    const out = run(vercelApi, [target], { env, respond: { status: 200, body: {} } });
    assert.equal(out.status, 2, target);
    assert.match(out.stderr, /only https:\/\/api\.vercel\.com/);
    assert.equal(out.request, null);
  }
  const decrypt = run(vercelApi, ["/v9/projects/prj_1/env?decrypt=true"], { env, respond: { status: 200, body: {} } });
  assert.equal(decrypt.status, 2);
  assert.match(decrypt.stderr, /decrypt/);
  assert.equal(decrypt.request, null);

  const noToken = run(vercelApi, ["/v9/projects"], {
    env: { FUNFO_VERCEL_HOME: join(dir, "empty-home"), VERCEL_TOKEN: "vcp_env_token" },
    respond: { status: 200, body: {} },
  });
  assert.equal(noToken.status, 3);
  assert.match(noToken.stderr, /vercel_pull_auth/);
  assert.equal(noToken.request, null);
});

test("vercel-api reports the API's error message", () => {
  const out = run(vercelApi, ["/v2/user"], {
    env: { FUNFO_VERCEL_HOME: VERCEL_HOME },
    respond: { status: 404, body: { error: { code: "not_found", message: "User not found." } } },
  });
  assert.equal(out.status, 1);
  assert.match(out.stderr, /HTTP 404: User not found\./);
});

// The Claude Code install's print-run check, run by bash against stand-ins for
// `claude` that answer the way a real release does (the two real answers were
// read off 2.1.333 on an agent computer, 2026-12-01).
function printRunCheck(standIn: string, env: Record<string, string> = {}): { status: number | null; stdout: string } {
  const claude = join(dir, `claude-${Math.random().toString(36).slice(2)}`);
  writeFileSync(claude, `#!/bin/sh\n${standIn}\n`, { mode: 0o755 });
  const out = spawnSync("bash", ["-c", `${CLAUDE_CODE_PRINT_RUN_CHECK}\nclaude_print_run_signs_in "$1"`, "check", claude], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  return { status: out.status, stdout: out.stdout };
}

test("the Claude Code print-run check passes a release that signs in with the token", () => {
  const out = printRunCheck(
    'echo "API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)"; exit 1',
  );
  assert.equal(out.status, 0);
  assert.equal(out.stdout, "");
  assert.ok(
    !CLAUDE_CODE_PRINT_RUN_CHECK.includes("`") && !CLAUDE_CODE_PRINT_RUN_CHECK.includes("${"),
    "would break the install script",
  );
});

test("the Claude Code print-run check fails a release whose print run is not signed in", () => {
  const bare = printRunCheck('echo "Not logged in · Please run /login"; exit 1');
  assert.equal(bare.status, 1);
  assert.match(bare.stdout, /said: Not logged in/);
  // An answer we cannot read is a failure too, and so is an API error that
  // arrives together with a sign-in message.
  assert.equal(printRunCheck("exit 0").status, 1);
  assert.equal(printRunCheck('echo "API Error: 401. Not logged in"; exit 1').status, 1);
});

test("the Claude Code print-run check starts a print run on the token alone, away from the network", () => {
  // The stand-in passes only when it is started the way agents start it and
  // with the sign-in the wrapper gives: an API key in the environment would
  // sign a --bare run in and hide the very change the check looks for.
  const standIn = [
    'if [ "$1" != "-p" ]; then echo "not a print run: $*"; exit 1; fi',
    'if [ -n "${ANTHROPIC_API_KEY:-}${ANTHROPIC_AUTH_TOKEN:-}" ]; then echo "an API key reached the run"; exit 1; fi',
    'if [ "$CLAUDE_CODE_OAUTH_TOKEN" != "agent-os-probe" ]; then echo "no probe token"; exit 1; fi',
    'case "$ANTHROPIC_BASE_URL" in http://127.0.0.1:*) ;; *) echo "would call the real API"; exit 1 ;; esac',
    'if [ "$CLAUDE_CONFIG_DIR" != "$PWD" ] || [ ! -d "$CLAUDE_CONFIG_DIR" ]; then echo "not in its own config dir"; exit 1; fi',
    'echo "API Error: Connection refused (ECONNREFUSED)"; exit 1',
  ].join("\n");
  const out = printRunCheck(standIn, { ANTHROPIC_API_KEY: "sk-test", ANTHROPIC_AUTH_TOKEN: "test" });
  assert.equal(out.stdout, "");
  assert.equal(out.status, 0);
});
