import { parseMarkdownFigure } from "@/components/markdown-figures/parse-figure";
import type { PageBlock } from "./page-embed-block";

/** A figure keeps its exact inner Markdown; editing neighbouring prose cannot rewrite it. */
export function decodePageFigures(blocks: PageBlock[]): PageBlock[] {
  return blocks.map(block => {
    const children = block.children ? decodePageFigures(block.children) : undefined;
    if (block.type === "codeBlock") {
      const language = block.props?.language ?? "";
      const source = typeof block.content === "string" ? block.content : (block.content ?? []).map(part =>
        typeof part === "string" ? part : part.type === "text" ? part.text : "",
      ).join("");
      if (parseMarkdownFigure(language, source)) return {
        id: block.id, type: "pageFigure", props: { language, source }, children,
      };
    }
    return { ...block, ...(children ? { children } : {}) };
  });
}

/** Export a copy as a normal fenced code block, without changing undo history. */
export function encodePageFigures(blocks: PageBlock[]): PageBlock[] {
  return blocks.map(block => {
    const children = block.children ? encodePageFigures(block.children) : undefined;
    if (block.type === "pageFigure") return {
      id: block.id, type: "codeBlock", props: { language: block.props?.language ?? "" }, content: block.props?.source ?? "", children,
    };
    return { ...block, ...(children ? { children } : {}) };
  });
}
