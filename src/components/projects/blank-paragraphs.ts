import type { PageBlock as PartialBlock } from "./page-embed-block";

/** Markdown whitespace separates blocks; it cannot represent an empty paragraph.
 * A standalone HTML space entity is portable Markdown and gives every page
 * renderer a real, blank line without enabling raw HTML. Keep it out of the live
 * editor so blank blocks still behave normally (typing, placeholders and undo). */
const EMPTY_PARAGRAPH = "&nbsp;";

function isEmptyParagraph(block: PartialBlock): boolean {
  return block.type === "paragraph" && (!block.content ||
    Array.isArray(block.content) && block.content.every(item =>
      typeof item !== "string" && item.type === "text" && item.text.length === 0));
}

/** Convert a copy only: serialization must not create an editor transaction. */
export function encodeEmptyParagraphs<T extends PartialBlock>(blocks: T[]): T[] {
  // A new/cleared editor always has one empty paragraph. It is not added spacing.
  if (blocks.length === 1 && isEmptyParagraph(blocks[0]) && !blocks[0].children?.length) return blocks;
  return encodeBlocks(blocks);
}

function encodeBlocks<T extends PartialBlock>(blocks: T[]): T[] {
  return blocks.map(block => ({
    ...block,
    ...(isEmptyParagraph(block) ? { content: EMPTY_PARAGRAPH } : {}),
    ...(block.children?.length ? { children: encodeBlocks(block.children) } : {}),
  } as T));
}

export function decodeEmptyParagraphs<T extends PartialBlock>(blocks: T[]): T[] {
  return blocks.map(block => {
    // The current BlockNote parser keeps entities as text. Also accept the
    // decoded NBSP for HTML imports and parsers that decode entities themselves.
    const content = block.content;
    const blank = block.type === "paragraph" && Array.isArray(content) && content.length === 1 &&
      typeof content[0] !== "string" && content[0].type === "text" &&
      [EMPTY_PARAGRAPH, "\u00a0"].includes(content[0].text) &&
      Object.keys(content[0].styles ?? {}).length === 0;
    return {
      ...block,
      ...(blank ? { content: [] } : {}),
      ...(block.children?.length ? { children: decodeEmptyParagraphs(block.children) } : {}),
    } as T;
  });
}
