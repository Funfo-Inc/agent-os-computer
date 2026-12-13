import assert from "node:assert/strict";
import { test } from "node:test";

import { projectImageSrc } from "./project-markdown";

const P = "b2d86cab-8954-4fbb-b81d-ec45ec32f8ad";

test("project images use the page's agent computer, including existing API URLs", () => {
  const route = `/api/w/acme-hq/projects/${P}/assets/assets/${encodeURIComponent("アカウント異常ログイン注意.png")}`;
  assert.equal(projectImageSrc(P, "assets/アカウント異常ログイン注意.png", "acme-hq"), route);
  assert.equal(projectImageSrc(P, route, "acme-hq"), route, "rendering twice never doubles the scope");
  assert.equal(projectImageSrc(P, route.replace("/w/acme-hq", ""), "acme-hq"), route);
});

test("scoped editor images round-trip to portable paths and Drive references", () => {
  const driveId = "12345678-1234-1234-1234-123456789abc";
  const body = `![Iris](assets/アカウント異常ログイン注意.png)\n\n![attachment](drive:${driveId})`;
  const shown = toDisplayMarkdown(P, body, "acme-hq");
  assert.match(shown, /\/api\/w\/acme-hq\/projects\//);
  assert.match(shown, /\/api\/w\/acme-hq\/chat\/attachments\//);
  assert.equal(toStoredMarkdown(P, shown, "acme-hq"), body);
  assert.equal(toStoredMarkdown(P, toDisplayMarkdown(P, body), "acme-hq"), body, "legacy unscoped editor URLs remain readable");
  const other = `![other](/api/w/another-computer/projects/${P}/assets/assets/image.png)`;
  assert.equal(toStoredMarkdown(P, other, "acme-hq"), other, "never strip another computer's scope");
});

test("a bundle-relative image resolves to the Project's asset route", () => {
  // The doubled `assets` is correct: the route's base ends in /assets/ and the
  // bundle path itself starts with assets/.
  assert.equal(
    projectImageSrc(P, "assets/clip-2026-08-26-coral-deep-tech.jpg"),
    `/api/projects/${P}/assets/assets/clip-2026-08-26-coral-deep-tech.jpg`,
  );
});

test("a leading ./ is tolerated — agents write it out of habit", () => {
  assert.equal(projectImageSrc(P, "./assets/shot.png"), `/api/projects/${P}/assets/assets/shot.png`);
});

test("non-ASCII filenames are encoded per segment, separators kept", () => {
  assert.equal(
    projectImageSrc(P, "assets/画面.jpg"),
    `/api/projects/${P}/assets/assets/%E7%94%BB%E9%9D%A2.jpg`,
  );
});

test("a self-addressing src is left exactly as written", () => {
  for (const src of [
    "https://example.com/a.png",
    "http://example.com/a.png",
    "data:image/png;base64,AAAA",
  ]) {
    assert.equal(projectImageSrc(P, src), src);
  }
});

test("a path that escapes the bundle is not turned into a route", () => {
  assert.equal(projectImageSrc(P, "../secrets/a.png"), "../secrets/a.png");
});

test("a non-image path is left alone", () => {
  assert.equal(projectImageSrc(P, "assets/report.html"), "assets/report.html");
});

// --- editor round-trip -------------------------------------------------------
// BlockNote draws its own <img>, so the body is resolved on the way in and put
// back on the way out. If those two ever stop being inverses, a saved page
// starts accumulating absolute URLs that work for exactly one deployment.

import { toDisplayMarkdown, toStoredMarkdown } from "./project-markdown";

const BODY = [
  "![a screenshot](assets/clip.jpg)",
  "",
  "Prose that mentions `![x](assets/inline.png)` in a code span.",
  "",
  "```md",
  "![fenced](assets/fenced.png)",
  "```",
  "",
  "![external](https://example.com/x.png) and ![another](assets/日本語.jpg)",
].join("\n");

test("display form resolves every drawn image and nothing else", () => {
  const shown = toDisplayMarkdown(P, BODY);
  assert.ok(shown.includes(`![a screenshot](/api/projects/${P}/assets/assets/clip.jpg)`));
  assert.match(shown, /!\[external\]\(https:\/\/example\.com\/x\.png\)/);
  // Code span and fenced block are text about an image, not an image.
  assert.match(shown, /`!\[x\]\(assets\/inline\.png\)`/);
  assert.match(shown, /!\[fenced\]\(assets\/fenced\.png\)/);
});

test("stored form is the exact inverse — the round trip is byte-identical", () => {
  assert.equal(toStoredMarkdown(P, toDisplayMarkdown(P, BODY)), BODY);
});

test("an image's #width= survives both directions, on single images and rows", () => {
  const sized = "![a](assets/a.png#width=320)\n\n![b](assets/b.png#width=200) ![c](drive:0d9c8a3e-1b2c-4d5e-8f90-a1b2c3d4e5f6)";
  const shown = toDisplayMarkdown(P, sized, "acme");
  assert.ok(shown.includes(`/api/w/acme/projects/${P}/assets/assets/a.png#width=320)`), shown);
  assert.equal(toStoredMarkdown(P, shown, "acme"), sized);
});

test("a body with nothing to rewrite survives both directions untouched", () => {
  const plain = "# Title\n\nNo images here.\n";
  assert.equal(toDisplayMarkdown(P, plain), plain);
  assert.equal(toStoredMarkdown(P, plain), plain);
});

test("another Project's asset URL is left as the author wrote it", () => {
  const other = "![theirs](/api/projects/other-project/assets/assets/x.jpg)";
  assert.equal(toStoredMarkdown(P, other), other);
});

test("an alt text repeating the path does not confuse the rewrite", () => {
  const tricky = "![assets/clip.jpg](assets/clip.jpg)";
  assert.equal(
    toDisplayMarkdown(P, tricky),
    `![assets/clip.jpg](/api/projects/${P}/assets/assets/clip.jpg)`,
  );
  assert.equal(toStoredMarkdown(P, toDisplayMarkdown(P, tricky)), tricky);
});

// An agent asked to add a discussion attachment to a Page wrote the Drive id it
// was handed: `![…](drive:<uuid>)` rendered as a broken image (2026-09-23).
const DRIVE_ID = "24997271-188a-4f2f-817d-073a58e1abda";

test("a drive: image resolves to the attachment preview endpoint", () => {
  assert.equal(projectImageSrc(P, `drive:${DRIVE_ID}`), `/api/chat/attachments/${DRIVE_ID}/preview`);
  assert.equal(projectImageSrc(P, "drive:not-a-uuid"), "drive:not-a-uuid");
});

test("a drive: image survives the editor round trip as drive:", () => {
  const body = `Intro\n\n![Lark の依頼例](drive:${DRIVE_ID})\n\n![shot](assets/clip.jpg)`;
  const shown = toDisplayMarkdown(P, body);
  assert.ok(shown.includes(`![Lark の依頼例](/api/chat/attachments/${DRIVE_ID}/preview)`));
  assert.equal(toStoredMarkdown(P, shown), body);
});

import { pageImageAssetPath } from "./project-markdown";

test("an image dropped into the editor lands in assets/ under its own stamped name", () => {
  assert.equal(pageImageAssetPath("image.png", "m1abc"), "assets/image-m1abc.png");
  assert.equal(
    pageImageAssetPath("スクリーンショット 2026-09-23 15.34.PNG", "m1abc"),
    "assets/スクリーンショット-2026-09-23-15.34-m1abc.png",
  );
  assert.equal(pageImageAssetPath("a/b:c?.jpg", "s"), "assets/a-b-c-s.jpg");
});

test("a dropped file the Page can't show is refused", () => {
  assert.equal(pageImageAssetPath("report.pdf", "s"), null);
  assert.equal(pageImageAssetPath("noext", "s"), null);
  assert.equal(pageImageAssetPath(".png", "s"), null);
});

test("a stored upload resolves for display and saves back bundle-relative", () => {
  const path = pageImageAssetPath("image.png", "m1abc")!;
  const shown = `![image](${projectImageSrc(P, path)})`;
  assert.equal(toStoredMarkdown(P, shown), `![image](${path})`);
});

test("a title after the src is preserved through both directions", () => {
  const titled = '![a](assets/clip.jpg "the caption")';
  assert.equal(toStoredMarkdown(P, toDisplayMarkdown(P, titled)), titled);
  assert.match(toDisplayMarkdown(P, titled), /"the caption"/);
});
