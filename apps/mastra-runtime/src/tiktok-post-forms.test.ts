import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Hono } from "hono";
import { registerTiktokPostFormRoutes } from "./tiktok-post-forms.js";

const body = {
  formId: "00000000-0000-4000-8000-000000000001", agentSlug: "tia", accountOpenId: "account-a", videoSha256: "1".repeat(64),
  input: { video: "clip.mp4", caption: "Draft", ai_generated: false },
  settings: { privacyLevel: "SELF_ONLY", caption: "Final", allowComment: false, allowDuet: false, allowStitch: false, yourBrand: false, brandedContent: false },
};
const request = (app: Hono, value = body) => app.request("/admin/tiktok/post-form", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) });

test("parallel clicks and HTTP retries publish once, including after a new server instance", async () => {
  const root = await mkdtemp(join(tmpdir(), "post-form-"));
  let posts = 0;
  const deps = { root: () => root, auth: async () => ({ accessToken: "fake", openId: "account-a", username: "a", displayName: "A" }), post: (async () => { posts++; return { publishId: "one" }; }) as never };
  try {
    const app = new Hono(); registerTiktokPostFormRoutes(app, deps);
    const responses = await Promise.all([request(app), request(app)]);
    assert.ok(responses.some(r => r.status === 200));
    assert.equal(posts, 1);
    const restarted = new Hono(); registerTiktokPostFormRoutes(restarted, deps);
    assert.deepEqual(await (await request(restarted)).json(), { publishId: "one" });
    assert.equal(posts, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("an account switch refuses the old form, and an uncertain failure cannot be retried", async () => {
  const root = await mkdtemp(join(tmpdir(), "post-form-"));
  let posts = 0;
  let account = "account-b";
  const app = new Hono();
  registerTiktokPostFormRoutes(app, { root: () => root, auth: async () => ({ accessToken: "fake", openId: account, username: "a", displayName: "A" }), post: (async () => { posts++; throw new Error("Lost upload response"); }) as never });
  try {
    assert.match(JSON.stringify(await (await request(app)).json()), /account changed/);
    assert.equal(posts, 0);
    account = "account-a";
    const next = { ...body, formId: "00000000-0000-4000-8000-000000000002" };
    assert.equal((await request(app, next)).status, 400);
    assert.equal((await request(app, next)).status, 409);
    assert.equal(posts, 1);
    assert.equal((await request(app, { ...body, agentSlug: "../other" })).status, 400);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("the form previews and posts a chat attachment only in the authorized member's scope", async () => {
  const { createHash } = await import("node:crypto");
  const { mkdir, writeFile } = await import("node:fs/promises");
  const { setTiktokWorkspaceRoot, workspaceVideo } = await import("./tools/tiktok.js");
  const root = await mkdtemp(join(tmpdir(), "tik-attached-"));
  const source = "users/alice/workspace/thread/attachments/clip.mp4";
  const bytes = Buffer.from("reviewed bytes");
  const input = { ...body, input: { ...body.input, video: source },
    workspaceScope: { kind: "person", person: "alice" }, videoSha256: createHash("sha256").update(bytes).digest("hex") };
  const app = new Hono();
  const send = (route: string, data: unknown) => app.request(route, { method: "POST", body: JSON.stringify(data), headers: { "content-type": "application/json" } });
  setTiktokWorkspaceRoot(() => root);
  try {
    await mkdir(join(root, "users/alice/workspace/thread/attachments"), { recursive: true });
    await writeFile(join(root, source), bytes);
    registerTiktokPostFormRoutes(app, { root: () => root, auth: async () => ({ accessToken: "fake", openId: body.accountOpenId, username: "alice", displayName: null }),
      post: async (...args) => {
        const file = await workspaceVideo(args[0], args[2].video, args[6]);
        assert.equal(file.size, bytes.length);
        return { publishId: "one", status: "PUBLISH_COMPLETE", visibleTo: "self", caption: "", url: null, profileUrl: null, note: "" };
      } });
    const preview = "/admin/tiktok/post-form/video";
    const slice = await send(preview, { ...input, range: "bytes=2-5" });
    assert.equal(slice.status, 206);
    assert.equal(await slice.text(), bytes.subarray(2, 6).toString());
    assert.equal((await send(preview, { ...input, workspaceScope: { kind: "person", person: "bob" } })).status, 404);
    assert.equal((await send(preview, { ...input, workspaceScope: undefined })).status, 404);
    assert.equal((await send("/admin/tiktok/post-form", input)).status, 200);
    await writeFile(join(root, source), Buffer.alloc(bytes.length));
    assert.equal((await send(preview, input)).status, 404);
  } finally {
    setTiktokWorkspaceRoot(null);
    await rm(root, { recursive: true, force: true });
  }
});
