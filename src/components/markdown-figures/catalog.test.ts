import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { jsx } from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Streamdown } from "streamdown";
import examples from "../../../docs/examples/markdown-figure-catalog.json";
import catalog from "./catalog.json";
import { MDXCN_COMPONENTS } from "./mdxcn-components";
import { MarkdownFigurePre } from "./markdown-figure";
import { parseMarkdownFigure, parseClosedFigureFence } from "./parse-figure";
import { ChatMarkdownFigureBlock } from "../chat/markdown-figure-block";
import { LocaleProvider } from "@/lib/i18n";
import { decodePageFigures, encodePageFigures } from "../projects/page-figure-blocks";
import { markdownToPlainText } from "@/lib/chat/markdown-plain-text";
import { MarkdownFigure } from "./markdown-figure";

const fence = (kind: string, source: string) => `\`\`\`\`mdxcn-${kind}\n${source}\n\`\`\`\``;

test("all 47 pinned components have usable examples in both Page and streaming chat", () => {
  assert.equal(catalog.length, 47);
  assert.deepEqual(Object.keys(examples).sort(), Object.keys(MDXCN_COMPONENTS).sort());
  for (const [kind, source] of Object.entries(examples)) {
    const markdown = fence(kind, source);
    assert.ok(parseMarkdownFigure(`mdxcn-${kind}`, source), `${kind} parses`);
    assert.ok(parseClosedFigureFence(markdown), `${kind} closes`);
    assert.equal(parseClosedFigureFence(markdown.slice(0, -1)), null, `${kind} waits for all four ticks`);
    for (const renderer of [
      jsx(ReactMarkdown, { remarkPlugins: [remarkGfm], components: { pre: MarkdownFigurePre }, children: markdown }),
      jsx(Streamdown, { BlockComponent: ChatMarkdownFigureBlock, isAnimating: true, children: markdown }),
    ]) {
      const html = renderToStaticMarkup(jsx(LocaleProvider, { initialLocale: "en", children: renderer }));
      assert.ok(html.includes(`data-figure="${kind}"`), `${kind} renders`);
      assert.equal((html.match(/<figure\b/g) ?? []).length, 1, `${kind} has one frame`);
      assert.ok(!html.includes('opacity:0;'), `${kind} is visible before hydration and in print`);
      assert.ok(!html.includes("NaN"), `${kind} has finite values`);
    }
  }
});

test("every component round-trips through the real Page Markdown editor", async () => {
  const { ServerBlockNoteEditor } = await import("@blocknote/server-util");
  const editor = ServerBlockNoteEditor.create();
  const markdown = Object.entries(examples).map(([kind, source]) => fence(kind, source)).join("\n\n");
  let blocks = await editor.tryParseMarkdownToBlocks(markdown);
  for (let pass = 0; pass < 2; pass++) {
    const decoded = decodePageFigures(blocks);
    const figures = decoded.flatMap(block => block.type === "pageFigure" ? [block.props] : []);
    assert.equal(figures.length, 47);
    for (const props of figures) {
      assert.ok(props);
      assert.equal(props.source, examples[props.language!.slice(6) as keyof typeof examples]);
    }
    const exported = await editor.blocksToMarkdownLossy(encodePageFigures(decoded) as Parameters<typeof editor.blocksToMarkdownLossy>[0]);
    blocks = await editor.tryParseMarkdownToBlocks(exported);
  }
});

