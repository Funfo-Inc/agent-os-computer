import assert from "node:assert/strict";
import { test } from "node:test";

import { rosterForEdition } from "./edition-roster";

const agents = [{ slug: "administrator" }, { slug: "leader" }, { slug: "agent-manager-0d15bdf4" }, { slug: "browser-0d15bdf4" }];

test("the cloud lists every agent", () => {
  assert.deepEqual(rosterForEdition(agents, false), agents);
});

test("a local edition leaves the team's administrator out, under either of its slugs", () => {
  assert.deepEqual(
    rosterForEdition(agents, true).map((agent) => agent.slug),
    ["agent-manager-0d15bdf4", "browser-0d15bdf4"],
  );
});
