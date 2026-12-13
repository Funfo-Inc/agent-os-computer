import assert from "node:assert/strict";
import test from "node:test";

import { inboxSelectionStorageKey } from "./use-inbox-selection";

test("returning through the Inbox rail restores a selection made on its direct URL", () => {
  const direct = inboxSelectionStorageKey("/my-mac/inbox/notifications");
  assert.equal(inboxSelectionStorageKey("/my-mac/inbox"), direct);
  assert.equal(inboxSelectionStorageKey("/my-mac/inbox/notifications/"), direct);
  assert.equal(inboxSelectionStorageKey("/my-mac/inbox/"), direct);
});

test("each agent computer remembers its own selection", () => {
  assert.notEqual(inboxSelectionStorageKey("/my-mac/inbox"), inboxSelectionStorageKey("/office/inbox"));
});
