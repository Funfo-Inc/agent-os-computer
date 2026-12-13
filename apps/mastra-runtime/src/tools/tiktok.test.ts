import assert from "node:assert/strict";
import { bannedWords } from "../hosting-names.js";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { TOOL_AUTH_REQUIREMENTS } from "./auth-requirements.js";
import {
  TIKTOK_MAX_CAPTION_UNITS,
  describeTiktokError,
  describeTiktokFailReason,
  quoteBigIds,
  tiktokPostKey,
  tiktokVideoProblem,
  type FetchLike,
  type TiktokAuth,
} from "./tiktok-api.js";
import {
  TIKTOK_SYSTEM_PROMPT,
  parseTiktokPostSettings,
  noteTiktokVideo,
  runTiktokDraft,
  runTiktokPost,
  setTiktokAskedFile,
  setTiktokTestHooks,
  setTiktokWorkspaceRoot,
  tiktokDraftTool,
  tiktokPostProblem,
  tiktokPostTool,
  tiktokSettingsProblem,
  type TiktokPostSettings,
} from "./tiktok.js";

const AUTH: TiktokAuth = { accessToken: "act.token", openId: "open-1", username: "moricoffee", displayName: "Mori Coffee" };

const SETTINGS: TiktokPostSettings = {
  privacyLevel: "PUBLIC_TO_EVERYONE",
  allowComment: true,
  allowDuet: true,
  allowStitch: false,
  yourBrand: false,
  brandedContent: false,
  caption: "New roast, edited by the person #coffee",
};

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

/** A scripted TikTok: each route matches a call and answers it. */
function fakeTiktok(routes: Array<{ match: (call: Call) => boolean; respond: (call: Call) => Response }>): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[key.toLowerCase()] = value;
    let body: unknown = init?.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        // keep the string
      }
    }
    const call: Call = { url, method: init?.method ?? "GET", headers, body };
    calls.push(call);
    const route = routes.find((candidate) => candidate.match(call));
    if (!route) return new Response(JSON.stringify({ error: { code: "unexpected", message: `${call.method} ${url}` } }), { status: 599 });
    return route.respond(call);
  };
  return { fetch: fetchImpl, calls };
}

const ok = (data: unknown) => new Response(JSON.stringify({ data, error: { code: "ok", message: "", log_id: "log" } }), { status: 200 });
const refused = (code: string, status = 403) =>
  new Response(JSON.stringify({ data: {}, error: { code, message: "refused", log_id: "log" } }), { status });
const at = (path: string) => (call: Call) => new URL(call.url).pathname === path;

const CREATOR = {
  creator_nickname: "Mori Coffee",
  creator_username: "moricoffee",
  privacy_level_options: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"],
  comment_disabled: false,
  duet_disabled: true,
  stitch_disabled: false,
  max_video_post_duration_sec: 600,
};

let root: string;
const SLUG = "tiktok-ab12";

before(() => {
  root = mkdtempSync(join(tmpdir(), "tiktok-tools-"));
  mkdirSync(join(root, "outputs"), { recursive: true });
  writeFileSync(join(root, "outputs", "clip.mp4"), Buffer.alloc(1024, 7));
  writeFileSync(join(root, "outputs", "big.mp4"), Buffer.alloc(25 * 1024 * 1024, 1));
  writeFileSync(join(root, "outputs", "clip.avi"), Buffer.alloc(10, 1));
  setTiktokWorkspaceRoot(() => root);
  setTiktokAskedFile(join(root, "state", "tiktok-asked.json"));
});

after(() => {
  setTiktokWorkspaceRoot(null);
  setTiktokAskedFile(null);
  setTiktokTestHooks(null);
});

let saved: Map<string, TiktokPostSettings>;

const VIDEO_URL = "https://agent-os.example/api/tiktok/media/reviewed.mp4";

function hooks(fetch: FetchLike, probe = { width: 1080, height: 1920, seconds: 30, fps: 30 }) {
  setTiktokTestHooks({
    stageVideo: async () => VIDEO_URL,
    tokenFetch: async () => AUTH,
    settingsFetch: async (_slug, key) => saved.get(key) ?? null,
    fetch,
    probe: async () => probe,
    pause: async () => undefined,
  });
}

beforeEach(() => {
  saved = new Map();
});

