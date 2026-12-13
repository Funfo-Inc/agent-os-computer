import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { agentScopedSecretKey } from "../secrets.js";
import { TOOL_AUTH_REQUIREMENTS } from "./auth-requirements.js";
import {
  FACEBOOK_GRAPH_BASE,
  FACEBOOK_VIDEO_BASE,
  FacebookApiError,
  appSecretProof,
  describeFacebookError,
  facebookRequest,
  facebookSecretName,
  parseFacebookObjectId,
  pickFacebookCredentials,
  type FacebookCredentials,
  type FetchLike,
} from "./facebook-api.js";
import {
  FACEBOOK_TOOL_IDS,
  deleteFacebookPost,
  facebookCommentReplyProblem,
  facebookComments,
  facebookHoursParam,
  facebookPageUpdateProblem,
  facebookPostProblem,
  publishFacebookPost,
  replyToFacebookComment,
  updateFacebookPage,
} from "./facebook.js";

const CREDS: FacebookCredentials = {
  appId: "1234567890123456",
  appSecret: "app-secret",
  pageId: "111",
  pageToken: "page-token",
};

type Call = { url: URL; method: string; body: unknown };

/** A fetch that records each call and answers from `answers` in order (the last one repeats). */
function fakeFetch(answers: Array<{ status?: number; body: unknown }>): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  let index = 0;
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url: new URL(url), method: init.method ?? "GET", body: init.body });
    const answer = answers[Math.min(index, answers.length - 1)]!;
    index += 1;
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 });
  };
  return { fetch, calls };
}

function form(call: Call): URLSearchParams {
  assert.ok(call.body instanceof URLSearchParams, "expected a URL-encoded body");
  return call.body;
}

function multipart(call: Call): FormData {
  assert.ok(call.body instanceof FormData, "expected a multipart body");
  return call.body;
}

describe("facebook credentials", () => {
  // Two-package contract: the control plane writes `FACEBOOK_PAGE_TOKEN__<SLUG>`
  // (agentScopedRuntimeSecretKey) and these tools read it. Its own test pins
  // the same literal.
  it("names per-agent secrets like the rest of the store", () => {
    assert.equal(facebookSecretName("FACEBOOK_PAGE_TOKEN", "social-fb-c639fcc9"), "FACEBOOK_PAGE_TOKEN__SOCIAL_FB_C639FCC9");
    assert.equal(
      facebookSecretName("FACEBOOK_APP_SECRET", "facebook-fumi"),
      agentScopedSecretKey("FACEBOOK_APP_SECRET", "facebook-fumi"),
    );
  });

  it("needs all four values of the calling agent, and never another agent's", () => {
    const env = {
      FACEBOOK_APP_ID__FB: "1",
      FACEBOOK_APP_SECRET__FB: "s",
      FACEBOOK_PAGE_ID__FB: "111",
      FACEBOOK_PAGE_TOKEN__FB: "t",
    };
    assert.deepEqual(pickFacebookCredentials(env, "fb"), { appId: "1", appSecret: "s", pageId: "111", pageToken: "t" });
    assert.equal(pickFacebookCredentials(env, "other"), null);
    assert.equal(pickFacebookCredentials({ ...env, FACEBOOK_PAGE_TOKEN__FB: " " }, "fb"), null);
    assert.equal(pickFacebookCredentials(env, null), null);
  });

  it("signs every call with appsecret_proof (HMAC-SHA256 of the token, keyed by the app secret)", () => {
    assert.equal(
      appSecretProof("page-token", "app-secret"),
      "d8b448b9cc7d64c51098271805b3cc20b5b715e52bd587eb71b610259587c856",
    );
  });

  it("sends every facebook_* tool through the `facebook` lane", () => {
    for (const toolId of FACEBOOK_TOOL_IDS) {
      assert.equal(TOOL_AUTH_REQUIREMENTS[toolId]?.lane, "facebook", toolId);
    }
  });
});

