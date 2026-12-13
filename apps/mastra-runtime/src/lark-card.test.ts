import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildLarkCard,
  clampViewText,
  fitsLarkCard,
  larkButtonsCard,
  larkCardMarkdown,
  larkViewMessage,
  stripFontTags,
} from "./lark-card.js";

type Element = Record<string, unknown> & { tag: string };
const elementsOf = (card: Record<string, unknown>) => (card.body as { elements: Element[] }).elements;

describe("buildLarkCard", () => {
  it("lays out text, error, steps, buttons, status — and can be patched in place", () => {
    const card = buildLarkCard({
      text: "Done.",
      error: "❌ Error: <boom>",
      steps: ["🔎 Searching the web"],
      buttons: [
        { label: "Open", url: "https://example.com/a" },
        { label: "Second", url: "https://example.com/b" },
      ],
      status: "✓ 1 step · 4s",
    });
    assert.equal(card.schema, "2.0");
    assert.equal((card.config as { update_multi: boolean }).update_multi, true);
    const elements = elementsOf(card);
    assert.deepEqual(
      elements.map((e) => e.tag),
      ["markdown", "markdown", "markdown", "button", "button", "markdown"],
    );
    assert.equal(elements[1]!.content, "❌ Error: ＜boom＞", "no tags from an error string");
    assert.match(String(elements[2]!.content), /<font color='grey'>🔎 Searching the web<\/font>/);
    assert.deepEqual(
      elements.slice(3, 5).map((b) => [b.type, b.width]),
      [
        ["primary_filled", "fill"],
        ["default", "fill"],
      ],
    );
    assert.deepEqual((elements[3]!.behaviors as unknown[])[0], {
      type: "open_url",
      default_url: "https://example.com/a",
      pc_url: "https://example.com/a",
      ios_url: "https://example.com/a",
      android_url: "https://example.com/a",
    });
  });

  it("summarizes the reply for the notification preview", () => {
    const card = buildLarkCard({ text: "## Sales\n**Up 12%** this week — see [report](https://x)", status: "⏳ Working on it…" });
    assert.equal((card.config as { summary: { content: string } }).summary.content, "Sales Up 12% this week — see report");
    const working = buildLarkCard({ text: "", status: "⏳ Working on it…" });
    assert.equal((working.config as { summary: { content: string } }).summary.content, "⏳ Working on it…");
  });

  it("escapes our own grey lines so a heads-up can't inject tags", () => {
    const card = buildLarkCard({ text: "", status: "⏳ <at id=all></at> checking" });
    // The summary is plain text (a notification preview); the body is markdown.
    assert.doesNotMatch(JSON.stringify(card.body), /<at id=all>/);
  });

  it("buttons-only card", () => {
    const elements = elementsOf(larkButtonsCard([{ label: "Sign in", url: "https://example.com/s" }], "Your link"));
    assert.deepEqual(
      elements.map((e) => e.tag),
      ["markdown", "button"],
    );
  });

  it("keeps every URL in the text fallback", () => {
    const message = larkViewMessage({ text: "Ready", buttons: [{ label: "Open", url: "https://example.com/r" }] });
    assert.equal(message.fallbackText, "Ready\n\nOpen: https://example.com/r");
    assert.equal(message.card.type, "card");
  });

  /**
   * Agents may color words on Lark (agent-request-context.ts). The card body
   * keeps the tag; the notification preview and the text fallback are plain
   * text, where it would show as `<font color='red'>`.
   */
  it("keeps color tags in the card, drops them from the preview and the fallback", () => {
    const message = larkViewMessage({ text: "売上は **<font color='red'>-12%</font>** でした" });
    assert.equal(elementsOf(message.larkCard)[0]?.content, "売上は **<font color='red'>-12%</font>** でした");
    assert.equal((message.larkCard.config as { summary: { content: string } }).summary.content, "売上は -12% でした");
    assert.equal(message.fallbackText, "売上は **-12%** でした");
  });

  it("@-mentions on the card's first line, never in the preview or the fallback", () => {
    const message = larkViewMessage({ text: "10/19分は、まだ完了していません。", mention: "ou_0de2a7e4649895bb" });
    assert.equal(elementsOf(message.larkCard)[0]?.content, "<at id=ou_0de2a7e4649895bb></at>\n10/19分は、まだ完了していません。");
    assert.equal((message.larkCard.config as { summary: { content: string } }).summary.content, "10/19分は、まだ完了していません。");
    assert.equal(message.fallbackText, "10/19分は、まだ完了していません。");
  });

  it("a working card with no text yet still carries the mention", () => {
    const elements = elementsOf(buildLarkCard({ text: "", mention: "ou_alice", status: "⏳ Working on it…" }));
    assert.equal(elements[0]?.content, "<at id=ou_alice></at>");
  });

  it("drops a mention that isn't a Lark open_id", () => {
    for (const mention of ["all", "ou_x></at><at id=all", "on_123", ""]) {
      const card = buildLarkCard({ text: "Hi there", mention });
      assert.equal(elementsOf(card)[0]?.content, "Hi there", mention);
    }
  });
});

