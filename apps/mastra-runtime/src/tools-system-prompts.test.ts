import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  LINE_FOLLOWERS_SYSTEM_PROMPT,
  LINE_FOLLOWERS_TOOL_ID,
  LINE_PUSH_TOOL_ID,
} from "./tools/line.js";
import { composeToolSystemPrompts } from "./tools.js";

describe("composeToolSystemPrompts", () => {
  it("gives an agent the follower rules whichever half of the pair it attaches", () => {
    // Two tools, one block of guidance — an agent that attaches only the send
    // side must still be told to confirm before messaging people.
    for (const toolId of [LINE_FOLLOWERS_TOOL_ID, LINE_PUSH_TOOL_ID]) {
      assert.equal(composeToolSystemPrompts([toolId]), LINE_FOLLOWERS_SYSTEM_PROMPT);
    }
  });

  it("emits a shared fragment once when both tools are attached", () => {
    const composed = composeToolSystemPrompts([LINE_FOLLOWERS_TOOL_ID, LINE_PUSH_TOOL_ID]);
    assert.equal(composed, LINE_FOLLOWERS_SYSTEM_PROMPT);
  });

  it("returns null when nothing attached carries guidance", () => {
    assert.equal(composeToolSystemPrompts([]), null);
    assert.equal(composeToolSystemPrompts(null), null);
    assert.equal(composeToolSystemPrompts(["not_a_real_tool"]), null);
  });
});
