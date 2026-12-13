import assert from "node:assert/strict";
import { test } from "node:test";
import {
  acceptsComposerFile,
  composerFileMimeType,
  composerFileRejection,
} from "./composer-attachment-files";

test("clipboard images and documents without MIME retain their type", () => {
  assert.equal(
    composerFileMimeType({ name: "Photo.PNG", type: "" }),
    "image/png",
  );
  assert.equal(
    composerFileMimeType({
      name: "売上.xlsx",
      type: "application/octet-stream",
    }),
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
  assert.equal(
    composerFileMimeType({ name: "photo.heic", type: "" }),
    "image/heic",
  );
  for (const name of [
    "data.csv",
    "archive.zip",
    "paper.PDF",
    "note.md",
    "deck.pptx",
  ])
    assert.equal(acceptsComposerFile({ name, type: "" }), true);
});

test("meeting recordings are accepted, whatever MIME the browser reports", () => {
  assert.equal(composerFileMimeType({ name: "定例会議.m4a", type: "" }), "audio/mp4");
  for (const file of [
    { name: "meeting.m4a", type: "audio/x-m4a" },
    { name: "meeting.m4a", type: "" },
    { name: "call.mp3", type: "audio/mpeg" },
    { name: "memo.wav", type: "audio/wav" },
    { name: "recording.weba", type: "" },
  ])
    assert.equal(acceptsComposerFile(file), true, file.name);
});

test("videos are accepted, whatever MIME the browser reports", () => {
  assert.equal(composerFileMimeType({ name: "Launch.MP4", type: "" }), "video/mp4");
  assert.equal(composerFileMimeType({ name: "clip.mov", type: "" }), "video/quicktime");
  for (const file of [
    { name: "Agent-OS-Launch-1080p-Japanese-Subtitles.mp4", type: "video/mp4" },
    { name: "clip.mov", type: "video/quicktime" },
    { name: "screen.webm", type: "video/webm" },
    { name: "phone.m4v", type: "video/x-m4v" },
    { name: "launch.mp4", type: "" },
    { name: "launch.mp4", type: "application/octet-stream" },
  ])
    assert.equal(acceptsComposerFile(file), true, `${file.name} (${file.type})`);
});

test("a refused file says why: type, empty, or size", () => {
  const max = 150 * 1024 * 1024;
  const video = { name: "launch.mp4", type: "video/mp4" };
  assert.equal(composerFileRejection({ ...video, size: 20 * 1024 * 1024 }, max), null);
  assert.equal(composerFileRejection({ ...video, size: max }, max), null);
  assert.equal(composerFileRejection({ ...video, size: max + 1 }, max), "too_large");
  assert.equal(composerFileRejection({ ...video, size: 0 }, max), "empty");
  assert.equal(
    composerFileRejection({ name: "setup.exe", type: "", size: 10 }, max),
    "unsupported",
  );
});

test("unsupported files are rejected before upload", () => {
  assert.equal(
    acceptsComposerFile({
      name: "binary.exe",
      type: "application/octet-stream",
    }),
    false,
  );
  assert.equal(acceptsComposerFile({ name: "unknown", type: "" }), false);
  assert.equal(
    acceptsComposerFile({
      name: "image.png",
      type: "application/x-msdownload",
    }),
    false,
  );
});
