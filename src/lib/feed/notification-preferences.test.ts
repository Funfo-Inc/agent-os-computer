import assert from "node:assert/strict";
import { test } from "node:test";
import { feedNotificationRecipients } from "./notification-preferences";

test("group preferences cannot widen the current audience or notify the sender", () => {
  assert.deepEqual(
    [
      ...feedNotificationRecipients({
        recipients: ["removed", "mentioned", "author"],
        audience: new Set(["mentioned", "all", "author"]),
        preferences: [
          { user_id: "removed", mode: "all" },
          { user_id: "all", mode: "all" },
          { user_id: "author", mode: "all" },
        ],
        authorUserId: "author",
        mentionsOnly: false,
      }),
    ].sort(),
    ["all", "mentioned"],
  );
});

test("mute suppresses mentions and thread replies", () => {
  assert.deepEqual(
    [
      ...feedNotificationRecipients({
        recipients: ["muted", "participant"],
        audience: new Set(["muted", "participant"]),
        preferences: [{ user_id: "muted", mode: "mute" }],
        mentionsOnly: false,
      }),
    ],
    ["participant"],
  );
});

test("editing a message does not rebroadcast to all-message subscribers", () => {
  assert.deepEqual(
    [
      ...feedNotificationRecipients({
        recipients: ["new-mention"],
        audience: new Set(["new-mention", "all"]),
        preferences: [{ user_id: "all", mode: "all" }],
        mentionsOnly: true,
      }),
    ],
    ["new-mention"],
  );
});
