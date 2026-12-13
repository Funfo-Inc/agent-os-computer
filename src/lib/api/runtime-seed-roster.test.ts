import assert from "node:assert/strict";
import { test } from "node:test";

import { describeRosterDrift, pushSeedRoster, seededSlugs } from "./runtime-seed-roster";

const SEED = [
  { slug: "administrator", name: "管理者" },
  { slug: "agent-manager-c639fcc9", name: "エージェントマネージャー" },
  { slug: "project-manager-c639fcc9", name: "プロジェクトマネージャー" },
];
const SEEDED = new Set(SEED.map((a) => a.slug));

/**
 * A fake runtime behind one URL, made of one or more "pods" that each hold
 * their own editor store (the situation a rolling deploy creates). `pick`
 * decides which pod answers each request, by request ordinal.
 */
function fakeRuntime(pods: Record<string, string[]>, pick: (requestIndex: number) => string) {
  const stores = new Map(Object.entries(pods).map(([name, slugs]) => [name, new Set(slugs)]));
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const path = new URL(url).pathname;
    const pod = pick(calls.length);
    calls.push(`${method} ${path} → ${pod}`);
    const store = stores.get(pod);
    if (!store) return new Response("no such pod", { status: 502 });
    if (method === "PUT" && path === "/admin/agents") {
      const body = JSON.parse(String(init?.body)) as { agents: { slug: string }[] };
      for (const agent of body.agents) store.add(agent.slug);
      return Response.json({ ok: true, agents: [...store] });
    }
    if (method === "GET" && path === "/admin/editor/agents") {
      return Response.json({ agents: [...store].map((slug) => ({ slug })) });
    }
    const del = path.match(/^\/admin\/editor\/agents\/([^/]+)$/);
    if (method === "DELETE" && del) {
      store.delete(decodeURIComponent(del[1]!));
      return Response.json({ ok: true });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, stores, calls };
}

const quiet = { info: () => undefined, warn: () => undefined };

function harness(pods: Record<string, string[]>, pick: (i: number) => string) {
  const runtime = fakeRuntime(pods, pick);
  const sleeps: number[] = [];
  const warnings: string[] = [];
  const run = (overrides: Partial<Parameters<typeof pushSeedRoster>[0]> = {}) =>
    pushSeedRoster(
      {
        runtimeUrl: "https://acme-agent-hq.runtime.example/",
        gatewaySecret: "s3cret",
        agents: SEED,
        tenantId: "tenant-1",
        retryDelayMs: 5_000,
        settleMs: 10_000,
        ...overrides,
      },
      {
        fetch: runtime.fetchImpl,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        log: { info: quiet.info, warn: (msg: string) => warnings.push(msg) },
      },
    );
  return { ...runtime, sleeps, warnings, run };
}

test("seededSlugs / describeRosterDrift", () => {
  assert.deepEqual([...seededSlugs([...SEED, { name: "no slug" }, { slug: "" }])], [...SEEDED]);
  assert.equal(describeRosterDrift(SEEDED, new Set(SEEDED)), null);
  assert.equal(
    describeRosterDrift(SEEDED, new Set(["administrator", "leader", "tao"])),
    "missing agent-manager-c639fcc9, project-manager-c639fcc9; unexpected leader, tao",
  );
});

test("one pod: pushes the seed, prunes the self-seeded roster, verifies twice", async () => {
  const h = harness({ only: ["leader", "tao", "kenji"] }, () => "only");
  const result = await h.run();
  assert.deepEqual(result, { ok: true, attempts: 1, pruned: ["leader", "tao", "kenji"] });
  assert.deepEqual([...h.stores.get("only")!].sort(), [...SEEDED].sort());
  assert.deepEqual(h.calls, [
    "PUT /admin/agents → only",
    "GET /admin/editor/agents → only",
    "DELETE /admin/editor/agents/leader → only",
    "DELETE /admin/editor/agents/tao → only",
    "DELETE /admin/editor/agents/kenji → only",
    "GET /admin/editor/agents → only",
    "GET /admin/editor/agents → only",
  ]);
  // Only the settle pause — no retry pause on a first-round success.
  assert.deepEqual(h.sleeps, [10_000]);
  assert.deepEqual(h.warnings, []);
});

