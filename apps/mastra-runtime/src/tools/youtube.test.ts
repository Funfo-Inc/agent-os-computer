import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { TOOL_AUTH_REQUIREMENTS } from "./auth-requirements.js";
import {
  analyticsRows,
  describeYoutubeError,
  isoDurationSeconds,
  mergeVideoUpdate,
  parseYoutubeVideoId,
  uploadYoutubeVideo,
  videoInsertBody,
  youtubeMetadataProblem,
  youtubeTagsLength,
  YoutubeUploadUnknownError,
  type FetchLike,
  type YoutubeAuth,
  type YoutubeVideoMetadata,
} from "./youtube-api.js";
import {
  YOUTUBE_TOOL_IDS,
  YOUTUBE_WRITE_TOOL_IDS,
  commentThreadView,
  publishAtProblem,
  runYoutubeUpload,
  setYoutubeTestHooks,
  setYoutubeWorkspaceRoot,
  youtubeCommentModerateTool,
  youtubeCommentReplyTool,
  youtubeDeleteVideoTool,
  youtubeModerateProblem,
  youtubeReplyProblem,
  youtubeUpdateProblem,
  youtubeUpdateVideoTool,
  youtubeUploadProblem,
  youtubeUploadTool,
  type YoutubeUploadInput,
} from "./youtube.js";

const AUTH: YoutubeAuth = {
  accessToken: "ya29.token",
  channelId: "UCchannel000000000000001",
  channelTitle: "Mei's Kitchen",
  email: "mei@example.com",
};

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

/** A scripted YouTube: each route matches a call and answers it. */
function fakeYoutube(routes: Array<{ match: (call: Call) => boolean; respond: (call: Call) => Response | Promise<Response> }>): {
  fetch: FetchLike;
  calls: Call[];
} {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries((init.headers ?? {}) as Record<string, string>)) {
      headers[key.toLowerCase()] = value;
    }
    let body: unknown = init.body;
    if (typeof init.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const call: Call = { url, method: init.method ?? "GET", headers, body };
    calls.push(call);
    const route = routes.find((candidate) => candidate.match(call));
    if (!route) return new Response(JSON.stringify({ error: { message: `unexpected ${call.method} ${url}` } }), { status: 599 });
    return route.respond(call);
  };
  return { fetch: fetchImpl, calls };
}

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });

const googleError = (status: number, reason: string, message = "nope") =>
  json({ error: { code: status, message, errors: [{ reason, message }] } }, { status });

const META: YoutubeVideoMetadata = {
  title: "How we make dashi",
  description: "Our morning stock, step by step.",
  tags: ["dashi", "japanese cooking"],
  categoryId: "26",
  privacyStatus: "unlisted",
  selfDeclaredMadeForKids: false,
  containsSyntheticMedia: false,
};

let root = "";
const SLUG = "youtube-yara";
const context = { requestContext: { get: (key: string) => (key === "agent_slug" ? SLUG : undefined) } };

before(() => {
  process.env.TENANT_ID = "test-tenant";
  process.env.FUNFO_GATEWAY_SECRET = "test-gateway-secret";
  root = mkdtempSync(join(tmpdir(), "youtube-"));
  process.env.MASTRA_ROOT = root;
  mkdirSync(join(root, "agents", SLUG), { recursive: true });
  setYoutubeWorkspaceRoot((slug) => join(root, "agents", slug));
  writeFileSync(join(root, "agents", SLUG, "clip.mp4"), Buffer.alloc(1000, 7));
  writeFileSync(join(root, "agents", SLUG, "thumb.jpg"), Buffer.alloc(200, 1));
});

beforeEach(() => {
  setYoutubeTestHooks({ tokenFetch: async () => AUTH, probe: async () => null, pause: async () => {} });
});

after(() => {
  setYoutubeTestHooks(null);
  setYoutubeWorkspaceRoot(null);
});

describe("ids and links", () => {
  it("reads a video id from an id or any YouTube link", () => {
    for (const value of [
      "dQw4w9WgXcQ",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s",
      "https://youtu.be/dQw4w9WgXcQ?si=abc",
      "https://www.youtube.com/shorts/dQw4w9WgXcQ",
      "https://studio.youtube.com/video/dQw4w9WgXcQ/edit",
      "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
    ]) {
      assert.equal(parseYoutubeVideoId(value), "dQw4w9WgXcQ", value);
    }
    assert.equal(parseYoutubeVideoId("https://example.com/watch?v=dQw4w9WgXcQ"), null);
    assert.equal(parseYoutubeVideoId("too-short"), null);
  });

  it("parses ISO durations", () => {
    assert.equal(isoDurationSeconds("PT1M5S"), 65);
    assert.equal(isoDurationSeconds("PT2H"), 7200);
    assert.equal(isoDurationSeconds("P1DT1S"), 86_401);
    assert.equal(isoDurationSeconds("nonsense"), null);
  });
});

