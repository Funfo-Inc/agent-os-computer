import assert from "node:assert/strict";
import { test } from "node:test";
import type { MentionDirectory } from "@/components/shell/types";
import { addressDiscussionMessage } from "@/components/discussion/panel-message";
import {
  discussionRecipientKey,
  draftRecipients,
  groupRecipientKey,
  hasRecipientPreference,
  readRecipientPreferences,
  resolveDiscussionRecipient,
  resolveDiscussionRecipients,
  syncRecipientsWithDraft,
  ticketRecipientKey,
  writeRecipientPreferences,
} from "./recipient-preference";

const readRecipientPreference = (store: ReturnType<typeof memoryStore>, key: string) =>
  readRecipientPreferences(store, key)[0] ?? null;
const writeRecipientPreference = (
  store: Parameters<typeof writeRecipientPreferences>[0],
  key: string,
  recipient: { kind: "agent" | "user"; ref: string; label: string | null } | null,
) => writeRecipientPreferences(store, key, recipient ? [recipient] : []);

function memoryStore() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

const directory: MentionDirectory = {
  agents: [
    { agentId: "agent-1", slug: "pm", name: "Project Manager", description: null, role: "contributor" },
    { agentId: "agent-2", slug: "iris", name: "Image Iris", description: null, role: "contributor" },
  ],
  people: [{ userId: "user-1", name: "Wei", email: null, avatarUrl: null, role: "owner" }],
};

test("recipient choices are isolated by user, project, and agent computer", () => {
  const key = discussionRecipientKey("computer", "project", "user")!;
  assert.notEqual(key, discussionRecipientKey("other", "project", "user"));
  assert.notEqual(key, discussionRecipientKey("computer", "other", "user"));
  assert.notEqual(key, discussionRecipientKey("computer", "project", "other"));
  assert.equal(discussionRecipientKey("", "project", "user"), null);
  assert.equal(discussionRecipientKey("computer", "project", null), null);
});

test("group recipients are isolated by user, group, and agent computer, apart from project ones", () => {
  const key = groupRecipientKey("computer", "group", "user")!;
  assert.notEqual(key, groupRecipientKey("other", "group", "user"));
  assert.notEqual(key, groupRecipientKey("computer", "other", "user"));
  assert.notEqual(key, groupRecipientKey("computer", "group", "other"));
  assert.notEqual(key, discussionRecipientKey("computer", "group", "user"));
  assert.equal(groupRecipientKey("computer", "", "user"), null);
  assert.equal(groupRecipientKey("computer", "group", undefined), null);
});

test("task recipients are isolated by user, task, and agent computer, apart from group ones", () => {
  const key = ticketRecipientKey("computer", "ticket", "user")!;
  assert.notEqual(key, ticketRecipientKey("other", "ticket", "user"));
  assert.notEqual(key, ticketRecipientKey("computer", "other", "user"));
  assert.notEqual(key, ticketRecipientKey("computer", "ticket", "other"));
  assert.notEqual(key, groupRecipientKey("computer", "ticket", "user"));
  assert.equal(ticketRecipientKey("computer", "", "user"), null);
  assert.equal(ticketRecipientKey("computer", "ticket", null), null);
});

test("choosing nobody is remembered, so a seeded default does not come back on the next visit", () => {
  const store = memoryStore();
  assert.equal(hasRecipientPreference(store, "key"), false);
  writeRecipientPreference(store, "key", null);
  assert.equal(hasRecipientPreference(store, "key"), true);
  assert.equal(readRecipientPreference(store, "key"), null);
  writeRecipientPreference(store, "key", { kind: "agent", ref: "pm", label: null });
  assert.equal(hasRecipientPreference(store, "key"), true);
  for (const raw of ["{", "null", '{"v":2,"kind":"none"}', '{"v":3,"recipients":[]}', '{"v":1,"kind":"agent","ref":""}']) {
    store.setItem("key", raw);
    assert.equal(hasRecipientPreference(store, "key"), false, raw);
  }
});

test("a saved agent is restored using its current name and remains an actionable mention", () => {
  const store = memoryStore();
  writeRecipientPreference(store, "key", { kind: "agent", ref: "pm", label: "Old name" });
  assert.equal(store.getItem("key"), '{"v":1,"kind":"agent","ref":"pm"}');
  const recipient = resolveDiscussionRecipient(readRecipientPreference(store, "key"), directory);
  assert.deepEqual(recipient, { kind: "agent", ref: "pm", label: "Project Manager" });
  assert.equal(addressDiscussionMessage("Create a task", recipient), "<@a:pm|Project Manager> Create a task");
  assert.equal(resolveDiscussionRecipient(readRecipientPreference(store, "key"), { people: [], agents: [] }), null);
});

