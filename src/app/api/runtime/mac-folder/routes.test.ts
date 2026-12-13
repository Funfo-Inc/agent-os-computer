// The grant and run routes with a worktree named (docs/mac-coding-folder.md,
// "Runs that start in a worktree"): asked of the Mac app before a pass is
// given and before each run, refused before anything starts, and the pass
// and run key bound to it. The Mac app is a stand-in on a real unix socket.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { after, before, beforeEach, test } from "node:test";
import { NextRequest } from "next/server";

import { codingRunKey, readCodingGrant, signCodingGrant, type CodingGrant } from "@/lib/local/coding-folder-grant";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

const TENANT = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const CHAT = "33333333-3333-4333-8333-333333333333";
const RUN = "55555555-5555-4555-8555-555555555555";
const AGENT = "claude-code-cody";
const FOLDER = "/Users/me/Dev/site";
const SECRET = "bridge-secret";

let role: string;
stub("server-only", {});
stub("../../../../lib/local-edition", { isLocalEdition: () => true });
stub("../../../../lib/api/runtime-route-auth", { isRuntimeRequestAuthorized: async () => true });
stub("../../../../lib/agents/connection-scope", { resolveConnectionAgent: async () => ({ id: "agent-1", slug: AGENT }) });
const membership = {
  select: () => membership,
  eq: () => membership,
  maybeSingle: async () => ({ data: { role }, error: null }),
};
stub("../../../../lib/supabase/server", { supabaseAdmin: () => ({ from: () => membership }) });

const grantRoute = require("./grant/route") as typeof import("./grant/route");
const runRoute = require("./run/route") as typeof import("./run/route");

type Asked = { path: string; body: Record<string, unknown> };
let asked: Asked[] = [];
let worktreeAnswer: [number, unknown];
const socket = `/tmp/agent-os-bridge-test-${process.pid}-${randomUUID().slice(0, 8)}.sock`;
let server: Server;
before(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, unknown>;
      const path = req.url ?? "";
      asked.push({ path, body });
      const [status, reply] =
        path === "/host/coding/folders" ? [200, { ok: true, folders: [FOLDER] }]
        : path === "/host/coding/worktree" ? worktreeAnswer
        : path === "/host/coding/start" ? [200, { ok: true, id: RUN, ...(body.worktree ? { worktree: body.worktree } : {}) }]
        : [200, { ok: true }];
      res.writeHead(status as number, { "Content-Type": "application/json" }).end(JSON.stringify(reply));
    });
  });
  await new Promise<void>((resolve) => server.listen(socket, resolve));
});
after(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => {
  asked = [];
  role = "owner";
  worktreeAnswer = [200, { ok: true, worktree: "site-feature" }];
  process.env.LOCAL_HOST_BRIDGE_SOCKET = socket;
  process.env.LOCAL_HOST_BRIDGE_SECRET = SECRET;
});

function askGrant(extra: Record<string, unknown> = {}) {
  return grantRoute.POST(new NextRequest("http://localhost/api/runtime/mac-folder/grant", {
    method: "POST",
    body: JSON.stringify({ tenantId: TENANT, agentSlug: AGENT, userId: USER, folder: FOLDER, threadId: CHAT, ...extra }),
  })).then((response) => response.json() as Promise<{ ok: boolean; grant?: string; code?: string; message?: string; worktree?: string }>);
}

const pass = (extra: Partial<CodingGrant> = {}): string =>
  signCodingGrant({ tenantId: TENANT, agentSlug: AGENT, userId: USER, folder: FOLDER, exp: Date.now() + 60_000, threadId: CHAT, ...extra }, SECRET);

function run(token: string, body: Record<string, unknown>) {
  return runRoute.POST(new NextRequest("http://localhost/api/runtime/mac-folder/run", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  }));
}
const start = { action: "start", tool: "claude", args: ["-p"], stdin: "" };

test("a pass with no worktree is what it always was, and the Mac app is not asked about one", async () => {
  const answer = await askGrant();
  assert.equal(answer.ok, true);
  assert.deepEqual(asked.map((call) => call.path), ["/host/coding/folders"]);
  const read = readCodingGrant(answer.grant!, SECRET);
  assert.equal(read?.grant.worktree, undefined);
  assert.equal("worktree" in answer, false);
  assert.equal(read?.grant.folder, FOLDER);
});

