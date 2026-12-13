import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  INSTAGRAM_TOKEN_LIFETIME_MS,
  connectInstagramAccount,
  instagramAccountFromSource,
  instagramSourceStamp,
  instagramTokenExpiry,
  parseInstagramToken,
  type FetchLike,
} from "./instagram-auth-parse";

const TOKEN = `IGAA${"x".repeat(150)}`;

/** Answers by path; records which paths were asked. */
function routed(answers: Record<string, { status?: number; body: unknown }>): { fetch: FetchLike; paths: string[] } {
  const paths: string[] = [];
  return {
    paths,
    fetch: async (url) => {
      const parsed = new URL(url);
      const path = parsed.pathname.replace(/^\/v\d+\.\d+/, "");
      paths.push(path);
      const answer = answers[path];
      if (!answer) throw new Error(`unexpected ${path}`);
      return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 });
    },
  };
}

const ME = { body: { user_id: "17841400000000001", username: "cafe_shop", name: "Cafe", account_type: "BUSINESS" } };
const LIMIT = { body: { data: [{ quota_usage: 0 }] } };

describe("the pasted Instagram token", () => {
  it("accepts a token with the usual paste noise around it", () => {
    assert.deepEqual(parseInstagramToken(`  INSTAGRAM_TOKEN="${TOKEN}" `), { ok: true, token: TOKEN });
    assert.deepEqual(parseInstagramToken(`Bearer ${TOKEN}`), { ok: true, token: TOKEN });
  });

  it("names the common mix-ups", () => {
    assert.match(parseInstagramToken("").ok ? "" : (parseInstagramToken("") as { error: string }).error, /missing/);
    const appToken = parseInstagramToken("1234567890|abcdef");
    assert.ok(!appToken.ok && /app token/.test(appToken.error));
    const facebook = parseInstagramToken(`EAA${"x".repeat(150)}`);
    assert.ok(!facebook.ok && /Facebook token/.test(facebook.error));
    const short = parseInstagramToken("IGAA123");
    assert.ok(!short.ok && /doesn't look like/.test(short.error));
  });
});

describe("connecting", () => {
  it("reads the account, checks posting, and notes comments and messages", async () => {
    const { fetch, paths } = routed({
      "/me": ME,
      "/17841400000000001/content_publishing_limit": LIMIT,
      "/17841400000000001/media": { body: { data: [{ id: "m1", comments_count: 0 }, { id: "m2", comments_count: 4 }] } },
      "/m2/comments": { body: { data: [] } },
      "/me/conversations": { body: { data: [] } },
    });
    const result = await connectInstagramAccount(TOKEN, fetch);
    assert.deepEqual(result, {
      ok: true,
      account: { userId: "17841400000000001", username: "cafe_shop", name: "Cafe", accountType: "BUSINESS" },
      token: TOKEN,
      commentsAccess: true,
      messagesAccess: true,
    });
    assert.ok(paths.includes("/m2/comments"));
  });

  it("refuses a token Instagram doesn't accept", async () => {
    const { fetch } = routed({ "/me": { status: 400, body: { error: { code: 190, message: "Invalid OAuth access token" } } } });
    const result = await connectInstagramAccount(TOKEN, fetch);
    assert.ok(!result.ok && result.status === 422 && /didn't accept/.test(result.error));
  });

  it("refuses a personal account", async () => {
    const { fetch } = routed({ "/me": { body: { ...ME.body, account_type: "PERSONAL" } } });
    const result = await connectInstagramAccount(TOKEN, fetch);
    assert.ok(!result.ok && /professional account/.test(result.error));
  });

  it("refuses a token that can't publish, naming the permission", async () => {
    const { fetch } = routed({
      "/me": ME,
      "/17841400000000001/content_publishing_limit": { status: 403, body: { error: { code: 10, message: "permission" } } },
    });
    const result = await connectInstagramAccount(TOKEN, fetch);
    assert.ok(!result.ok && /instagram_business_content_publish/.test(result.error));
  });

  it("connects without comments or messages access, and says so", async () => {
    const { fetch } = routed({
      "/me": ME,
      "/17841400000000001/content_publishing_limit": LIMIT,
      "/17841400000000001/media": { body: { data: [{ id: "m2", comments_count: 1 }] } },
      "/m2/comments": { status: 403, body: { error: { code: 10, message: "needs instagram_business_manage_comments" } } },
      "/me/conversations": { status: 403, body: { error: { code: 10, message: "needs instagram_business_manage_messages" } } },
    });
    const result = await connectInstagramAccount(TOKEN, fetch);
    assert.ok(result.ok);
    assert.equal(result.commentsAccess, false);
    assert.equal(result.messagesAccess, false);
  });

  it("leaves comments unknown when no recent post has a comment to try", async () => {
    const { fetch } = routed({
      "/me": ME,
      "/17841400000000001/content_publishing_limit": LIMIT,
      "/17841400000000001/media": { body: { data: [] } },
      "/me/conversations": { body: { data: [] } },
    });
    const result = await connectInstagramAccount(TOKEN, fetch);
    assert.ok(result.ok && result.commentsAccess === null);
  });

  it("says Instagram couldn't be reached rather than blaming the token", async () => {
    const fetch: FetchLike = async () => {
      throw new Error("ECONNRESET");
    };
    const result = await connectInstagramAccount(TOKEN, fetch);
    assert.ok(!result.ok && result.status === 502);
  });
});

describe("the stamp the card reads", () => {
  it("round-trips the account, its type and what the token may do", () => {
    const stamp = instagramSourceStamp(
      "user-1",
      { userId: "17841400000000001", username: "café:shop", accountType: "MEDIA_CREATOR" },
      { commentsAccess: true, messagesAccess: false },
    );
    assert.equal(stamp, "instagram-lane:user-1:17841400000000001:posts+comments+nomessages:MEDIA_CREATOR:caf%C3%A9%3Ashop");
    assert.deepEqual(instagramAccountFromSource(stamp), {
      userId: "17841400000000001",
      username: "café:shop",
      accountType: "MEDIA_CREATOR",
      commentsAccess: true,
      messagesAccess: false,
    });
  });

  it("keeps unknowns unknown", () => {
    const stamp = instagramSourceStamp(
      "u",
      { userId: "17841400000000001", username: "a", accountType: "BUSINESS" },
      { commentsAccess: null, messagesAccess: null },
    );
    const parsed = instagramAccountFromSource(stamp);
    assert.equal(parsed?.commentsAccess, null);
    assert.equal(parsed?.messagesAccess, null);
  });

  it("the token runs out 60 days after it was stored, or when the renewal says", () => {
    const stored = "2026-12-09T00:00:00.000Z";
    assert.equal(instagramTokenExpiry("instagram-lane:x", stored), new Date(Date.parse(stored) + INSTAGRAM_TOKEN_LIFETIME_MS).toISOString());
    assert.equal(instagramTokenExpiry("instagram-renewed:2027-02-20T00:00:00.000Z", stored), "2027-02-20T00:00:00.000Z");
    assert.equal(instagramTokenExpiry(null, null), null);
  });
});
