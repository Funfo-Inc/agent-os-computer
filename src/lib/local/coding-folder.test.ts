// The web app's side of a run in a worktree of a Mac folder
// (docs/mac-coding-folder.md, "Runs that start in a worktree"), against a
// stand-in for the Mac app's bridge on a real unix socket.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { after, before, beforeEach, test } from "node:test";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}
stub("server-only", {});

const folder = require("./coding-folder") as typeof import("./coding-folder");

type Asked = { path: string; body: Record<string, unknown> };
let asked: Asked[] = [];
/** What the stand-in answers: a status and a body, by path. */
let answer: (path: string, body: Record<string, unknown>) => [number, unknown] = () => [404, { error: "not found" }];

const socket = `/tmp/agent-os-bridge-test-${process.pid}-${randomUUID().slice(0, 8)}.sock`;
let server: Server;
before(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>) : {};
      assert.equal(req.headers.authorization, "Bearer bridge-secret");
      asked.push({ path: req.url ?? "", body });
      const [status, reply] = answer(req.url ?? "", body);
      res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(reply));
    });
  });
  await new Promise<void>((resolve) => server.listen(socket, resolve));
});
after(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => {
  asked = [];
  answer = () => [404, { error: "not found" }];
  process.env.LOCAL_HOST_BRIDGE_SOCKET = socket;
  process.env.LOCAL_HOST_BRIDGE_SECRET = "bridge-secret";
});

const FOLDER = "/Users/me/Dev/site";
const AGENT = "claude-code-cody";
const CHAT = "33333333-3333-4333-8333-333333333333";

test("a Mac app from before worktrees refuses the worktree, so nothing quietly runs in the folder", async () => {
  const checked = await folder.checkMacCodingWorktree({ agentSlug: AGENT, folder: FOLDER, worktree: "site-feature" });
  assert.equal(checked.ok, false);
  assert.ok(!checked.ok && checked.code === "update_mac");
  assert.match(!checked.ok ? checked.message : "", /cannot start a run in a worktree/);
  assert.match(!checked.ok ? checked.message : "", /Nothing was started/);
  assert.deepEqual(asked, [{ path: "/host/coding/worktree", body: { agent: AGENT, folder: FOLDER, worktree: "site-feature" } }]);
});

test("the Mac app's answer about the worktree is passed on as it is", async () => {
  answer = () => [200, { ok: true, worktree: "site-feature" }];
  assert.deepEqual(await folder.checkMacCodingWorktree({ agentSlug: AGENT, folder: FOLDER, worktree: "site-feature" }), { ok: true });
  for (const code of ["worktree_not_found", "worktree_ambiguous", "worktree_invalid", "not_approved"]) {
    answer = () => [200, { ok: false, code, message: `refused: ${code}` }];
    assert.deepEqual(
      await folder.checkMacCodingWorktree({ agentSlug: AGENT, folder: FOLDER, worktree: "site-feature" }),
      { ok: false, code, message: `refused: ${code}` },
    );
  }
  // An answer that does not name the same worktree is not a yes.
  answer = () => [200, { ok: true }];
  const unnamed = await folder.checkMacCodingWorktree({ agentSlug: AGENT, folder: FOLDER, worktree: "site-feature" });
  assert.ok(!unnamed.ok && unnamed.code === "update_mac");
});

test("a run for a worktree asks for it, and one the app did not say started there is stopped", async () => {
  const run = "55555555-5555-4555-8555-555555555555";
  answer = (path, body) => path === "/host/coding/start"
    ? [200, { ok: true, id: run, ...(body.worktree ? { worktree: body.worktree } : {}) }]
    : [200, { ok: true }];
  const started = await folder.startMacCodingRun({
    tool: "claude", args: ["-p"], folder: FOLDER, agentSlug: AGENT, threadId: CHAT, stdin: "", worktree: "site-feature",
  });
  assert.deepEqual(started, { ok: true, id: run });
  assert.equal(asked[0]?.body.worktree, "site-feature");

  // Without a worktree the request is what it always was.
  asked = [];
  await folder.startMacCodingRun({ tool: "claude", args: ["-p"], folder: FOLDER, agentSlug: AGENT, stdin: "" });
  assert.equal("worktree" in (asked[0]?.body ?? {}), false);

  // An app that started it but did not echo the worktree ran it in the folder: stopped.
  asked = [];
  answer = (path) => path === "/host/coding/start" ? [200, { ok: true, id: run }] : [200, { ok: true }];
  const unconfirmed = await folder.startMacCodingRun({
    tool: "codex", args: ["exec"], folder: FOLDER, agentSlug: AGENT, stdin: "", worktree: "site-feature",
  });
  assert.ok(!unconfirmed.ok && unconfirmed.code === "update_mac");
  assert.deepEqual(asked.map((call) => call.path), ["/host/coding/start", "/host/coding/stop"]);
  assert.deepEqual(asked[1]?.body, { id: run });
});

test("a chat's worktrees on the Mac are names and what each has checked out, nothing else", async () => {
  answer = () => [200, {
    ok: true,
    worktrees: [
      { name: "acme-app-mac-size-copy", branch: "agent-os/mac-size-limit" },
      { name: "site-detached", commit: "1bf86b0f1" },
      // Never a path, never a name that is not one, never a branch made up.
      { name: "/Users/me/Dev/site-feature", branch: "x" },
      { name: "../up", branch: "x" },
      { name: "site-nothing" },
      { name: "site-badcommit", commit: "not-hex" },
      { name: "site-path", branch: "y", path: "/Users/me/Dev/site-path" },
      null,
      "site-string",
    ],
  }];
  const listed = await folder.macCodingWorktrees({ agentSlug: AGENT, threadId: CHAT });
  assert.deepEqual(listed, [
    { name: "acme-app-mac-size-copy", branch: "agent-os/mac-size-limit" },
    { name: "site-detached", commit: "1bf86b0f1" },
  ]);
  assert.deepEqual(asked, [{ path: "/host/coding/worktrees", body: { agent: AGENT, threadId: CHAT } }]);
  // Only the agent named, only that chat: the Mac app decides from the two.
  // At most six, like the Mac app keeps.
  answer = () => [200, { ok: true, worktrees: Array.from({ length: 9 }, (_, i) => ({ name: `wt-${i}`, branch: "b" })) }];
  assert.equal((await folder.macCodingWorktrees({ agentSlug: AGENT, threadId: CHAT })).length, 6);
});

test("no worktrees when the Mac app cannot say: an older one, or none at all", async () => {
  assert.deepEqual(await folder.macCodingWorktrees({ agentSlug: AGENT, threadId: CHAT }), []);
  answer = () => [500, { error: "boom" }];
  assert.deepEqual(await folder.macCodingWorktrees({ agentSlug: AGENT, threadId: CHAT }), []);
  delete process.env.LOCAL_HOST_BRIDGE_SOCKET;
  asked = [];
  assert.deepEqual(await folder.macCodingWorktrees({ agentSlug: AGENT, threadId: CHAT }), []);
  assert.deepEqual(asked, []);
});
