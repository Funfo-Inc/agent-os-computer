import assert from "node:assert/strict";
import { test } from "node:test";

import { discussionNotificationMessage, discussionNotificationPreview } from "./discussion-preview";

test("keeps line breaks while collapsing spaces and blank-line runs", () => {
  assert.equal(
    discussionNotificationPreview("  There are 3:  \r\n- one   two\n\n\n\nThat's  all.  "),
    "There are 3:\n- one two\n\nThat's all.",
  );
});

test("spells out mention and file tokens", () => {
  const names = new Map([["user:3b241101-e2bb-4255-8caf-4136c566a962", "Wei"]]);
  assert.equal(
    discussionNotificationPreview(
      "<@u:3b241101-e2bb-4255-8caf-4136c566a962> see <file:3b241101-e2bb-4255-8caf-4136c566a962|report.pdf>",
      names,
    ),
    "@Wei see 📎 report.pdf",
  );
});

test("clips a long body", () => {
  assert.equal(discussionNotificationPreview("x".repeat(300)), `${"x".repeat(240)}...`);
});

test("keeps the whole body for the email", () => {
  assert.equal(discussionNotificationMessage(`${"x".repeat(300)}\r\n\n\n\ny`), `${"x".repeat(300)}\n\ny`);
});