describe("facebookRequest", () => {
  it("puts the Page token and the proof in the query of a read", async () => {
    const { fetch, calls } = fakeFetch([{ body: { id: "111" } }]);
    await facebookRequest(CREDS, { method: "GET", path: "/111", query: { fields: "id,name" } }, fetch);
    const url = calls[0]!.url;
    assert.equal(`${url.origin}${url.pathname}`, `${FACEBOOK_GRAPH_BASE}/111`);
    assert.equal(url.searchParams.get("fields"), "id,name");
    assert.equal(url.searchParams.get("access_token"), "page-token");
    assert.equal(url.searchParams.get("appsecret_proof"), appSecretProof("page-token", "app-secret"));
  });

  it("puts them in the body of a write, not the address", async () => {
    const { fetch, calls } = fakeFetch([{ body: { id: "111_1" } }]);
    await facebookRequest(CREDS, { method: "POST", path: "/111/feed", form: { message: "hi" } }, fetch);
    assert.equal(calls[0]!.url.searchParams.get("access_token"), null);
    const body = form(calls[0]!);
    assert.equal(body.get("message"), "hi");
    assert.equal(body.get("access_token"), "page-token");
    assert.ok(body.get("appsecret_proof"));
  });

  it("turns a Graph error into the step the person has to take", async () => {
    const { fetch } = fakeFetch([
      { status: 400, body: { error: { message: "Error validating access token", code: 190, error_subcode: 460 } } },
    ]);
    await assert.rejects(
      facebookRequest(CREDS, { method: "GET", path: "/111" }, fetch),
      (error: unknown) =>
        error instanceof FacebookApiError && /password was changed/.test(error.message) && /lane 'facebook'/.test(error.message),
    );
  });

  it("says a write that didn't finish may have gone through", async () => {
    const fetch: FetchLike = async () => {
      throw new Error("socket hang up");
    };
    await assert.rejects(
      facebookRequest(CREDS, { method: "POST", path: "/111/feed", form: { message: "hi" } }, fetch),
      /may or may not have gone through.*facebook_posts/,
    );
  });
});

describe("describeFacebookError", () => {
  it("names the missing permission", () => {
    const error = describeFacebookError(403, {
      error: { message: "(#200) The permission(s) pages_manage_posts are not available", code: 200 },
    });
    assert.match(error.message, /`pages_manage_posts`/);
  });

  it("tells spam holds, duplicates and rate limits apart", () => {
    assert.match(describeFacebookError(400, { error: { message: "blocked", code: 368 } }).message, /possible spam/);
    assert.match(describeFacebookError(400, { error: { message: "Duplicate status message", code: 506 } }).message, /duplicate/);
    assert.match(describeFacebookError(400, { error: { message: "limit", code: 32 } }).message, /rate limit/);
    assert.match(describeFacebookError(500, { error: { message: "unknown", code: 2 } }).message, /temporary problem/);
  });

  // A connection that worked and stopped: the Meta app is still the person's,
  // so the agent is sent to the walkthrough's last step, never to the start
  // (the `facebook-setup` skill, "When the connection stops working").
  it("a dead token asks for a fresh one, not a new Meta app", () => {
    for (const subcode of [460, 458, 463, undefined]) {
      const { message } = describeFacebookError(400, {
        error: { message: "Error validating access token", code: 190, error_subcode: subcode },
      });
      assert.match(message, /stopped working/, String(subcode));
      assert.match(message, /only a fresh token/, String(subcode));
      assert.match(message, /`facebook-setup`/, String(subcode));
      assert.match(message, /same App ID and App Secret/, String(subcode));
    }
    assert.match(
      describeFacebookError(400, { error: { message: "x", code: 190, error_subcode: 460 } }).message,
      /password was changed/,
    );
  });

  it("a missing permission points at the two steps that add one", () => {
    const { message } = describeFacebookError(403, {
      error: { message: "(#200) Requires pages_manage_engagement", code: 200 },
    });
    assert.match(message, /steps 3 and 6 of the `facebook-setup` skill/);
  });
});

