// A chat's coding info with the Mac app's worktrees (docs/mac-coding-folder.md,
// "Runs that start in a worktree"): only in the Mac app, only for the chat's
// participants, names and branches as the Mac app gave them, nothing guessed.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { beforeEach, test } from "node:test";

const require = createRequire(import.meta.url);
function stub(path: string, exports: unknown) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as unknown as NodeModule;
}

const CHAT = "3A3A3A3A-3333-4333-8333-333333333333";
let local: boolean;
let role: "participant" | "reader";
let runtimeOk: boolean;
let runtimeFails: Error | null;
let onMac: () => Promise<{ name: string; branch?: string; commit?: string }[]>;
let asked: { agentSlug: string; threadId: string }[];

const lib = "../../../../../../lib/";
stub("server-only", {});
stub(lib + "local-edition", { isLocalEdition: () => local });
stub(lib + "api/current-tenant", {
  currentTenant: async () => ({ ok: true, tenantId: "tenant", userId: "user", role: "owner", userEmail: "wei@example.com" }),
});
stub(lib + "chat/session-access", {
  getSessionAccess: async () => ({
    ok: true,
    access: {
      role, ownerUserId: "user", memoryResourceId: "resource", agentSlug: "claude-code-cody", agentId: "agent-1",
      title: "for mac edition", channelPlatform: null, runSurface: null,
    },
  }),
});
stub(lib + "supabase/server", { supabaseAdmin: () => ({}) });
stub(lib + "github/pull-request-states", { pullRequestStates: async () => [] });
stub(lib + "runtime/client", {
  tenantRuntimeFetch: async () => {
    if (runtimeFails) throw runtimeFails;
    return {
      response: runtimeOk
        ? Response.json({
          folders: ["/Users/me/Dev/acme-app"],
          repositories: [],
          pullRequests: [],
          worktrees: [{ repository: "Acme-Inc/acme-agent-os", branch: "vm-branch", path: "vm-tree" }],
        })
        : new Response(null, { status: 503 }),
    };
  },
});
stub(lib + "local/coding-folder", {
  macCodingWorktrees: async (input: { agentSlug: string; threadId: string }) => {
    asked.push(input);
    return onMac();
  },
});

const route = require("./route") as typeof import("./route");
const get = () => route.GET(new Request(`http://localhost/api/chat/sessions/${CHAT}/coding-info`), { params: Promise.resolve({ sessionId: CHAT }) });

beforeEach(() => {
  local = true;
  role = "participant";
  runtimeOk = true;
  runtimeFails = null;
  asked = [];
  onMac = async () => [
    { name: "acme-app-mac-size-copy", branch: "agent-os/mac-size-limit" },
    { name: "acme-app-detached", commit: "1bf86b0f1" },
  ];
});

test("in the Mac app a participant sees the chat's worktrees on the Mac first, by name, with the branch or commit", async () => {
  const info = await (await get()).json() as { worktrees: unknown[] };
  assert.deepEqual(info.worktrees, [
    { path: "acme-app-mac-size-copy", onMac: true, branch: "agent-os/mac-size-limit" },
    { path: "acme-app-detached", onMac: true, commit: "1bf86b0f1" },
    { repository: "Acme-Inc/acme-agent-os", branch: "vm-branch", path: "vm-tree" },
  ]);
  // Asked for this chat and its agent only.
  assert.deepEqual(asked, [{ agentSlug: "claude-code-cody", threadId: CHAT.toLowerCase() }]);
});

test("a history reader, and the cloud, never ask the Mac", async () => {
  role = "reader";
  let info = await (await get()).json() as { worktrees: { onMac?: boolean }[] };
  assert.equal(info.worktrees.some((tree) => tree.onMac), false);
  local = false;
  role = "participant";
  info = await (await get()).json() as { worktrees: { onMac?: boolean }[] };
  assert.equal(info.worktrees.some((tree) => tree.onMac), false);
  assert.deepEqual(asked, []);
});

test("when the Mac app cannot say, the chat shows what it showed before", async () => {
  onMac = async () => { throw new Error("bridge gone"); };
  let info = await (await get()).json() as { worktrees: unknown[] };
  assert.deepEqual(info.worktrees, [{ repository: "Acme-Inc/acme-agent-os", branch: "vm-branch", path: "vm-tree" }]);
  onMac = async () => [];
  info = await (await get()).json() as { worktrees: unknown[] };
  assert.equal(info.worktrees.length, 1);
  runtimeOk = false;
  assert.equal((await get()).status, 204);
});

test("an agent computer too slow to answer leaves the details out instead of failing the request", async () => {
  runtimeFails = new DOMException("The operation was aborted due to timeout", "TimeoutError");
  assert.equal((await get()).status, 204);
  runtimeFails = new TypeError("fetch failed");
  assert.equal((await get()).status, 204);
});