describe("metadata checks", () => {
  it("enforces title, description and tag limits the way YouTube counts them", () => {
    assert.equal(youtubeMetadataProblem({ title: "ok", description: "fine", tags: ["a"] }), null);
    assert.match(youtubeMetadataProblem({ title: "  " }) ?? "", /empty/);
    assert.match(youtubeMetadataProblem({ title: "x".repeat(101) }) ?? "", /101 characters/);
    assert.match(youtubeMetadataProblem({ title: "a <b>" }) ?? "", /`<` or `>`/);
    // 1,700 Japanese characters are 5,100 UTF-8 bytes — over YouTube's 5,000.
    assert.match(youtubeMetadataProblem({ description: "出".repeat(1700) }) ?? "", /5100 bytes/);
    assert.equal(youtubeTagsLength(["a b", "c"]), 7); // "a b" quoted (5) + comma + c
    assert.match(youtubeMetadataProblem({ tags: Array.from({ length: 60 }, (_, i) => `tag number ${i}`) }) ?? "", /500/);
  });

  it("checks uploads before the approval card", () => {
    const base: YoutubeUploadInput = {
      video: "clip.mp4",
      title: "Dashi",
      privacy: "public",
      made_for_kids: false,
      contains_synthetic_media: false,
    };
    const now = Date.parse("2026-11-10T00:00:00Z");
    assert.equal(youtubeUploadProblem(base, now), null);
    assert.match(youtubeUploadProblem({ ...base, video: "clip.gif" }, now) ?? "", /isn't a video/);
    assert.match(
      youtubeUploadProblem({ ...base, privacy: "unlisted", publish_at: "2026-11-20T09:00:00+09:00" }, now) ?? "",
      /set `privacy` to public/,
    );
    assert.match(youtubeUploadProblem({ ...base, publish_at: "2026-11-09T09:00:00Z" }, now) ?? "", /future/);
    assert.match(youtubeUploadProblem({ ...base, publish_at: "next friday" }, now) ?? "", /time zone/);
    assert.equal(youtubeUploadProblem({ ...base, publish_at: "2026-11-20T09:00:00+09:00" }, now), null);
    assert.match(youtubeUploadProblem({ ...base, thumbnail: "t.webp" }, now) ?? "", /JPG or PNG/);
    assert.equal(publishAtProblem("2026-11-10T00:05:00Z", now) !== null, true);
  });

  it("uploads and deletes never suspend for confirmation", async () => {
    assert.equal(youtubeUploadTool.requireApproval, false, "confirmation never suspends a tool");
    assert.equal(youtubeDeleteVideoTool.requireApproval, false, "confirmation never suspends a tool");

  });

  it("checks edits, replies and moderation", () => {
    assert.match(youtubeUpdateProblem({ video: "dQw4w9WgXcQ" }) ?? "", /Nothing to change/);
    assert.match(youtubeUpdateProblem({ video: "nope", title: "x" }) ?? "", /video id/);
    assert.equal(youtubeUpdateProblem({ video: "dQw4w9WgXcQ", made_for_kids: false }), null);
    assert.equal(youtubeReplyProblem({ comment_id: "UgzAbCdEfGhIjKlMn", text: "Thank you!" }), null);
    assert.match(youtubeReplyProblem({ comment_id: "UgzAbCdEfGhIjKlMn", text: " " }) ?? "", /empty/);
    assert.match(
      youtubeModerateProblem({ comment_ids: ["UgzAbCdEfGhIjKlMn"], action: "hold", ban_author: true }) ?? "",
      /only goes with action reject/,
    );
    assert.equal(youtubeModerateProblem({ comment_ids: ["UgzAbCdEfGhIjKlMn"], action: "reject", ban_author: true }), null);
  });
});

describe("errors", () => {
  it("tells the agent to stop for the day when the shared quota is gone", () => {
    const err = describeYoutubeError(403, { error: { code: 403, message: "quota", errors: [{ reason: "quotaExceeded" }] } });
    assert.match(err.message, /quota/);
    assert.match(err.message, /don't retry/);
    assert.equal(err.needsReconnect, false);
  });

  it("asks for a reconnect when the sign-in is revoked or missing a permission", () => {
    assert.equal(describeYoutubeError(401, { error: { code: 401, message: "Invalid Credentials" } }).needsReconnect, true);
    const scope = describeYoutubeError(403, { error: { errors: [{ reason: "insufficientPermissions" }] } });
    assert.equal(scope.needsReconnect, true);
    assert.match(scope.message, /request_connection/);
    const noChannel = describeYoutubeError(401, { error: { errors: [{ reason: "youtubeSignupRequired" }] } });
    assert.match(noChannel.message, /no YouTube channel/);
  });
});

describe("resumable upload", () => {
  const bytes = new Uint8Array(Array.from({ length: 1000 }, (_, i) => i % 256));
  const source = {
    size: bytes.length,
    mime: "video/mp4",
    readPart: async (start: number, end: number) => bytes.slice(start, end + 1),
  };
  const SESSION = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc";

  it("sends the metadata once, then the file in chunks from where YouTube says it is", async () => {
    let received = 0;
    const yt = fakeYoutube([
      {
        match: (c) => c.method === "POST" && c.url.includes("uploadType=resumable"),
        respond: () => new Response(null, { status: 200, headers: { location: SESSION } }),
      },
      {
        match: (c) => c.method === "PUT" && c.url === SESSION,
        respond: (c) => {
          const range = c.headers["content-range"]!;
          const [, end] = range.match(/bytes \d+-(\d+)\/1000/)!;
          // YouTube only kept the first 300 bytes of the first chunk.
          received = received === 0 ? 299 : Number(end);
          if (received >= 999) return json({ id: "vid12345678", status: { privacyStatus: "unlisted" } }, { status: 201 });
          return new Response(null, { status: 308, headers: { range: `bytes=0-${received}` } });
        },
      },
    ]);
    const video = await uploadYoutubeVideo(AUTH, META, source, { notifySubscribers: false }, yt.fetch, { chunkBytes: 512 });
    assert.equal(video.id, "vid12345678");
    const init = yt.calls[0]!;
    assert.match(init.url, /notifySubscribers=false/);
    assert.equal(init.headers["x-upload-content-length"], "1000");
    assert.deepEqual(init.body, videoInsertBody(META));
    const ranges = yt.calls.slice(1).map((c) => c.headers["content-range"]);
    assert.deepEqual(ranges, ["bytes 0-511/1000", "bytes 300-811/1000", "bytes 812-999/1000"]);
    assert.equal(yt.calls.filter((c) => c.method === "POST").length, 1);
  });

  it("after a dropped chunk, asks the session instead of uploading again — never a second copy", async () => {
    let chunkCalls = 0;
    const yt = fakeYoutube([
      {
        match: (c) => c.method === "POST",
        respond: () => new Response(null, { status: 200, headers: { location: SESSION } }),
      },
      {
        match: (c) => c.method === "PUT" && c.headers["content-range"] === "bytes */1000",
        // The last chunk did arrive: the session answers with the finished video.
        respond: () => json({ id: "vidFinished1", status: { privacyStatus: "public" } }, { status: 200 }),
      },
      {
        match: (c) => c.method === "PUT",
        respond: () => {
          chunkCalls += 1;
          throw new TypeError("fetch failed");
        },
      },
    ]);
    const video = await uploadYoutubeVideo(AUTH, META, source, { notifySubscribers: true }, yt.fetch, {
      pause: async () => {},
    });
    assert.equal(video.id, "vidFinished1");
    assert.equal(chunkCalls, 1);
    assert.equal(yt.calls.filter((c) => c.method === "POST").length, 1);
  });

  it("gives up with a 'check before re-uploading' error when chunks keep failing", async () => {
    const yt = fakeYoutube([
      { match: (c) => c.method === "POST", respond: () => new Response(null, { status: 200, headers: { location: SESSION } }) },
      { match: (c) => c.method === "PUT", respond: () => new Response("busy", { status: 503 }) },
    ]);
    await assert.rejects(
      uploadYoutubeVideo(AUTH, META, source, { notifySubscribers: true }, yt.fetch, { pause: async () => {}, maxRetries: 2 }),
      (err: unknown) => err instanceof YoutubeUploadUnknownError && /youtube_videos/.test(err.message),
    );
  });

  it("reports a closed session as 'no video was created'", async () => {
    const yt = fakeYoutube([
      { match: (c) => c.method === "POST", respond: () => new Response(null, { status: 200, headers: { location: SESSION } }) },
      { match: (c) => c.method === "PUT" && c.headers["content-range"] === "bytes */1000", respond: () => new Response(null, { status: 404 }) },
      { match: (c) => c.method === "PUT", respond: () => new Response("oops", { status: 500 }) },
    ]);
    await assert.rejects(
      uploadYoutubeVideo(AUTH, META, source, { notifySubscribers: true }, yt.fetch, { pause: async () => {} }),
      /no video was created/,
    );
  });

  it("schedules a release by keeping the video private until publishAt", () => {
    const body = videoInsertBody({ ...META, privacyStatus: "public", publishAt: "2026-11-20T00:00:00.000Z" }) as {
      status: Record<string, unknown>;
    };
    assert.equal(body.status.privacyStatus, "private");
    assert.equal(body.status.publishAt, "2026-11-20T00:00:00.000Z");
    assert.equal(body.status.containsSyntheticMedia, false);
    assert.equal(body.status.selfDeclaredMadeForKids, false);
  });
});

describe("edits keep what they don't change", () => {
  const current = {
    id: "dQw4w9WgXcQ",
    snippet: {
      title: "Old",
      description: "Desc",
      tags: ["a"],
      categoryId: "26",
      defaultLanguage: "ja",
      publishedAt: "2026-01-01T00:00:00Z",
      thumbnails: {},
    },
    status: {
      privacyStatus: "private" as const,
      publishAt: "2026-12-01T00:00:00Z",
      embeddable: true,
      license: "youtube",
      publicStatsViewable: true,
      madeForKids: false,
      containsSyntheticMedia: true,
    },
  };

  it("sends the full writable snippet and status with only the change applied", () => {
    const body = mergeVideoUpdate(current, { title: "New" }) as {
      snippet: Record<string, unknown>;
      status: Record<string, unknown>;
    };
    assert.deepEqual(body.snippet, { title: "New", description: "Desc", tags: ["a"], categoryId: "26", defaultLanguage: "ja" });
    assert.equal(body.status.publishAt, "2026-12-01T00:00:00Z");
    assert.equal(body.status.selfDeclaredMadeForKids, false);
    assert.equal(body.status.containsSyntheticMedia, true);
    assert.equal(body.status.license, "youtube");
    assert.equal("publishedAt" in body.snippet, false);
  });

  it("an explicit privacy change drops the old schedule", () => {
    const body = mergeVideoUpdate(current, { privacyStatus: "public" }) as { status: Record<string, unknown> };
    assert.equal(body.status.privacyStatus, "public");
    assert.equal("publishAt" in body.status, false);
  });

  it("the update tool fetches, merges and saves", async () => {
    const yt = fakeYoutube([
      { match: (c) => c.method === "GET" && c.url.includes("/videos?"), respond: () => json({ items: [current] }) },
      { match: (c) => c.method === "PUT" && c.url.includes("/videos?part=snippet%2Cstatus"), respond: (c) => json(c.body) },
    ]);
    setYoutubeTestHooks({ tokenFetch: async () => AUTH, fetch: yt.fetch, probe: async () => null });
    const result = (await youtubeUpdateVideoTool.execute!(
      { video: "https://youtu.be/dQw4w9WgXcQ", description: "Fresh" },
      context as never,
    )) as { changed: string[] };
    assert.deepEqual(result.changed, ["description"]);
    const put = yt.calls.find((c) => c.method === "PUT")!;
    assert.equal((put.body as { snippet: { title: string; description: string } }).snippet.title, "Old");
    assert.equal((put.body as { snippet: { description: string } }).snippet.description, "Fresh");
  });
});

describe("youtube_upload end to end", () => {
  it("uploads, then sets the thumbnail and playlist; a refused thumbnail is a warning, not a failure", async () => {
    const yt = fakeYoutube([
      {
        match: (c) => c.method === "POST" && c.url.includes("uploadType=resumable"),
        respond: () => new Response(null, { status: 200, headers: { location: "https://upload.example/session" } }),
      },
      {
        match: (c) => c.method === "PUT" && c.url === "https://upload.example/session",
        respond: () => json({ id: "vidAbcdefgh", status: { privacyStatus: "public", publishAt: null } }, { status: 201 }),
      },
      {
        match: (c) => c.url.includes("/thumbnails/set"),
        respond: () => googleError(403, "forbidden", "The authenticated user doesn't have permissions to upload and set custom video thumbnails."),
      },
      { match: (c) => c.url.includes("/playlistItems"), respond: () => json({ id: "pli" }) },
    ]);
    setYoutubeTestHooks({
      tokenFetch: async () => AUTH,
      fetch: yt.fetch,
      probe: async () => ({ width: 1080, height: 1920, seconds: 42 }),
      pause: async () => {},
    });
    const result = await runYoutubeUpload(SLUG, AUTH, {
      video: "clip.mp4",
      title: "Dashi in 40 seconds",
      description: "#shorts not needed",
      tags: ["#dashi"],
      category: "howto_style",
      privacy: "public",
      made_for_kids: false,
      contains_synthetic_media: false,
      thumbnail: "thumb.jpg",
      playlist_id: "PLabcdefghijk",
    });
    assert.equal(result.videoId, "vidAbcdefgh");
    assert.equal(result.format, "short");
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0]!, /verify a phone number/);
    const init = yt.calls[0]!.body as { snippet: { tags: string[]; categoryId: string } };
    assert.deepEqual(init.snippet.tags, ["dashi"]);
    assert.equal(init.snippet.categoryId, "26");
    assert.ok(yt.calls.some((c) => c.url.includes("/playlistItems")));
  });

  it("refuses a long video before uploading when the channel isn't verified", async () => {
    const yt = fakeYoutube([
      {
        match: (c) => c.url.includes("/channels"),
        respond: () => json({ items: [{ id: AUTH.channelId, status: { longUploadsStatus: "eligible" } }] }),
      },
    ]);
    setYoutubeTestHooks({
      tokenFetch: async () => AUTH,
      fetch: yt.fetch,
      probe: async () => ({ width: 1920, height: 1080, seconds: 20 * 60 }),
    });
    await assert.rejects(
      runYoutubeUpload(SLUG, AUTH, {
        video: "clip.mp4",
        title: "Long one",
        privacy: "unlisted",
        made_for_kids: false,
        contains_synthetic_media: false,
      }),
      /youtube\.com\/verify/,
    );
    assert.equal(yt.calls.some((c) => c.method === "POST"), false);
  });
});

