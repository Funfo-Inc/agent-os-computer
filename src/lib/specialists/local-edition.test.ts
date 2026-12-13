import assert from "node:assert/strict";
import test from "node:test";

import { specialistLocalBlocker, specialistsOfferedIn } from "./local-edition";
import { SPECIALIST_TEMPLATES } from "./templates";

// The whole answer, written out. A new specialist, or one whose sign-in
// changes, lands here: say whether it works in the Mac app, and why not.
const NOT_IN_THE_MAC_APP: Record<string, "cloud-sign-in" | "public-address" | "made-for-our-app"> = {
  // Signed in through an app registered for Agent OS Cloud.
  freee: "cloud-sign-in",
  reviews: "cloud-sign-in",
  linkedin: "cloud-sign-in",
  youtube: "cloud-sign-in",
  tiktok: "cloud-sign-in",
  // Gina: her narrower Google consent exists to fit our verified app, which is
  // the cloud's. On a Mac, Sam covers it through the person's own Google app.
  "google-calendar-docs": "made-for-our-app",
  // Called by its service, which needs a public address.
  line: "public-address",
  receptionist: "public-address",
  // Instagram downloads every photo and video from a public link.
  instagram: "public-address",
};

test("the specialists the Mac app leaves out, each with its reason", () => {
  const blocked = Object.fromEntries(
    SPECIALIST_TEMPLATES.map((template) => [template.slug, specialistLocalBlocker(template)] as const).filter(
      ([, blocker]) => blocker !== null,
    ),
  );
  assert.deepEqual(blocked, NOT_IN_THE_MAC_APP);
});

test("the Mac app offers every other specialist, in catalog order", () => {
  const offered = specialistsOfferedIn("local").map((template) => template.slug);
  assert.deepEqual(
    offered,
    SPECIALIST_TEMPLATES.map((template) => template.slug).filter((slug) => !(slug in NOT_IN_THE_MAC_APP)),
  );
  // The ones a person on a Mac is most likely to want are among them.
  for (const slug of ["codex", "claude-code", "browser", "lark", "office", "github", "x", "gws"]) {
    assert.ok(offered.includes(slug), slug);
  }
});

test("the cloud offers the whole catalog", () => {
  assert.deepEqual(
    specialistsOfferedIn("cloud").map((template) => template.slug),
    SPECIALIST_TEMPLATES.map((template) => template.slug),
  );
});

test("GitHub and Claude Code sign in on the agent computer, so their browser sign-in does not count", () => {
  // Cody and Ada both carry the GitHub lane, which is a browser sign-in in the cloud.
  for (const slug of ["github", "claude-code", "codex"]) {
    const template = SPECIALIST_TEMPLATES.find((one) => one.slug === slug);
    assert.ok(template, slug);
    assert.equal(specialistLocalBlocker(template), null, slug);
  }
});

test("a specialist with no account to connect works anywhere", () => {
  assert.equal(specialistLocalBlocker({ slug: "made-up", toolNames: [], lanes: [], connections: [] }), null);
});

test("one tool of a called service is enough to leave a specialist out", () => {
  assert.equal(
    specialistLocalBlocker({ slug: "made-up", toolNames: ["line_rich_menu"], lanes: [], connections: [] }),
    "public-address",
  );
  assert.equal(
    specialistLocalBlocker({ slug: "made-up", toolNames: ["linkedin_post"], lanes: [], connections: [] }),
    "cloud-sign-in",
  );
  assert.equal(
    specialistLocalBlocker({ slug: "made-up", toolNames: ["instagram_post"], lanes: [], connections: [] }),
    "public-address",
  );
});

test("Google Workspace signs in on the Mac through the person's own Google app", () => {
  // No app of ours is involved, so Sam's Gmail and Drive consent works there.
  for (const lanes of [[], [{ lane: "gws" as const }], [{ lane: "gws" as const, scope: "sheets" }]]) {
    assert.equal(specialistLocalBlocker({ slug: "made-up", toolNames: ["gws_pull_token"], lanes, connections: [] }), null);
  }
});

test("a specialist built on the consent cut for our verified app is the cloud's", () => {
  for (const scope of ["calendar-docs", ["workspace", "calendar-docs"]]) {
    assert.equal(
      specialistLocalBlocker({
        slug: "made-up",
        toolNames: ["gws_pull_token"],
        lanes: [{ lane: "gws", scope }],
        connections: [],
      }),
      "made-for-our-app",
      JSON.stringify(scope),
    );
  }
});

test("the other Google services still sign in through our apps, which the Mac app does not carry", () => {
  for (const tool of ["gbp_reviews_list", "youtube_upload"]) {
    assert.equal(
      specialistLocalBlocker({ slug: "made-up", toolNames: [tool], lanes: [], connections: [] }),
      "cloud-sign-in",
      tool,
    );
  }
});

test("Google Ads signs in on the Mac through the person's own Google app, as it does in the cloud", () => {
  assert.equal(
    specialistLocalBlocker({ slug: "made-up", toolNames: ["google_ads_query"], lanes: [{ lane: "google-ads" }], connections: [] }),
    null,
  );
  assert.ok(specialistsOfferedIn("local").some((template) => template.slug === "google-ads"));
});
