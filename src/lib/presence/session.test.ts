import assert from "node:assert/strict";
import { test } from "node:test";

import { createPresenceSessionStore } from "./session";

const session = (id: string) => ({ user: { id, user_metadata: {} } });

test("initial browser session replaces a stale server identity", () => {
  const store = createPresenceSessionStore("member-a");
  const serverSnapshot = store.getServerSnapshot();
  store.onAuthStateChange("INITIAL_SESSION", session("member-b"));
  assert.deepEqual(store.getSnapshot(), { userId: "member-b", revision: 1 });
  assert.equal(store.getServerSnapshot(), serverSnapshot, "hydration snapshot remains stable");
});

test("other-tab sign-out immediately notifies cleanup, then sign-in creates a fresh scope", () => {
  const store = createPresenceSessionStore("member-a");
  const scopes: Array<ReturnType<typeof store.getSnapshot>> = [];
  const unsubscribe = store.subscribe(() => scopes.push(store.getSnapshot()));
  store.onAuthStateChange("SIGNED_OUT", null);
  assert.deepEqual(scopes, [{ userId: null, revision: 1 }], "cleanup is synchronous, before a React render");
  store.onAuthStateChange("SIGNED_IN", session("member-b"));
  assert.deepEqual(scopes[1], { userId: "member-b", revision: 2 });
  unsubscribe();
  store.onAuthStateChange("SIGNED_OUT", null);
  assert.equal(scopes.length, 2, "unmounted listeners are removed");
});

test("same-user logout/login in one render cannot reuse the old query or publisher scope", () => {
  const store = createPresenceSessionStore("member-a");
  const before = store.getSnapshot();
  store.onAuthStateChange("SIGNED_OUT", null);
  store.onAuthStateChange("SIGNED_IN", session("member-a"));
  assert.equal(store.getSnapshot().userId, before.userId);
  assert.notEqual(store.getSnapshot().revision, before.revision);
});

test("token refresh restarts a stopped scope but repeated sign-in/focus events do not", () => {
  const store = createPresenceSessionStore("member-a");
  const before = store.getSnapshot();
  store.onAuthStateChange("INITIAL_SESSION", session("member-a"));
  store.onAuthStateChange("SIGNED_IN", session("member-a"));
  assert.equal(store.getSnapshot(), before);
  store.onAuthStateChange("TOKEN_REFRESHED", session("member-a"));
  assert.deepEqual(store.getSnapshot(), { userId: "member-a", revision: 1 });
});

test("account switches and eligibility changes work without a server rerender", () => {
  const store = createPresenceSessionStore("member-a");
  store.onAuthStateChange("SIGNED_IN", session("member-b"));
  assert.equal(store.getSnapshot().userId, "member-b");
  store.onAuthStateChange("USER_UPDATED", { user: { id: "member-b", user_metadata: { embed: "team" } } });
  assert.equal(store.getSnapshot().userId, null);
  store.onAuthStateChange("SIGNED_IN", { user: { ...session("visitor").user, is_anonymous: true } });
  assert.equal(store.getSnapshot().userId, null);
  store.onAuthStateChange("SIGNED_IN", session("member-b"));
  assert.equal(store.getSnapshot().userId, "member-b");
});