describe("stripFontTags", () => {
  it("keeps the words, drops the tags in any quoting or case", () => {
    assert.equal(stripFontTags(`<font color='red'>a</font> <FONT color="green">b</FONT> <font>c</font >`), "a b c");
    assert.equal(stripFontTags("x < 5 and <b>y</b> stay"), "x < 5 and <b>y</b> stay");
  });
});

describe("larkCardMarkdown", () => {
  it("demotes headings, turns images into links, keeps code untouched", () => {
    const md = "# Title\n\n## Part\n\n![chart](https://example.com/c.png)\n\n```js\nconst x = '$1 $&';\n# not a heading\n```";
    const out = larkCardMarkdown(md);
    assert.match(out, /^#### Title/m);
    assert.match(out, /^##### Part/m);
    assert.match(out, /\[chart\]\(https:\/\/example.com\/c.png\)/);
    assert.doesNotMatch(out, /!\[/);
    assert.match(out, /const x = '\$1 \$&';\n# not a heading/, "code block verbatim, `$` patterns included");
  });

  it("drops zero-width characters and blank runs", () => {
    assert.equal(larkCardMarkdown("​hello\n\n\n\nworld﻿"), "hello\n\nworld");
    assert.equal(larkCardMarkdown("  ​ "), "");
  });

  /**
   * The card is patched every 1.5 s while the reply streams, so a frame can
   * end mid-tag. Shown as is, Lark would print `<font color='re` for a frame,
   * or color everything after an open tag until it closes.
   */
  it("drops a color tag cut off mid-stream and closes one still open", () => {
    assert.equal(larkCardMarkdown("Sales <font color='re"), "Sales");
    assert.equal(larkCardMarkdown("Sales <fo"), "Sales");
    assert.equal(larkCardMarkdown("Sales <"), "Sales");
    assert.equal(larkCardMarkdown("Sales <font color='red'>-12"), "Sales <font color='red'>-12</font>");
    assert.equal(larkCardMarkdown("Sales <font color='red'>-12%</fo"), "Sales <font color='red'>-12%</font>");
    assert.equal(larkCardMarkdown("<font color='red'>a</font> b"), "<font color='red'>a</font> b");
    assert.equal(larkCardMarkdown("if x < 5 then"), "if x < 5 then");
  });
});

describe("size", () => {
  it("clamps a streaming reply that outgrows the card", () => {
    const huge = "あ".repeat(20_000);
    assert.equal(fitsLarkCard(buildLarkCard({ text: huge })), false);
    const clamped = clampViewText({ text: huge, steps: ["📄 Reading files"], status: "⏳" });
    assert.equal(fitsLarkCard(buildLarkCard(clamped)), true);
    assert.ok(clamped.text.endsWith("…") && clamped.text.length > 5_000, "keeps as much as fits");
  });
});
