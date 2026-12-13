import assert from "node:assert/strict";
import test from "node:test";

import { feedThreadHref } from "./feed-location";

const ids = {
  workspaceSlug: "acme-hq",
  channelId: "570f9801-29ed-4957-979e-688d527c2a0a",
  threadId: "6e165c02-1712-4b8a-a04b-6c487c1c930f",
};

test("a group opened in the Inbox opens a reply's thread without leaving the Inbox", () => {
  // A group notification about a reply opens that reply's thread by itself.
  // It used to rewrite the path to Agent HQ's group, so the Inbox could not
  // be reached: its restored selection opened the thread, and left, again.
  const inbox = "http://localhost/acme-hq/inbox?n=7b2833e9-ea50-4f4c-b252-ce0b85d889bc&message=m1";
  assert.equal(
    feedThreadHref(inbox, ids),
    `/acme-hq/inbox?n=7b2833e9-ea50-4f4c-b252-ce0b85d889bc&message=m1&feedThread=${ids.threadId}`,
  );
  assert.equal(
    feedThreadHref("http://localhost/acme-hq/inbox/notifications?n=x", ids),
    `/acme-hq/inbox/notifications?n=x&feedThread=${ids.threadId}`,
  );
});

test("in Agent HQ a thread's address names its group", () => {
  // `/hq/groups` alone shows the default group: the thread link pins which.
  assert.equal(
    feedThreadHref("http://localhost/acme-hq/hq/groups", ids),
    `/acme-hq/hq/groups/${ids.channelId}?feedThread=${ids.threadId}`,
  );
  assert.equal(
    feedThreadHref(`http://localhost/acme-hq/hq/groups/${ids.channelId}?feedThread=old&archived=1`, ids),
    `/acme-hq/hq/groups/${ids.channelId}?feedThread=${ids.threadId}&archived=1`,
  );
});