test("a worktree is asked of the Mac app before the pass is given, and signed into it", async () => {
  const answer = await askGrant({ worktree: "site-feature" });
  assert.equal(answer.ok, true);
  assert.deepEqual(asked.map((call) => call.path), ["/host/coding/folders", "/host/coding/worktree"]);
  assert.deepEqual(asked[1]?.body, { agent: AGENT, folder: FOLDER, worktree: "site-feature" });
  assert.equal(readCodingGrant(answer.grant!, SECRET)?.grant.worktree, "site-feature");
  // Said back, so the agent computer knows the pass is for the worktree.
  assert.equal(answer.worktree, "site-feature");
});

test("a worktree that is not a name is refused before anything is asked", async () => {
  for (const worktree of ["../site-feature", "/Users/me/Dev/site-feature", "a/b", "..", ".git", 7, true]) {
    const answer = await askGrant({ worktree });
    assert.deepEqual([answer.ok, answer.code], [false, "bad_worktree"], String(worktree));
  }
  assert.deepEqual(asked, []);
});

test("no pass when the Mac app cannot start runs in the worktree, an older app included", async () => {
  worktreeAnswer = [404, { error: "not found" }];
  let answer = await askGrant({ worktree: "site-feature" });
  assert.deepEqual([answer.ok, answer.code, answer.grant], [false, "update_mac", undefined]);
  assert.match(answer.message ?? "", /Nothing was started/);
  for (const code of ["worktree_not_found", "worktree_ambiguous"]) {
    worktreeAnswer = [200, { ok: false, code, message: code }];
    answer = await askGrant({ worktree: "site-feature" });
    assert.deepEqual([answer.ok, answer.code, answer.grant], [false, code, undefined]);
  }
});

test("someone other than the owner gets no pass, and no worktree is looked up for them", async () => {
  role = "member";
  const answer = await askGrant({ worktree: "site-feature" });
  assert.deepEqual([answer.ok, answer.code], [false, "not_the_owner"]);
  assert.deepEqual(asked, []);
});

test("a run with a worktree pass is asked about first, then starts there, keyed to that pass", async () => {
  const token = pass({ worktree: "site-feature" });
  const response = await run(token, start);
  const body = await response.json() as { ok: boolean; id: string; key: string };
  assert.equal(body.ok, true);
  assert.deepEqual(asked.map((call) => call.path), ["/host/coding/worktree", "/host/coding/start"]);
  assert.equal(asked[1]?.body.worktree, "site-feature");
  assert.equal(asked[1]?.body.folder, FOLDER);
  const grant = readCodingGrant(token, SECRET)!.grant;
  assert.equal(body.key, codingRunKey(RUN, grant, SECRET));
  // The folder's own pass cannot read that run.
  asked = [];
  const read = await run(pass(), { action: "read", id: RUN, key: body.key, offset: 0, errOffset: 0, waitMs: 0 });
  assert.equal(read.status, 401);
  assert.deepEqual(asked, []);
});

test("nothing starts when the Mac app cannot honor the pass's worktree", async () => {
  for (const reply of [
    [404, { error: "not found" }],
    [200, { ok: false, code: "worktree_not_found", message: "gone" }],
    [200, { ok: false, code: "not_approved", message: "unpicked" }],
  ] as [number, unknown][]) {
    asked = [];
    worktreeAnswer = reply;
    const body = await (await run(pass({ worktree: "site-feature" }), start)).json() as { ok: boolean; code?: string };
    assert.equal(body.ok, false);
    assert.deepEqual(asked.map((call) => call.path), ["/host/coding/worktree"], "never /host/coding/start");
  }
});

test("a run with a folder pass starts in the folder, with no worktree check", async () => {
  const body = await (await run(pass(), start)).json() as { ok: boolean };
  assert.equal(body.ok, true);
  assert.deepEqual(asked.map((call) => call.path), ["/host/coding/start"]);
  assert.equal("worktree" in (asked[0]?.body ?? {}), false);
});

test("a pass whose worktree is not a name is no pass at all", async () => {
  const forged = signCodingGrant(
    { tenantId: TENANT, agentSlug: AGENT, userId: USER, folder: FOLDER, exp: Date.now() + 60_000, worktree: "../elsewhere" },
    SECRET,
  );
  assert.equal((await run(forged, start)).status, 401);
  assert.deepEqual(asked, []);
});
