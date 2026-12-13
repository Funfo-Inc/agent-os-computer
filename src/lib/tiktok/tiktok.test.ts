import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";

import { TIKTOK_SCOPES, grantedTiktokScopes, tiktokScopeProblem } from "@/lib/connections/tiktok-token";
import { connectionLaneById, connectionLanesForTools } from "@/lib/connections/lanes";

import { tiktokPostKey } from "./post-key";
import {
  creatorOptionsFromApi,
  emptyTiktokPostForm,
  parseTiktokPostSettings,
  settingsFromForm,
  tiktokCommercialLabel,
  tiktokConsentKind,
  tiktokFormProblem,
  tiktokPostArgs,
  type TiktokCreatorOptions,
  type TiktokPostForm,
} from "./post-settings";
import { parseTiktokWebhook, verifyTiktokSignature } from "./webhook";

const creator: TiktokCreatorOptions = {
  nickname: "Mori Coffee",
  username: "moricoffee",
  privacyOptions: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"],
  commentDisabled: false,
  duetDisabled: true,
  stitchDisabled: false,
  maxSeconds: 600,
};

function form(overrides: Partial<TiktokPostForm> = {}): TiktokPostForm {
  return { ...emptyTiktokPostForm("New roast #coffee"), ...overrides };
}

test("the sign-in asks for exactly the scopes the tools use, and refuses a partial grant", () => {
  assert.deepEqual([...TIKTOK_SCOPES], ["user.info.basic", "user.info.profile", "user.info.stats", "video.list", "video.publish", "video.upload"]);
  assert.equal(tiktokScopeProblem(TIKTOK_SCOPES.join(",")), null);
  assert.deepEqual(grantedTiktokScopes("user.info.basic, video.list"), ["user.info.basic", "video.list"]);
  // The person switched "post videos" off on TikTok's screen.
  assert.match(tiktokScopeProblem("user.info.basic,user.info.profile,user.info.stats,video.list,video.upload") ?? "", /video\.publish/);
  assert.match(tiktokScopeProblem("") ?? "", /Connect again/);
});

test("the tiktok lane is a sign-in popup that every tiktok tool needs", () => {
  assert.equal(connectionLaneById("tiktok")?.flow, "oauth-popup");
  assert.deepEqual(connectionLanesForTools(["tiktok_post", "tiktok_videos"]).map((lane) => lane.id), ["tiktok"]);
  assert.deepEqual(connectionLanesForTools(["video_edit"]).map((lane) => lane.id), []);
});

test("the posting screen opens with nothing chosen for the person", () => {
  const opened = emptyTiktokPostForm("draft caption");
  assert.equal(opened.privacyLevel, "", "who can see it has no default");
  assert.deepEqual([opened.allowComment, opened.allowDuet, opened.allowStitch], [false, false, false], "interactions are off until turned on");
  assert.equal(opened.commercial, false, "the disclosure toggle is off");
  assert.equal(opened.caption, "draft caption", "the agent's caption is a draft the person can edit");
  assert.equal(tiktokFormProblem(opened, creator), "choose-privacy");
  assert.equal(settingsFromForm(opened, creator), null, "so it can't be approved as it opens");
});

test("visibility must be one TikTok offered for this account", () => {
  assert.equal(tiktokFormProblem(form({ privacyLevel: "PUBLIC_TO_EVERYONE" }), creator), null);
  // A public account has no "Followers" option.
  assert.equal(tiktokFormProblem(form({ privacyLevel: "FOLLOWER_OF_CREATOR" }), creator), "privacy-unavailable");
});

test("commercial content needs a kind, and branded content can't be private", () => {
  const on = form({ privacyLevel: "PUBLIC_TO_EVERYONE", commercial: true });
  assert.equal(tiktokFormProblem(on, creator), "choose-commercial");
  assert.equal(tiktokFormProblem({ ...on, yourBrand: true }, creator), null);
  assert.equal(tiktokFormProblem({ ...on, brandedContent: true, privacyLevel: "SELF_ONLY" }, creator), "branded-private");
  // Promoting your own business may stay private.
  assert.equal(tiktokFormProblem({ ...on, yourBrand: true, privacyLevel: "SELF_ONLY" }, creator), null);

  assert.equal(tiktokCommercialLabel(form()), null);
  assert.equal(tiktokCommercialLabel({ commercial: true, yourBrand: true, brandedContent: false }), "Promotional content");
  assert.equal(tiktokCommercialLabel({ commercial: true, yourBrand: true, brandedContent: true }), "Paid partnership");
  assert.equal(tiktokConsentKind({ commercial: true, brandedContent: true }), "branded");
  assert.equal(tiktokConsentKind({ commercial: true, brandedContent: false }), "music");
  // Ticked boxes under a toggle that was switched back off don't count.
  assert.equal(tiktokConsentKind({ commercial: false, brandedContent: true }), "music");
});

