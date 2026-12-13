import assert from "node:assert/strict";
import { test } from "node:test";

import {
  isPublishablePagePath,
  newPublicId,
  publicAssetTargets,
  publicVideoContentType,
  publicVideoTargets,
  type PublicVideoCandidate,
} from "./public-pages-helpers";

// --- newPublicId -----------------------------------------------------------

test("newPublicId is 22-char base64url and unique per call", () => {
  const a = newPublicId();
  const b = newPublicId();
  assert.match(a, /^[A-Za-z0-9_-]{22}$/);
  assert.notEqual(a, b);
});

// --- isPublishablePagePath -------------------------------------------------

test("isPublishablePagePath accepts bundle-relative markdown pages", () => {
  assert.equal(isPublishablePagePath("pages/onboarding.md"), true);
  assert.equal(isPublishablePagePath("pages/intro.MD"), true);
  assert.equal(isPublishablePagePath("deeply/nested/dir/note.md"), true);
  assert.equal(isPublishablePagePath("トップ.md"), true);
});

test("isPublishablePagePath rejects traversal, absolutes, and non-pages", () => {
  const bad = [
    "",
    "/etc/passwd.md", // absolute
    "pages/../secrets.md", // traversal
    "./pages/x.md", // dot segment
    "pages//x.md", // empty segment
    "pages\\x.md", // backslash
    "assets/report.html", // not markdown
    "pages/x.md.txt", // wrong extension
  ];
  for (const path of bad) {
    assert.equal(isPublishablePagePath(path), false, `should reject: ${path}`);
  }
});

test("isPublishablePagePath rejects reserved generated files anywhere", () => {
  assert.equal(isPublishablePagePath("log.md"), false);
  assert.equal(isPublishablePagePath("index.md"), false);
  assert.equal(isPublishablePagePath("pages/log.md"), false);
  assert.equal(isPublishablePagePath("pages/INDEX.md"), false);
});

// --- publicAssetTargets ----------------------------------------------------

test("publicAssetTargets collects only html embed targets", () => {
  const body = [
    "Intro prose with an [ordinary link](https://example.com).",
    "",
    "[Weekly cohorts](html:assets/cohorts.html)",
    "",
    "[Dashboard](html:assets/dash.html?table=abc&table=def)",
    "",
    "[Customers](table:tbl123)",
    "",
    "[Not an embed because of trailing prose](html:assets/other.html) extra",
  ].join("\n");
  const targets = publicAssetTargets(body);
  assert.deepEqual([...targets].sort(), ["assets/cohorts.html", "assets/dash.html"]);
});

test("publicAssetTargets ignores fenced code and non-html schemes", () => {
  const body = [
    "```",
    "[Fenced](html:assets/fenced.html)",
    "```",
    "[Image](assets/logo.png)",
  ].join("\n");
  assert.equal(publicAssetTargets(body).size, 0);
});

test("publicAssetTargets serves the bundle images a published page displays", () => {
  const body = [
    "![the clip](assets/clip-2026-08-25.jpg)",
    "",
    "[Weekly cohorts](html:assets/cohorts.html)",
    "",
    "![hosted elsewhere](https://example.com/x.png)",
    "",
    "The raw file is `assets/private.png`, named but not shown.",
  ].join("\n");
  // An image the page DRAWS becomes fetchable through `/p/<id>/assets/*`; an
  // asset merely NAMED in prose does not, so the anonymous surface still
  // exposes exactly what the reader can already see.
  assert.deepEqual(
    [...publicAssetTargets(body)].sort(),
    ["assets/clip-2026-08-25.jpg", "assets/cohorts.html"],
  );
});

test("publicAssetTargets serves a video's poster; the video has its own route", () => {
  const id = "d731c112-4bc0-4612-baf7-f03f9d555b01";
  const body = [
    `[Launch video](video:${id}?poster=assets/cover.png)`,
    "",
    `[No poster](video:${id})`,
    "",
    `[Poster outside the bundle](video:${id}?poster=https://example.com/x.png)`,
  ].join("\n");
  assert.deepEqual([...publicAssetTargets(body)], ["assets/cover.png"]);
});

// --- publicVideoTargets / publicVideoContentType ----------------------------

test("publicVideoTargets is the videos the page plays, and nothing it only mentions", () => {
  const a = "d731c112-4bc0-4612-baf7-f03f9d555b01";
  const b = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
  const c = "11111111-2222-4333-8444-555555555555";
  const body = [
    `[Launch video](video:${a}?poster=assets/cover.png)`,
    "",
    `[Same again](video:drive:${a.toUpperCase()})`,
    "",
    `Watch [the second one](video:${b}) in a sentence.`,
    "",
    "```",
    `[Fenced](video:${c})`,
    "```",
    "",
    `![An image by Drive id](drive:${c})`,
  ].join("\n");
  assert.deepEqual([...publicVideoTargets(body)], [a]);
  assert.deepEqual([...publicVideoTargets("No video here.")], []);
});

test("publicVideoContentType serves a ready video of the page's own agent computer, and only that", () => {
  const video: PublicVideoCandidate = {
    tenant_id: "tenant-1",
    kind: "file",
    status: "ready",
    r2_key: "tenants/tenant-1/x",
    trashed_at: null,
    filename: "launch.mp4",
    mime_type: "video/mp4",
    onboarding_id: null,
  };
  assert.equal(publicVideoContentType(video, "tenant-1"), "video/mp4");
  assert.equal(publicVideoContentType({ ...video, mime_type: "video/quicktime; codecs=avc1" }, "tenant-1"), "video/quicktime");
  // No declared type: the extension decides.
  assert.equal(publicVideoContentType({ ...video, mime_type: "application/octet-stream", filename: "clip.MOV" }, "tenant-1"), "video/quicktime");
  assert.equal(publicVideoContentType({ ...video, mime_type: null, filename: "clip.webm" }, "tenant-1"), "video/webm");

  const refused: Array<[string, Partial<PublicVideoCandidate>, string?]> = [
    ["another agent computer's file", {}, "tenant-2"],
    ["a document", { mime_type: "application/pdf", filename: "contract.pdf" }],
    ["a document named like a video", { mime_type: "application/pdf", filename: "contract.mp4" }],
    ["an image", { mime_type: "image/png", filename: "shot.png" }],
    ["an HTML file", { mime_type: "text/html", filename: "page.html" }],
    ["an untyped file that is not a video", { mime_type: "application/octet-stream", filename: "data.bin" }],
    ["a folder", { kind: "folder" }],
    ["an upload still pending", { status: "pending" }],
    ["a file with no stored bytes", { r2_key: null }],
    ["a file in the trash", { trashed_at: "2026-11-13T00:00:00Z" }],
    ["a personal onboarding file", { onboarding_id: "onb-1" }],
  ];
  for (const [what, change, tenant] of refused) {
    assert.equal(publicVideoContentType({ ...video, ...change }, tenant ?? "tenant-1"), null, what);
  }
  assert.equal(publicVideoContentType(null, "tenant-1"), null);
});
