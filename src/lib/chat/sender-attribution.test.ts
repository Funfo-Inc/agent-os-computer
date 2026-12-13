import assert from "node:assert/strict";
import { test } from "node:test";

import {
  RUN_MATCH_WINDOW_MS,
  matchRunsToUserMessages,
  runDurationMs,
  runQueryWindow,
  senderAvatarUrl,
  senderDisplayName,
  type RunAttributionRow,
} from "./sender-attribution";

const T0 = Date.parse("2026-09-05T09:00:00.000Z");
const at = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();
const message = (offsetMs: number) => ({ created_at: at(offsetMs) });
const run = (id: string, offsetMs: number, createdBy: string | null = id): RunAttributionRow => ({
  id,
  created_at: at(offsetMs),
  created_by: createdBy,
});
const ids = (matched: Array<RunAttributionRow | null>) => matched.map((r) => r?.id ?? null);

test("runQueryWindow pads the page's own span by the match window", () => {
  const window = runQueryWindow([message(60_000), message(0), message(30_000)], 5_000);
  assert.deepEqual(window, { from: at(-5_000), to: at(65_000) });
});

test("runQueryWindow ignores unparsable timestamps and is null without any", () => {
  assert.deepEqual(runQueryWindow([{ created_at: "nope" }, message(0)], 1_000), {
    from: at(-1_000),
    to: at(1_000),
  });
  assert.equal(runQueryWindow([{ created_at: "nope" }]), null);
  assert.equal(runQueryWindow([]), null);
});

test("pairs each message with the run inserted just before it", () => {
  const runs = [run("owner", 0), run("member", 20_000), run("owner-2", 40_000)];
  const messages = [message(500), message(20_400), message(40_900)];
  assert.deepEqual(ids(matchRunsToUserMessages(messages, runs)), ["owner", "member", "owner-2"]);
});

test("keeps order when the agent computer commits two members' sends late", () => {
  // Owner and member send a second apart; the box is backed up and commits
  // both messages fifteen minutes later. Nearest-timestamp would hand the
  // owner's message to the member's run.
  const runs = [run("owner", 0), run("member", 1_000)];
  const messages = [message(15 * 60_000), message(15 * 60_000 + 500)];
  assert.deepEqual(ids(matchRunsToUserMessages(messages, runs)), ["owner", "member"]);
});

test("skips a run whose message never landed instead of shifting later ones", () => {
  // The first send failed before its message was committed; the member's
  // send five seconds later did land.
  const runs = [run("failed-owner", 0), run("member", 5_000), run("owner", 60_000)];
  const messages = [message(5_400), message(60_300)];
  assert.deepEqual(ids(matchRunsToUserMessages(messages, runs)), ["member", "owner"]);
});

test("leaves a message unattributed when no run sits inside the window", () => {
  // The oldest runs of a long session are hours before the page being
  // served. Nothing here may borrow them.
  const runs = [run("ancient-owner", -5 * 60 * 60_000), run("ancient-member", -5 * 60 * 60_000 + 3_000)];
  const messages = [message(0), message(30_000)];
  assert.deepEqual(ids(matchRunsToUserMessages(messages, runs)), [null, null]);
});

test("a message with no run of its own does not steal a neighbour's", () => {
  // Two messages, one run: only the message the run actually precedes gets it.
  const runs = [run("member", 60_000)];
  const messages = [message(0), message(60_200)];
  assert.deepEqual(ids(matchRunsToUserMessages(messages, runs)), [null, "member"]);
});

test("returns all-null for an empty run list and respects a custom window", () => {
  assert.deepEqual(ids(matchRunsToUserMessages([message(0)], [])), [null]);
  const runs = [run("owner", 0)];
  assert.deepEqual(ids(matchRunsToUserMessages([message(RUN_MATCH_WINDOW_MS + 1)], runs)), [null]);
  assert.deepEqual(ids(matchRunsToUserMessages([message(2_000)], runs, 1_000)), [null]);
  assert.deepEqual(ids(matchRunsToUserMessages([message(900)], runs, 1_000)), ["owner"]);
});

test("senderDisplayName prefers username, then full name, then name, then email", () => {
  assert.equal(
    senderDisplayName({
      email: "a@example.com",
      user_metadata: { username: " ayu ", full_name: "Ayu Tanaka", name: "Ayu" },
    }),
    "ayu",
  );
  assert.equal(
    senderDisplayName({ email: "a@example.com", user_metadata: { full_name: "Ayu Tanaka", name: "Ayu" } }),
    "Ayu Tanaka",
  );
  assert.equal(senderDisplayName({ email: "a@example.com", user_metadata: { name: "Ayu" } }), "Ayu");
  assert.equal(senderDisplayName({ email: "a@example.com", user_metadata: { username: "" } }), "a@example.com");
  assert.equal(senderDisplayName({ email: null, user_metadata: null }), null);
});

test("senderAvatarUrl reads avatar_url, then the OAuth picture claim", () => {
  assert.equal(
    senderAvatarUrl({ user_metadata: { avatar_url: "https://img/a.png", picture: "https://img/p.png" } }),
    "https://img/a.png",
  );
  assert.equal(senderAvatarUrl({ user_metadata: { picture: "https://img/p.png" } }), "https://img/p.png");
  assert.equal(senderAvatarUrl({ user_metadata: { avatar_url: "   " } }), null);
  assert.equal(senderAvatarUrl({}), null);
});

test("a run's duration runs from the send to the end of the answer, once it succeeded", () => {
  const sent = "2026-10-26T04:00:00.000Z";
  assert.equal(runDurationMs({ status: "succeeded", created_at: sent, completed_at: "2026-10-26T04:03:52.000Z" }), 232_000);
  for (const status of ["running", "waiting_approval", "failed", "cancelled", "timeout"]) {
    assert.equal(runDurationMs({ status, created_at: sent, completed_at: "2026-10-26T04:03:52.000Z" }), null, status);
  }
  assert.equal(runDurationMs({ status: "succeeded", created_at: sent, completed_at: null }), null);
  assert.equal(runDurationMs({ status: "succeeded", created_at: "nope", completed_at: sent }), null);
  assert.equal(
    runDurationMs({ status: "succeeded", created_at: sent, completed_at: "2026-10-26T03:59:59.800Z" }),
    0,
    "a finish stamped by a slightly slow agent computer clock never reads negative",
  );
});
