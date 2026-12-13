import assert from "node:assert/strict";
import { test } from "node:test";

import { hasUnreadReply, resolveSidebarUnread } from "./unread";

const T1 = "2026-09-11T10:00:00.000Z";
const T2 = "2026-09-11T10:05:00.000Z";
const T3 = "2026-09-11T10:10:00.000Z";

test("hasUnreadReply: a reply after the last read flags", () => {
  assert.equal(
    hasUnreadReply({ lastReplyAt: T2, lastReadAt: T1, activeRunStatus: null, channelPlatform: null }),
    true,
  );
});

test("hasUnreadReply: a reply the user already saw does not flag", () => {
  assert.equal(
    hasUnreadReply({ lastReplyAt: T1, lastReadAt: T2, activeRunStatus: null, channelPlatform: null }),
    false,
  );
  assert.equal(
    hasUnreadReply({ lastReplyAt: T1, lastReadAt: T1, activeRunStatus: null, channelPlatform: null }),
    false,
  );
});

test("hasUnreadReply: never viewed but a reply exists flags", () => {
  assert.equal(
    hasUnreadReply({ lastReplyAt: T1, lastReadAt: null, activeRunStatus: null, channelPlatform: null }),
    true,
  );
});

test("hasUnreadReply: no reply ever means nothing to flag, even if never viewed", () => {
  assert.equal(
    hasUnreadReply({ lastReplyAt: null, lastReadAt: null, activeRunStatus: null, channelPlatform: null }),
    false,
  );
});

test("hasUnreadReply: an active run defers to the streaming dot", () => {
  for (const status of ["queued", "running", "waiting_approval"]) {
    assert.equal(
      hasUnreadReply({ lastReplyAt: T2, lastReadAt: T1, activeRunStatus: status, channelPlatform: null }),
      false,
      status,
    );
  }
});

test("hasUnreadReply: channel-mirror threads never flag", () => {
  assert.equal(
    hasUnreadReply({ lastReplyAt: T2, lastReadAt: null, activeRunStatus: null, channelPlatform: "lark" }),
    false,
  );
});

test("resolveSidebarUnread: server unread with no local read stands", () => {
  assert.equal(
    resolveSidebarUnread({ serverHasUnread: true, lastReplyAt: T2, locallyReadAt: null }),
    true,
  );
});

test("resolveSidebarUnread: a stale poll cannot undo a newer local read", () => {
  assert.equal(
    resolveSidebarUnread({ serverHasUnread: true, lastReplyAt: T2, locallyReadAt: T3 }),
    false,
  );
});

test("resolveSidebarUnread: a reply newer than the local read still flags", () => {
  assert.equal(
    resolveSidebarUnread({ serverHasUnread: true, lastReplyAt: T3, locallyReadAt: T2 }),
    true,
  );
});

test("resolveSidebarUnread: server read always wins over local state", () => {
  assert.equal(
    resolveSidebarUnread({ serverHasUnread: false, lastReplyAt: T3, locallyReadAt: T1 }),
    false,
  );
});
