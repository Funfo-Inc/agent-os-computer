import assert from "node:assert/strict";
import test from "node:test";

import { archiveDayBefore, runtimeSelector } from "@/lib/data-deletion/plan";
import { YOUTUBE_AGENT_TOOL_NAMES } from "@/lib/specialists/youtube-copy";

import {
  YOUTUBE_AGED_TOOL_PREFIXES,
  YOUTUBE_AGING_INTERVAL_DAYS,
  YOUTUBE_MAX_STORED_DAYS,
  YOUTUBE_TOOL_PREFIXES,
  mayRevokeYoutubeGrant,
  youtubeAgingCutoff,
  youtubeConsentCheckDue,
} from "./youtube-data-rules";

const youtubeTools = YOUTUBE_AGENT_TOOL_NAMES.filter((name) => name.startsWith("youtube_"));
const matches = (name: string, prefixes: readonly string[]) => prefixes.some((prefix) => name.startsWith(prefix));

test("a disconnect covers every YouTube tool and nothing else the agent carries", () => {
  assert.ok(youtubeTools.length >= 9);
  for (const name of YOUTUBE_AGENT_TOOL_NAMES) {
    assert.equal(matches(name, YOUTUBE_TOOL_PREFIXES), name.startsWith("youtube_"), name);
  }
});

test("everything ages out except analytics, which may be kept while the consent stands", () => {
  for (const name of youtubeTools) {
    assert.equal(matches(name, YOUTUBE_AGED_TOOL_PREFIXES), name !== "youtube_analytics", name);
  }
  // A new YouTube tool must be placed on one side or the other on purpose.
  assert.deepEqual(
    youtubeTools.filter((name) => !matches(name, YOUTUBE_AGED_TOOL_PREFIXES)),
    ["youtube_analytics"],
  );
});

test("a weekly pass keeps every stored result under 30 days", () => {
  const now = new Date("2026-11-30T00:00:00Z");
  const cutoff = new Date(youtubeAgingCutoff(now));
  const ageAtCutoffDays = (now.getTime() - cutoff.getTime()) / 86_400_000;
  // The oldest result a pass leaves is just under the cutoff; it waits one
  // more interval for the next pass.
  assert.ok(ageAtCutoffDays + YOUTUBE_AGING_INTERVAL_DAYS <= YOUTUBE_MAX_STORED_DAYS);
  assert.equal(cutoff.toISOString(), "2026-11-07T00:00:00.000Z");
});

test("a consent is re-checked after a week without a refresh, well inside the 30 days the policy allows", () => {
  const now = new Date("2026-11-30T00:00:00Z");
  assert.equal(youtubeConsentCheckDue("2026-11-29T00:00:00Z", now), false);
  assert.equal(youtubeConsentCheckDue("2026-11-23T00:00:00Z", now), true);
  assert.equal(youtubeConsentCheckDue(null, now), true);
  assert.equal(youtubeConsentCheckDue("not a date", now), true);
});

test("the grant is revoked at Google unless the same person has another YouTube connection", () => {
  assert.equal(mayRevokeYoutubeGrant({ otherYoutubeConnections: 0 }), true);
  // The same Google account connected to a second agent: revoking would end that one too.
  assert.equal(mayRevokeYoutubeGrant({ otherYoutubeConnections: 1 }), false);
});

test("an aging job carries its cutoff to the agent computer and stops at the day before it", () => {
  const before = youtubeAgingCutoff(new Date("2026-11-30T00:00:00Z"));
  assert.deepEqual(
    runtimeSelector(
      "connection",
      { agentSlug: "yara", toolPrefixes: [...YOUTUBE_AGED_TOOL_PREFIXES], threadIds: ["t1"], before },
      { bySlug: true },
    ),
    { threadIds: ["t1"], agentSlug: "yara", toolPrefixes: [...YOUTUBE_AGED_TOOL_PREFIXES], before },
  );
  // Archives are one file per UTC day: only days wholly before the cutoff.
  assert.equal(archiveDayBefore("2026-11-07T00:00:00.000Z"), "2026-11-07");
  assert.equal(archiveDayBefore("2026-11-07T15:30:00.000Z"), "2026-11-07");
  assert.equal(archiveDayBefore(undefined), null);
});