test("ordinary code, invalid options, and unbounded data never become figures", () => {
  for (const kind of ["diff", "env", "chat", "terminal", "plot"]) assert.equal(parseMarkdownFigure(kind, examples[kind as keyof typeof examples]), null);
  for (const [kind, source] of [
    ["callout", "@props {\"onClick\":\"alert(1)\"}\n\nHello"],
    ["callout", "@props {\"__proto__\":{}}\n\nHello"],
    ["callout", "<script>alert(1)</script>"],
    ["frame", "![image](https://example.com/track)"],
    ["rank", "- unknown amount"],
    ["gantt", "- Task: 0.8 0.2 0"],
    ["meter", "120%"],
    ["calendar", "@props {\"year\":2026,\"month\":13}\n\n- 1: Invalid"],
    ["calendar", "@props {\"year\":2026,\"month\":2}\n\n- 30: Invalid"],
    ["calendar", "@props {\"year\":2026,\"month\":2,\"className\":\"hidden\"}\n\n- 1: Hidden"],
    ["uptime", "ok*1000000000"],
    ["uptime", "ok×9999"],
    ["activity", "- 1900-01-01: 1\n- 2200-01-01: 2"],
    ["activity", "- 2026-02-30: 1"],
    ["plot", "@props {\"height\":1000000000}\n\n- Mon: 2"],
    ["plot", "- Mon: unknown"],
    ["bars", "- Before: 1 2\n- After: no data"],
    ["timer", "not a date"],
    ["countdown", "2026-12-01"],
  ]) assert.equal(parseMarkdownFigure(`mdxcn-${kind}`, source), null, `${kind}: ${source}`);
});

test("every agent authoring reference has the same working 47 examples", () => {
  const refs = ["agent-os-platform", "project-authoring"].map(skill => readFileSync(new URL(`../../../apps/mastra-runtime/default-skills/${skill}/references/markdown-figures.md`, import.meta.url), "utf8"));
  assert.equal(refs[0], refs[1]);
  const blocks = [...refs[0].matchAll(/^````mdxcn-([a-z]+)\n([\s\S]*?)\n````$/gm)];
  assert.equal(blocks.length, 47);
  for (const [, kind, source] of blocks) {
    assert.ok(parseMarkdownFigure(`mdxcn-${kind}`, source), `${kind} reference parses`);
    const plain = markdownToPlainText(fence(kind, source));
    assert.ok(plain.length > 10, `${kind} copies readably`);
    assert.ok(!plain.includes("@props"), `${kind} copy omits the syntax`);
  }
  const plain = markdownToPlainText(fence("invoice", examples.invoice));
  assert.ok(plain.includes("Sample Studio") && plain.includes("Demo Customer") && plain.includes("$250"));
});

test("labeled numeric tables align their headers and preserve whole cell values", () => {
  const source = "# Counts\n\n| Team | Mon | Tue |\n| --- | ---: | ---: |\n| Support | 1,000 | 2 |";
  const matrix = parseMarkdownFigure("mdxcn-matrix", source)!;
  const html = renderToStaticMarkup(jsx(MarkdownFigure, { figure: matrix }));
  assert.ok(html.includes("repeat(2,"), "The named row axis is not an extra data column");
  assert.ok(html.includes("1,000"), "A thousands separator stays in one numeric cell");
  const heatmap = renderToStaticMarkup(jsx(MarkdownFigure, { figure: parseMarkdownFigure("mdxcn-heatmap", source)! }));
  assert.ok(heatmap.includes("repeat(2,"));
  assert.ok(!heatmap.includes("NaN"));
  const score = renderToStaticMarkup(jsx(MarkdownFigure, { figure: parseMarkdownFigure("mdxcn-score", examples.score)! }));
  assert.ok(score.includes("Subjective sample ratings"), "The score's stated basis stays visible");
  const invoice = renderToStaticMarkup(jsx(MarkdownFigure, { figure: parseMarkdownFigure("mdxcn-invoice", examples.invoice)! }));
  assert.ok(invoice.includes("Subtotal") && invoice.includes("Total") && invoice.includes("$250"), "Currency totals remain visible");
});

test("calendars and clocks can be configured without invented event data", () => {
  for (const [kind, source] of [
    ["calendar", '@props {"year":2026,"month":11}'],
    ["timer", '@props {"kind":"clock"}'],
    ["countdown", '@props {"to":"2026-12-01T09:00:00+09:00"}'],
  ]) {
    const figure = parseMarkdownFigure(`mdxcn-${kind}`, source);
    assert.ok(figure);
    assert.ok(renderToStaticMarkup(jsx(MarkdownFigure, { figure })).includes("<figure"));
  }
});
