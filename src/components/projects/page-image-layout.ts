import type { PartialBlock } from "@blocknote/core";

/**
 * How big a Page image is, and which images sit side by side, written in plain
 * Markdown so the body on disk stays the one source every reader shares — the
 * Page view, its PDF, a public link, the editor, and the agents that write it.
 *
 *  - **Width** rides on the src as a fragment: `![alt](assets/shot.png#width=320)`.
 *    A browser never sends the fragment, the asset allowlist already ignores it
 *    (`bundleImageTarget`), and any Markdown renderer that doesn't know it
 *    shows the image at its natural size — nothing breaks, it just isn't sized.
 *  - **A row** is two or more images on one line, a paragraph of nothing else:
 *    `![a](assets/a.png) ![b](assets/b.png)`. Every Markdown renderer already
 *    draws that as images next to each other; the Page views lay it out as a
 *    flex row.
 *
 * BlockNote has neither. Its image block keeps a pixel `previewWidth` that
 * `blocksToMarkdownLossy` drops, and its parser splits a line of images into
 * separate stacked blocks. So the body editor converts on the way in and out:
 * {@link extractImageRows} swaps each row line for a placeholder paragraph
 * before parsing and {@link applyStoredImageLayout} turns it into an
 * `imageRow` block; {@link prepareImageLayoutForExport} does the reverse
 * before export and {@link restoreImageRowLines} writes the row line back.
 *
 * BlockNote is imported as a TYPE only, so the node test runner can load this.
 */

/** Narrowest an image can be resized to — BlockNote's own floor. */
export const PAGE_IMAGE_MIN_WIDTH = 64;
/** Widest stored width; a viewer's column caps it far sooner (`max-width: 100%`). */
const PAGE_IMAGE_MAX_WIDTH = 4000;
/** Most images the editor puts in one row. Markdown may hold more — a longer
 * row an agent wrote still loads and saves as written. */
export const PAGE_IMAGE_ROW_MAX = 4;

/** One image as a row (or a sized single image) carries it. */
export type PageImage = { src: string; alt: string; width: number | null };

const WIDTH_FRAGMENT = /#width=(\d{1,5})$/;

export function clampImageWidth(width: number | null | undefined): number | null {
  if (typeof width !== "number" || !Number.isFinite(width) || width <= 0) return null;
  return Math.min(PAGE_IMAGE_MAX_WIDTH, Math.max(PAGE_IMAGE_MIN_WIDTH, Math.round(width)));
}

/** `assets/a.png#width=320` → `{ src: "assets/a.png", width: 320 }`. */
export function splitImageWidth(src: string): { src: string; width: number | null } {
  const match = WIDTH_FRAGMENT.exec(src);
  if (!match) return { src, width: null };
  return { src: src.slice(0, match.index), width: clampImageWidth(Number(match[1])) };
}

/** The src with `width` recorded on it (or removed, for null). */
export function withImageWidth(src: string, width: number | null | undefined): string {
  const bare = splitImageWidth(src).src;
  const clamped = clampImageWidth(width);
  return clamped ? `${bare}#width=${clamped}` : bare;
}

// ---- Row lines ---------------------------------------------------------------

