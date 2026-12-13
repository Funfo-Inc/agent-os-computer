import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { ONBOARDING_TABLE_ID } from "./types";

const require = createRequire(import.meta.url);
const guard = require.resolve("server-only");
require.cache[guard] = {
  id: guard,
  filename: guard,
  loaded: true,
  exports: {},
  children: [],
  paths: [],
} as unknown as NodeModule;

function runtime() {
  let table: unknown = null;
  const rows = new Map<
    string,
    { id: string; cells: Record<string, unknown> }
  >();
  let app: string | null = null;
  let page: string | null = null;
  let loseRowResponse = false;
  let writes = 0;
  const json = (data: unknown, status = 200) => Response.json(data, { status });
  const request = async (path: string, init?: RequestInit) => {
    const url = new URL(path, "http://local");
    const method = init?.method ?? "GET";
    if (method !== "GET") writes++;
    const body = typeof init?.body === "string" ? init.body : "";
    if (path.endsWith("/capabilities"))
      return json({ idempotent_table_create: true, create_only_assets: true });
    if (path.endsWith("/tables")) {
      table ??= JSON.parse(body);
      return json({ table });
    }
    if (url.pathname.endsWith("/rows")) {
      if (method === "GET") {
        const row = rows.get(url.searchParams.get("anchor")!);
        return json({ target_found: !!row, rows: row ? [row] : [] });
      }
      const row = JSON.parse(body);
      if (rows.has(row.id)) return json({ error: "duplicate" }, 400);
      rows.set(row.id, row);
      if (loseRowResponse) {
        loseRowResponse = false;
        throw new Error("response lost after write");
      }
      return json({ row });
    }
    if (path.includes("/assets/")) {
      if (method === "GET")
        return new Response(app, { status: app === null ? 404 : 200 });
      assert.equal(new Headers(init?.headers).get("If-None-Match"), "*");
      if (app !== null) return new Response(null, { status: 412 });
      app = body;
      return json({ created: true });
    }
    if (path.includes("/pages/")) {
      if (method === "GET")
        return new Response(page, { status: page === null ? 404 : 200 });
      assert.equal(JSON.parse(body).expected_hash, null);
      if (page !== null) return new Response(null, { status: 409 });
      page = body;
      return json({ created: true });
    }
    throw new Error(`unexpected request ${path}`);
  };
  return {
    request,
    rows,
    get writes() {
      return writes;
    },
    loseNextRowResponse() {
      loseRowResponse = true;
    },
    customize() {
      app = "edited app";
      page = "edited page";
    },
    get app() {
      return app;
    },
    get page() {
      return page;
    },
  };
}

test("retry after a committed row's lost response reuses content and preserves edits", async () => {
  const { seedOnboardingProjectContent } = await import("./project");
  const fake = runtime();
  const input = {
    tenantId: "tenant",
    projectId: "project",
    locale: "en" as const,
    renewLease: async () => {},
  };
  fake.loseNextRowResponse();
  await assert.rejects(
    seedOnboardingProjectContent(input, fake.request),
    /response lost/,
  );
  assert.equal(fake.rows.size, 1);
  const first = [...fake.rows.values()][0]!;
  first.cells.Quantity = 9;
  assert.equal(
    await seedOnboardingProjectContent(input, fake.request),
    ONBOARDING_TABLE_ID,
  );
  fake.customize();
  await seedOnboardingProjectContent(input, fake.request);
  assert.equal(fake.rows.size, 3);
  assert.equal(first.cells.Quantity, 9);
  assert.equal(fake.app, "edited app");
  assert.equal(fake.page, "edited page");
});

test("unsupported runtimes and lost leases fail before mutations", async () => {
  const { seedOnboardingProjectContent } = await import("./project");
  const input = {
    tenantId: "tenant",
    projectId: "project",
    locale: "en" as const,
    renewLease: async () => {},
  };
  const calls: string[] = [];
  await assert.rejects(
    seedOnboardingProjectContent(input, async (path, init) => {
      calls.push(path);
      assert.equal(init?.method, undefined);
      return new Response(null, { status: 404 });
    }),
    /runtime_upgrade_required/,
  );
  assert.deepEqual(calls, ["/v1/projects/project/capabilities"]);
  const fake = runtime();
  await assert.rejects(
    seedOnboardingProjectContent(
      {
        ...input,
        renewLease: async () => {
          throw new Error("lease lost");
        },
      },
      fake.request,
    ),
    /lease lost/,
  );
  assert.equal(fake.writes, 0);
});

test("overlapping project setup requests converge on exactly three rows", async () => {
  const { seedOnboardingProjectContent } = await import("./project");
  const fake = runtime();
  const input = {
    tenantId: "tenant",
    projectId: "project",
    locale: "ja" as const,
    renewLease: async () => {},
  };
  assert.deepEqual(
    await Promise.all([
      seedOnboardingProjectContent(input, fake.request),
      seedOnboardingProjectContent(input, fake.request),
    ]),
    [ONBOARDING_TABLE_ID, ONBOARDING_TABLE_ID],
  );
  assert.equal(fake.rows.size, 3);
});
