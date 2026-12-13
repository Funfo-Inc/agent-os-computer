import assert from "node:assert/strict";
import { test } from "node:test";

import { linkedinFoldIndex, linkedinPostPreview } from "@/lib/linkedin/post-preview";

test("reads a post with its attachment and visibility", () => {
  const preview = linkedinPostPreview("linkedin_post", {
    text: "We shipped.",
    visibility: "CONNECTIONS",
    document: { path: "deck.pdf", title: "Year one" },
  });
  assert.deepEqual(preview, {
    mode: "post",
    text: "We shipped.",
    length: 11,
    tooLong: false,
    foldAt: null,
    visibility: "CONNECTIONS",
    attachment: { type: "document", path: "deck.pdf", title: "Year one" },
    target: null,
  });
});

test("defaults to public and recognises each attachment kind", () => {
  assert.equal(linkedinPostPreview("linkedin_post", { text: "x" })!.visibility, "PUBLIC");
  assert.deepEqual(linkedinPostPreview("linkedin_post", { text: "x", images: ["a.png", "b.png"] })!.attachment, {
    type: "images",
    paths: ["a.png", "b.png"],
  });
  assert.deepEqual(
    linkedinPostPreview("linkedin_post", { text: "x", poll: { question: "Q?", options: ["A", "B"] } })!.attachment,
    { type: "poll", question: "Q?", options: ["A", "B"], duration: "SEVEN_DAYS" },
  );
  assert.deepEqual(linkedinPostPreview("linkedin_post", { text: "x", link: { url: "https://e.com" } })!.attachment, {
    type: "link",
    url: "https://e.com",
    title: null,
  });
});

test("an edit shows the new text and the post it replaces", () => {
  const preview = linkedinPostPreview("linkedin_edit_post", {
    post: "https://www.linkedin.com/feed/update/urn:li:share:1/",
    text: "Fixed",
  })!;
  assert.equal(preview.mode, "edit");
  assert.equal(preview.target, "https://www.linkedin.com/feed/update/urn:li:share:1/");
  assert.equal(preview.attachment, null);
});

test("flags a post over 3,000 characters", () => {
  assert.equal(linkedinPostPreview("linkedin_post", { text: "x".repeat(3001) })!.tooLong, true);
});

test("ignores other tools and malformed args", () => {
  assert.equal(linkedinPostPreview("x_post", { text: "x" }), null);
  assert.equal(linkedinPostPreview("linkedin_post", { posts: ["x"] }), null);
  assert.equal(linkedinPostPreview("linkedin_post", null), null);
});

test("folds near the feed's cut, at a word or after three lines", () => {
  assert.equal(linkedinFoldIndex("short"), null);
  assert.equal(linkedinFoldIndex("a\nb\nc\nd"), "a\nb\nc".length);
  const long = `${"word ".repeat(60)}end`;
  const fold = linkedinFoldIndex(long)!;
  assert.ok(fold <= 210 && fold > 120, `fold at ${fold}`);
  assert.equal(long[fold], " ");
});
