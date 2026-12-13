import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { agentScopedSecretKey } from "../secrets.js";
import { TOOL_AUTH_REQUIREMENTS } from "./auth-requirements.js";
import {
  describeXError,
  oauth1Header,
  parseXPostId,
  pickXCredentials,
  xSecretName,
  xTextHasLink,
  xUserIdFromAccessToken,
  xWeightedLength,
  type FetchLike,
  type XCredentials,
} from "./x-api.js";
import {
  X_TOOL_IDS,
  callingAgentSlug,
  estimateXPostCost,
  groupDmConversations,
  publishXPosts,
  sendXDm,
  xDeletePostTool,
  xDmSendProblem,
  xDmSendTool,
  xDms,
  xMentions,
  xPostProblem,
  xPostTool,
} from "./x.js";

const CREDS: XCredentials = {
  apiKey: "key",
  apiSecret: "secret",
  accessToken: "1234567890-abcdef",
  accessTokenSecret: "token-secret",
};

describe("x credentials", () => {
  // Two-package contract: the control plane writes `X_API_KEY__<SLUG>`
  // (agentScopedRuntimeSecretKey) and these tools read it. Its own test pins
  // the same literal.
  it("names per-agent secrets like the rest of the store", () => {
    assert.equal(xSecretName("X_API_KEY", "social-x-c639fcc9"), "X_API_KEY__SOCIAL_X_C639FCC9");
    assert.equal(
      xSecretName("X_ACCESS_TOKEN_SECRET", "x-xavi"),
      agentScopedSecretKey("X_ACCESS_TOKEN_SECRET", "x-xavi"),
    );
  });

  it("needs all four keys of the calling agent, and never another agent's", () => {
    const env = {
      X_API_KEY__X_XAVI: "k",
      X_API_SECRET__X_XAVI: "s",
      X_ACCESS_TOKEN__X_XAVI: "1-t",
      X_ACCESS_TOKEN_SECRET__X_XAVI: "ts",
    };
    assert.deepEqual(pickXCredentials(env, "x-xavi"), {
      apiKey: "k",
      apiSecret: "s",
      accessToken: "1-t",
      accessTokenSecret: "ts",
    });
    assert.equal(pickXCredentials(env, "someone-else"), null);
    assert.equal(pickXCredentials({ ...env, X_API_SECRET__X_XAVI: " " }, "x-xavi"), null);
    assert.equal(pickXCredentials(env, null), null);
  });

  it("reads the user id off an OAuth 1.0a access token", () => {
    assert.equal(xUserIdFromAccessToken("370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb"), "370773112");
    assert.equal(xUserIdFromAccessToken("not-a-user-token"), null);
  });

  it("prefers the slug bound at resolve time over the caller's agent id", () => {
    const bound = { requestContext: { get: (key: string) => (key === "agent_slug" ? "x-xavi" : undefined) }, agent: { agentId: "leader" } };
    assert.equal(callingAgentSlug(bound), "x-xavi");
    assert.equal(callingAgentSlug({ agent: { agentId: "x-xavi" } }), "x-xavi");
    assert.equal(callingAgentSlug(undefined), null);
  });
});

describe("oauth1Header", () => {
  // The worked example from X's "Creating a signature" page.
  it("matches X's published signature", () => {
    const header = oauth1Header({
      method: "POST",
      url: "https://api.twitter.com/1.1/statuses/update.json?include_entities=true",
      params: { status: "Hello Ladies + Gentlemen, a signed OAuth request!" },
      credentials: {
        apiKey: "xvz1evFS4wEEPTGEFPHBog",
        apiSecret: "kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw",
        accessToken: "370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb",
        accessTokenSecret: "LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE",
      },
      nonce: "kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg",
      timestamp: "1318622958",
    });
    assert.match(header, /^OAuth /);
    assert.ok(header.includes(`oauth_signature="${encodeURIComponent("hCtSmYh+iHYCEqBWrE7C7hYmtUk=")}"`), header);
    assert.ok(header.includes('oauth_consumer_key="xvz1evFS4wEEPTGEFPHBog"'));
    assert.ok(!header.includes("status="), "body params are signed but never sent in the header");
  });
});

