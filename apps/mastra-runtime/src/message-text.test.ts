import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseMarkdown, stringifyMarkdown } from "chat";

import { appendToMessage, prependToMessage, setMessageText } from "./message-text.js";

/** What core feeds the agent: the AST when there is one, else `text` (@mastra/core `messageText`). */
function turnText(message: { text: string; formatted?: unknown }): string {
  return (
    (message.formatted ? stringifyMarkdown(message.formatted as never).trim() : undefined) ||
    message.text
  );
}

function withAst(text: string): { text: string; formatted: unknown } {
  return { text, formatted: parseMarkdown(text) };
}

const SAVED =
  "[file received and saved to workspace path: lark-inbound/om_x100b/__Leads_2026-10-18_2026-10-24.csv (text/csv, 2296 bytes) — read it from there]";

describe("message-text", () => {
  it("a whole-text rewrite reaches the turn verbatim, underscores and brackets intact", () => {
    const message = withAst('<file key="file_v3_0016r_5be7" name="機材無償キャンペーン_Leads.csv"/>');
    setMessageText(message, SAVED);
    assert.equal(message.text, SAVED);
    assert.equal(turnText(message), SAVED, "a text node would have come back as om\\_x100b/\\_\\_Leads");
  });

  it("an appended note reaches the turn and the original AST (a link) survives", () => {
    const message = withAst("see [the deck](https://example.com/deck)");
    appendToMessage(message, SAVED);
    assert.equal(message.text, `see [the deck](https://example.com/deck)\n${SAVED}`);
    const turn = turnText(message);
    assert.match(turn, /\[the deck\]\(https:\/\/example\.com\/deck\)/);
    assert.ok(turn.endsWith(SAVED), turn);
  });

  it("a prepended block reaches the turn ahead of the message", () => {
    const block = "[Group context]\n- 12:00 Alice: see a_b_c";
    const message = withAst("@SFA check this");
    prependToMessage(message, block);
    assert.equal(message.text, `${block}\n\n@SFA check this`);
    assert.equal(turnText(message), `${block}\n\n@SFA check this`);
  });

  it("messages without an AST keep working on text alone", () => {
    const message: { text: string; formatted?: unknown } = { text: "" };
    appendToMessage(message, SAVED);
    assert.equal(message.text, SAVED);
    assert.equal(message.formatted, undefined);
    prependToMessage(message, "ctx");
    setMessageText(message, "done");
    assert.equal(turnText(message), "done");
  });
});
