import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_CHAT_ATTACHMENTS } from "./attachment-limits";
import { attachmentToken } from "./composer-document";
import { composerReadyAttachments } from "./composer-ready-attachments";

const file = (id: string, status: "uploading" | "ready" | "failed" = "ready") => ({
  id,
  filename: "meeting.webm",
  status,
  ...(status === "ready" ? {
    attachment: { driveObjectId: id, filename: "meeting.webm", mimeType: "audio/webm" },
  } : {}),
});

test("a live recording reference blocks send before upload and through failure", () => {
  const uploading = file("audio", "uploading");
  const liveDraft = `Please make minutes. ${attachmentToken(uploading)}`;
  // The rendered draft can still be text-only when a stale send handler runs.
  assert.deepEqual(composerReadyAttachments("Please make minutes.", [uploading]), []);
  assert.equal(composerReadyAttachments(liveDraft, [uploading]), null);
  assert.equal(composerReadyAttachments(liveDraft, [file("audio", "failed")]), null);
  const ready = file("audio");
  assert.deepEqual(composerReadyAttachments(liveDraft, [ready]), [ready.attachment]);
});

test("both meeting tracks must finish, including a retry of the second track", () => {
  const you = file("you");
  const meeting = file("meeting");
  const draft = `${attachmentToken(you)} ${attachmentToken(meeting)}`;
  for (const status of ["uploading", "failed"] as const)
    assert.equal(composerReadyAttachments(draft, [you, file("meeting", status)]), null);
  assert.deepEqual(composerReadyAttachments(draft, [you, meeting]), [you.attachment, meeting.attachment]);
});

test("missing references and a ready item without an uploaded attachment block send", () => {
  const audio = file("audio");
  const draft = attachmentToken(audio);
  assert.equal(composerReadyAttachments(draft, []), null);
  assert.equal(composerReadyAttachments(draft, [{ id: audio.id, status: "ready" }]), null);
});

test("removed uploads do not block text-only messages or send with the remaining files", () => {
  const removed = file("removed", "uploading");
  const kept = file("kept");
  assert.deepEqual(composerReadyAttachments("Just my notes", [removed]), []);
  assert.deepEqual(composerReadyAttachments(attachmentToken(kept), [removed, kept]), [kept.attachment]);
});

test("duplicate references send one file, while distinct tracks with the same name stay distinct", () => {
  const first = file("one");
  const second = file("two");
  const draft = [first, second, first].map(attachmentToken).join(" ");
  assert.deepEqual(composerReadyAttachments(draft, [second, first]), [first.attachment, second.attachment]);
});

test("undo cannot send more than the attachment limit", () => {
  const files = Array.from({ length: MAX_CHAT_ATTACHMENTS + 1 }, (_, i) => file(`audio-${i}`));
  assert.equal(composerReadyAttachments(files.map(attachmentToken).join(" "), files), null);
  const allowed = files.slice(0, MAX_CHAT_ATTACHMENTS);
  assert.equal(composerReadyAttachments(allowed.map(attachmentToken).join(" "), files)?.length, MAX_CHAT_ATTACHMENTS);
});

test("the upload gate applies to every file type, including mixed attachments", () => {
  const files = [
    ["photo.png", "image/png"],
    ["report.pdf", "application/pdf"],
    ["notes.txt", "text/plain"],
    ["meeting.webm", "audio/webm"],
    ["demo.mp4", "video/mp4"],
    ["sheet.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ["document.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ["archive.zip", "application/zip"],
  ].map(([filename, mimeType], i) => ({
    id: `file-${i}`,
    filename,
    status: "ready" as "ready" | "uploading" | "failed",
    attachment: { driveObjectId: `file-${i}`, filename, mimeType },
  }));
  const draft = files.map(attachmentToken).join(" ");
  for (const item of files) {
    for (const status of ["uploading", "failed"] as const) {
      const pending = files.map((candidate) => candidate.id === item.id ? { ...candidate, status } : candidate);
      assert.equal(composerReadyAttachments(draft, pending), null, item.filename);
    }
  }
  assert.deepEqual(composerReadyAttachments(draft, files), files.map((item) => item.attachment));
});

test("a discussion's stale attachment list cannot serialize a newly inserted ready file", () => {
  const existing = file("existing");
  const added = file("added");
  const draft = `Compare ${attachmentToken(existing)} and ${attachmentToken(added)}`;
  assert.equal(composerReadyAttachments(draft, [existing]), null);
  assert.deepEqual(composerReadyAttachments(draft, [existing, added]), [existing.attachment, added.attachment]);
});