describe("post length", () => {
  it("counts Latin as 1, CJK and emoji as 2, links as 23", () => {
    assert.equal(xWeightedLength("hello"), 5);
    assert.equal(xWeightedLength("こんにちは"), 10);
    assert.equal(xWeightedLength("👍"), 2);
    assert.equal(xWeightedLength("👨‍👩‍👧"), 2, "a joined emoji is one emoji");
    assert.equal(xWeightedLength("see https://example.com/a/very/long/path?with=query"), 4 + 23);
    assert.equal(xWeightedLength("“quotes” — dash"), 15);
  });

  it("fits 140 Japanese characters but not 141 on a standard account", () => {
    assert.equal(xPostProblem({ posts: ["あ".repeat(140)] }), null);
    assert.match(xPostProblem({ posts: ["あ".repeat(141)] }) ?? "", /282 characters/);
    assert.equal(xPostProblem({ posts: ["あ".repeat(141)], long_post: true }), null);
  });

  it("names the thread part that is too long or empty", () => {
    assert.match(xPostProblem({ posts: ["ok", "x".repeat(281)] }) ?? "", /^Post 2 of the thread/);
    assert.match(xPostProblem({ posts: ["  "] }) ?? "", /empty/);
    assert.equal(xPostProblem({ posts: [""], images: ["a.png"] }), null, "an image-only post is fine");
    assert.match(xPostProblem({ posts: ["hi"], reply_to: "nonsense" }) ?? "", /reply_to/);
  });
});

describe("links and ids", () => {
  it("spots links, including bare domains X links on its own", () => {
    assert.ok(xTextHasLink("read https://t.co/abc"));
    assert.ok(xTextHasLink("details at example.com/launch"));
    assert.ok(!xTextHasLink("Launch day! 3.5 stars, e.g. not a link"));
  });

  it("reads post ids from ids and links", () => {
    assert.equal(parseXPostId("1799999999999999999"), "1799999999999999999");
    assert.equal(parseXPostId("https://x.com/brand/status/1799999999999999999?s=20"), "1799999999999999999");
    assert.equal(parseXPostId("https://twitter.com/i/web/status/123"), "123");
    assert.equal(parseXPostId("https://x.com/brand"), null);
  });

  it("estimates what X bills", () => {
    assert.equal(estimateXPostCost(["one"], false), 0.015);
    assert.equal(estimateXPostCost(["reply to a mention"], true), 0.01);
    assert.equal(estimateXPostCost(["with https://a.co"], false), 0.2);
    assert.equal(estimateXPostCost(["a", "b", "c"], false), 0.045);
  });
});

describe("describeXError", () => {
  it("tells the person exactly where to fix what they can fix", () => {
    assert.match(describeXError(401, { title: "Unauthorized" }).message, /paste fresh keys/);
    assert.match(
      describeXError(403, {
        type: "https://api.twitter.com/2/problems/oauth1-permissions",
        detail: "Your client app is not configured with the appropriate oauth1 app permissions for this endpoint.",
      }).message,
      /REGENERATE the Access Token.*Direct Messages|Direct Messages.*REGENERATE the Access Token/s,
    );
    assert.match(
      describeXError(403, { detail: "You are not allowed to create a Tweet with duplicate content." }).message,
      /duplicate/,
    );
    assert.match(describeXError(402, {}).message, /no credits left/);
    assert.match(describeXError(429, { type: "https://api.x.com/2/problems/usage-capped" }).message, /spending limit/);
    assert.match(
      describeXError(429, { errors: [{ code: 88, message: "Rate limit exceeded" }] }, "1900000000").message,
      /after 2030-03-17/,
    );
  });
});

/** A fake X that records requests and answers from a script. */
function fakeX(answers: Array<{ status: number; body: unknown }>) {
  const requests: Array<{ url: string; method: string; body: unknown; auth: string }> = [];
  const fetchImpl: FetchLike = async (url, init) => {
    const headers = init.headers as Record<string, string>;
    requests.push({
      url,
      method: String(init.method),
      body: typeof init.body === "string" ? JSON.parse(init.body) : init.body,
      auth: headers.Authorization ?? "",
    });
    const answer = answers.shift() ?? { status: 500, body: { title: "no scripted answer" } };
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  };
  return { requests, fetchImpl };
}

