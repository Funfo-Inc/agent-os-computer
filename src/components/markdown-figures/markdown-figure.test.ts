import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { jsx } from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { LocaleProvider } from "@/lib/i18n";
import { MarkdownFigurePre } from "./markdown-figure";
import { decisionState, parseMarkdownFigure } from "./parse-figure";

function render(source: string): string {
  return renderToStaticMarkup(jsx(LocaleProvider, {
    initialLocale: "ja",
    children: jsx(ReactMarkdown, { remarkPlugins: [remarkGfm], components: { pre: MarkdownFigurePre }, children: source }),
  }));
}

test("the report renders all five figures through the actual Markdown override", () => {
  const source = readFileSync(new URL("../../../docs/examples/markdown-figures.md", import.meta.url), "utf8");
  const html = render(source);
  for (const kind of ["decision", "check", "table", "compare", "score"]) assert.ok(html.includes(`data-figure="${kind}"`), kind);
  assert.equal((html.match(/<figure /g) ?? []).length, 5);
  assert.equal((html.match(/<pre/g) ?? []).length, 0, "A figure must not be nested in a pre");
  assert.ok(html.includes("¥322,260"));
  assert.ok(html.includes('data-fill="half"'));
  assert.ok(html.includes('scope="col"'));
  assert.ok(html.includes('scope="row"'));
  assert.ok(html.includes('disabled=""'));
  assert.ok(html.includes('aria-label="不採用"'));
  assert.ok(html.includes("text-align:right"));
});

test("decision state is explicit and nested checks remain tasks", () => {
  const decision = parseMarkdownFigure("decision", "- **A** — chosen\n- *B* — rejected\n- C — **important reason**")!;
  assert.deepEqual(decision.body[0].children!.map(decisionState), ["selected", "rejected", "open"]);
  const checks = render("```check\n- [x] 完了\n  - [ ] 子タスク\n```");
  assert.equal((checks.match(/type="checkbox"/g) ?? []).length, 2);
  assert.equal((checks.match(/checked=""/g) ?? []).length, 1);
});

test("invalid data and unknown block kinds preserve the original source", () => {
  for (const source of ["- A: 6/5", "- A: -1/5", "- A: 2.7/5", "- A: 2/0", "- A: 5/1000000", "- A: 4/5\n\n<script>alert(1)</script>"]) {
    assert.equal(parseMarkdownFigure("score", source), null);
    const html = render(`\`\`\`score\n${source}\n\`\`\``);
    assert.ok(html.startsWith("<pre>"));
    assert.ok(!html.includes("<script>"));
  }
  assert.equal(parseMarkdownFigure("decision", "1. **A**"), null);
  assert.equal(parseMarkdownFigure("check", "- not a task"), null);
  assert.equal(parseMarkdownFigure("decision", "- A\n  - lost child"), null);
  assert.equal(parseMarkdownFigure("table", "ordinary prose"), null);
  assert.equal(parseMarkdownFigure("score", "x".repeat(40_001)), null);
  assert.ok(render("```unknown\n# Keep me\n```").includes('<code class="language-unknown"># Keep me'));
  assert.ok(!render("- **Normal bold**\n\n| A | B |\n| --- | --- |\n| 1 | 2 |").includes("<figure"));
});

test("links cannot introduce scripts or expose private relative paths on public Pages", () => {
  const html = render("```decision\n- **[Web](https://example.com)**\n- [Script](javascript:alert%281%29)\n- [Private](../private-budget.md)\n```");
  assert.ok(html.includes('href="https://example.com"'));
  assert.ok(!html.includes("javascript:"));
  assert.ok(!html.includes("private-budget.md"));
  assert.ok(html.includes("Private"));
});

test("compare keeps exact values and the original yes/no words for screen readers", () => {
  const html = render("```compare\n| 条件 | **A** | B |\n| --- | --- | --- |\n| 支援 | yes | no |\n| 制限 | no limit | 0 |\n```");
  assert.ok(html.includes('class="md-figure-sr">yes'));
  assert.ok(html.includes('class="md-figure-sr">no'));
  assert.ok(html.includes("no limit"));
  assert.ok(html.includes('data-selected="true"'));
});

test("score scales and halves are accurate, including zero and ten", () => {
  const figure = parseMarkdownFigure("score", "- Zero: 0/5\n- **Half: 2.5/5**\n- Full：10/10")!;
  assert.deepEqual(figure.scores, [
    { label: "Zero", value: 0, max: 5, accent: false },
    { label: "Half", value: 2.5, max: 5, accent: true },
    { label: "Full", value: 10, max: 10, accent: false },
  ]);
});
