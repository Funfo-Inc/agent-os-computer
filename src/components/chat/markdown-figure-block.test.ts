import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { jsx } from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { Streamdown, type StreamdownProps } from "streamdown";
import { LocaleProvider } from "@/lib/i18n";
import { parseClosedFigureFence } from "@/components/markdown-figures/parse-figure";
import { ChatMarkdownFigureBlock } from "./markdown-figure-block";

// Match the real chat's code override: ordinary code still goes through its
// existing slot, including while a figure is unfinished or malformed.
const components: StreamdownProps["components"] = {
  code: ({ children, className }) => jsx("code", { className, "data-code-fallback": true, children }),
  a: ({ children, href }) => jsx("a", { href, "data-link-override": true, children }),
};

function render(content: string, streaming = false): string {
  return renderToStaticMarkup(jsx(LocaleProvider, {
    initialLocale: "ja",
    children: jsx(Streamdown, { children: content, isAnimating: streaming, BlockComponent: ChatMarkdownFigureBlock, components }),
  }));
}

test("chat renders all five figures on first paint, while live or from saved history", () => {
  const source = readFileSync(new URL("../../../docs/examples/markdown-figures.md", import.meta.url), "utf8");
  for (const streaming of [true, false]) {
    const html = render(source, streaming);
    for (const kind of ["decision", "check", "table", "compare", "score"]) assert.ok(html.includes(`data-figure="${kind}"`), kind);
    assert.equal((html.match(/<figure /g) ?? []).length, 5);
    assert.ok(html.includes('data-fill="half"'));
    assert.ok(html.includes("12月2日には"), "Prose after the last figure survives");
  }
});

test("streaming waits for the complete closing fence without remend inventing a figure", () => {
  const source = "```score\n# 評価\n\n- **日本語: 2.5/5**\n```";
  for (let end = 1; end < source.length; end++) {
    assert.equal(parseClosedFigureFence(source.slice(0, end)), null);
    assert.ok(!render(source.slice(0, end), true).includes("<figure"), `Premature figure at ${end}`);
  }
  assert.ok(render(source, true).includes('data-figure="score"'));
  assert.ok(render(source + "\n\nNext paragraph.", true).includes("Next paragraph."));
});

test("fence matching respects tilde, length, indentation and literal Markdown examples", () => {
  assert.ok(parseClosedFigureFence("~~~check\n- [x] Done\n~~~~\n\n"));
  assert.ok(parseClosedFigureFence("  ```score\r\n  - A: 0/5\r\n  ```\r\n"));
  for (const source of [
    "````score\n- A: 2/5\n```",
    "```score\n- A: 2/5\n~~~",
    "```score\n- A: 2/5\n``` trailing",
    "```score metadata\n- A: 2/5\n```",
    "```score\n- A: 2/5\n```\nExtra paragraph",
    "````markdown\n```score\n- A: 2/5\n```\n````",
  ]) assert.equal(parseClosedFigureFence(source), null, source);
  assert.ok(!render("````markdown\n```score\n- A: 2/5\n```\n````").includes("<figure"));
});

test("malformed figures stay readable and ordinary links and code retain their overrides", () => {
  const html = render("```score\n- Bad: 9/5\n```\n\nUse `outputs/report.csv` and [docs](https://example.com).\n\n```ts\nconst value = 1;\n```");
  assert.ok(!html.includes("<figure"));
  for (const text of ["Bad: 9/5", "outputs/report.csv", "const value = 1;"]) assert.ok(html.includes(text));
  assert.equal((html.match(/data-code-fallback/g) ?? []).length, 3);
  assert.ok(html.includes('data-link-override="true"'));
});

test("web-chat instruction example is accepted by the renderer", async () => {
  const { WEB_CHAT_FIGURE_INSTRUCTIONS } = await import("../../../apps/mastra-runtime/src/web-chat-figures");
  const example = /\n(```mdxcn-score\n[\s\S]*?\n```)/.exec(WEB_CHAT_FIGURE_INSTRUCTIONS)?.[1];
  assert.ok(example);
  assert.ok(parseClosedFigureFence(example));
});
