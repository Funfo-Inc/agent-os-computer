import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { embedWarnings, htmlEmbedWarnings, videoEmbedWarnings } from "./embed-check.js";

const has = (...paths: string[]) => (path: string) => paths.includes(path);

describe("htmlEmbedWarnings", () => {
  it("passes a well-formed embed of a file that exists", () => {
    const body = "## Live progress\n\n[N2 progress](html:assets/N2-progress.html?table=sessions)\n";
    assert.deepEqual(htmlEmbedWarnings(body, has("assets/N2-progress.html")), []);
  });

  it("flags a space in the target — the shape a live /goal run wrote", () => {
    const body = "[JLPT N2 Progress Dashboard](html:assets/JLPT N2 Progress Dashboard.html?table=t)";
    const warnings = htmlEmbedWarnings(body, has("assets/JLPT N2 Progress Dashboard.html"));
    assert.equal(warnings.length, 1);
    assert.match(warnings[0] ?? "", /^Line 1: .*contains a space/);
  });

  it("flags an embed of a file that is not in the bundle", () => {
    const warnings = htmlEmbedWarnings("intro\n\n[Chart](html:./assets/chart.html)", has());
    assert.equal(warnings.length, 1);
    assert.match(warnings[0] ?? "", /^Line 3: `assets\/chart\.html` is not in this Project/);
  });

  it("ignores ordinary links, prose mentions, and fenced examples", () => {
    const body = [
      "See [the chart](html:assets/missing.html) in a sentence.",
      "[Docs](https://example.com/a b)",
      "```markdown",
      "[Example](html:assets/my widget.html)",
      "```",
    ].join("\n");
    assert.deepEqual(htmlEmbedWarnings(body, has()), []);
  });
});

describe("videoEmbedWarnings", () => {
  const id = "d731c112-4bc0-4612-baf7-f03f9d555b01";

  it("passes a video named by its Drive id, with or without a poster in the Project", () => {
    const body = `## 紹介動画\n\n[紹介動画](video:${id})\n\n[With cover](video:drive:${id}?poster=assets/cover.png)\n`;
    assert.deepEqual(videoEmbedWarnings(body, has("assets/cover.png")), []);
  });

  it("flags a path or an address where the Drive id goes", () => {
    for (const target of ["video:assets/clip.mp4", "video:https://example.com/clip.mp4", "video:my clip.mp4", "video:"]) {
      const warnings = videoEmbedWarnings(`intro\n\n[Clip](${target})`, has("assets/clip.mp4"));
      assert.equal(warnings.length, 1, target);
      assert.match(warnings[0] ?? "", /^Line 3: .*does not name a Drive file.*drive_upload/, target);
    }
  });

  it("flags a poster that is not an image in the Project", () => {
    for (const poster of ["assets/missing.png", "https://example.com/cover.png", "../cover.png", "assets/cover.mp4"]) {
      const warnings = videoEmbedWarnings(`[Clip](video:${id}?poster=${poster})`, has("assets/cover.mp4"));
      assert.equal(warnings.length, 1, poster);
      assert.match(warnings[0] ?? "", /^Line 1: the poster .* is not an image in this Project/, poster);
    }
  });

  it("ignores a video link in a sentence and a fenced example", () => {
    const body = ["See [the clip](video:assets/clip.mp4) here.", "```", "[Clip](video:assets/clip.mp4)", "```"].join("\n");
    assert.deepEqual(videoEmbedWarnings(body, has()), []);
  });

  it("is reported together with the widget warnings", () => {
    const body = "[Chart](html:assets/chart.html)\n\n[Clip](video:assets/clip.mp4)";
    assert.equal(embedWarnings(body, has()).length, 2);
  });
});
