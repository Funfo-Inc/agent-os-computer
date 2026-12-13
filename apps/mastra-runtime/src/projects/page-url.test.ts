import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { projectContentUrl } from "./page-url.js";

const APP = "https://app.example.com";

describe("projectContentUrl", () => {
  it("keeps the bundle path whole under the Pages tab", () => {
    // The doubled `pages` is the point: the tab segment and the bundle path
    // both carry it, and dropping either one is a dead link.
    assert.equal(
      projectContentUrl(APP, "p-1", "pages/clip-2026-08-26-slack-code.md"),
      `${APP}/projects/p-1/pages/pages/clip-2026-08-26-slack-code.md`,
    );
  });

  it("carries no workspace slug, so the app re-roots it onto the reader's workspace", () => {
    const url = projectContentUrl(APP, "p-1", "notes.md");
    assert.equal(url, `${APP}/projects/p-1/pages/notes.md`);
  });

  it("percent-encodes each segment but keeps the separators", () => {
    assert.equal(
      projectContentUrl(APP, "p-1", "pages/2026年7月/入金 照合.md"),
      `${APP}/projects/p-1/pages/pages/2026%E5%B9%B47%E6%9C%88/%E5%85%A5%E9%87%91%20%E7%85%A7%E5%90%88.md`,
    );
  });

  it("opens a database-Table doc on the Tables tab", () => {
    assert.equal(projectContentUrl(APP, "p-1", "~tbl-9"), `${APP}/projects/p-1/tables/~tbl-9`);
  });

  it("sends a row hit to its Table — a row has no surface of its own", () => {
    assert.equal(
      projectContentUrl(APP, "p-1", "~tbl-9/row-3"),
      `${APP}/projects/p-1/tables/~tbl-9`,
    );
  });

  it("tolerates a trailing slash on the configured base URL", () => {
    assert.equal(projectContentUrl(`${APP}/`, "p-1", "notes.md"), `${APP}/projects/p-1/pages/notes.md`);
  });

  it("is null when this runtime has no APP_URL — never a guessed origin", () => {
    assert.equal(projectContentUrl(null, "p-1", "notes.md"), null);
  });
});
