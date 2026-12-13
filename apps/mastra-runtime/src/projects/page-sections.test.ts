import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  appendNote,
  findSection,
  MAX_NOTE_CHARS,
  normalizeNote,
  pageOutline,
  replaceSection,
  replaceText,
  sliceBody,
} from "./page-sections.js";

const PAGE = [
  "Opening line.",
  "",
  "## Refunds",
  "",
  "Within 30 days.",
  "",
  "### Exceptions",
  "",
  "Sale items.",
  "",
  "## Shipping",
  "",
  "Two days.",
  "",
].join("\n");

describe("pageOutline", () => {
  it("lists headings with their line numbers", () => {
    assert.deepEqual(pageOutline(PAGE), [
      { level: 2, heading: "Refunds", line: 3 },
      { level: 3, heading: "Exceptions", line: 7 },
      { level: 2, heading: "Shipping", line: 11 },
    ]);
  });

  it("does not take a # inside a code fence for a heading", () => {
    assert.deepEqual(pageOutline("```sh\n# a comment\n```\n\n## Real"), [
      { level: 2, heading: "Real", line: 5 },
    ]);
  });
});

describe("sliceBody", () => {
  it("returns whole lines up to the budget and says more remain", () => {
    const slice = sliceBody("one\ntwo\nthree\nfour", { maxChars: 8 });
    assert.equal(slice.text, "one\ntwo");
    assert.equal(slice.toLine, 2);
    assert.equal(slice.totalLines, 4);
    assert.equal(slice.more, true);
  });

  it("continues from a line and finishes", () => {
    const slice = sliceBody("one\ntwo\nthree", { fromLine: 3, maxChars: 100 });
    assert.deepEqual(slice, { text: "three", fromLine: 3, toLine: 3, totalLines: 3, more: false });
  });

  it("cuts a single line longer than the budget instead of returning nothing", () => {
    const slice = sliceBody(`${"x".repeat(50)}\nnext`, { maxChars: 10 });
    assert.equal(slice.text, "x".repeat(10));
    assert.equal(slice.more, true);
    assert.equal(slice.toLine, 1);
  });

  it("stops at the end of a section even with budget left", () => {
    const { line, endLine } = findSection(PAGE, "Refunds");
    const slice = sliceBody(PAGE, { fromLine: line, endLine: endLine - 1, maxChars: 1000 });
    assert.ok(slice.text.includes("Sale items."));
    assert.ok(!slice.text.includes("Two days."));
    assert.equal(slice.more, false);
  });

  it("reports an empty read past the end", () => {
    assert.deepEqual(sliceBody("one", { fromLine: 9, maxChars: 10 }), {
      text: "",
      fromLine: 0,
      toLine: 0,
      totalLines: 1,
      more: false,
    });
  });
});

describe("findSection", () => {
  it("matches a heading loosely and includes its subsections", () => {
    assert.deepEqual(findSection(PAGE, "## refunds"), { line: 3, endLine: 11 });
    assert.deepEqual(findSection(PAGE, "Exceptions"), { line: 7, endLine: 11 });
  });

  it("names the headings it knows when none match", () => {
    assert.throws(() => findSection(PAGE, "Returns"), /Refunds \| Exceptions \| Shipping/);
  });

  it("refuses an ambiguous heading", () => {
    assert.throws(() => findSection("## A\n\nx\n\n## A\n\ny", "A"), /matches 2 headings \(lines 1, 5\)/);
  });

  it("matches Japanese full-width text the way it was written", () => {
    assert.deepEqual(findSection("## 返金ポリシー\n\n本文", "返金ポリシー"), { line: 1, endLine: 4 });
  });
});

describe("replaceSection", () => {
  it("changes only what is under the heading", () => {
    const next = replaceSection(PAGE, "Refunds", "Within 14 days.");
    assert.ok(next.startsWith("Opening line.\n\n## Refunds\n\nWithin 14 days.\n\n## Shipping"));
    assert.ok(next.includes("Two days."));
    assert.ok(!next.includes("Sale items."));
  });

  it("leaves a heading on its own when given no text", () => {
    assert.equal(replaceSection("## A\n\nx\n\n## B\n\ny", "A", " "), "## A\n\n## B\n\ny");
  });
});

describe("replaceText", () => {
  it("replaces one exact passage", () => {
    assert.ok(replaceText(PAGE, "Within 30 days.", "Within 14 days.").includes("Within 14 days."));
  });

  it("refuses text that is not there or is there twice", () => {
    assert.throws(() => replaceText(PAGE, "nope", "x"), /not on this Page/);
    assert.throws(() => replaceText("a b a", "a", "x"), /more than once/);
    assert.throws(() => replaceText(PAGE, "", "x"), /empty/);
  });
});

describe("normalizeNote", () => {
  it("folds a note to one line", () => {
    assert.equal(normalizeNote("  a\n\n b  "), "a b");
  });

  it("refuses an empty note and an essay", () => {
    assert.throws(() => normalizeNote("  \n "), /empty/);
    assert.throws(() => normalizeNote("x".repeat(MAX_NOTE_CHARS + 1)), /project_edit/);
  });
});

describe("appendNote", () => {
  it("creates the section at the end of the Page", () => {
    assert.equal(appendNote("Body.\n", "fact"), "Body.\n\n## Notes\n\n- fact\n");
  });

  it("creates it on an empty Page, under the heading asked for", () => {
    assert.equal(appendNote("", "事実", "メモ"), "## メモ\n\n- 事実\n");
  });

  it("joins the existing list, before the next heading", () => {
    const body = "## Notes\n\n- first\n\n## Later\n\ntext\n";
    assert.equal(appendNote(body, "second"), "## Notes\n\n- first\n- second\n\n## Later\n\ntext\n");
  });

  it("fills an empty section", () => {
    assert.equal(appendNote("## Notes\n\n## Later\n", "fact"), "## Notes\n\n- fact\n\n## Later\n");
  });

  it("appends to a notes section that ends the Page", () => {
    assert.equal(appendNote("## Notes\n\n- first\n", "second"), "## Notes\n\n- first\n- second\n");
  });

  it("does not see a heading inside a code fence", () => {
    const body = "```md\n## Notes\n```\n";
    assert.ok(appendNote(body, "fact").endsWith("```\n\n## Notes\n\n- fact\n"));
  });
});
