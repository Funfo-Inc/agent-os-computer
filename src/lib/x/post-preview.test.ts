import assert from "node:assert/strict";
import { test } from "node:test";

import { formatUsd, xPostPreview, xWeightedLength } from "@/lib/x/post-preview";

// Same expectations as the runtime's x.test.ts: the card must show the count
// X will apply, or a person approves a post that then fails.
test("counts like X: CJK and emoji as 2, links as 23", () => {
  assert.equal(xWeightedLength("hello"), 5);
  assert.equal(xWeightedLength("こんにちは"), 10);
  assert.equal(xWeightedLength("👨‍👩‍👧"), 2);
  assert.equal(xWeightedLength("see https://example.com/very/long/path"), 4 + 23);
});

test("previews a thread reply with a link, and its price", () => {
  const preview = xPostPreview({
    posts: ["thanks!", "more at https://example.com", "あ".repeat(141)],
    reply_to: "https://x.com/fan/status/50",
    images: ["a.png"],
  });
  assert.ok(preview);
  assert.equal(preview.replyTo, "https://x.com/fan/status/50");
  assert.deepEqual(preview.posts.map((p) => p.hasLink), [false, true, false]);
  assert.equal(preview.posts[2]?.tooLong, true);
  // $0.010 summoned reply + $0.20 link post + $0.015 plain post.
  assert.equal(preview.estimatedCostUsd, 0.225);
  assert.deepEqual(preview.images, ["a.png"]);
  assert.equal(preview.video, null);
});

test("carries the video the card plays", () => {
  const preview = xPostPreview({ posts: [""], video: " users/u/workspace/t/attachments/d1/launch.mp4 " });
  assert.equal(preview?.video, "users/u/workspace/t/attachments/d1/launch.mp4");
  assert.equal(preview?.estimatedCostUsd, 0.015);
});

test("is null for anything that isn't an x_post argument blob", () => {
  assert.equal(xPostPreview({ text: "hi" }), null);
  assert.equal(xPostPreview({ posts: [1, 2] }), null);
  assert.equal(xPostPreview(null), null);
});

test("formats prices the way X's price list does", () => {
  assert.equal(formatUsd(0.015), "$0.015");
  assert.equal(formatUsd(0.2), "$0.20");
  assert.equal(formatUsd(0.225), "$0.225");
});