test("a selected person is restored, and This discussion clears the saved choice", () => {
  const store = memoryStore();
  writeRecipientPreference(store, "key", { kind: "user", ref: "user-1", label: null });
  assert.deepEqual(resolveDiscussionRecipient(readRecipientPreference(store, "key"), directory), {
    kind: "user", ref: "user-1", label: "Wei",
  });
  writeRecipientPreference(store, "key", null);
  assert.equal(readRecipientPreference(store, "key"), null);
});

test("malformed preferences and blocked storage safely fall back to the discussion", () => {
  const store = memoryStore();
  for (const raw of ["{", "null", '"pm"', '{"v":2,"kind":"agent","ref":"pm"}',
    '{"v":1,"kind":"everyone","ref":"everyone"}', '{"v":1,"kind":"agent","ref":1}',
    '{"v":1,"kind":"agent","ref":""}']) {
    store.setItem("key", raw);
    assert.equal(readRecipientPreference(store, "key"), null);
  }
  const blocked = {
    getItem: () => { throw new Error("blocked"); },
    setItem: () => { throw new Error("blocked"); },
    removeItem: () => { throw new Error("blocked"); },
  };
  assert.deepEqual(readRecipientPreferences(blocked, "key"), []);
  assert.doesNotThrow(() => writeRecipientPreference(blocked, "key", null));
  assert.doesNotThrow(() => writeRecipientPreference(blocked, "key", { kind: "agent", ref: "pm", label: null }));
});

test("a Project chat remembers several recipients, and one or none keeps the single-choice row", () => {
  const store = memoryStore();
  writeRecipientPreferences(store, "key", [
    { kind: "agent", ref: "pm" },
    { kind: "agent", ref: "iris" },
    { kind: "agent", ref: "pm" },
    { kind: "everyone", ref: "everyone" },
    { kind: "user", ref: "user-1" },
  ]);
  assert.equal(store.getItem("key"), '{"v":2,"recipients":[{"kind":"agent","ref":"pm"},{"kind":"agent","ref":"iris"},{"kind":"user","ref":"user-1"}]}');
  assert.equal(hasRecipientPreference(store, "key"), true);
  assert.deepEqual(resolveDiscussionRecipients(readRecipientPreferences(store, "key"), directory), [
    { kind: "agent", ref: "pm", label: "Project Manager" },
    { kind: "agent", ref: "iris", label: "Image Iris" },
    { kind: "user", ref: "user-1", label: "Wei" },
  ]);
  // A recipient no longer in the directory drops out; the rest still apply.
  assert.deepEqual(resolveDiscussionRecipients(readRecipientPreferences(store, "key"), { ...directory, agents: directory.agents.slice(1) }), [
    { kind: "agent", ref: "iris", label: "Image Iris" },
    { kind: "user", ref: "user-1", label: "Wei" },
  ]);
  writeRecipientPreferences(store, "key", [{ kind: "agent", ref: "iris" }]);
  assert.equal(store.getItem("key"), '{"v":1,"kind":"agent","ref":"iris"}');
  writeRecipientPreferences(store, "key", []);
  assert.equal(store.getItem("key"), '{"v":1,"kind":"none"}');
  store.setItem("key", '{"v":2,"recipients":[{"kind":"agent","ref":""},"pm",{"kind":"agent","ref":"pm"}]}');
  assert.deepEqual(readRecipientPreferences(store, "key"), [{ kind: "agent", ref: "pm" }]);
});

test("the draft's mentions and the chosen recipients stay one choice", () => {
  const pm = { kind: "agent", ref: "pm" } as const;
  const iris = { kind: "agent", ref: "iris" } as const;
  const wei = { kind: "user", ref: "11111111-1111-4111-8111-111111111111" } as const;
  assert.deepEqual(draftRecipients(`<@a:iris|Image Iris> and <@u:${wei.ref}|Wei> <@a:iris|Image Iris> <@e:everyone|everyone>`), [iris, wei]);
  // Typing `@Iris` adds her next to the Project Manager.
  assert.deepEqual(syncRecipientsWithDraft([pm], [], [iris]), [pm, iris]);
  // Deleting the chip clears her again, even if she was chosen before.
  assert.deepEqual(syncRecipientsWithDraft([pm, iris], [iris], []), [pm]);
  // Choices the draft never mentioned are left alone.
  assert.deepEqual(syncRecipientsWithDraft([pm, wei], [iris], [iris]), [pm, wei]);
  // A mention already chosen is not added twice.
  assert.deepEqual(syncRecipientsWithDraft([pm, iris], [], [iris]), [pm, iris]);
});