test("the saved settings are what the person chose, with switched-off interactions kept off", () => {
  const chosen = form({
    privacyLevel: "MUTUAL_FOLLOW_FRIENDS",
    allowComment: true,
    allowDuet: true, // the account has Duet off
    allowStitch: true,
    commercial: false,
    yourBrand: true, // left ticked, toggle off
    caption: "Edited by the person",
  });
  assert.deepEqual(settingsFromForm(chosen, creator), {
    privacyLevel: "MUTUAL_FOLLOW_FRIENDS",
    allowComment: true,
    allowDuet: false,
    allowStitch: true,
    yourBrand: false,
    brandedContent: false,
    caption: "Edited by the person",
  });
  assert.equal(tiktokFormProblem(form({ privacyLevel: "SELF_ONLY", caption: "x".repeat(2201) }), creator), "caption-too-long");
});

test("settings from the wire are checked field by field", () => {
  const good = { privacyLevel: "SELF_ONLY", allowComment: true, caption: "hi" };
  assert.deepEqual(parseTiktokPostSettings(good), {
    privacyLevel: "SELF_ONLY",
    allowComment: true,
    allowDuet: false,
    allowStitch: false,
    yourBrand: false,
    brandedContent: false,
    caption: "hi",
  });
  assert.equal(parseTiktokPostSettings({ ...good, privacyLevel: "EVERYONE" }), null);
  assert.equal(parseTiktokPostSettings({ ...good, privacyLevel: undefined }), null, "no visibility, no post");
  assert.equal(parseTiktokPostSettings({ ...good, caption: 5 }), null);
  assert.equal(parseTiktokPostSettings({ ...good, brandedContent: true }), null, "branded content can't be private");
  assert.equal(parseTiktokPostSettings(null), null);
});

test("creator info from TikTok becomes the card's options, unknown values dropped", () => {
  assert.deepEqual(
    creatorOptionsFromApi({
      creator_nickname: "Mori",
      creator_username: "mori",
      privacy_level_options: ["SELF_ONLY", "PUBLIC_TO_EVERYONE", "SOMETHING_NEW"],
      comment_disabled: true,
      max_video_post_duration_sec: 300,
    }),
    {
      nickname: "Mori",
      username: "mori",
      privacyOptions: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"],
      commentDisabled: true,
      duetDisabled: false,
      stitchDisabled: false,
      maxSeconds: 300,
    },
  );
  assert.deepEqual(creatorOptionsFromApi(null).privacyOptions, []);
});

test("the settings key is the agent's arguments, and matches the agent computer's", () => {
  // The same vector is asserted in apps/mastra-runtime/src/tools/tiktok.test.ts.
  assert.equal(
    tiktokPostKey({ video: "outputs/clip.mp4", caption: "Hello #world" }),
    "74f2c0ae104e4abf559446c39775c3a2e984236382ebcd8546c6ecfd08034fc7",
  );
  assert.notEqual(tiktokPostKey({ video: "a", caption: "bc" }), tiktokPostKey({ video: "ab", caption: "c" }));
  assert.deepEqual(tiktokPostArgs({ video: "outputs/clip.mp4", caption: "Hi", ai_generated: true }), {
    video: "outputs/clip.mp4",
    caption: "Hi",
    aiGenerated: true,
  });
  assert.equal(tiktokPostArgs({ caption: "no video" }), null);
});

test("a webhook is believed only with TikTok's signature, and only when fresh", () => {
  const secret = "client-secret";
  const body = JSON.stringify({
    client_key: "key",
    event: "authorization.removed",
    create_time: 1_800_000_000,
    user_openid: "open-123",
    content: JSON.stringify({ reason: 1 }),
  });
  const t = 1_800_000_000;
  const s = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
  const header = `t=${t},s=${s}`;
  assert.equal(verifyTiktokSignature({ header, rawBody: body, clientSecret: secret, nowSeconds: t + 10 }), true);
  assert.equal(verifyTiktokSignature({ header, rawBody: body, clientSecret: "another", nowSeconds: t + 10 }), false);
  assert.equal(verifyTiktokSignature({ header, rawBody: `${body} `, clientSecret: secret, nowSeconds: t + 10 }), false, "a changed body");
  assert.equal(verifyTiktokSignature({ header, rawBody: body, clientSecret: secret, nowSeconds: t + 3600 }), false, "a replay an hour later");
  assert.equal(verifyTiktokSignature({ header: null, rawBody: body, clientSecret: secret, nowSeconds: t }), false);
  assert.equal(verifyTiktokSignature({ header: "t=abc,s=zz", rawBody: body, clientSecret: secret, nowSeconds: t }), false);

  const parsed = parseTiktokWebhook(body);
  assert.equal(parsed?.event, "authorization.removed");
  assert.equal(parsed?.openId, "open-123");
  assert.equal(parsed?.reason, 1);
  // When TikTok made the event: a retried delivery can arrive days later,
  // after the person has signed in again.
  assert.equal(
    parseTiktokWebhook(JSON.stringify({ event: "authorization.removed", user_openid: "open-123", create_time: 1_800_000_123, content: "{\"reason\":5}" }))
      ?.createdAt,
    1_800_000_123,
  );
  assert.deepEqual(parseTiktokWebhook(JSON.stringify({ event: "post.publish.complete" })), {
    event: "post.publish.complete",
    openId: null,
    reason: null,
    createdAt: null,
  });
  assert.equal(parseTiktokWebhook("not json"), null);
});