describe("before anything is sent", () => {
  it("refuses formats and captions TikTok won't take, without a card", async () => {
    assert.match(tiktokPostProblem({ video: "outputs/clip.avi", caption: "x" }) ?? "", /MP4, MOV or WebM/);
    assert.match(tiktokPostProblem({ video: "outputs/clip.mp4", caption: "x".repeat(TIKTOK_MAX_CAPTION_UNITS + 1) }) ?? "", /2200/);
    assert.equal(tiktokPostProblem({ video: "outputs/clip.mp4", caption: "fine" }), null);
    assert.equal(tiktokPostTool.requireApproval, false, "confirmation never suspends a tool");
    assert.equal(tiktokDraftTool.requireApproval, false, "confirmation never suspends a tool");

  });

  it("checks the video against TikTok's limits and the account's own", () => {
    assert.equal(tiktokVideoProblem({ width: 1080, height: 1920, seconds: 30, fps: 30 }, 1000, 600), null);
    assert.match(tiktokVideoProblem({ width: 1080, height: 1920, seconds: 700, fps: 30 }, 1000, 600) ?? "", /up to 600 seconds/);
    assert.match(tiktokVideoProblem({ width: 240, height: 426, seconds: 10, fps: 30 }, 1000, 600) ?? "", /360 to 4096/);
    assert.match(tiktokVideoProblem({ width: 1080, height: 1920, seconds: 10, fps: 15 }, 1000, 600) ?? "", /23 to 60/);
    assert.match(tiktokVideoProblem(null, 5 * 1024 ** 3, 600) ?? "", /4 GB/);
    assert.equal(tiktokVideoProblem(null, 1000, 600), null, "an unreadable file is left for TikTok to check");
  });

  it("holds the person's choices against what TikTok allows the account now", () => {
    assert.equal(tiktokSettingsProblem(SETTINGS, CREATOR), null);
    assert.match(tiktokSettingsProblem({ ...SETTINGS, privacyLevel: "FOLLOWER_OF_CREATOR" }, CREATOR) ?? "", /no longer offers/);
    assert.match(tiktokSettingsProblem({ ...SETTINGS, privacyLevel: "SELF_ONLY", brandedContent: true }, CREATOR) ?? "", /Branded content/);
    assert.equal(parseTiktokPostSettings({ privacyLevel: "nope", caption: "x" }), null);
  });
});

