import assert from "node:assert/strict";
import { test } from "node:test";
import { splitLongMessage } from "./long-message";
import { formatSelectionQuote, splitSelectionQuotes } from "./selection-quotes";
import { parseFileTokens, stripFileTokens } from "./file-tokens";

const report = "A long pasted report with **literal Markdown** and <html>. ".repeat(30);
const recipient = "<@a:project-manager|プロジェクトマネージャー> ";

test("ordinary requests, short quotes and single-line instructions stay inline", () => {
  for (const body of ["", "Can you update the page?", "First line\nSecond line", `${recipient}Create a page.`, "x".repeat(999)]) {
    assert.deepEqual(splitLongMessage(body), { intro: body, block: null });
  }
});

test("existing long messages keep their short request outside the text block", () => {
  const intro = `${recipient}新しいページを作りたいです。どんな内容にするか一緒に考えて、書いてください。\n\n`;
  assert.deepEqual(splitLongMessage(intro + report), { intro, block: report });
});

test("unbroken pasted text collapses while its addressed recipient stays visible", () => {
  assert.deepEqual(splitLongMessage(recipient + report), { intro: recipient, block: report });
  assert.deepEqual(splitLongMessage(report), { intro: "", block: report });
  const recipients = `${recipient}<@a:reviewer|Reviewer> `;
  assert.deepEqual(splitLongMessage(recipients + report), { intro: recipients, block: report });
});

test("multiline snippets also collapse even when their character count is small", () => {
  const body = Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`).join("\n");
  assert.deepEqual(splitLongMessage(body), { intro: "", block: body });
});

test("document headings, code fences, quotes and lists stay with the pasted document", () => {
  for (const heading of ["# Report", "```ts", "~~~", "> A quote", "- Item", "* Item", "1. Item"]) {
    const block = `${heading}\n\n${report}`;
    assert.deepEqual(splitLongMessage(recipient + block), { intro: recipient, block });
  }
});

test("splitting preserves every byte, including CRLF, blank lines and literal tokens", () => {
  for (const body of [
    `${recipient}Please summarize.\r\n \r\n${report}\r\n\r\n  Last line  `,
    `語`.repeat(1_000),
    `${"First paragraph. ".repeat(24)}\n\n${report}`,
    `${recipient}\n\n${report}\n<@a:example|Example> &amp; :chatgpt-content-reference{index="0"}`,
  ]) {
    const result = splitLongMessage(body);
    assert.notEqual(result.block, null);
    assert.equal(result.intro + result.block, body);
  }
});

test("a short request is only split out when the remainder still warrants a block", () => {
  const body = `x`.repeat(300) + "\n\n" + `y`.repeat(700);
  assert.deepEqual(splitLongMessage(body), { intro: "", block: body });
});

test("citations and file attachments remain separate from the long text", () => {
  const quote = { id: "quote", title: "Guide", path: "guide.md", text: report };
  const file = "<file:8f1c0000-1234-4123-8123-123456789abc|report.pdf>";
  const body = `${recipient}${formatSelectionQuote(quote)}\n\nPlease summarize.\n\n${report}\n${file}`;
  const segments = splitSelectionQuotes(stripFileTokens(body));
  assert.equal(segments.filter(segment => segment.kind === "quote").length, 1);
  const textBlocks = segments.filter(segment => segment.kind === "text")
    .map(segment => splitLongMessage(segment.text.trim())).filter(segment => segment.block !== null);
  assert.deepEqual(textBlocks, [{ intro: "Please summarize.\n\n", block: report.trim() }]);
  assert.deepEqual(parseFileTokens(body), [{ id: "8f1c0000-1234-4123-8123-123456789abc", name: "report.pdf" }]);
});