describe("publishXPosts", () => {
  it("posts a thread, each part replying to the one before", async () => {
    const x = fakeX([
      { status: 201, body: { data: { id: "10", text: "one" } } },
      { status: 201, body: { data: { id: "11", text: "two" } } },
    ]);
    const result = await publishXPosts(CREDS, { posts: ["one", "two"], reply_to: "https://x.com/a/status/9" }, {}, x.fetchImpl);
    assert.deepEqual(result.posted.map((p) => p.id), ["10", "11"]);
    assert.equal(result.failed, null);
    assert.deepEqual(x.requests[0]?.body, { text: "one", reply: { in_reply_to_tweet_id: "9" } });
    assert.deepEqual(x.requests[1]?.body, { text: "two", reply: { in_reply_to_tweet_id: "10" } });
    assert.ok(x.requests.every((r) => r.url === "https://api.x.com/2/tweets" && r.auth.startsWith("OAuth ")));
    assert.equal(result.posted[0]?.url, "https://x.com/i/status/10");
  });

  it("reports the parts already live when a later part fails, instead of throwing them away", async () => {
    const x = fakeX([
      { status: 201, body: { data: { id: "10", text: "one" } } },
      { status: 403, body: { detail: "You are not allowed to create a Tweet with duplicate content." } },
    ]);
    const result = await publishXPosts(CREDS, { posts: ["one", "two", "three"] }, {}, x.fetchImpl);
    assert.deepEqual(result.posted.map((p) => p.id), ["10"]);
    assert.equal(result.failed?.index, 1);
    assert.match(result.failed?.error ?? "", /duplicate/);
    assert.equal(x.requests.length, 2, "stops at the failure");
  });

  it("throws when nothing went out", async () => {
    const x = fakeX([{ status: 401, body: { title: "Unauthorized" } }]);
    await assert.rejects(publishXPosts(CREDS, { posts: ["one"] }, {}, x.fetchImpl), /paste fresh keys/);
  });

  it("uploads images first and attaches them to the first post only", async () => {
    const x = fakeX([
      { status: 200, body: { data: { id: "m1" } } },
      { status: 201, body: { data: { id: "10", text: "pic" } } },
      { status: 201, body: { data: { id: "11", text: "more" } } },
    ]);
    await publishXPosts(
      CREDS,
      { posts: ["pic", "more"] },
      { images: [{ bytes: Buffer.from([0x89, 0x50]), mime: "image/png", name: "a.png" }] },
      x.fetchImpl,
    );
    assert.equal(x.requests[0]?.url, "https://api.x.com/2/media/upload");
    assert.ok(x.requests[0]?.body instanceof FormData);
    assert.deepEqual(x.requests[1]?.body, { text: "pic", media: { media_ids: ["m1"] } });
    assert.deepEqual(x.requests[2]?.body, { text: "more", reply: { in_reply_to_tweet_id: "10" } });
  });
});

describe("xMentions", () => {
  it("reads mentions for the token's account without a /users/me call, with author handles", async () => {
    const x = fakeX([
      {
        status: 200,
        body: {
          data: [{ id: "50", text: "@brand hi", author_id: "7", created_at: "2026-11-08T00:00:00Z", referenced_tweets: [{ type: "replied_to", id: "49" }] }],
          includes: { users: [{ id: "7", username: "fan", name: "A Fan" }] },
          meta: { newest_id: "50" },
        },
      },
    ]);
    const result = await xMentions(CREDS, { since_id: "40" }, x.fetchImpl);
    assert.equal(x.requests.length, 1);
    const url = new URL(x.requests[0]!.url);
    assert.equal(url.pathname, "/2/users/1234567890/mentions");
    assert.equal(url.searchParams.get("since_id"), "40");
    assert.equal(url.searchParams.get("expansions"), "author_id");
    assert.deepEqual(result.mentions[0], {
      id: "50",
      url: "https://x.com/fan/status/50",
      text: "@brand hi",
      author: "@fan",
      authorName: "A Fan",
      createdAt: "2026-11-08T00:00:00Z",
      inReplyToPostId: "49",
      conversationId: null,
    });
    assert.equal(result.newestId, "50");
  });

  it("falls back to the other field parameter name when X rejects one", async () => {
    const x = fakeX([
      { status: 400, body: { errors: [{ message: "The query parameter [tweet.fields] is not one of [post.fields, ...]" }] } },
      { status: 200, body: { data: [], meta: {} } },
    ]);
    await xMentions(CREDS, {}, x.fetchImpl);
    assert.equal(new URL(x.requests[1]!.url).searchParams.has("post.fields"), true);
  });
});

const SELF = "1234567890"; // CREDS' access token user id

