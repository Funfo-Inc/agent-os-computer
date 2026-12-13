import assert from "node:assert/strict";
import { test } from "node:test";

import { discussionCommentRecipients } from "./comment-recipients";

test("top-level comment notifies every member except the author", () => {
  const recipients = discussionCommentRecipients({
    memberUserIds: ["u1", "u2", "u3"],
    threadParticipantIds: [],
    authorUserId: "u2",
  });
  assert.deepEqual([...recipients].sort(), ["u1", "u3"]);
});

test("reply notifies only thread participants, minus the author", () => {
  const recipients = discussionCommentRecipients({
    memberUserIds: [],
    threadParticipantIds: ["u1", "u2", "u1"],
    authorUserId: "u1",
  });
  assert.deepEqual([...recipients], ["u2"]);
});

test("agent-authored comment (no author user) notifies everyone once", () => {
  const recipients = discussionCommentRecipients({
    memberUserIds: ["u1", "u1", "u2"],
    threadParticipantIds: [],
    authorUserId: null,
  });
  assert.deepEqual([...recipients].sort(), ["u1", "u2"]);
});

test("a mentioned person is notified even outside the thread", () => {
  const recipients = discussionCommentRecipients({
    memberUserIds: [],
    threadParticipantIds: ["u1"],
    mentionedUserIds: ["u5"],
    authorUserId: "u2",
  });
  assert.deepEqual([...recipients].sort(), ["u1", "u5"]);
});

test("mentioning yourself still notifies nobody else", () => {
  const recipients = discussionCommentRecipients({
    memberUserIds: [],
    threadParticipantIds: [],
    mentionedUserIds: ["u1"],
    authorUserId: "u1",
  });
  assert.equal(recipients.size, 0);
});

test("author talking to themselves notifies nobody", () => {
  const recipients = discussionCommentRecipients({
    memberUserIds: ["u1"],
    threadParticipantIds: ["u1"],
    authorUserId: "u1",
  });
  assert.equal(recipients.size, 0);
});
