import assert from "node:assert/strict";
import { test } from "node:test";

import { canCancelChatRun } from "@/lib/chat/run-cancel-access";

const OWNER = "user-owner";
const VIEWER = "user-viewer";
const OTHER = "user-other";

test("the thread owner can stop any run in their thread, whoever started it", () => {
  assert.equal(canCancelChatRun({ owner_user_id: OWNER, created_by: OWNER }, OWNER), true);
  assert.equal(canCancelChatRun({ owner_user_id: OWNER, created_by: VIEWER }, OWNER), true);
});

test("a shared-thread viewer can stop the run they started, and only that one", () => {
  assert.equal(canCancelChatRun({ owner_user_id: OWNER, created_by: VIEWER }, VIEWER), true);
  assert.equal(canCancelChatRun({ owner_user_id: OWNER, created_by: OWNER }, VIEWER), false);
  assert.equal(canCancelChatRun({ owner_user_id: OWNER, created_by: VIEWER }, OTHER), false);
});

test("a run with no owner (a surface session) is stoppable by whoever can see it", () => {
  assert.equal(canCancelChatRun({ owner_user_id: null, created_by: null }, OTHER), true);
  assert.equal(canCancelChatRun({ owner_user_id: null, created_by: OWNER }, OTHER), true);
});
