import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { agentScopedSecretKey } from "../secrets.js";
import { TOOL_AUTH_REQUIREMENTS } from "./auth-requirements.js";
import {
  INSTAGRAM_GRAPH_BASE,
  describeInstagramError,
  instagramSecretName,
  parseInstagramId,
  pickInstagramCredentials,
  type FetchLike,
  type InstagramCredentials,
} from "./instagram-api.js";
import {
  INSTAGRAM_TOOL_IDS,
  hideInstagramComment,
  instagramCommentReplyProblem,
  instagramCommentReplyTool,
  instagramComments,
  instagramMessageSendProblem,
  instagramMessageSendTool,
  instagramMessages,
  instagramPostKind,
  instagramPostProblem,
  instagramSendRefusal,
  publishInstagramPost,
  replyToInstagramComment,
  sendInstagramMessage,
  type PreparedMedia,
  type WaitOptions,
} from "./instagram.js";

const CREDS: InstagramCredentials = { userId: "17841400000000001", token: "IGAA-token" };

type Call = { url: URL; method: string; body: unknown; headers: Record<string, string> };

/** A fetch that records each call and answers from `answers` in order (the last one repeats). */
function fakeFetch(answers: Array<{ status?: number; body: unknown }>): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  let index = 0;
  const fetch: FetchLike = async (url, init) => {
    calls.push({
      url: new URL(url),
      method: init.method ?? "GET",
      body: init.body,
      headers: (init.headers ?? {}) as Record<string, string>,
    });
    const answer = answers[Math.min(index, answers.length - 1)]!;
    index += 1;
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 });
  };
  return { fetch, calls };
}

/** A fetch that answers by path, so the order of calls doesn't matter. */
function routedFetch(route: (url: URL, init: RequestInit) => { status?: number; body: unknown }): {
  fetch: FetchLike;
  calls: Call[];
} {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const parsed = new URL(url);
    calls.push({ url: parsed, method: init.method ?? "GET", body: init.body, headers: (init.headers ?? {}) as Record<string, string> });
    const answer = route(parsed, init);
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 });
  };
  return { fetch, calls };
}

function form(call: Call): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(String(call.body)));
}

function path(call: Call): string {
  return call.url.pathname.replace(/^\/v\d+\.\d+/, "");
}

const NO_WAIT: { photo: WaitOptions; video: WaitOptions } = {
  photo: { pollMs: 0, timeoutMs: 1_000, sleep: async () => {} },
  video: { pollMs: 0, timeoutMs: 1_000, sleep: async () => {} },
};

const photo = (name: string): PreparedMedia => ({ path: `/tmp/${name}.jpg`, contentType: "image/jpeg", isVideo: false, temporary: true });
const video = (name: string): PreparedMedia => ({ path: `/tmp/${name}.mp4`, contentType: "video/mp4", isVideo: true, temporary: false });
const host = async (file: PreparedMedia) => `https://media.example/${file.path.split("/").pop()}`;

function turn(values: Record<string, unknown>) {
  return { requestContext: { get: (key: string) => values[key] } };
}

const MEMBER = "11111111-1111-4111-8111-111111111111";

describe("instagram connection lookup", () => {
  it("names the per-agent secrets the way the secret store and the control plane do", () => {
    assert.equal(instagramSecretName("INSTAGRAM_TOKEN", "instagram-1a2b"), agentScopedSecretKey("INSTAGRAM_TOKEN", "instagram-1a2b"));
    assert.equal(instagramSecretName("INSTAGRAM_TOKEN", "instagram-1a2b"), "INSTAGRAM_TOKEN__INSTAGRAM_1A2B");
  });

  it("needs both the account id and the token, and never falls back to another agent's", () => {
    const env = {
      INSTAGRAM_USER_ID__ISLA: "17841400000000001",
      INSTAGRAM_TOKEN__ISLA: "IGAA-token",
      INSTAGRAM_TOKEN__OTHER: "other",
    };
    assert.deepEqual(pickInstagramCredentials(env, "isla"), CREDS);
    assert.equal(pickInstagramCredentials(env, "other"), null);
    assert.equal(pickInstagramCredentials(env, null), null);
  });

  it("every instagram_* tool depends on the instagram lane", () => {
    for (const id of INSTAGRAM_TOOL_IDS) assert.equal(TOOL_AUTH_REQUIREMENTS[id]?.lane, "instagram", id);
  });

  it("takes numeric ids and refuses Instagram's shortcode links", () => {
    assert.equal(parseInstagramId(" 17895695668004550 "), "17895695668004550");
    assert.equal(parseInstagramId("https://www.instagram.com/p/C0abcDEF/"), null);
  });
});