/** One `![alt](src)` / `![alt](src "title")`, anchored at `lastIndex`. */
const IMAGE_AT = /!\[((?:\\.|[^\\\]])*)\]\(\s*([^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/y;

/** A line that is two or more images and nothing else — a row. Null otherwise. */
export function parseImageRowLine(line: string): PageImage[] | null {
  const images: PageImage[] = [];
  let index = line.length - line.trimStart().length;
  const end = line.trimEnd().length;
  while (index < end) {
    IMAGE_AT.lastIndex = index;
    const match = IMAGE_AT.exec(line);
    if (!match) return null;
    const { src, width } = splitImageWidth(match[2]);
    images.push({ src, alt: match[1].replace(/\\(.)/g, "$1"), width });
    index = IMAGE_AT.lastIndex;
    while (index < end && (line[index] === " " || line[index] === "\t")) index++;
  }
  return images.length >= 2 ? images : null;
}

/** The Markdown line for a row: `![a](src#width=320) ![b](src)`. */
export function imageRowLine(images: readonly PageImage[]): string {
  return images
    .filter((image) => image.src)
    .map((image) => `![${image.alt.replace(/[\\[\]]/g, "\\$&")}](${withImageWidth(image.src, image.width)})`)
    .join(" ");
}

/** Lines a row may sit next to without Markdown folding it into a paragraph. */
const SEPARATES_PARAGRAPH = /^\s*$|^ {0,3}#{1,6}(\s|$)/;
const FENCE = /^\s*(```|~~~)/;

export type ExtractedImageRows = {
  /** The body with each row line replaced by its placeholder. */
  markdown: string;
  rows: PageImage[][];
  /** Each row's original line, for a placeholder that didn't land on its own. */
  lines: string[];
  nonce: string;
};

function placeholder(nonce: string, index: number): string {
  // Letters and digits only: nothing Markdown escapes, links, or emphasizes.
  return `pageimagerow${nonce}r${index}x`;
}

function placeholderPattern(nonce: string): RegExp {
  return new RegExp(`pageimagerow${nonce}r(\\d+)x`, "g");
}

/**
 * Swap every row line for a placeholder paragraph, so BlockNote parses it as
 * one block instead of splitting it into stacked images. A line only counts
 * when Markdown itself reads it as a paragraph of its own — blank line (or a
 * heading, or the edge of the body) on both sides, outside a code fence —
 * because a placeholder folded into neighbouring prose could not be turned
 * back into images.
 */
export function extractImageRows(
  markdown: string,
  nonce: string = Math.random().toString(36).slice(2, 10),
): ExtractedImageRows {
  const rows: PageImage[][] = [];
  const lines: string[] = [];
  let inFence = false;
  const source = markdown.split("\n");
  const out = source.map((line, index) => {
    if (FENCE.test(line)) {
      inFence = !inFence;
      return line;
    }
    if (inFence) return line;
    const before = index === 0 ? "" : source[index - 1];
    const after = index === source.length - 1 ? "" : source[index + 1];
    if (!SEPARATES_PARAGRAPH.test(before) || !SEPARATES_PARAGRAPH.test(after)) return line;
    const images = parseImageRowLine(line);
    if (!images) return line;
    rows.push(images);
    lines.push(line.trim());
    return line.slice(0, line.length - line.trimStart().length) + placeholder(nonce, rows.length - 1);
  });
  return { markdown: out.join("\n"), rows, lines, nonce };
}

/** Put each exported placeholder back as its row line. */
export function restoreImageRowLines(markdown: string, rows: readonly PageImage[][], nonce: string): string {
  if (!rows.length) return markdown;
  return markdown.replace(placeholderPattern(nonce), (whole, index: string) => {
    const row = rows[Number(index)];
    return row ? imageRowLine(row) : whole;
  });
}

// ---- Editor blocks -------------------------------------------------------------

/** The editor's custom block type for a row of images. */
export const IMAGE_ROW_TYPE = "imageRow";

/** Read the `images` prop of an `imageRow` block. Tolerates anything. */
export function parseRowImages(json: unknown): PageImage[] {
  if (typeof json !== "string") return [];
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const { src, alt, width } = item as Record<string, unknown>;
    if (typeof src !== "string" || !src) return [];
    return [{ src, alt: typeof alt === "string" ? alt : "", width: clampImageWidth(width as number) }];
  });
}

export function serializeRowImages(images: readonly PageImage[]): string {
  return JSON.stringify(images.map(({ src, alt, width }) => ({ src, alt, width: clampImageWidth(width) })));
}

/** Loose enough for both the parser's `PartialBlock`s and the editor's typed
 * document — the transforms only touch `type`, `props`, `content`, `children`. */
type AnyBlock = {
  type?: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: AnyBlock[];
};

type TextItem = { type: "text"; text: string; styles?: Record<string, unknown> };

function isTextItem(item: unknown): item is TextItem {
  return Boolean(item) && typeof item === "object" && (item as TextItem).type === "text" && typeof (item as TextItem).text === "string";
}

function blockText(block: AnyBlock): string | null {
  if (!Array.isArray(block.content)) return null;
  if (!block.content.every(isTextItem)) return null;
  return (block.content as TextItem[]).map((item) => item.text).join("");
}

/**
 * Parsed blocks → editor blocks: placeholder paragraphs become `imageRow`
 * blocks, and an image's `#width=` becomes BlockNote's `previewWidth` (its
 * resize handles and `<img width>` read that). `resolve` turns a stored src
 * into the one the editor can fetch — the row's srcs never went through the
 * display rewrite, because they were placeholders when it ran.
 *
 * A placeholder that ended up anywhere but a paragraph of its own (inside a
 * code block, say) is written back as the original line, so nothing is lost.
 */
export function applyStoredImageLayout(
  blocks: PartialBlock[],
  extracted: Pick<ExtractedImageRows, "rows" | "lines" | "nonce">,
  resolve: (src: string) => string,
): PartialBlock[] {
  const exact = new RegExp(`^${placeholderPattern(extracted.nonce).source}$`);
  const walk = (list: AnyBlock[]): AnyBlock[] =>
    list.map((block) => {
      const children = block.children?.length ? walk(block.children) : block.children;
      if (block.type === "image" && typeof block.props?.url === "string") {
        const { src, width } = splitImageWidth(block.props.url);
        if (width === null) return { ...block, children };
        return { ...block, props: { ...block.props, url: src, previewWidth: width }, children };
      }
      const text = block.type === "paragraph" ? blockText(block)?.trim() : null;
      const row = text ? exact.exec(text) : null;
      if (row && extracted.rows[Number(row[1])]) {
        const images = extracted.rows[Number(row[1])].map((image) => ({ ...image, src: resolve(image.src) }));
        return { type: IMAGE_ROW_TYPE, props: { images: serializeRowImages(images) }, children };
      }
      if (!Array.isArray(block.content) || !extracted.rows.length) return { ...block, children };
      const content = block.content.map((item) =>
        isTextItem(item)
          ? { ...item, text: item.text.replace(placeholderPattern(extracted.nonce), (whole, index: string) => extracted.lines[Number(index)] ?? whole) }
          : item,
      );
      return { ...block, content, children };
    });
  return walk(blocks as AnyBlock[]) as PartialBlock[];
}

/**
 * Editor blocks → blocks BlockNote can export: an image's `previewWidth` goes
 * onto its src as `#width=`, and each `imageRow` becomes a placeholder
 * paragraph whose row is returned for {@link restoreImageRowLines}. Works on a
 * copy — serializing must never touch the live document.
 */
export function prepareImageLayoutForExport(
  blocks: readonly unknown[],
  nonce: string,
): { blocks: PartialBlock[]; rows: PageImage[][] } {
  const rows: PageImage[][] = [];
  const walk = (list: AnyBlock[]): AnyBlock[] =>
    list.map((block) => {
      const children = block.children?.length ? walk(block.children) : block.children;
      if (block.type === IMAGE_ROW_TYPE) {
        rows.push(parseRowImages(block.props?.images));
        return { type: "paragraph", content: placeholder(nonce, rows.length - 1), children };
      }
      const width = clampImageWidth(block.props?.previewWidth as number);
      if (block.type === "image" && width && typeof block.props?.url === "string" && block.props.url) {
        return { ...block, props: { ...block.props, url: withImageWidth(block.props.url, width) }, children };
      }
      return { ...block, children };
    });
  return { blocks: walk(blocks as AnyBlock[]) as PartialBlock[], rows };
}

// ---- Rows in the editor ----------------------------------------------------------

/** An image block as a row member: its caption is the closest thing to alt text. */
export function imageBlockToRowImage(props: Record<string, unknown>): PageImage | null {
  const src = typeof props.url === "string" ? props.url : "";
  if (!src) return null;
  const caption = typeof props.caption === "string" ? props.caption : "";
  const name = typeof props.name === "string" ? props.name : "";
  return { src, alt: caption || name, width: clampImageWidth(props.previewWidth as number) };
}

/** A row member back as an image block's props. */
export function rowImageToImageProps(image: PageImage): { url: string; name: string; previewWidth?: number } {
  return { url: image.src, name: image.alt, ...(image.width ? { previewWidth: image.width } : {}) };
}

// ---- Rows in the rendered views ------------------------------------------------

type HastLike = { type?: string; tagName?: string; value?: string; children?: HastLike[] };

/** Whether a rendered paragraph is a row: two or more images and only
 * whitespace between them. Takes react-markdown's hast `node`. */
export function isImageRowNode(node: unknown): boolean {
  const children = (node as HastLike | undefined)?.children;
  if (!Array.isArray(children)) return false;
  let images = 0;
  for (const child of children) {
    if (child.type === "element" && child.tagName === "img") images++;
    else if (!(child.type === "text" && !child.value?.trim())) return false;
  }
  return images >= 2;
}
