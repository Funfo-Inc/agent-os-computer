import type { PageBlock } from "./page-embed-block";
import { parseHtmlEmbed, parseVideoEmbed } from "./page-embeds";

/** Only standalone link paragraphs become embeds; prose and code stay intact. */
export function decodePageEmbeds(blocks: PageBlock[]): PageBlock[] {
  return blocks.map(block => {
    const content = block.content;
    const link = block.type === "paragraph" && Array.isArray(content) && content.length === 1 ? content[0] : undefined;
    if (link && typeof link !== "string" && link.type === "link" &&
      (link.href.startsWith("table:") && link.href.length > 6 || parseHtmlEmbed(link.href) || parseVideoEmbed(link.href))) {
      const label = typeof link.content === "string" ? link.content : link.content.map(text => typeof text === "string" ? text : text.text).join("");
      return { id: block.id, type: "pageEmbed", props: { href: link.href, label }, children: block.children ? decodePageEmbeds(block.children) : undefined };
    }
    return { ...block, ...(block.children ? { children: decodePageEmbeds(block.children) } : {}) };
  });
}

/** Serialize a copy so saving never creates an edit or alters undo history. */
export function encodePageEmbeds(blocks: PageBlock[]): PageBlock[] {
  return blocks.map(block => {
    const children = block.children ? encodePageEmbeds(block.children) : undefined;
    if (block.type === "pageEmbed") return {
      id: block.id, type: "paragraph", content: [{ type: "link", href: block.props?.href ?? "", content: block.props?.label ?? "" }], children,
    };
    return { ...block, ...(children ? { children } : {}) };
  });
}
