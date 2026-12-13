import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ADMIN_ONLY_TOOL_IDS, adminOnlyTools } from "./tools.js";

/**
 * The report tools ride along with the admin agent at build time, whatever
 * its stored `tool_names` say — an admin agent seeded before a report tool
 * existed must still get it — and never with anyone else.
 */
describe("adminOnlyTools", () => {
  it("gives every admin slug the full set of report tools", () => {
    for (const slug of ["administrator", "leader"]) {
      assert.deepEqual(
        Object.keys(adminOnlyTools(slug)).sort(),
        [...ADMIN_ONLY_TOOL_IDS].sort(),
        `${slug} is missing a report tool`,
      );
    }
  });

  it("gives any other agent, or no agent, nothing", () => {
    assert.deepEqual(adminOnlyTools("assistant-c639fcc9"), {});
    assert.deepEqual(adminOnlyTools(undefined), {});
    assert.deepEqual(adminOnlyTools(null), {});
  });
});