describe("tiktok_post", () => {
  const input = { video: "outputs/clip.mp4", caption: "Hello #world", ai_generated: true };

  it("posts with the person's choices, never the agent's, and gives TikTok the approved video URL", async () => {
    saved.set(tiktokPostKey({ video: input.video, caption: input.caption }), SETTINGS);
    const tiktok = fakeTiktok([
      { match: at("/v2/post/publish/creator_info/query/"), respond: () => ok(CREATOR) },
      { match: at("/v2/post/publish/video/init/"), respond: () => ok({ publish_id: "pub-1" }) },
      { match: at("/v2/post/publish/status/fetch/"), respond: () => ok({ status: "PUBLISH_COMPLETE", publicaly_available_post_id: ["7400000000000000001"] }) },
    ]);
    hooks(tiktok.fetch);
    const result = await runTiktokPost(SLUG, AUTH, input);

    const init = tiktok.calls.find(at("/v2/post/publish/video/init/"));
    assert.deepEqual(init?.body, {
      post_info: {
        title: "New roast, edited by the person #coffee", // the caption as the person left it
        privacy_level: "PUBLIC_TO_EVERYONE",
        disable_comment: false,
        disable_duet: true, // ticked on the card, but the account has Duet off
        disable_stitch: true,
        brand_content_toggle: false,
        brand_organic_toggle: false,
        is_aigc: true,
      },
      source_info: { source: "PULL_FROM_URL", video_url: VIDEO_URL },
    });
    assert.equal(init?.headers.authorization, "Bearer act.token");
    assert.deepEqual(
      tiktok.calls.map((call) => new URL(call.url).pathname),
      ["/v2/post/publish/creator_info/query/", "/v2/post/publish/video/init/", "/v2/post/publish/status/fetch/"],
      "creator info is asked fresh, then TikTok starts and reports the download",
    );
    assert.equal(result.publishId, "pub-1");
    assert.equal(result.visibleTo, "everyone");
    assert.equal(result.url, "https://www.tiktok.com/@moricoffee/video/7400000000000000001");
  });

  it("sends nothing to TikTok when the approval didn't come from the posting screen", async () => {
    const tiktok = fakeTiktok([]);
    hooks(tiktok.fetch);
    await assert.rejects(runTiktokPost(SLUG, AUTH, input), /wasn't approved on TikTok's posting screen/);
    assert.equal(tiktok.calls.length, 0);
  });

  it("settings saved for another caption don't apply", async () => {
    saved.set(tiktokPostKey({ video: input.video, caption: "A different caption" }), SETTINGS);
    const tiktok = fakeTiktok([]);
    hooks(tiktok.fetch);
    await assert.rejects(runTiktokPost(SLUG, AUTH, input), /posting screen/);
    assert.equal(tiktok.calls.length, 0);
    // The same vector is asserted on the control plane (src/lib/tiktok/tiktok.test.ts).
    assert.equal(tiktokPostKey({ video: "outputs/clip.mp4", caption: "Hello #world" }), "74f2c0ae104e4abf559446c39775c3a2e984236382ebcd8546c6ecfd08034fc7");
  });

  it("stops before init when the video is too long for the account", async () => {
    saved.set(tiktokPostKey({ video: input.video, caption: input.caption }), SETTINGS);
    const tiktok = fakeTiktok([{ match: at("/v2/post/publish/creator_info/query/"), respond: () => ok({ ...CREATOR, max_video_post_duration_sec: 60 }) }]);
    hooks(tiktok.fetch, { width: 1080, height: 1920, seconds: 90, fps: 30 });
    await assert.rejects(runTiktokPost(SLUG, AUTH, input), /up to 60 seconds/);
    assert.deepEqual(tiktok.calls.map((call) => new URL(call.url).pathname), ["/v2/post/publish/creator_info/query/"]);
  });

  it("explains TikTok's audit rule in plain words and offers the draft", async () => {
    saved.set(tiktokPostKey({ video: input.video, caption: input.caption }), SETTINGS);
    const tiktok = fakeTiktok([
      { match: at("/v2/post/publish/creator_info/query/"), respond: () => ok(CREATOR) },
      { match: at("/v2/post/publish/video/init/"), respond: () => refused("unaudited_client_can_only_post_to_private_accounts") },
    ]);
    hooks(tiktok.fetch);
    await assert.rejects(runTiktokPost(SLUG, AUTH, input), /hasn't finished its audit of Agent OS[\s\S]*tiktok_draft/);
    assert.equal(tiktok.calls.filter((call) => call.method === "PUT").length, 0, "no bytes were sent");
  });

  it("reports a failed TikTok download with its publish ID", async () => {
    const big = { video: "outputs/big.mp4", caption: "Hello #world", ai_generated: false };
    saved.set(tiktokPostKey({ video: big.video, caption: big.caption }), { ...SETTINGS, privacyLevel: "SELF_ONLY" });
    const tiktok = fakeTiktok([
      { match: at("/v2/post/publish/creator_info/query/"), respond: () => ok(CREATOR) },
      { match: at("/v2/post/publish/video/init/"), respond: () => ok({ publish_id: "pub-2" }) },
      { match: at("/v2/post/publish/status/fetch/"), respond: () => ok({ status: "FAILED", fail_reason: "frame_rate_check_failed" }) },
    ]);
    hooks(tiktok.fetch);
    await assert.rejects(runTiktokPost(SLUG, AUTH, big), /23 to 60 frames per second[\s\S]*pub-2/);
    assert.equal(tiktok.calls.some(call => call.method === "PUT"), false);
  });
});

describe("the video the person was asked about", () => {
  const input = { video: "outputs/asked.mp4", caption: "Hello #world", ai_generated: false };
  const key = tiktokPostKey({ video: input.video, caption: input.caption });
  const notes = () => join(root, "state", "tiktok-asked.json");
  const noted = () => (existsSync(notes()) ? (JSON.parse(readFileSync(notes(), "utf8")) as Record<string, { size: number; sha256: string }>) : {});
  // What Mastra hands `onInputAvailable`, plus the slug the agent binding adds (tools.ts bindToolToAgentSlug).
  const asked = (toolCallId: string, video = input.video, slug = SLUG) => ({ agent_slug: slug, toolCallId, input: { ...input, video }, messages: [] });
  const file = () => join(root, "outputs", "asked.mp4");
  const posting = () =>
    fakeTiktok([
      { match: at("/v2/post/publish/creator_info/query/"), respond: () => ok(CREATOR) },
      { match: at("/v2/post/publish/video/init/"), respond: () => ok({ publish_id: "pub-7" }) },
      { match: at("/v2/post/publish/inbox/video/init/"), respond: () => ok({ publish_id: "pub-8" }) },
      { match: at("/v2/post/publish/status/fetch/"), respond: () => ok({ status: "PUBLISH_COMPLETE" }) },
    ]);

  beforeEach(() => {
    writeFileSync(file(), Buffer.alloc(2048, 3));
  });

  it("the draft hook and the standalone post use separate paths", () => {
    assert.equal(tiktokPostTool.onInputAvailable, undefined, "the form fingerprints its video when created");
    assert.equal(tiktokDraftTool.onInputAvailable, noteTiktokVideo);
  });

  it("posts the file that was noted for the call, and keeps the note on disk until then", async () => {
    await noteTiktokVideo(asked("call-1"));
    // On disk: the approval may come after this agent computer slept and started again.
    assert.equal(noted()[`${SLUG}:call-1`]?.size, 2048);
    assert.match(noted()[`${SLUG}:call-1`]?.sha256 ?? "", /^[0-9a-f]{64}$/);

    saved.set(key, SETTINGS);
    const tiktok = posting();
    hooks(tiktok.fetch);
    const result = await runTiktokPost(SLUG, AUTH, input, "call-1");
    assert.equal(result.publishId, "pub-7");
    // Used once.
    assert.equal(noted()[`${SLUG}:call-1`], undefined);
  });

  it("refuses a file that changed while the approval waited, although Mastra announces the call again on resume", async () => {
    // The agent asks: Mastra announces the call, then shows the card.
    await noteTiktokVideo(asked("call-2"));
    // Re-encoded in place while the card waits: the same path and size, another video.
    writeFileSync(file(), Buffer.alloc(2048, 4));
    // The person approves: Mastra announces the same call again, then runs the tool.
    await noteTiktokVideo(asked("call-2"));

    saved.set(key, SETTINGS);
    let settingsAsked = 0;
    const tiktok = posting();
    setTiktokTestHooks({
      stageVideo: async () => VIDEO_URL,
      tokenFetch: async () => AUTH,
      settingsFetch: async () => {
        settingsAsked += 1;
        return SETTINGS;
      },
      fetch: tiktok.fetch,
      probe: async () => ({ width: 1080, height: 1920, seconds: 30, fps: 30 }),
      pause: async () => undefined,
    });
    await assert.rejects(runTiktokPost(SLUG, AUTH, input, "call-2"), /changed after you asked to post it[\s\S]*Nothing was sent to TikTok/);
    assert.equal(tiktok.calls.length, 0);
    // The person's settings are not used up by a post that didn't happen.
    assert.equal(settingsAsked, 0);
  });

  it("refuses a file that was replaced by one of another size", async () => {
    await noteTiktokVideo(asked("call-3"));
    writeFileSync(file(), Buffer.alloc(4096, 3));
    saved.set(key, SETTINGS);
    const tiktok = posting();
    hooks(tiktok.fetch);
    await assert.rejects(runTiktokPost(SLUG, AUTH, input, "call-3"), /changed after you asked to post it/);
    assert.equal(tiktok.calls.length, 0);
  });

  it("a declined ask doesn't hold the next one to the old file", async () => {
    // Asked, declined ("fix the subtitle"), re-rendered to the same path, asked again.
    await noteTiktokVideo(asked("call-4"));
    writeFileSync(file(), Buffer.alloc(2048, 6));
    await noteTiktokVideo(asked("call-5"));
    saved.set(key, SETTINGS);
    const tiktok = posting();
    hooks(tiktok.fetch);
    const result = await runTiktokPost(SLUG, AUTH, input, "call-5");
    assert.equal(result.publishId, "pub-7");
  });

  it("checks a draft's file the same way", async () => {
    await noteTiktokVideo(asked("call-6"));
    writeFileSync(file(), Buffer.alloc(2048, 5));
    const tiktok = posting();
    hooks(tiktok.fetch);
    await assert.rejects(runTiktokDraft(SLUG, AUTH, { video: input.video }, "call-6"), /changed after you asked to post it/);
    assert.equal(tiktok.calls.length, 0);

    // Asked again about the file as it is now: it goes.
    await noteTiktokVideo(asked("call-7"));
    const result = await runTiktokDraft(SLUG, AUTH, { video: input.video }, "call-7");
    assert.equal(result.publishId, "pub-8");
  });

  it("one agent's note is not another's, and a call that can't be told apart notes nothing", async () => {
    await noteTiktokVideo(asked("call-8", input.video, "someone-else"));
    assert.ok(noted()["someone-else:call-8"]);
    assert.equal(noted()[`${SLUG}:call-8`], undefined);

    const before = Object.keys(noted()).length;
    await noteTiktokVideo({ toolCallId: "call-9", input }); // no agent
    await noteTiktokVideo({ agent_slug: SLUG, input }); // no call id
    await noteTiktokVideo(asked("call-10", "outputs/missing.mp4")); // no file: the tool says so itself
    await noteTiktokVideo(undefined);
    assert.equal(Object.keys(noted()).length, before);
  });

  it("the approval check itself notes nothing: Mastra runs it again right before the tool", async () => {
    const before = JSON.stringify(noted());
    assert.equal(tiktokPostTool.requireApproval, false, "confirmation never suspends a tool");
    assert.equal(JSON.stringify(noted()), before);
  });
});

describe("which approval the settings belong to", () => {
  const input = { video: "outputs/clip.mp4", caption: "Hello #world", ai_generated: false };

  it("asks for the settings of its own tool call", async () => {
    const asked: Array<{ slug: string; key: string; toolCallId: string | null }> = [];
    const tiktok = fakeTiktok([]);
    setTiktokTestHooks({
      stageVideo: async () => VIDEO_URL,
      tokenFetch: async () => AUTH,
      settingsFetch: async (slug, key, toolCallId) => {
        asked.push({ slug, key, toolCallId });
        return null;
      },
      fetch: tiktok.fetch,
      probe: async () => ({ width: 1080, height: 1920, seconds: 30, fps: 30 }),
      pause: async () => undefined,
    });
    // As Mastra calls a tool inside an agent run: the call's id rides on `agent`.
    const execute = async (_input: unknown, _context: unknown) => runTiktokPost(SLUG, AUTH, input, "call-42");
    const outcome = await execute(input, {
      requestContext: new Map<string, unknown>([["agent_slug", SLUG]]),
      agent: { agentId: SLUG, toolCallId: "call-42" },
    }).then(
      (value) => value,
      (error: unknown) => error,
    );
    assert.match(JSON.stringify(outcome instanceof Error ? outcome.message : outcome), /posting screen/);
    assert.deepEqual(asked, [{ slug: SLUG, key: tiktokPostKey({ video: input.video, caption: input.caption }), toolCallId: "call-42" }]);
    assert.equal(tiktok.calls.length, 0);
  });
});

describe("post ids", () => {
  it("keeps a 19-digit post id exact, which a JSON number can't", async () => {
    assert.equal(
      quoteBigIds('{"data":{"publicaly_available_post_id":[7436912345678901234, 7436912345678901235],"n":12}}', "publicaly_available_post_id"),
      '{"data":{"publicaly_available_post_id":["7436912345678901234","7436912345678901235"],"n":12}}',
    );
    // Already strings, empty, or absent: left as they are.
    for (const text of [
      '{"publicaly_available_post_id":["7436912345678901234"]}',
      '{"publicaly_available_post_id":[]}',
      '{"status":"PROCESSING_UPLOAD"}',
    ]) {
      assert.equal(quoteBigIds(text, "publicaly_available_post_id"), text);
    }

    const input = { video: "outputs/clip.mp4", caption: "Hello #world", ai_generated: false };
    saved.set(tiktokPostKey({ video: input.video, caption: input.caption }), SETTINGS);
    const tiktok = fakeTiktok([
      { match: at("/v2/post/publish/creator_info/query/"), respond: () => ok(CREATOR) },
      { match: at("/v2/post/publish/video/init/"), respond: () => ok({ publish_id: "pub-9" }) },
      {
        match: at("/v2/post/publish/status/fetch/"),
        // As TikTok sends it: a bare integer.
        respond: () =>
          new Response(
            '{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7436912345678901234]},"error":{"code":"ok","message":"","log_id":"log"}}',
            { status: 200 },
          ),
      },
    ]);
    hooks(tiktok.fetch);
    const result = await runTiktokPost(SLUG, AUTH, input);
    assert.equal(result.url, "https://www.tiktok.com/@moricoffee/video/7436912345678901234");
  });
});

describe("tiktok_draft", () => {
  it("sends the video to the inbox with no post settings at all", async () => {
    const tiktok = fakeTiktok([
      { match: at("/v2/post/publish/inbox/video/init/"), respond: () => ok({ publish_id: "pub-3" }) },
      { match: at("/v2/post/publish/status/fetch/"), respond: () => ok({ status: "SEND_TO_USER_INBOX" }) },
    ]);
    hooks(tiktok.fetch);
    const result = await runTiktokDraft(SLUG, AUTH, { video: "outputs/clip.mp4" });
    assert.equal(result.status, "SEND_TO_USER_INBOX");
    assert.match(result.note, /TikTok inbox/);
    const init = tiktok.calls.find(at("/v2/post/publish/inbox/video/init/"));
    assert.deepEqual(init?.body, { source_info: { source: "PULL_FROM_URL", video_url: VIDEO_URL } });
  });

  it("says when five drafts are already waiting", async () => {
    const tiktok = fakeTiktok([{ match: at("/v2/post/publish/inbox/video/init/"), respond: () => refused("spam_risk_too_many_pending_share") }]);
    hooks(tiktok.fetch);
    await assert.rejects(runTiktokDraft(SLUG, AUTH, { video: "outputs/clip.mp4" }), /Five drafts are already waiting/);
  });
});

describe("what the agent is told", () => {
  it("turns TikTok's codes into words, and marks the ones only a new sign-in fixes", () => {
    assert.equal(describeTiktokError("access_token_invalid", 401, "").needsReconnect, true);
    assert.equal(describeTiktokError("scope_not_authorized", 401, "").needsReconnect, true);
    assert.equal(describeTiktokError("spam_risk_too_many_posts", 403, "").needsReconnect, false);
    assert.match(describeTiktokError("reached_active_user_cap", 403, "").message, /tiktok_draft/);
    assert.match(describeTiktokError("something_new", 400, "details").message, /something_new.*details/);
    assert.match(describeTiktokFailReason("spam_risk_text"), /caption/);
    assert.match(describeTiktokFailReason(null), /without saying why/);
  });

  it("the prompt never lets the agent choose the post's settings, and every tool needs the tiktok sign-in", () => {
    assert.match(TIKTOK_SYSTEM_PROMPT, /The person chooses visibility, comments, Duet, Stitch/);
    assert.match(TIKTOK_SYSTEM_PROMPT, /Never add an Agent OS name, link, logo, watermark/);
    assert.doesNotMatch(TIKTOK_SYSTEM_PROMPT, bannedWords("Mastra", "runtime", "workspace"));
    for (const tool of ["tiktok_account", "tiktok_videos", "tiktok_post", "tiktok_draft", "tiktok_post_status"]) {
      const requirement = TOOL_AUTH_REQUIREMENTS[tool];
      assert.equal(requirement?.kind === "connection" ? requirement.lane : null, "tiktok", tool);
    }
  });
});

it("stages the reviewed bytes once before handing TikTok its download URL", async () => {
  const { stageTiktokVideo } = await import("./tiktok.js");
  const video = new Blob(["the approved clip"], { type: "video/mp4" });
  const reserve = async (path: string, body: Record<string, unknown>) => {
    assert.equal(path, "/api/runtime/tiktok/media");
    assert.deepEqual(body, { agentSlug: SLUG, contentType: video.type });
    return Response.json({ uploadUrl: "https://store.example/put", videoUrl: VIDEO_URL });
  };
  const url = await stageTiktokVideo(SLUG, video, reserve, async (url, init) => {
    assert.equal(url, "https://store.example/put");
    assert.equal(init?.method, "PUT");
    assert.equal(new Headers(init?.headers).get("if-none-match"), "*");
    assert.equal(await new Response(init?.body).text(), "the approved clip");
    return new Response(null, { status: 200 });
  });
  assert.equal(url, VIDEO_URL);
  await assert.rejects(stageTiktokVideo(SLUG, video, reserve, async () => new Response(null, { status: 412 })), /Nothing was posted/);
});