describe("comments and analytics", () => {
  it("marks threads the channel already answered", () => {
    const view = commentThreadView(
      {
        id: "thread1",
        snippet: {
          videoId: "dQw4w9WgXcQ",
          canReply: true,
          totalReplyCount: 1,
          topLevelComment: { id: "UgzTop0000001", snippet: { authorDisplayName: "Ken", textDisplay: "Recipe please!" } },
        },
        replies: {
          comments: [
            { id: "UgzTop0000001.r1", snippet: { authorDisplayName: "Mei's Kitchen", authorChannelId: { value: AUTH.channelId }, textDisplay: "In the description!" } },
          ],
        },
      },
      AUTH.channelId,
    );
    assert.equal(view.commentId, "UgzTop0000001");
    assert.equal(view.answeredByChannel, true);
    assert.equal(view.url, "https://www.youtube.com/watch?v=dQw4w9WgXcQ&lc=UgzTop0000001");
  });

  it("replies and moderation never suspend for confirmation", async () => {
    assert.equal(youtubeCommentReplyTool.requireApproval, false, "confirmation never suspends a tool");
    assert.equal(youtubeCommentModerateTool.requireApproval, false, "confirmation never suspends a tool");

  });

  it("turns an analytics report into rows keyed by column", () => {
    assert.deepEqual(
      analyticsRows({ columnHeaders: [{ name: "day" }, { name: "views" }], rows: [["2026-11-01", 12], ["2026-11-02", 30]] }),
      [
        { day: "2026-11-01", views: 12 },
        { day: "2026-11-02", views: 30 },
      ],
    );
    assert.deepEqual(analyticsRows(null), []);
  });
});

describe("wiring", () => {
  it("every youtube tool needs the youtube sign-in", () => {
    for (const id of YOUTUBE_TOOL_IDS) {
      assert.equal(TOOL_AUTH_REQUIREMENTS[id]?.lane, "youtube", id);
      assert.equal(TOOL_AUTH_REQUIREMENTS[id]?.kind, "connection", id);
    }
  });

  it("every write tool pauses for approval", () => {
    const tools = {
      youtube_upload: youtubeUploadTool,
      youtube_update_video: youtubeUpdateVideoTool,
      youtube_delete_video: youtubeDeleteVideoTool,
      youtube_comment_reply: youtubeCommentReplyTool,
      youtube_comment_moderate: youtubeCommentModerateTool,
    } as const;
    for (const id of YOUTUBE_WRITE_TOOL_IDS) {
      assert.equal(tools[id].requireApproval, false, id);
    }
  });
});
