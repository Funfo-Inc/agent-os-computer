import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { beforeEach, test } from "node:test";
import { NextRequest } from "next/server";

import type { LocalSizeStatus } from "@/lib/local/size-status";
import type { ActiveWork } from "@/lib/runtime/update-guard";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

const STANDARD = { cpus: 4, memoryGb: 6 };
function status(next = STANDARD): LocalSizeStatus {
  return {
    running: STANDARD,
    next,
    source: next === STANDARD ? "standard" : "chosen",
    standard: STANDARD,
    options: [STANDARD, { cpus: 6, memoryGb: 8 }, { cpus: 6, memoryGb: 12 }],
    mac: { cpus: 14, memoryGb: 24 },
    computerMemoryGb: 4,
    nextComputerMemoryGb: next.memoryGb - 2,
    keptForTheRestGb: 2,
  };
}

let local: boolean;
let role: "owner" | "admin" | "member" | null;
let current: LocalSizeStatus | null;
let work: ActiveWork | null;
let calls: string[];

stub("server-only", {});
stub("../../../../lib/local-edition", {
  isLocalEdition: () => local,
  localRuntimeTarget: () => (local ? { tenantId: "tenant", url: "http://computer", secret: "s" } : null),
});
stub("../../../../lib/api/tenant-route-guard", {
  requireTenantMember: async (tenantId: string, requiredRole: string) => {
    assert.equal(tenantId, "tenant");
    if (!role) return { ok: false, response: Response.json({ error: "unauthenticated" }, { status: 401 }) };
    if (requiredRole === "owner" && role !== "owner") {
      return { ok: false, response: Response.json({ error: "forbidden" }, { status: 403 }) };
    }
    return { ok: true, role, userId: "user" };
  },
});
stub("../../../../lib/local/active-work", {
  localActiveWork: async () => {
    calls.push("activeWork");
    return work;
  },
});
stub("../../../../lib/local/size", {
  localSizeStatus: async () => current,
  chooseLocalSize: async (memoryGb: number) => {
    calls.push(`choose ${memoryGb}`);
    current = status(current?.options.find((option) => option.memoryGb === memoryGb) ?? STANDARD);
    return current;
  },
  restartLocalAtSize: async () => {
    calls.push("restart");
    return current;
  },
});

const route = require("./route") as typeof import("./route");

function post(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/local/size", { method: "POST", body: JSON.stringify(body) });
}

beforeEach(() => {
  local = true;
  role = "owner";
  current = status();
  work = { runs: 0, tasks: 0, onBox: 0 };
  calls = [];
});

test("only the local edition answers", async () => {
  local = false;
  assert.equal((await route.GET()).status, 404);
  assert.equal((await route.POST(post({ action: "choose", memoryGb: 8 }))).status, 404);
});

test("a member reads the size but cannot change it", async () => {
  role = "member";
  const answer = await (await route.GET()).json();
  assert.equal(answer.canChange, false);
  assert.deepEqual(answer.size.running, STANDARD);
  assert.equal((await route.POST(post({ action: "choose", memoryGb: 8 }))).status, 403);
  assert.equal((await route.POST(post({ action: "restart" }))).status, 403);
  assert.deepEqual(calls, []);
});

test("a Mac app from before sizes reads as no size", async () => {
  current = null;
  const answer = await (await route.GET()).json();
  assert.equal(answer.size, null);
});

test("the owner picks a size; the count of runs is read only once a restart waits", async () => {
  let answer = await (await route.GET()).json();
  assert.equal(answer.canChange, true);
  assert.equal(answer.activeWork, null);
  assert.deepEqual(calls, []);

  const chose = await route.POST(post({ action: "choose", memoryGb: 12 }));
  assert.equal(chose.status, 200);
  answer = await chose.json();
  assert.deepEqual(answer.size.next, { cpus: 6, memoryGb: 12 });
  assert.deepEqual(answer.activeWork, { runs: 0, tasks: 0, onBox: 0 });
  assert.deepEqual(calls, ["choose 12", "activeWork"]);
});

test("a size that is not a whole number is refused before the Mac is asked", async () => {
  assert.equal((await route.POST(post({ action: "choose", memoryGb: "12" }))).status, 400);
  assert.equal((await route.POST(post({ action: "choose", memoryGb: 7.5 }))).status, 400);
  assert.equal((await route.POST(post({ action: "grow" }))).status, 400);
  assert.deepEqual(calls, []);
});

test("restarting is refused while agents work, unless the owner says anyway", async () => {
  current = status({ cpus: 6, memoryGb: 12 });
  work = { runs: 2, tasks: 0, onBox: 1 };
  const refused = await route.POST(post({ action: "restart" }));
  assert.equal(refused.status, 409);
  assert.deepEqual((await refused.json()).activeWork, work);
  assert.ok(!calls.includes("restart"));

  const forced = await route.POST(post({ action: "restart", force: true }));
  assert.equal(forced.status, 200);
  assert.ok(calls.includes("restart"));
});

test("restarting with nothing running goes straight through", async () => {
  current = status({ cpus: 6, memoryGb: 12 });
  const answer = await route.POST(post({ action: "restart" }));
  assert.equal(answer.status, 200);
  assert.ok(calls.includes("restart"));
});