describe("parseFacebookObjectId", () => {
  it("takes ids and the links that spell one out", () => {
    assert.equal(parseFacebookObjectId("111_222"), "111_222");
    assert.equal(parseFacebookObjectId(" 333 "), "333");
    assert.equal(parseFacebookObjectId("https://www.facebook.com/permalink.php?story_fbid=222&id=111"), "111_222");
    assert.equal(parseFacebookObjectId("https://www.facebook.com/MyPage/posts/1234567890", "111"), "111_1234567890");
    assert.equal(parseFacebookObjectId("https://www.facebook.com/MyPage/videos/9876543210/"), "9876543210");
    assert.equal(parseFacebookObjectId("https://www.facebook.com/photo/?fbid=55555"), "55555");
  });

  it("refuses share links and other sites", () => {
    assert.equal(parseFacebookObjectId("https://www.facebook.com/MyPage/posts/pfbid02abc"), null);
    assert.equal(parseFacebookObjectId("https://example.com/posts/1234567890"), null);
    assert.equal(parseFacebookObjectId("hello"), null);
  });
});

describe("facebookPostProblem", () => {
  it("lets a post out only when Facebook would take it", () => {
    assert.equal(facebookPostProblem({ message: "hello" }), null);
    assert.equal(facebookPostProblem({ message: "", images: ["a.png"] }), null);
    assert.equal(facebookPostProblem({ message: "see", link: "https://example.com" }), null);
    assert.match(facebookPostProblem({ message: " " }) ?? "", /empty/);
    assert.match(facebookPostProblem({ message: "x", images: ["a.png"], video: "b.mp4" }) ?? "", /not both/);
    assert.match(facebookPostProblem({ message: "x", link: "https://e.com", images: ["a.png"] }) ?? "", /preview card/);
    assert.match(facebookPostProblem({ message: "x", link: "example.com" }) ?? "", /https/);
    assert.match(facebookPostProblem({ message: "x", images: ["a.pdf"] }) ?? "", /isn't a photo/);
    assert.match(facebookPostProblem({ message: "x", video: "clip.gif" }) ?? "", /isn't a video/);
    assert.match(facebookPostProblem({ message: "a".repeat(63_207) }) ?? "", /limit/);
  });
});

describe("publishFacebookPost", () => {
  const permalinkAnswer = { body: { permalink_url: "https://www.facebook.com/page/posts/pfbid0x" } };

  it("posts text to the Page's feed and returns the post's link", async () => {
    const { fetch, calls } = fakeFetch([{ body: { id: "111_9" } }, permalinkAnswer]);
    const result = await publishFacebookPost(CREDS, { message: "Hello" }, {}, fetch);
    assert.deepEqual(result, { id: "111_9", url: "https://www.facebook.com/page/posts/pfbid0x", kind: "text", processing: false });
    assert.equal(calls[0]!.url.pathname, "/v25.0/111/feed");
    assert.equal(form(calls[0]!).get("message"), "Hello");
    assert.equal(calls[1]!.url.pathname, "/v25.0/111_9");
  });

  it("shares a link with its preview card", async () => {
    const { fetch, calls } = fakeFetch([{ body: { id: "111_9" } }, permalinkAnswer]);
    const result = await publishFacebookPost(CREDS, { message: "Read this", link: "https://example.com/a" }, {}, fetch);
    assert.equal(result.kind, "link");
    assert.equal(form(calls[0]!).get("link"), "https://example.com/a");
  });

  it("posts one photo as a photo post, captioned with the text", async () => {
    const { fetch, calls } = fakeFetch([{ body: { id: "77", post_id: "111_77" } }, permalinkAnswer]);
    const image = { bytes: Buffer.from("png"), mime: "image/png", name: "a.png" };
    const result = await publishFacebookPost(CREDS, { message: "Look" }, { images: [image] }, fetch);
    assert.equal(result.id, "111_77");
    assert.equal(result.kind, "photo");
    const body = multipart(calls[0]!);
    assert.equal(calls[0]!.url.pathname, "/v25.0/111/photos");
    assert.equal(body.get("message"), "Look");
    assert.ok(body.get("source") instanceof Blob);
    assert.equal(body.get("access_token"), "page-token");
  });

  it("uploads several photos unpublished, then attaches them to one post", async () => {
    const { fetch, calls } = fakeFetch([
      { body: { id: "p1" } },
      { body: { id: "p2" } },
      { body: { id: "111_5" } },
      permalinkAnswer,
    ]);
    const images = ["a.png", "b.jpg"].map((name) => ({ bytes: Buffer.from(name), mime: "image/png", name }));
    const result = await publishFacebookPost(CREDS, { message: "Two" }, { images }, fetch);
    assert.equal(result.kind, "photos");
    assert.equal(multipart(calls[0]!).get("published"), "false");
    assert.equal(multipart(calls[1]!).get("published"), "false");
    const feed = form(calls[2]!);
    assert.equal(calls[2]!.url.pathname, "/v25.0/111/feed");
    assert.equal(feed.get("attached_media[0]"), JSON.stringify({ media_fbid: "p1" }));
    assert.equal(feed.get("attached_media[1]"), JSON.stringify({ media_fbid: "p2" }));
    assert.equal(feed.get("message"), "Two");
  });

  it("uploads a video to Meta's video host, described by the text", async () => {
    const { fetch, calls } = fakeFetch([{ body: { id: "v1" } }, { body: { permalink_url: "/page/videos/v1/" } }]);
    const video = { file: new Blob(["mp4"], { type: "video/mp4" }), name: "clip.mp4", bytes: 3 };
    const result = await publishFacebookPost(CREDS, { message: "Watch", video_title: "Launch" }, { video }, fetch);
    assert.deepEqual(result, { id: "v1", url: "https://www.facebook.com/page/videos/v1/", kind: "video", processing: true });
    assert.equal(`${calls[0]!.url.origin}${calls[0]!.url.pathname}`, `${FACEBOOK_VIDEO_BASE}/111/videos`);
    const body = multipart(calls[0]!);
    assert.equal(body.get("description"), "Watch");
    assert.equal(body.get("title"), "Launch");
  });

  it("still returns a link when Facebook won't say the permalink", async () => {
    const { fetch } = fakeFetch([{ body: { id: "111_9" } }, { status: 400, body: { error: { message: "nope", code: 100 } } }]);
    const result = await publishFacebookPost(CREDS, { message: "Hello" }, {}, fetch);
    assert.equal(result.url, "https://www.facebook.com/111_9");
  });
});

describe("comments", () => {
  it("leaves out the Page's own comments and lists the unanswered ones first", async () => {
    const { fetch, calls } = fakeFetch([
      {
        body: {
          data: [
            { id: "9_1", message: "answered", from: { id: "u1", name: "Aki" }, comments: { data: [{ from: { id: "111" } }] } },
            { id: "9_2", message: "from the page", from: { id: "111", name: "Page" } },
            { id: "9_3", message: "waiting", from: { id: "u2", name: "Ben" }, comments: { data: [{ from: { id: "u3" } }] } },
          ],
        },
      },
    ]);
    const result = await facebookComments(CREDS, { post: "111_9" }, fetch);
    assert.equal(calls[0]!.url.pathname, "/v25.0/111_9/comments");
    assert.deepEqual(
      result.comments.map((comment) => [comment.id, comment.author, comment.pageReplied]),
      [
        ["9_3", "Ben", false],
        ["9_1", "Aki", true],
      ],
    );
  });

  it("replies to a comment as the Page", async () => {
    const { fetch, calls } = fakeFetch([{ body: { id: "9_3_1" } }]);
    const result = await replyToFacebookComment(CREDS, { comment: "9_3", message: "Thanks!" }, fetch);
    assert.deepEqual(result, { id: "9_3_1", inReplyTo: "9_3" });
    assert.equal(calls[0]!.url.pathname, "/v25.0/9_3/comments");
    assert.equal(form(calls[0]!).get("message"), "Thanks!");
  });

  it("checks a reply before sending it", () => {
    assert.equal(facebookCommentReplyProblem({ comment: "9_3", message: "ok" }), null);
    assert.match(facebookCommentReplyProblem({ comment: "nope", message: "ok" }) ?? "", /comment id/);
    assert.match(facebookCommentReplyProblem({ comment: "9_3", message: " " }) ?? "", /empty/);
  });
});

describe("deleteFacebookPost", () => {
  it("deletes by id", async () => {
    const { fetch, calls } = fakeFetch([{ body: { success: true } }]);
    assert.deepEqual(await deleteFacebookPost(CREDS, "111_9", fetch), { deleted: true, id: "111_9" });
    assert.equal(calls[0]!.method, "DELETE");
    assert.equal(calls[0]!.url.pathname, "/v25.0/111_9");
  });

  it("refuses a share link it can't read an id from, without calling Facebook", async () => {
    const { fetch, calls } = fakeFetch([{ body: { success: true } }]);
    await assert.rejects(deleteFacebookPost(CREDS, "https://www.facebook.com/x/posts/pfbid02abc", fetch), /pfbid/);
    assert.equal(calls.length, 0);
  });
});

describe("facebook_page_update", () => {
  it("checks a change before sending it", () => {
    assert.equal(facebookPageUpdateProblem({ about: "Fresh coffee, every morning." }), null);
    assert.match(facebookPageUpdateProblem({}) ?? "", /Nothing to change/);
    assert.match(facebookPageUpdateProblem({ about: "a".repeat(101) }) ?? "", /allows 100/);
    assert.match(facebookPageUpdateProblem({ website: "example.com" }) ?? "", /https/);
    assert.match(facebookPageUpdateProblem({ email: "not-an-email" }) ?? "", /isn't an email/);
    assert.match(facebookPageUpdateProblem({ hours: { mon: [{ open: "9am", close: "18:00" }] } }) ?? "", /HH:MM/);
    assert.match(facebookPageUpdateProblem({ cover: "cover.pdf" }) ?? "", /isn't an image/);
  });

  it("spells opening hours the way Facebook stores them", () => {
    assert.deepEqual(
      facebookHoursParam({
        sat: [{ open: "10:00", close: "16:00" }],
        mon: [
          { open: "09:00", close: "12:00" },
          { open: "13:00", close: "18:00" },
        ],
      }),
      {
        mon_1_open: "09:00",
        mon_1_close: "12:00",
        mon_2_open: "13:00",
        mon_2_close: "18:00",
        sat_1_open: "10:00",
        sat_1_close: "16:00",
      },
    );
  });

  it("changes the text fields in one call, then the cover and the profile picture through unpublished uploads", async () => {
    const { fetch, calls } = fakeFetch([
      { body: { success: true } },
      { body: { id: "cover-photo" } },
      { body: { success: true } },
      { body: { id: "profile-photo" } },
      { body: { images: [{ source: "https://scontent.example/small.png", width: 100 }, { source: "https://scontent.example/big.png", width: 400 }] } },
      { body: { success: true } },
    ]);
    const image = (name: string) => ({ bytes: Buffer.from(name), mime: "image/png", name });
    const result = await updateFacebookPage(
      CREDS,
      {
        about: "Fresh coffee",
        website: "https://example.com",
        email: "hello@example.com",
        hours: { mon: [{ open: "09:00", close: "18:00" }] },
        cover_focus: 30,
      },
      { cover: image("cover.png"), profilePicture: image("profile.png") },
      fetch,
    );
    assert.deepEqual(result.changed, ["about", "website", "email", "hours", "cover", "profile_picture"]);

    const info = form(calls[0]!);
    assert.equal(calls[0]!.url.pathname, "/v25.0/111");
    assert.equal(info.get("about"), "Fresh coffee");
    assert.equal(info.get("emails"), JSON.stringify(["hello@example.com"]));
    assert.equal(info.get("hours"), JSON.stringify({ mon_1_open: "09:00", mon_1_close: "18:00" }));

    assert.equal(multipart(calls[1]!).get("published"), "false");
    const cover = form(calls[2]!);
    assert.equal(cover.get("cover"), "cover-photo");
    assert.equal(cover.get("offset_y"), "30");
    assert.equal(cover.get("no_feed_story"), "true");

    assert.equal(multipart(calls[3]!).get("published"), "false");
    assert.equal(calls[4]!.url.pathname, "/v25.0/profile-photo");
    assert.equal(calls[5]!.url.pathname, "/v25.0/111/picture");
    assert.equal(form(calls[5]!).get("picture"), "https://scontent.example/big.png");
  });

  it("says which permission is missing when the token can't change the Page", async () => {
    const { fetch } = fakeFetch([
      { status: 403, body: { error: { message: "(#283) Requires pages_manage_metadata permission to manage the object", code: 283 } } },
    ]);
    await assert.rejects(updateFacebookPage(CREDS, { about: "x" }, {}, fetch), /`pages_manage_metadata`/);
  });
});
