import assert from "node:assert/strict";
import test from "node:test";

import { seededSpecialistTemplates } from "@/lib/specialists/seed-agents";

import { specialistsToOffer, starterAgents, waitingForStarters } from "./starter-agents";

const keys = (starters: ReturnType<typeof starterAgents>) => starters.map((starter) => starter.key);
const none = { codexOnTheWay: false, codyOnTheWay: false };

test("the three every person starts with are listed before the agent computer answers", () => {
  const starters = starterAgents({ handles: null, ...none });
  assert.deepEqual(keys(starters), ["agent-manager", "project-manager", "browser"]);
  assert.deepEqual(
    starters.map((starter) => starter.avatarSlug),
    ["agent-manager", "project-manager", "browser"],
  );
  assert.equal(waitingForStarters(starters), false);
});

test("the list names every specialist a person is seeded with", () => {
  // If another specialist is seeded for everyone, it belongs on this screen too.
  const starters = keys(starterAgents({ handles: null, ...none }));
  for (const template of seededSpecialistTemplates()) {
    assert.ok(starters.includes(template.slug as (typeof starters)[number]), template.slug);
  }
});

test("a listed agent lends its own handle to the avatar", () => {
  const starters = starterAgents({
    handles: ["@agent-manager-9a4e6c7f", "browser-9a4e6c7f", "@project-manager-9a4e6c7f", "administrator"],
    ...none,
  });
  assert.deepEqual(
    starters.map((starter) => starter.avatarSlug),
    ["@agent-manager-9a4e6c7f", "@project-manager-9a4e6c7f", "browser-9a4e6c7f"],
  );
});

test("Codex Ada is shown only with a ChatGPT plan, and as on her way until she is listed", () => {
  assert.deepEqual(keys(starterAgents({ handles: [], ...none })), ["agent-manager", "project-manager", "browser"]);

  const adding = starterAgents({ handles: ["agent-manager-1a2b3c4d"], codexOnTheWay: true, codyOnTheWay: false });
  assert.deepEqual(
    adding.find((starter) => starter.key === "codex"),
    { key: "codex", avatarSlug: "codex", state: "adding" },
  );
  assert.equal(waitingForStarters(adding), true);

  const here = starterAgents({ handles: ["codex-1a2b3c4d"], codexOnTheWay: true, codyOnTheWay: false });
  assert.deepEqual(
    here.find((starter) => starter.key === "codex"),
    { key: "codex", avatarSlug: "codex-1a2b3c4d", state: "here" },
  );
  assert.equal(waitingForStarters(here), false);
});

test("Claude Code Cody is shown only on a Mac with Claude Code, and as on its way until it is listed", () => {
  const adding = starterAgents({ handles: [], codexOnTheWay: false, codyOnTheWay: true });
  assert.deepEqual(
    adding.find((starter) => starter.key === "claude-code"),
    { key: "claude-code", avatarSlug: "claude-code", state: "adding" },
  );
  assert.equal(waitingForStarters(adding), true);

  const here = starterAgents({ handles: ["claude-code-1a2b3c4d"], codexOnTheWay: false, codyOnTheWay: true });
  assert.deepEqual(
    here.find((starter) => starter.key === "claude-code"),
    { key: "claude-code", avatarSlug: "claude-code-1a2b3c4d", state: "here" },
  );
  // Listed is enough: a Cody that is already there needs no one to say it was asked for.
  assert.equal(
    starterAgents({ handles: ["claude-code-1a2b3c4d"], ...none }).some((starter) => starter.key === "claude-code"),
    true,
  );
});

test("the order is the managers, the two that write code, then the browser", () => {
  assert.deepEqual(keys(starterAgents({ handles: null, codexOnTheWay: true, codyOnTheWay: true })), [
    "agent-manager",
    "project-manager",
    "codex",
    "claude-code",
    "browser",
  ]);
});

test("an agent that only starts with the same letters is not taken for a starter", () => {
  const starters = starterAgents({ handles: ["codexter-1a2b3c4d", "browsers", "claude-codex"], ...none });
  assert.deepEqual(keys(starters), ["agent-manager", "project-manager", "browser"]);
  assert.equal(starters.at(-1)?.avatarSlug, "browser");
});

test("the specialists offered below leave out the ones introduced above", () => {
  const all = [{ slug: "browser" }, { slug: "codex" }, { slug: "claude-code" }, { slug: "office" }];
  assert.deepEqual(
    specialistsToOffer(all, starterAgents({ handles: null, ...none })).map((specialist) => specialist.slug),
    ["codex", "claude-code", "office"],
  );
  assert.deepEqual(
    specialistsToOffer(all, starterAgents({ handles: null, codexOnTheWay: true, codyOnTheWay: true })).map(
      (specialist) => specialist.slug,
    ),
    ["office"],
  );
});

test("the Mac welcome lists the specialists that work on a Mac, Sam among them, and leaves cloud-only ones out", () => {
  const catalog = [
    { slug: "lark" },
    { slug: "gws" },
    { slug: "google-calendar-docs" },
    { slug: "youtube" },
    { slug: "office" },
  ];
  assert.deepEqual(specialistsToOffer(catalog, []).map(({ slug }) => slug), ["lark", "gws", "office"]);
});