test("rollout swap: the push landed on the pod that dies, the settle read catches it, the survivor gets the seed", async () => {
  // The first round (PUT, list, 3 deletes, immediate verify = 6 requests) is
  // answered by the dying pod; from the settle read on, the load balancer
  // routes to the survivor.
  const h = harness(
    { dying: ["leader", "sana", "ines"], survivor: ["leader", "tao", "kenji"] },
    (i) => (i < 6 ? "dying" : "survivor"),
  );
  const result = await h.run();
  assert.equal(result.ok, true);
  assert.equal(result.ok && result.attempts, 2);
  assert.deepEqual([...h.stores.get("survivor")!].sort(), [...SEEDED].sort());
  assert.equal(result.ok && result.pruned.join(","), "leader,sana,ines,leader,tao,kenji");
  assert.equal(h.warnings.length, 1);
  assert.match(h.warnings[0]!, /attempt 1\/3 did not stick/);
  assert.match(
    h.warnings[0]!,
    /missing administrator, agent-manager-c639fcc9, project-manager-c639fcc9; unexpected kenji, leader, tao/,
  );
  // settle (fail) → retry pause → settle (pass)
  assert.deepEqual(h.sleeps, [10_000, 5_000, 10_000]);
});

test("a roster that never matches fails after every attempt, naming the drift", async () => {
  // A pod whose PUT is accepted but whose editor store never changes.
  const h = harness({ stuck: ["leader"] }, () => "stuck");
  h.fetchImpl = h.fetchImpl; // keep the reference; behaviour comes from the store below
  const frozen = h.stores.get("stuck")!;
  const origAdd = frozen.add.bind(frozen);
  frozen.add = () => frozen; // PUT no longer lands
  frozen.delete = () => false; // prune no longer lands
  const result = await h.run({ attempts: 2 });
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.attempts, 2);
  assert.match(!result.ok ? result.error : "", /missing administrator, agent-manager-c639fcc9, project-manager-c639fcc9; unexpected leader/);
  assert.match(!result.ok ? result.error : "", /after 2 attempts/);
  assert.equal(h.warnings.length, 2);
  // Two rounds, one retry pause between them, no settle (nothing ever matched).
  assert.deepEqual(h.sleeps, [5_000]);
  origAdd("noop");
});

test("a failing PUT is retried and reported with its status", async () => {
  let puts = 0;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "PUT") {
      puts += 1;
      return new Response("no healthy upstream", { status: 503 });
    }
    return Response.json({ agents: [] });
  }) as typeof fetch;
  const result = await pushSeedRoster(
    { runtimeUrl: "https://rt", gatewaySecret: "s", agents: SEED, tenantId: "t", attempts: 3, retryDelayMs: 1 },
    { fetch: fetchImpl, sleep: async () => undefined, log: quiet },
  );
  assert.equal(puts, 3);
  assert.deepEqual(result, {
    ok: false,
    attempts: 3,
    error: "runtime agent seed failed (503): no healthy upstream (after 3 attempts)",
  });
});

test("a prune that fails is not silently skipped", async () => {
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "PUT") return Response.json({ ok: true });
    if (method === "DELETE") return new Response("locked", { status: 409 });
    return Response.json({ agents: [...SEEDED, "leader"].map((slug) => ({ slug })) });
  }) as typeof fetch;
  const result = await pushSeedRoster(
    { runtimeUrl: "https://rt", gatewaySecret: "s", agents: SEED, tenantId: "t", attempts: 1 },
    { fetch: fetchImpl, sleep: async () => undefined, log: quiet },
  );
  assert.deepEqual(result, {
    ok: false,
    attempts: 1,
    error: "prune of 'leader' failed (409): locked (after 1 attempt)",
  });
});
