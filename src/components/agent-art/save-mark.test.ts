import assert from "node:assert/strict";
import { test } from "node:test";

import { markFileName } from "@/components/agent-art/save-mark";

// Only the filename is testable here: everything else in `save-mark.ts` is
// XMLSerializer + canvas, which exist in the browser and not in node:test.

test("names the file after the slug", () => {
  assert.equal(
    markFileName({ slug: "new-hire-onboarding", name: "新人オンボーディングコーチ" }, "png"),
    "new-hire-onboarding-mark.png",
  );
  assert.equal(markFileName({ slug: "administrator" }, "svg"), "administrator-mark.svg");
});

test("strips the handle's @ and normalizes case", () => {
  assert.equal(markFileName({ slug: "@Sales-Ops" }, "png"), "sales-ops-mark.png");
});

test("falls back down the chain when the slug yields nothing", () => {
  // A CJK-only name sanitizes to the empty string, which is exactly why the
  // slug is preferred — but an agent with neither still gets a valid filename
  // rather than a file called "-mark.png" or ".png".
  assert.equal(markFileName({ name: "営業アシスタント" }, "png"), "agent-mark.png");
  assert.equal(markFileName({ slug: "", name: "Sales Assistant" }, "png"), "sales-assistant-mark.png");
  assert.equal(markFileName({}, "svg"), "agent-mark.svg");
});

test("never emits a path separator or a leading dot", () => {
  // The value lands in an <a download>, where a traversal-looking name is at
  // best ignored and at worst confusing.
  assert.equal(markFileName({ slug: "../../etc/passwd" }, "png"), "etc-passwd-mark.png");
  assert.equal(markFileName({ slug: ".hidden" }, "png"), "hidden-mark.png");
});