describe("Instagram errors say what to do", () => {
  it("a token that stopped working sends the person to the token step only", () => {
    const error = describeInstagramError(400, { error: { code: 190, error_subcode: 463, message: "Session has expired" } });
    assert.match(error.message, /expired/);
    assert.match(error.message, /instagram-setup/);
    assert.match(error.message, /Don't walk them through making a new app/);
  });

  it("a closed reply window says nothing was sent", () => {
    const error = describeInstagramError(400, {
      error: { code: 10, error_subcode: 2534022, message: "This message is sent outside of allowed window." },
    });
    assert.match(error.message, /24 hours/);
    assert.match(error.message, /Nothing was sent/);
  });

  it("a missing permission names it and the steps that add it", () => {
    const error = describeInstagramError(403, {
      error: { code: 200, message: "Requires instagram_business_manage_comments permission" },
    });
    assert.match(error.message, /`instagram_business_manage_comments`/);
  });

  it("the daily posting limit is named", () => {
    const error = describeInstagramError(400, { error: { code: 9, error_subcode: 2207042, message: "limit" } });
    assert.match(error.message, /100/);
  });
});

describe("instagram_post checks", () => {
  it("refuses a post with no media: Instagram has no text-only posts", () => {
    assert.match(instagramPostProblem({ caption: "hello" }) ?? "", /no text-only posts/);
  });

  it("refuses a story with a caption or with several files", () => {
    assert.match(instagramPostProblem({ media: ["a.jpg"], story: true, caption: "x" }) ?? "", /no caption/);
    assert.match(instagramPostProblem({ media: ["a.jpg", "b.jpg"], story: true }) ?? "", /exactly one/);
  });

  it("refuses files Instagram doesn't take, too long a caption and too many hashtags", () => {
    assert.match(instagramPostProblem({ media: ["doc.pdf"] }) ?? "", /isn't a photo or video/);
    assert.match(instagramPostProblem({ media: ["a.jpg"], caption: "x".repeat(2_201) }) ?? "", /2,200/);
    const tags = Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" ");
    assert.match(instagramPostProblem({ media: ["a.jpg"], caption: tags }) ?? "", /31 hashtags/);
  });

  it("takes a container alone", () => {
    assert.equal(instagramPostProblem({ container: "17890000000000001" }), null);
    assert.match(instagramPostProblem({ container: "17890000000000001", caption: "x" }) ?? "", /alone/);
  });

  it("picks the kind from the files", () => {
    assert.equal(instagramPostKind({ media: ["a.jpg"] }), "photo");
    assert.equal(instagramPostKind({ media: ["a.mov"] }), "reel");
    assert.equal(instagramPostKind({ media: ["a.jpg", "b.mp4"] }), "carousel");
    assert.equal(instagramPostKind({ media: ["a.mp4"], story: true }), "story");
  });
});

describe("publishing", () => {
  it("a photo: container from the link, wait until ready, publish, read the permalink", async () => {
    const { fetch, calls } = fakeFetch([
      { body: { id: "900" } },
      { body: { status_code: "FINISHED" } },
      { body: { id: "555" } },
      { body: { permalink: "https://www.instagram.com/p/abc/", media_product_type: "FEED", media_type: "IMAGE" } },
    ]);
    const result = await publishInstagramPost(CREDS, { media: ["a.jpg"], caption: "Hello #shop" }, [photo("a")], host, {
      fetchImpl: fetch,
      waits: NO_WAIT,
    });
    assert.deepEqual(result, {
      status: "published",
      id: "555",
      url: "https://www.instagram.com/p/abc/",
      kind: "photo",
      container: null,
      message: "Live on Instagram: https://www.instagram.com/p/abc/",
    });
    assert.equal(calls[0]!.url.origin + path(calls[0]!), `${new URL(INSTAGRAM_GRAPH_BASE).origin}/${CREDS.userId}/media`);
    assert.deepEqual(form(calls[0]!), { image_url: "https://media.example/a.jpg", caption: "Hello #shop" });
    assert.equal(calls[0]!.url.searchParams.get("access_token"), CREDS.token);
    assert.equal(path(calls[1]!), "/900");
    assert.equal(path(calls[2]!), `/${CREDS.userId}/media_publish`);
    assert.deepEqual(form(calls[2]!), { creation_id: "900" });
  });

  it("a carousel: one item container per file, then one carousel container with the caption", async () => {
    const { fetch, calls } = routedFetch((url, init) => {
      const p = url.pathname.replace(/^\/v\d+\.\d+/, "");
      if (p === `/${CREDS.userId}/media` && init.method === "POST") {
        const body = Object.fromEntries(new URLSearchParams(String(init.body)));
        return { body: { id: body.media_type === "CAROUSEL" ? "999" : body.video_url ? "902" : "901" } };
      }
      if (p === `/${CREDS.userId}/media_publish`) return { body: { id: "777" } };
      if (p === "/777") return { body: { permalink: "https://www.instagram.com/p/c/" } };
      return { body: { status_code: "FINISHED" } };
    });
    const result = await publishInstagramPost(
      CREDS,
      { media: ["a.jpg", "b.mp4"], caption: "Two" },
      [photo("a"), video("b")],
      host,
      { fetchImpl: fetch, waits: NO_WAIT },
    );
    assert.equal(result.kind, "carousel");
    const creates = calls.filter((call) => call.method === "POST" && path(call) === `/${CREDS.userId}/media`).map(form);
    assert.deepEqual(creates, [
      { is_carousel_item: "true", image_url: "https://media.example/a.jpg" },
      { is_carousel_item: "true", media_type: "VIDEO", video_url: "https://media.example/b.mp4" },
      { media_type: "CAROUSEL", children: "901,902", caption: "Two" },
    ]);
  });

  it("a reel and a story say what they are", async () => {
    const reel = fakeFetch([{ body: { id: "1" } }, { body: { status_code: "FINISHED" } }, { body: { id: "2" } }, { body: {} }]);
    await publishInstagramPost(CREDS, { media: ["r.mp4"], caption: "Reel", share_to_feed: false }, [video("r")], host, {
      fetchImpl: reel.fetch,
      waits: NO_WAIT,
    });
    assert.deepEqual(form(reel.calls[0]!), {
      media_type: "REELS",
      video_url: "https://media.example/r.mp4",
      share_to_feed: "false",
      caption: "Reel",
    });
    const story = fakeFetch([{ body: { id: "1" } }, { body: { status_code: "FINISHED" } }, { body: { id: "2" } }, { body: {} }]);
    await publishInstagramPost(CREDS, { media: ["s.jpg"], story: true }, [photo("s")], host, {
      fetchImpl: story.fetch,
      waits: NO_WAIT,
    });
    assert.deepEqual(form(story.calls[0]!), { media_type: "STORIES", image_url: "https://media.example/s.jpg" });
  });

  it("a video still processing comes back with its container, and nothing is published", async () => {
    const { fetch, calls } = fakeFetch([{ body: { id: "900" } }, { body: { status_code: "IN_PROGRESS" } }]);
    const result = await publishInstagramPost(CREDS, { media: ["r.mp4"] }, [video("r")], host, {
      fetchImpl: fetch,
      waits: { photo: NO_WAIT.photo, video: { pollMs: 0, timeoutMs: 0, sleep: async () => {} } },
    });
    assert.equal(result.status, "processing");
    assert.equal(result.container, "900");
    assert.match(result.message, /container: "900"/);
    assert.ok(!calls.some((call) => path(call).endsWith("/media_publish")));
  });

  it("a container left processing is published later on its own", async () => {
    const { fetch, calls } = fakeFetch([
      { body: { status_code: "FINISHED" } },
      { body: { id: "555" } },
      { body: { permalink: "https://www.instagram.com/reel/x/", media_product_type: "REELS" } },
    ]);
    const result = await publishInstagramPost(CREDS, { container: "900" }, [], host, { fetchImpl: fetch, waits: NO_WAIT });
    assert.equal(result.kind, "reel");
    assert.deepEqual(form(calls[1]!), { creation_id: "900" });
  });

  it("a container Instagram couldn't use fails before anything is published", async () => {
    const { fetch, calls } = fakeFetch([{ body: { id: "900" } }, { body: { status_code: "ERROR", status: "Error: aspect ratio" } }]);
    await assert.rejects(
      publishInstagramPost(CREDS, { media: ["a.jpg"] }, [photo("a")], host, { fetchImpl: fetch, waits: NO_WAIT }),
      /Nothing was published/,
    );
    assert.ok(!calls.some((call) => path(call).endsWith("/media_publish")));
  });
});

describe("comments", () => {
  it("reads recent posts' comments, unanswered first, without the account's own", async () => {
    const { fetch } = routedFetch((url) => {
      const p = url.pathname.replace(/^\/v\d+\.\d+/, "");
      if (p === `/${CREDS.userId}/media`) {
        return {
          body: {
            data: [
              { id: "m1", caption: "New menu", permalink: "https://www.instagram.com/p/1/", comments_count: 3 },
              { id: "m2", caption: "Old", comments_count: 0 },
            ],
          },
        };
      }
      if (p === "/me") return { body: { username: "cafe_shop" } };
      if (p === "/m1/comments") {
        return {
          body: {
            data: [
              { id: "c1", text: "Open on Sunday?", username: "amy", timestamp: "2026-12-09T01:00:00+0000" },
              {
                id: "c2",
                text: "Love it",
                username: "ben",
                timestamp: "2026-12-08T01:00:00+0000",
                replies: { data: [{ id: "r1", text: "Thanks!", username: "cafe_shop" }] },
              },
              { id: "c3", text: "Our own comment", username: "cafe_shop" },
            ],
          },
        };
      }
      throw new Error(`unexpected ${p}`);
    });
    const result = await instagramComments(CREDS, {}, fetch);
    assert.equal(result.unanswered, 1);
    assert.equal(result.posts.length, 1);
    assert.deepEqual(
      result.posts[0]!.comments.map((c) => [c.id, c.accountReplied]),
      [
        ["c1", false],
        ["c2", true],
      ],
    );
  });

  it("`since` keeps only what came in after it", async () => {
    const { fetch } = routedFetch((url) => {
      const p = url.pathname.replace(/^\/v\d+\.\d+/, "");
      if (p === "/17890000000000001") return { body: { id: "17890000000000001", comments_count: 2 } };
      if (p === "/me") return { body: { username: "cafe_shop" } };
      return {
        body: {
          data: [
            { id: "c1", text: "new", username: "amy", timestamp: "2026-12-09T10:00:00+0000" },
            { id: "c2", text: "old", username: "ben", timestamp: "2026-12-01T10:00:00+0000" },
          ],
        },
      };
    });
    const result = await instagramComments(CREDS, { post: "17890000000000001", since: "2026-12-05T00:00:00Z" }, fetch);
    assert.deepEqual(result.posts[0]!.comments.map((c) => c.id), ["c1"]);
  });

  it("a reply goes to the comment's replies; a hide flips `hide`", async () => {
    const reply = fakeFetch([{ body: { id: "r9" } }]);
    assert.deepEqual(await replyToInstagramComment(CREDS, { comment: "17890000000000002", message: "Yes, 10–18!" }, reply.fetch), {
      id: "r9",
      inReplyTo: "17890000000000002",
    });
    assert.equal(path(reply.calls[0]!), "/17890000000000002/replies");
    assert.deepEqual(form(reply.calls[0]!), { message: "Yes, 10–18!" });

    const hide = fakeFetch([{ body: { success: true } }]);
    assert.deepEqual(await hideInstagramComment(CREDS, { comment: "17890000000000002" }, hide.fetch), {
      id: "17890000000000002",
      hidden: true,
    });
    assert.deepEqual(form(hide.calls[0]!), { hide: "true" });
  });

  it("checks a reply before sending it", () => {
    assert.match(instagramCommentReplyProblem({ comment: "abc", message: "hi" }) ?? "", /comment id/);
    assert.match(instagramCommentReplyProblem({ comment: "17890000000000002", message: " " }) ?? "", /empty/);
    assert.equal(instagramCommentReplyProblem({ comment: "17890000000000002", message: "hi" }), null);
  });
});

describe("messages", () => {
  const NOW = Date.parse("2026-12-09T12:00:00Z");

  it("reads conversations, says who is waiting and whether the 24-hour window is open", async () => {
    const { fetch, calls } = routedFetch((url) => {
      const p = url.pathname.replace(/^\/v\d+\.\d+/, "");
      if (p === "/me") return { body: { username: "cafe_shop" } };
      if (p === "/me/conversations") {
        return {
          body: {
            data: [
              {
                id: "t1",
                updated_time: "2026-12-07T09:00:00+0000",
                participants: { data: [{ id: "u-shop", username: "cafe_shop" }, { id: "1784", username: "old_friend" }] },
                messages: {
                  data: [{ id: "x1", created_time: "2026-12-07T09:00:00+0000", from: { id: "1784", username: "old_friend" }, message: "hi" }],
                },
              },
              {
                id: "t2",
                updated_time: "2026-12-09T11:00:00+0000",
                participants: { data: [{ id: "u-shop", username: "cafe_shop" }, { id: "5551", username: "amy" }] },
                messages: {
                  data: [
                    { id: "y2", created_time: "2026-12-09T11:00:00+0000", from: { id: "5551", username: "amy" }, message: "Table for 2?" },
                    { id: "y1", created_time: "2026-12-09T10:00:00+0000", from: { id: "u-shop", username: "cafe_shop" }, message: "Hello!" },
                  ],
                },
              },
            ],
          },
        };
      }
      throw new Error(`unexpected ${p}`);
    });
    const result = await instagramMessages(CREDS, {}, { fetchImpl: fetch, now: NOW });
    const conversations = calls.find((call) => path(call) === "/me/conversations")!;
    assert.equal(conversations.url.searchParams.get("platform"), "instagram");
    const amy = result.conversations.find((c) => c.id === "t2")!;
    assert.deepEqual(amy.with, { id: "5551", username: "amy" });
    assert.equal(amy.waitingForReply, true);
    assert.equal(amy.replyWindowOpen, true);
    assert.deepEqual(amy.messages.map((m) => [m.id, m.from]), [
      ["y1", "account"],
      ["y2", "them"],
    ]);
    const old = result.conversations.find((c) => c.id === "t1")!;
    assert.equal(old.replyWindowOpen, false);
  });

  it("reads each message when Instagram hands back ids only", async () => {
    const { fetch } = routedFetch((url) => {
      const p = url.pathname.replace(/^\/v\d+\.\d+/, "");
      if (p === "/me") return { body: { username: "cafe_shop" } };
      if (p === "/me/conversations") {
        return { body: { data: [{ id: "t1", participants: { data: [] }, messages: { data: [{ id: "m1" }] } }] } };
      }
      if (p === "/m1") return { body: { id: "m1", created_time: "2026-12-09T11:30:00+0000", from: { id: "77", username: "zoe" }, message: "Hi" } };
      throw new Error(`unexpected ${p}`);
    });
    const result = await instagramMessages(CREDS, {}, { fetchImpl: fetch, now: NOW });
    assert.deepEqual(result.conversations[0]!.with, { id: "77", username: "zoe" });
    assert.equal(result.conversations[0]!.messages[0]!.text, "Hi");
  });

  it("sends a message as JSON to the person, or a private reply to a comment", async () => {
    const direct = fakeFetch([{ body: { recipient_id: "5551", message_id: "mid.1" } }]);
    assert.deepEqual(await sendInstagramMessage(CREDS, { to: "5551000", message: "Yes, see you at 7" }, direct.fetch), {
      id: "mid.1",
      to: "5551",
      kind: "message",
    });
    assert.equal(path(direct.calls[0]!), `/${CREDS.userId}/messages`);
    assert.equal(direct.calls[0]!.headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(String(direct.calls[0]!.body)), {
      recipient: { id: "5551000" },
      message: { text: "Yes, see you at 7" },
    });

    const privately = fakeFetch([{ body: { message_id: "mid.2" } }]);
    const sent = await sendInstagramMessage(CREDS, { comment: "17890000000000002", message: "Sent you the menu" }, privately.fetch);
    assert.equal(sent.kind, "private_reply");
    assert.deepEqual(JSON.parse(String(privately.calls[0]!.body)).recipient, { comment_id: "17890000000000002" });
  });

  it("checks a message before sending it", () => {
    assert.match(instagramMessageSendProblem({ message: "hi" }) ?? "", /exactly one/);
    assert.match(instagramMessageSendProblem({ to: "@amy", message: "hi" }) ?? "", /not their @username/);
    assert.match(instagramMessageSendProblem({ to: "5551000", message: "x".repeat(1_001) }) ?? "", /1,000/);
    assert.equal(instagramMessageSendProblem({ to: "5551000", message: "hi" }), null);
  });
});

// 2026-12-09: the agent reads and drafts, and the person says yes first.
describe("who may send replies and messages", () => {
  it("a member in their own chat or a group may", () => {
    assert.equal(instagramSendRefusal(turn({ user_id: MEMBER, session_id: "s1" })), null);
    for (const trigger_kind of ["feed_channel", "project_topic", "project_artifact", "chat"]) {
      assert.equal(instagramSendRefusal(turn({ user_id: MEMBER, trigger_kind })), null, trigger_kind);
    }
  });

  it("a task's run may not: it reports drafts instead", () => {
    assert.match(instagramSendRefusal(turn({ owner_user_id: MEMBER, trigger_kind: "task_ticket" })) ?? "", /draft reply/);
  });

  it("another agent's run, a schedule, a visitor or a test may not", () => {
    for (const trigger_kind of ["agent_dispatch", "schedule", "drive_watch"]) {
      assert.ok(instagramSendRefusal(turn({ user_id: MEMBER, trigger_kind })), trigger_kind);
    }
    assert.ok(instagramSendRefusal(turn({ user_id: MEMBER, visitor_turn: true })));
    assert.ok(instagramSendRefusal(turn({ user_id: MEMBER, assessment_mode: true })));
    assert.ok(instagramSendRefusal(turn({ user_id: MEMBER, eval_run_id: "e1" })));
  });

  it("a chat-app message with no member behind it may not", () => {
    assert.match(instagramSendRefusal(turn({ channel: "lark" })) ?? "", /No member/);
  });

  it("the send tools refuse before they read any credentials", async () => {
    const context = turn({ owner_user_id: MEMBER, trigger_kind: "task_ticket", agent_slug: "isla" });
    await assert.rejects(
      instagramCommentReplyTool.execute!({ comment: "17890000000000002", message: "hi" }, context as never) as Promise<unknown>,
      /task's run/,
    );
    await assert.rejects(
      instagramMessageSendTool.execute!({ to: "5551000", message: "hi" }, context as never) as Promise<unknown>,
      /task's run/,
    );
  });
});
