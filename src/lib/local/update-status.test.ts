import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  LOCAL_UPDATE_OFF,
  formatUpdateSize,
  localUpdatePrompt,
  unseenUpdateNotes,
  updateNoteTitle,
  type LocalUpdateNote,
  type LocalUpdateStatus,
} from "./update-status";

function status(patch: Partial<LocalUpdateStatus>): LocalUpdateStatus {
  return { ...LOCAL_UPDATE_OFF, phase: "idle", ...patch };
}

describe("what the rail shows about an update", () => {
  it("says nothing while there is nothing for the person to do", () => {
    assert.equal(localUpdatePrompt(LOCAL_UPDATE_OFF), "none");
    assert.equal(localUpdatePrompt(status({ phase: "idle" })), "none");
    assert.equal(localUpdatePrompt(status({ phase: "checking" })), "none");
    // Fetched and made ready behind the app: no word until it is one press away.
    assert.equal(localUpdatePrompt(status({ phase: "available", automatic: true })), "none");
    assert.equal(localUpdatePrompt(status({ phase: "downloading" })), "none");
    assert.equal(localUpdatePrompt(status({ phase: "preparing" })), "none");
  });

  it("offers a version that is ready, and one this Mac only fetches when asked", () => {
    assert.equal(localUpdatePrompt(status({ phase: "ready" })), "ready");
    assert.equal(localUpdatePrompt(status({ phase: "available", automatic: false })), "available");
  });

  it("shows the work once the person has pressed the button", () => {
    assert.equal(localUpdatePrompt(status({ phase: "downloading", applyRequested: true })), "working");
    assert.equal(localUpdatePrompt(status({ phase: "preparing", applyRequested: true })), "working");
    assert.equal(localUpdatePrompt(status({ phase: "applying" })), "restarting");
  });

  it("tells of a failure only when the person has to know", () => {
    // Offline while fetching: the next look mends it.
    assert.equal(localUpdatePrompt(status({ phase: "failed" })), "none");
    assert.equal(localUpdatePrompt(status({ phase: "failed", attention: true })), "failed");
  });

  it("says when the new version needs a newer app, whatever the setting", () => {
    assert.equal(localUpdatePrompt(status({ phase: "available", needsApp: true, automatic: true })), "needs-app");
    assert.equal(localUpdatePrompt(status({ phase: "available", needsApp: true, automatic: false })), "needs-app");
  });
});

describe("what is new in a version", () => {
  const notes: LocalUpdateNote[] = [
    { id: "computer-0.333.0", date: "2026-12-01", title: { en: "New", ja: "新しい" } },
    { id: "2026-11-30-something", date: "2026-11-30", title: { en: "Also new" } },
    { id: "computer-0.332.0", date: "2026-11-29", title: { en: "Had it already" } },
  ];

  it("leaves out the notes this copy already carries, and keeps the order", () => {
    assert.deepEqual(
      unseenUpdateNotes(notes, new Set(["computer-0.332.0"])).map((note) => note.id),
      ["computer-0.333.0", "2026-11-30-something"],
    );
    assert.deepEqual(unseenUpdateNotes(null, new Set()), []);
  });

  it("uses the person's language, and English when a note has none", () => {
    assert.equal(updateNoteTitle(notes[0], "ja"), "新しい");
    assert.equal(updateNoteTitle(notes[1], "ja"), "Also new");
    assert.equal(updateNoteTitle({ id: "x", date: "", title: {} }, "ja"), "");
  });
});

describe("how big a download is", () => {
  it("is megabytes below a gigabyte, and never zero", () => {
    assert.equal(formatUpdateSize(47_888_531), "46 MB");
    assert.equal(formatUpdateSize(0), "1 MB");
    assert.equal(formatUpdateSize(1_844_558_723), "1.7 GB");
  });
});
