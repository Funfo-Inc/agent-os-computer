import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { parseMarkdownFigure, decisionState } from "@/components/markdown-figures/parse-figure";

/**
 * The slice of mdast this walker reads. Typed locally because `@types/mdast`
 * is only a transitive dependency here.
 */
type MdNode = {
  type: string;
  value?: string;
  lang?: string;
  url?: string;
  alt?: string | null;
  ordered?: boolean | null;
  start?: number | null;
  checked?: boolean | null;
  children?: MdNode[];
};

const parser = unified().use(remarkParse).use(remarkGfm);

/**
 * An agent reply as the text a person reads, for "Copy as plain text": no
 * `**`, `#`, or backticks. Lists keep a bullet or number so they still read
 * as lists, tables become tab-separated rows (they paste into a spreadsheet
 * as cells), and a web link keeps its URL after the text so pasting it
 * elsewhere loses nothing. Links that are not web URLs (workspace files,
 * `#mention:` hand-offs) keep only their text.
 */
export function markdownToPlainText(markdown: string): string {
  const tree = parser.parse(markdown) as MdNode;
  return blocks(tree.children ?? [])
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function blocks(nodes: MdNode[], depth = 0): string {
  return nodes
    .map((node) => block(node, depth))
    .filter((text) => text.length > 0)
    .join("\n\n");
}

function block(node: MdNode, depth: number): string {
  switch (node.type) {
    case "paragraph":
    case "heading":
      return inline(node.children ?? []);
    case "list":
      return list(node, depth);
    case "table":
      return (node.children ?? [])
        .map((row) => (row.children ?? []).map((cell) => inline(cell.children ?? [])).join("\t"))
        .join("\n");
    case "code": {
      const figure = parseMarkdownFigure(node.lang ?? "", node.value ?? "");
      if (figure) {
        const metadata = Object.entries(figure.options ?? {}).filter(([key]) =>
          ["by", "source", "version", "date", "status", "from", "to", "at", "year", "month", "caption", "note", "fromLabel", "toLabel", "method", "path"].includes(key),
        ).map(([key, value]) => `${key}: ${value}`).join("\n");
        const title = (figure.title ? `${figure.title}\n\n` : "") + (metadata ? `${metadata}\n\n` : "");
        if (figure.kind === "decision") {
          const choices = figure.body[0].children!.map(item => {
            const state = decisionState(item);
            const mark = state === "selected" ? "●" : state === "rejected" ? "×" : "○";
            return `${mark} ${blocks(item.children ?? [], depth)}`;
          }).join("\n");
          const notes = blocks(figure.body.slice(1), depth);
          return title + choices + (notes ? `\n\n${notes}` : "");
        }
        if (figure.kind === "score") {
          const scores = figure.scores!.map(row => `• ${row.label}: ${row.value}/${row.max}`).join("\n");
          const notes = blocks(figure.body.slice(1), depth);
          return title + scores + (notes ? `\n\n${notes}` : "");
        }
        // Checks keep their checked state; tables paste as cells. Comparisons
        // retain the author's actual yes/no words, not just decorative marks.
        return title + blocks(figure.body, depth);
      }
      return node.value ?? "";
    }
    case "html":
      return htmlText(node.value ?? "");
    case "thematicBreak":
    case "definition":
    case "footnoteDefinition":
      return "";
    default:
      return node.children ? blocks(node.children, depth) : node.value ?? "";
  }
}

function list(node: MdNode, depth: number): string {
  const indent = "  ".repeat(depth);
  const start = node.start ?? 1;
  return (node.children ?? [])
    .map((item, index) => {
      const marker = node.ordered ? `${start + index}. ` : "• ";
      const task = item.checked === true ? "☑ " : item.checked === false ? "☐ " : "";
      const lines: string[] = [];
      for (const child of item.children ?? []) {
        // A nested list indents itself one level deeper.
        if (child.type === "list") {
          lines.push(list(child, depth + 1));
          continue;
        }
        const text = block(child, depth + 1);
        if (!text) continue;
        lines.push(
          ...text.split("\n").map((line, at) =>
            lines.length === 0 && at === 0 ? `${indent}${marker}${task}${line}` : `${indent}  ${line}`,
          ),
        );
      }
      return lines.length > 0 ? lines.join("\n") : `${indent}${marker}${task}`.trimEnd();
    })
    .join("\n");
}

function inline(nodes: MdNode[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case "text":
        case "inlineCode":
          return node.value ?? "";
        case "break":
          return "\n";
        case "image":
          return node.alt ?? "";
        case "link": {
          const text = inline(node.children ?? []);
          const url = node.url ?? "";
          return /^https?:\/\//i.test(url) && text && !text.includes(url) ? `${text} (${url})` : text || url;
        }
        case "html":
          return htmlText(node.value ?? "");
        case "footnoteReference":
          return "";
        default:
          return node.children ? inline(node.children) : node.value ?? "";
      }
    })
    .join("");
}

function htmlText(html: string): string {
  return html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "");
}
