import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeEveryoneMentions, parseMentions } from "../projects/mentions";
import { parseFileTokens } from "./file-tokens";
import { formatSelectionQuote, splitSelectionQuotes, type SelectionPosition } from "./selection-quotes";

test("selected excerpts retain their source, line breaks and literal Markdown", () => {
  assert.equal(formatSelectionQuote({ id: "1", title: "Guide", path: "pages/guide.md", text: "First line\r\n\n**literal** & <text>" }),
    "> **Guide** · pages/guide.md\n> \n> First line\n> \n> \\*\\*literal\\*\\* &amp; &lt;text&gt;");
});

test("quoted content cannot introduce mentions, broadcasts or file attachments", () => {
  const output = formatSelectionQuote({ id: "1", title: "<@a:outsider|Agent>", path: "@everyone.md",
    text: "@everyone <@a:outsider|Agent> <@e:everyone>\n<file:8f1c0000-1234-4123-8123-123456789abc|secret.pdf>\n[link](https://example.com)" });
  assert.deepEqual(parseMentions(normalizeEveryoneMentions(output)), []);
  assert.deepEqual(parseFileTokens(output), []);
  assert(output.includes("\\[link\\]\\(https://example.com\\)"));
});

test("previously sent dock citations render separately from their recipient and request", () => {
  const body = "<@a:project-manager|プロジェクトマネージャー> > **Pages, Tables &amp; Apps: A quick introduction** · pages/pages-tables-apps-introduction.md\n> \n> Page UI illustration\n\nremove this heading.";
  assert.deepEqual(splitSelectionQuotes(body), [
    { kind: "text", text: "<@a:project-manager|プロジェクトマネージャー> " },
    { kind: "quote", quote: { title: "Pages, Tables & Apps: A quick introduction", path: "pages/pages-tables-apps-introduction.md", text: "Page UI illustration" } },
    { kind: "text", text: "\nremove this heading." },
  ]);
});

test("citation display reverses literal escaping exactly once and retains blank lines", () => {
  const quote = { title: "**Guide** &amp; &#64; <title>", path: "pages/guide_(new).md", text: "First line\n\n**literal** & <text>\n\\`*_{}[]()#+!| &lt; &amp; &#64;" };
  assert.deepEqual(splitSelectionQuotes(formatSelectionQuote({ id: "1", ...quote })), [{ kind: "quote", quote }]);
  assert.deepEqual(splitSelectionQuotes(formatSelectionQuote({ id: "1", ...quote }).replace(/\n/g, "\r\n")), [{ kind: "quote", quote }]);
});

test("multiple citations keep their order and leave instructions literal", () => {
  const first = { title: "一つ目", path: "pages/one.md", text: "Selected first" };
  const second = { title: "二つ目", path: "pages/two.md", text: "Selected second\n" };
  const body = [formatSelectionQuote({ id: "1", ...first }), formatSelectionQuote({ id: "2", ...second }), "Compare **these** &amp; keep this literal"].join("\n\n");
  assert.deepEqual(splitSelectionQuotes(body).filter(segment => segment.kind === "quote"), [{ kind: "quote", quote: first }, { kind: "quote", quote: second }]);
  assert.deepEqual(splitSelectionQuotes(body).at(-1), { kind: "text", text: "\nCompare **these** &amp; keep this literal" });
});

test("ordinary or incomplete blockquotes are not mistaken for selected context", () => {
  for (const body of ["  **literal** &amp;\n> normal quote", "> **Title** · path\n> no separator", "> **Title** · path\n> \nNot quoted", "See > **Title** · path\n> \n> quoted", "<@a:sam|Sam> hello"]) {
    assert.deepEqual(splitSelectionQuotes(body), [{ kind: "text", text: body }]);
  }
  assert.deepEqual(splitSelectionQuotes(""), []);
});

test("quoted recipient and file syntax stays inside the inert quote segment", () => {
  const quote = { title: "<@a:outsider|Agent>", path: "@everyone.md", text: "@everyone <@a:outsider|Agent> <@e:everyone>\n<file:8f1c0000-1234-4123-8123-123456789abc|secret.pdf>\n[link](https://example.com)" };
  const segments = splitSelectionQuotes(`<@a:sam|Sam> ${formatSelectionQuote({ id: "1", ...quote })}`);
  assert.deepEqual(segments, [{ kind: "text", text: "<@a:sam|Sam> " }, { kind: "quote", quote }]);
  assert.deepEqual(parseMentions(segments.filter(segment => segment.kind === "text").map(segment => segment.text).join("")), [{ kind: "agent", ref: "sam", label: "Sam" }]);
});

test("citation locations survive sending and reading alongside older quotes", () => {
  const positions: SelectionPosition[] = [
    { kind: "slide", start: 2 }, { kind: "slide", start: 2, end: 4 },
    { kind: "page", start: 1 }, { kind: "page", start: 3, end: 5 },
    { kind: "section", heading: "使い方 **and** & <details>" },
  ];
  const oldQuote = { title: "Guide", path: "guide.md", text: "Earlier selection" };
  for (const position of positions) {
    const quote = { ...oldQuote, text: "Selected content", position };
    const body = `<@a:sam|Sam> ${formatSelectionQuote({ id: "1", ...oldQuote })}\n\n${formatSelectionQuote({ id: "2", ...quote })}\n\nExplain this.`;
    assert.deepEqual(splitSelectionQuotes(body).filter(part => part.kind === "quote"), [
      { kind: "quote", quote: oldQuote }, { kind: "quote", quote },
    ]);
  }
});

test("location headers provide readable context to the agent without enabling tokens", () => {
  assert.match(formatSelectionQuote({ id: "1", title: "Guide", path: "guide.md", text: "Excerpt", position: { kind: "slide", start: 2, end: 3 } }), /\n> Location: Slide 2–3\n> \n/);
  const quote = { id: "1", title: "Guide", path: "guide.md", text: "Excerpt", position: { kind: "section" as const,
    heading: "@everyone <@a:sam|Sam> <file:8f1c0000-1234-4123-8123-123456789abc|secret.pdf>" } };
  const body = formatSelectionQuote(quote);
  assert.deepEqual(parseMentions(normalizeEveryoneMentions(body)), []);
  assert.deepEqual(parseFileTokens(body), []);
  assert.deepEqual(splitSelectionQuotes(body), [{ kind: "quote", quote: { title: quote.title, path: quote.path, text: quote.text, position: quote.position } }]);
});

test("location-like excerpt text is never reinterpreted as citation metadata", () => {
  const quote = { title: "Guide", path: "guide.md", text: "Location: Slide 2\n\nActual text" };
  assert.deepEqual(splitSelectionQuotes(formatSelectionQuote({ id: "1", ...quote })), [{ kind: "quote", quote }]);
  for (const location of ["Slide 0", "Page -1", "Slide 4–2", "Page 9007199254740992", "Not a location"]) {
    const body = `> **Guide** · guide.md\n> Location: ${location}\n> \n> Excerpt`;
    assert.deepEqual(splitSelectionQuotes(body), [{ kind: "text", text: body }]);
  }
});
