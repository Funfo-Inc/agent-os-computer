import assert from "node:assert/strict";
import { test } from "node:test";

import { videoContentType } from "./video-content-type";

test("a video type is passed on, without its parameters", () => {
  assert.equal(videoContentType("video/mp4"), "video/mp4");
  assert.equal(videoContentType("Video/MP4; codecs=avc1"), "video/mp4");
  assert.equal(videoContentType("video/quicktime"), "video/quicktime");
  assert.equal(videoContentType("video/x-matroska"), "video/x-matroska");
});

test("anything a browser could run or render as a page is not", () => {
  for (const type of [
    "text/html",
    "text/html; charset=utf-8",
    "image/svg+xml",
    "application/xhtml+xml",
    "application/javascript",
    "application/json",
    "application/pdf",
    "text/plain",
    "video/",
    "video/mp4, text/html",
    "videox/mp4",
    "",
    null,
    undefined,
  ]) {
    assert.equal(videoContentType(type), null, String(type));
  }
});
