/** The real agent tool finishes with a form link, without suspension or a post. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { Mastra } from "@mastra/core";
import { Agent } from "@mastra/core/agent";
import { InMemoryStore } from "@mastra/core/storage";
import { MockLanguageModelV3 } from "ai/test";

import { resolveToolsByName } from "../tools.js";
import type { FetchLike } from "./tiktok-api.js";
import { runTiktokPost, setTiktokAskedFile, setTiktokTestHooks, setTiktokWorkspaceRoot, type TiktokPostSettings } from "./tiktok.js";

const SLUG = "tiktok-flow";
const SETTINGS: TiktokPostSettings = {
  privacyLevel: "SELF_ONLY",
  allowComment: false,
  allowDuet: false,
  allowStitch: false,
  yourBrand: false,
  brandedContent: false,
  caption: "As the person left it",
};

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function partsStream(parts: unknown[]): ReadableStream<unknown> {
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
}

/** A model that asks for one `tiktok_post`, then answers in text. */
function scriptedModel(toolCallId: string) {
  let calls = 0;
  return new MockLanguageModelV3({
    doStream: async () => {
      calls += 1;
      const head = [
        { type: "stream-start", warnings: [] },
        { type: "response-metadata", id: `r${calls}`, modelId: "mock", timestamp: new Date() },
      ];
      const parts =
        calls === 1
          ? [
              ...head,
              {
                type: "tool-call",
                toolCallId,
                toolName: "tiktok_post",
                input: JSON.stringify({ video: "outputs/flow.mp4", caption: "Draft caption", ai_generated: false }),
              },
              { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage },
            ]
          : [
              ...head,
              { type: "text-start", id: "t" },
              { type: "text-delta", id: "t", delta: "done" },
              { type: "text-end", id: "t" },
              { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
            ];
      return { stream: partsStream(parts) } as never;
    },
  });
}

let root: string;
let createdForm: Record<string, unknown> | null;
let tiktokCalls: string[];

const fakeTiktok: FetchLike = async (url, init) => {
  const path = new URL(url).pathname;
  tiktokCalls.push(`${init?.method ?? "GET"} ${path}`);
  const ok = (data: unknown) => new Response(JSON.stringify({ data, error: { code: "ok", message: "", log_id: "log" } }), { status: 200 });
  if (path === "/v2/post/publish/creator_info/query/") {
    return ok({
      creator_nickname: "Flow",
      creator_username: "flow",
      privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"],
      comment_disabled: false,
      duet_disabled: false,
      stitch_disabled: false,
      max_video_post_duration_sec: 600,
    });
  }
  if (path === "/v2/post/publish/video/init/") return ok({ publish_id: "pub-flow" });
  if (path === "/v2/post/publish/status/fetch/") return ok({ status: "PUBLISH_COMPLETE" });
  return new Response("{}", { status: 599 });
};

before(() => {
  root = mkdtempSync(join(tmpdir(), "tiktok-flow-"));
  mkdirSync(join(root, "outputs"), { recursive: true });
  setTiktokWorkspaceRoot(() => root);
  setTiktokAskedFile(join(root, "state", "tiktok-asked.json"));
  setTiktokTestHooks({
    tokenFetch: async () => ({ accessToken: "act.token", openId: "open-1", username: "flow", displayName: "Flow" }),
    formCreate: async (path, body) => {
      assert.equal(path, "/api/runtime/tiktok/post-forms");
      createdForm = body;
      return Response.json({ url: "https://agent-os.example/app/tiktok/posts/form-1" });
    },
    fetch: fakeTiktok,
    probe: async () => ({ width: 1080, height: 1920, seconds: 20, fps: 30 }),
    pause: async () => undefined,
  });
});

after(() => {
  setTiktokWorkspaceRoot(null);
  setTiktokAskedFile(null);
  setTiktokTestHooks(null);
  rmSync(root, { recursive: true, force: true });
});


test("preparing a posting form completes the agent turn with no approval or TikTok upload", async () => {
  tiktokCalls = [];
  createdForm = null;
  const bytes = Buffer.alloc(4096, 1);
  writeFileSync(join(root, "outputs", "flow.mp4"), bytes);
  const agent = new Agent({
    id: SLUG, name: SLUG, instructions: "Prepare the video form.",
    model: scriptedModel("form-call") as never,
    tools: resolveToolsByName(["tiktok_post"], { agentSlug: SLUG }),
  });
  const mastra = new Mastra({ agents: { [SLUG]: agent }, storage: new InMemoryStore(), logger: false });
  const stream = await mastra.getAgent(SLUG).stream([{ role: "user", content: "post it" }]);
  const events: Array<{ type: string; payload?: unknown }> = [];
  for await (const chunk of stream.fullStream) events.push(chunk as never);
  assert.equal(events.some(e => /approval|suspended/.test(e.type)), false);
  assert.match(JSON.stringify(events.filter(e => e.type === "tool-result")), /form_ready.*app\/tiktok\/posts\/form-1/);
  assert.deepEqual(tiktokCalls, [], "preparation does not publish anything");
  assert.equal((createdForm as Record<string, unknown> | null)?.videoSha256, createHash("sha256").update(bytes).digest("hex"));
});

test("the form refuses a changed video before making a TikTok request", async () => {
  tiktokCalls = [];
  const hash = createHash("sha256").update(Buffer.alloc(4096, 1)).digest("hex");
  writeFileSync(join(root, "outputs", "flow.mp4"), Buffer.alloc(4096, 2));
  await assert.rejects(runTiktokPost(SLUG, { accessToken: "test", openId: "o", username: "flow", displayName: "Flow" },
    { video: "outputs/flow.mp4", caption: "Draft", ai_generated: false }, null, SETTINGS, hash), /video changed/);
  assert.deepEqual(tiktokCalls, []);
});