describe("direct messages", () => {
  it("groups DM events into conversations, the ones waiting for an answer first", () => {
    const conversations = groupDmConversations(
      [
        // newest first, as X returns them
        { id: "e4", event_type: "MessageCreate", text: "thanks!", sender_id: SELF, dm_conversation_id: `55-${SELF}`, created_at: "2026-11-08T10:00:00Z" },
        { id: "e3", event_type: "MessageCreate", text: "is the shop open sunday?", sender_id: "77", dm_conversation_id: `77-${SELF}`, created_at: "2026-11-08T09:00:00Z" },
        { id: "e2", event_type: "MessageCreate", text: "love the menu", sender_id: "55", dm_conversation_id: `55-${SELF}`, created_at: "2026-11-08T08:00:00Z" },
        { id: "e1", event_type: "ParticipantsJoin", sender_id: "99", dm_conversation_id: "999999999999999" },
      ],
      [
        { id: "55", username: "fan", name: "A Fan" },
        { id: "77", username: "asker", name: "Asker" },
      ],
      SELF,
    );
    assert.equal(conversations.length, 2, "join events are not messages");
    assert.equal(conversations[0]?.conversationId, `77-${SELF}`);
    assert.equal(conversations[0]?.awaitingReply, true);
    assert.deepEqual(conversations[0]?.with, [{ id: "77", username: "asker", name: "Asker" }]);
    assert.equal(conversations[1]?.awaitingReply, false, "we answered last");
    assert.deepEqual(
      conversations[1]?.messages.map((m) => `${m.from}: ${m.text}`),
      ["@fan: love the menu", "you: thanks!"],
      "oldest first, as a chat reads",
    );
  });

  it("reads 20 messages by default, never X's costly 100", async () => {
    const x = fakeX([{ status: 200, body: { data: [], meta: {} } }]);
    const result = await xDms(CREDS, {}, x.fetchImpl);
    const url = new URL(x.requests[0]!.url);
    assert.equal(url.pathname, "/2/dm_events");
    assert.equal(url.searchParams.get("max_results"), "20");
    assert.equal(url.searchParams.get("event_types"), "MessageCreate");
    assert.equal(result.estimatedCostUsd, 0);
  });

  it("answers in a conversation the other person wrote in", async () => {
    const x = fakeX([
      { status: 200, body: { data: [{ id: "e3", sender_id: "77" }] } },
      { status: 201, body: { data: { dm_conversation_id: `77-${SELF}`, dm_event_id: "e9" } } },
    ]);
    const result = await sendXDm(CREDS, { conversation_id: `77-${SELF}`, text: "Yes, 10–17h." }, {}, x.fetchImpl);
    assert.equal(new URL(x.requests[0]!.url).pathname, `/2/dm_conversations/77-${SELF}/dm_events`);
    assert.equal(x.requests[1]?.url, `https://api.x.com/2/dm_conversations/77-${SELF}/messages`);
    assert.deepEqual(x.requests[1]?.body, { text: "Yes, 10–17h." });
    assert.deepEqual(result, { sent: true, to: `77-${SELF}`, conversationId: `77-${SELF}`, messageId: "e9" });
  });

  it("refuses to message someone who never wrote to the account, before sending anything", async () => {
    const x = fakeX([
      { status: 200, body: { data: { id: "88", username: "stranger" } } },
      { status: 200, body: { data: [{ id: "e1", sender_id: SELF }] } },
    ]);
    await assert.rejects(sendXDm(CREDS, { to: "@stranger", text: "hi" }, {}, x.fetchImpl), /hasn't messaged the account/);
    assert.equal(x.requests.length, 2, "looked up and checked, never posted");
    assert.equal(new URL(x.requests[0]!.url).pathname, "/2/users/by/username/stranger");
  });

  it("attaches one image as a DM image", async () => {
    const x = fakeX([
      { status: 200, body: { data: [{ id: "e3", sender_id: "77" }] } },
      { status: 200, body: { data: { id: "m1" } } },
      { status: 201, body: { data: { dm_conversation_id: "c", dm_event_id: "e9" } } },
    ]);
    await sendXDm(CREDS, { to: "77", text: "here", image: "a.png" }, { image: { bytes: Buffer.from([1]), mime: "image/png", name: "a.png" } }, x.fetchImpl);
    const form = x.requests[1]?.body as FormData;
    assert.equal(form.get("media_category"), "dm_image");
    assert.deepEqual(x.requests[2]?.body, { text: "here", attachments: [{ media_id: "m1" }] });
  });

  it("checks a DM before the approval card", () => {
    assert.match(xDmSendProblem({ text: "hi" }) ?? "", /exactly one of/);
    assert.match(xDmSendProblem({ to: "@a", conversation_id: "1-2", text: "hi" }) ?? "", /exactly one of/);
    assert.match(xDmSendProblem({ to: "@a", text: " " }) ?? "", /empty/);
    assert.equal(xDmSendProblem({ to: "@a", text: "hi" }), null);
  });

  it("explains a recipient who doesn't take DMs", () => {
    assert.match(
      describeXError(403, { type: "https://api.x.com/2/problems/dm-recipient-not-accepting", title: "Forbidden" }).message,
      /doesn't accept DMs/,
    );
  });
});

describe("x tool wiring", () => {
  it("executes authorized writes without suspending", async () => {
    assert.equal(xDeletePostTool.requireApproval, false);
    assert.equal(xDmSendTool.requireApproval, false, "confirmation never suspends a tool");
    assert.equal(xPostTool.requireApproval, false, "confirmation never suspends a tool");

  });

  it("puts every X tool on the x lane", () => {
    for (const id of X_TOOL_IDS) {
      assert.equal(TOOL_AUTH_REQUIREMENTS[id]?.lane, "x", id);
      assert.equal(TOOL_AUTH_REQUIREMENTS[id]?.kind, "connection", id);
    }
  });
});
