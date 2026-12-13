import assert from "node:assert/strict";
import { test } from "node:test";

import { RELEASE_HISTORY_DAYS, recentReleaseHistory } from "@/lib/release-history-window";
import { APP_RELEASE_NOTES, agentOsReleaseHistory, type AgentOsRelease } from "@/lib/release-notes";

function release(id: string, date: string, kind: "app" | "computer" = "app"): AgentOsRelease {
  const copy = APP_RELEASE_NOTES[0].copy;
  return kind === "app" ? { id, date, kind, copy } : { id, date, kind, version: id, copy };
}

test("release history keeps the last 30 days, counted back from its newest entry", () => {
  const releases = [
    release("0.3.0", "2026-12-08", "computer"),
    release("newest", "2026-12-08"),
    release("first-day", "2026-11-09"),
    release("one-day-too-old", "2026-11-08"),
    release("0.1.0", "2026-10-01", "computer"),
  ];
  assert.equal(RELEASE_HISTORY_DAYS, 30);
  assert.deepEqual(recentReleaseHistory(releases).map((entry) => entry.id), ["0.3.0", "newest", "first-day"]);
});

test("a copy built weeks ago still shows its last month rather than nothing", () => {
  const releases = [release("old", "2026-01-20"), release("older", "2026-01-01"), release("oldest", "2025-12-01")];
  assert.deepEqual(recentReleaseHistory(releases).map((entry) => entry.id), ["old", "older"]);
  assert.deepEqual(recentReleaseHistory([]), []);
});

test("the window keeps the history's order and crosses month and year ends", () => {
  const releases = [release("jan", "2027-01-05"), release("dec", "2026-12-07"), release("too-old", "2026-12-06")];
  assert.deepEqual(recentReleaseHistory(releases).map((entry) => entry.id), ["jan", "dec"]);
  const history = recentReleaseHistory(agentOsReleaseHistory(null));
  assert.ok(history.length > 0 && history.length < APP_RELEASE_NOTES.length);
  assert.deepEqual(history, agentOsReleaseHistory(null).slice(0, history.length));
});
