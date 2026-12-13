import assert from "node:assert/strict";
import test from "node:test";

import { fileName, youtubeApprovalPreview } from "./approval-preview";

test("an upload reads as the video on the channel", () => {
  const preview = youtubeApprovalPreview("youtube_upload", {
    video: "clips/dashi-vertical.mp4",
    title: "Dashi in 40 seconds",
    description: "出汁".repeat(900),
    tags: ["#dashi", " cooking ", ""],
    privacy: "public",
    publish_at: "2026-11-20T18:00:00+09:00",
    made_for_kids: false,
    contains_synthetic_media: true,
    category: "howto_style",
    notify_subscribers: false,
  });
  assert.ok(preview && preview.kind === "upload");
  assert.equal(preview.privacy, "scheduled");
  assert.deepEqual(preview.tags, ["dashi", "cooking"]);
  assert.equal(preview.category, "Howto & Style");
  // 1,800 Japanese characters × 3 bytes = 5,400 bytes: over YouTube's 5,000.
  assert.equal(preview.descriptionBytes, 5400);
  assert.equal(preview.descriptionTooLong, true);
  assert.equal(preview.synthetic, true);
  assert.equal(preview.notifySubscribers, false);
  assert.equal(fileName(preview.file), "dashi-vertical.mp4");
});

test("unknown privacy reads as private, never public", () => {
  const preview = youtubeApprovalPreview("youtube_upload", { video: "a.mp4", title: "x", privacy: "everyone" });
  assert.ok(preview && preview.kind === "upload");
  assert.equal(preview.privacy, "private");
  assert.equal(preview.madeForKids, null);
});

test("an edit lists only what changes", () => {
  const preview = youtubeApprovalPreview("youtube_update_video", {
    video: "https://youtu.be/dQw4w9WgXcQ",
    title: "New title",
    privacy: "unlisted",
    made_for_kids: false,
  });
  assert.ok(preview && preview.kind === "update");
  assert.deepEqual(
    preview.changes.map((change) => change.field),
    ["title", "privacy", "made_for_kids"],
  );
});

test("a reply shows the comment it answers", () => {
  const preview = youtubeApprovalPreview("youtube_comment_reply", {
    comment_id: "UgzTop0000001",
    text: " Thanks! The recipe is in the description. ",
    replying_to: "Recipe please!",
    replying_to_author: "Ken",
  });
  assert.deepEqual(preview, {
    kind: "reply",
    replyingTo: "Recipe please!",
    author: "Ken",
    text: "Thanks! The recipe is in the description.",
  });
});

test("moderation and deletion", () => {
  assert.deepEqual(
    youtubeApprovalPreview("youtube_comment_moderate", { comment_ids: ["a", "b"], action: "reject", ban_author: true }),
    { kind: "moderate", action: "reject", count: 2, banAuthor: true, reason: null },
  );
  assert.equal(youtubeApprovalPreview("youtube_comment_moderate", { comment_ids: ["a"], action: "nuke" }), null);
  assert.deepEqual(youtubeApprovalPreview("youtube_delete_video", { video: "dQw4w9WgXcQ", reason: "Wrong cut" }), {
    kind: "delete",
    video: "dQw4w9WgXcQ",
    title: null,
    reason: "Wrong cut",
  });
  assert.equal(youtubeApprovalPreview("linkedin_post", { text: "x" }), null);
  assert.equal(youtubeApprovalPreview("youtube_videos", {}), null);
});
