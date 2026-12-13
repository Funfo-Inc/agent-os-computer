import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import catalog from "./catalog.json";
import { parseFigureOptions, validCatalogBody, type FigureOptions } from "./validate-catalog";

export const FIGURE_KINDS = catalog.map(entry => entry.kind);
export type FigureKind = keyof typeof import("./mdxcn-components").MDXCN_COMPONENTS;
const LEGACY_KINDS = ["decision", "check", "table", "compare", "score"];

/** The small, inert subset of mdast a figure can display. */
export type FigureNode = {
  type: string;
  value?: string;
  lang?: string;
  start?: number;
  url?: string;
  depth?: number;
  ordered?: boolean;
  checked?: boolean | null;
  align?: ("left" | "center" | "right" | null)[];
  children?: FigureNode[];
};

export type ScoreRow = { label: string; value: number; max: number; accent: boolean };
export type MarkdownFigureData = {
  kind: FigureKind;
  title: string;
  body: FigureNode[];
  scores?: ScoreRow[];
  options?: FigureOptions;
  upstream?: boolean;
};

const parser = unified().use(remarkParse).use(remarkGfm);
const INLINE = new Set(["text", "strong", "emphasis", "delete", "inlineCode", "link", "break"]);

export function isFigureKind(value: string): value is FigureKind {
  return (FIGURE_KINDS as readonly string[]).includes(value);
}

/** Namespaced fences avoid changing ordinary diff, env, or terminal code. */
export function figureKind(language: string): FigureKind | null {
  const name = language.startsWith("mdxcn-") ? language.slice(6) : LEGACY_KINDS.includes(language) ? language : "";
  return isFigureKind(name) ? name : null;
}

export function figureText(node: FigureNode): string {
  return node.value ?? (node.type === "break" ? "\n" : (node.children ?? []).map(figureText).join(""));
}

function inline(nodes: FigureNode[] | undefined, depth = 0): boolean {
  return Boolean(nodes?.length) && depth < 12 && nodes!.every(node =>
    INLINE.has(node.type) && (!node.children || inline(node.children, depth + 1)),
  );
}

function paragraph(node: FigureNode): boolean {
  return node.type === "paragraph" && inline(node.children);
}

function list(node: FigureNode, kind: "decision" | "check", depth = 0): boolean {
  return depth < 6 && node.type === "list" && !node.ordered && Boolean(node.children?.length) &&
    node.children!.length <= 100 && node.children!.every(item =>
      item.type === "listItem" && (kind === "check" ? typeof item.checked === "boolean" : item.checked == null) &&
      item.children?.[0]?.type === "paragraph" && item.children.every(child =>
        paragraph(child) || (kind === "check" && list(child, kind, depth + 1)),
      ),
    );
}

/** Only a leading emphasis marker carries decision state; bold within a reason doesn't. */
export function decisionState(item: FigureNode): "selected" | "rejected" | "open" {
  const first = item.children?.[0]?.children?.[0];
  return first?.type === "strong" ? "selected" : first?.type === "emphasis" ? "rejected" : "open";
}

function scoreRows(node: FigureNode): ScoreRow[] | null {
  if (node.type !== "list" || node.ordered || !node.children?.length || node.children.length > 100) return null;
  const rows: ScoreRow[] = [];
  for (const item of node.children) {
    if (item.checked != null || item.children?.length !== 1 || !paragraph(item.children[0])) return null;
    const match = /^(.*?)[:：]\s*(\d+(?:\.5)?)\s*\/\s*(\d+)\s*$/.exec(figureText(item));
    if (!match?.[1].trim()) return null;
    const value = Number(match[2]);
    const max = Number(match[3]);
    // Bound the dot count, and never silently clamp a misleading score.
    if (max < 1 || max > 10 || value > max) return null;
    rows.push({ label: match[1].trim(), value, max, accent: decisionState(item) === "selected" });
  }
  return rows;
}

/**
 * A named code fence opts in. An optional first `# Title` labels the frame.
 * Invalid or unsupported content returns null: the caller shows the original
 * code block in full. No HTML, component evaluation, or remote data fetching.
 */
export function parseMarkdownFigure(language: string, source: string): MarkdownFigureData | null {
  const kind = figureKind(language);
  if (!kind || source.length > 40_000) return null;
  const parsed = parseFigureOptions(kind, source);
  if (!parsed) return null;
  const { options, markdown } = parsed;
  const upstream = language.startsWith("mdxcn-") || Object.keys(options).length > 0;
  // Run-length notation is data, not Markdown emphasis (e.g. ok*5 ok*4).
  const input = ["uptime", "activity", "spark", "plot", "bars", "cells", "kpi"].includes(kind)
    ? markdown.replace(/(?<=\w)\*(?=\d+(?:\s|$))/g, "\\*") : markdown;
  const tree = parser.parse(input) as FigureNode;
  const body = [...(tree.children ?? [])];
  let title = "";
  if (body[0]?.type === "heading" && body[0].depth === 1 && inline(body[0].children)) {
    title = figureText(body.shift()!);
  }
  if (!body.length && !["calendar", "timer", "countdown"].includes(kind)) return null;
  if (!LEGACY_KINDS.includes(kind)) {
    return validCatalogBody(kind, body, options) ? { kind, title, body, options, upstream: true } : null;
  }
  const [content, ...notes] = body;
  if (!notes.every(paragraph)) return null;
  if (kind === "score") {
    const scores = scoreRows(content);
    return scores ? { kind, title, body, scores, options, upstream } : null;
  }
  if (kind === "check" || kind === "decision") {
    return list(content, kind) ? { kind, title, body, options, upstream } : null;
  }
  if (content.type !== "table" || !content.children || content.children.length < 2 || content.children.length > 101) return null;
  const columns = content.children[0].children?.length ?? 0;
  if (columns < 2 || columns > 8 || !content.children.every(row =>
    row.type === "tableRow" && row.children?.length === columns && row.children.every(cell =>
      cell.type === "tableCell" && (!cell.children?.length || inline(cell.children)),
    ),
  )) return null;
  return { kind, title, body, options, upstream };
}

/** A Streamdown block keeps its original fences. Wait for a real closing
 * fence; its incomplete-Markdown repair must not invent a finished figure. */
export function parseClosedFigureFence(content: string): MarkdownFigureData | null {
  if (content.length > 40_100) return null;
  const source = content.trimEnd();
  const opening = /^ {0,3}(`{3,}|~{3,})([a-z][a-z-]*)[\t ]*\r?\n/.exec(source);
  if (!opening || !figureKind(opening[2])) return null;
  const lastLine = source.slice(source.lastIndexOf("\n") + 1);
  const closing = /^ {0,3}(`{3,}|~{3,})[\t ]*$/.exec(lastLine);
  if (!closing || closing[1][0] !== opening[1][0] || closing[1].length < opening[1].length) return null;
  const nodes = (parser.parse(source) as FigureNode).children;
  if (nodes?.length !== 1 || nodes[0].type !== "code" || nodes[0].lang !== opening[2]) return null;
  return parseMarkdownFigure(opening[2], nodes[0].value ?? "");
}
