import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { NextRequest } from "next/server";
const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = {
    id,
    filename: id,
    loaded: true,
    exports,
    children: [],
    paths: [],
  } as unknown as NodeModule;
}
stub("server-only", {});
let role: "owner" | "admin" | "member" = "member";
let signedIn = true;
let upstreamStatus = 200;
let runOwner = "alice";
let realTasks = true;
let calls: {
  tenant: string;
  path: string;
  body: Record<string, unknown> | null;
}[] = [];
const agents = [
  {
    id: "own",
    tenant_id: "tenant",
    slug: "own",
    owner_user_id: "bob",
    run_visibility: "private",
  },
  {
    id: "foreign",
    tenant_id: "tenant",
    slug: "foreign",
    owner_user_id: "alice",
    run_visibility: "private",
  },
  {
    id: "runner",
    tenant_id: "tenant",
    slug: "runner",
    owner_user_id: "alice",
    run_visibility: "private",
  },
  {
    id: "editor",
    tenant_id: "tenant",
    slug: "editor",
    owner_user_id: "alice",
    run_visibility: "private",
  },
  {
    id: "other-tenant",
    tenant_id: "other",
    slug: "elsewhere",
    owner_user_id: "bob",
    run_visibility: "public",
  },
];
const grants = [
  { tenant_id: "tenant", agent_id: "runner", user_id: "bob", role: "runner" },
  { tenant_id: "tenant", agent_id: "editor", user_id: "bob", role: "editor" },
];
const db = {
  from(table: string) {
    let rows: Record<string, unknown>[] =
      table === "agents" ? [...agents] : [...grants];
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => {
        rows = rows.filter((row) => row[key] === value);
        return query;
      },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    };
    return query;
  },
};
stub("../supabase/server", { supabaseAdmin: () => db });
stub("../api/current-tenant", {
  currentTenant: async () =>
    signedIn
      ? {
          ok: true,
          tenantId: "tenant",
          userId: "bob",
          userEmail: "bob@example.com",
          role,
        }
      : { ok: false, status: 401, error: "Sign in" },
});
stub("../api/runtime-agents", {});
stub("../agents/share-notifications", {});
stub("../runtime/client", {
  tenantRuntimeFetch: async (
    tenant: string,
    path: string,
    init: RequestInit,
  ) => {
    calls.push({
      tenant,
      path,
      body: init.body ? JSON.parse(String(init.body)) : null,
    });
    return {
      response: Response.json(
        path.endsWith("/runs/run")
          ? {
              run: {
                run_id: "run",
                run_by: runOwner,
                status: "completed",
                tests: 1,
                results: [
                  {
                    reply: "PRIVATE",
                    outcomes: [{ thread_id: "test-thread" }],
                  },
                ],
              },
            }
          : { tests: [], runs: [], run_id: "started", real_tasks: realTasks },
        { status: upstreamStatus },
      ),
    };
  },
});
const routePromise = import(
  "../../app/api/agents/[agentId]/evals/[...path]/route"
);
type Route =
  typeof import("../../app/api/agents/[agentId]/evals/[...path]/route");
const invoke = async (
  method: keyof Route,
  slug: string,
  path: string[],
  body?: unknown,
) => {
  const route = await routePromise;
  const handler = route[method] as Route["GET"];
  return handler(
    new NextRequest("https://app.example/api/agents/evals", {
      method: String(method),
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    { params: Promise.resolve({ agentId: slug, path }) },
  );
};
test("private evaluations deny every tenant role and cross-tenant targets before any runtime call", async () => {
  calls = [];
  for (role of ["owner", "admin", "member"] as const)
    for (const slug of ["foreign", "elsewhere", "missing"]) {
      assert.equal((await invoke("GET", slug, ["tests"])).status, 404);
      assert.equal(
        (await invoke("POST", slug, ["runs"], { trials: 1 })).status,
        404,
      );
    }
  assert.equal(calls.length, 0);
});
test("runner grants read/run; only owners and editors modify tests", async () => {
  role = "member";
  calls = [];
  assert.equal((await invoke("GET", "runner", ["tests"])).status, 200);
  for (const method of ["POST", "PATCH", "DELETE"] as const) {
    const path = method === "POST" ? ["tests"] : ["tests", "test-id"];
    assert.equal(
      (await invoke(method, "runner", path, { test: { name: "x" } })).status,
      403,
    );
    assert.equal(
      (await invoke(method, "editor", path, { test: { name: "x" } })).status,
      200,
    );
    assert.equal(
      (await invoke(method, "own", path, { test: { name: "x" } })).status,
      200,
    );
  }
});
test("run identity and tenant are server-owned; someone else’s detail is redacted", async () => {
  role = "member";
  calls = [];
  const response = await invoke("POST", "runner", ["runs"], {
    trials: 3,
    user_id: "alice",
    user_email: "alice@example.com",
    tenant_id: "other",
    models: ["openai/candidate"],
    judge_model: "openai/judge",
    block_unmocked_tools: false,
  });
  assert.equal(response.status, 200);
  assert.equal(calls[0].tenant, "tenant");
  assert.equal(calls[1].body?.user_id, "bob");
  assert.equal(calls[1].body?.block_unmocked_tools, false);
  const detail = await invoke("GET", "runner", ["runs", "run"]);
  assert.doesNotMatch(await detail.text(), /PRIVATE|results/);
  assert.equal(detail.headers.get("cache-control"), "no-store");
});
test("old computers return an explicit update requirement, and unauthenticated requests never proxy", async () => {
  upstreamStatus = 404;
  const response = await invoke("GET", "own", ["tests"]);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, "UPDATE_REQUIRED");
  upstreamStatus = 200;
  signedIn = false;
  calls = [];
  assert.equal((await invoke("GET", "own", ["tests"])).status, 401);
  assert.equal(calls.length, 0);
  signedIn = true;
});

test("conversation reads verify run ownership and thread membership before reading memory", async () => {
  calls = [];
  runOwner = "alice";
  assert.equal(
    (
      await invoke("GET", "runner", [
        "runs",
        "run",
        "conversation",
        "test-thread",
      ])
    ).status,
    404,
  );
  assert.equal(calls.length, 1);
  calls = [];
  runOwner = "bob";
  assert.equal(
    (
      await invoke("GET", "runner", [
        "runs",
        "run",
        "conversation",
        "arbitrary-thread",
      ])
    ).status,
    404,
  );
  assert.equal(calls.length, 1);
  calls = [];
  assert.equal(
    (
      await invoke("GET", "runner", [
        "runs",
        "run",
        "conversation",
        "test-thread",
      ])
    ).status,
    200,
  );
  assert.equal(calls.length, 2);
  assert.match(
    calls[1].path,
    /^\/api\/memory\/threads\/test-thread\/messages\?agentId=runner&/,
  );
  runOwner = "alice";
});

test("an old runner cannot silently ignore real task model selection", async () => {
  calls = []; realTasks = false;
  const response = await invoke("POST", "runner", ["runs"], { trials: 1, models: ["openai/candidate"], judge_model: "openai/judge" });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, "UPDATE_REQUIRED");
  assert.equal(calls.length, 1);
  assert.ok(calls[0].path.endsWith("/tests"));
  realTasks = true;
});
test("cancellation always forwards the authenticated run owner", async () => {
  calls = [];
  assert.equal((await invoke("POST", "runner", ["runs", "run", "cancel"], { user_id: "alice" })).status, 200);
  assert.equal(calls[0].body?.user_id, "bob");
});
