/** Stored in frontmatter so a page keeps its shape across viewers and exports. */
export type PageFormat = "continuous" | "a4" | "a4-landscape";

export const PAGE_FORMATS = [
  { id: "continuous", label: "Continuous", detail: "A flowing document", width: 0, height: 0, margin: 0 },
  { id: "a4", label: "A4 portrait", detail: "210 × 297 mm", width: 210, height: 297, margin: 18 },
  { id: "a4-landscape", label: "A4 landscape", detail: "297 × 210 mm", width: 297, height: 210, margin: 18 },
] as const;

export type FixedPageFormat = Exclude<PageFormat, "continuous">;

export type PageVisibility = { metadata: boolean };

/** Frontmatter the app itself reads, never listed among a page's properties. */
export const SYSTEM_PAGE_PROPERTIES: ReadonlySet<string> = new Set([
  "type",
  "title",
  "tags",
  "relations",
  "page_layout",
  "pinned",
]);

/** Pinned Pages reach agents on every turn inside the Project (runtime `brief.ts`). */
export function readPagePinned(frontmatter: Record<string, unknown>): boolean {
  return frontmatter.pinned === true;
}

export function withPagePinned(frontmatter: Record<string, unknown>, pinned: boolean): Record<string, unknown> {
  const next = { ...frontmatter };
  delete next.pinned;
  return pinned ? { ...next, pinned: true } : next;
}

/** Older pages show metadata. Only an explicit false hides it. */
export function readPageVisibility(frontmatter: Record<string, unknown>): PageVisibility {
  const value = frontmatter.page_layout;
  const layout = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
  return { metadata: layout.show_metadata !== false };
}

export function withPageVisibility(
  frontmatter: Record<string, unknown>,
  visibility: Partial<PageVisibility>,
): Record<string, unknown> {
  const previous = frontmatter.page_layout;
  const layout = previous && typeof previous === "object" && !Array.isArray(previous) ? previous : {};
  return {
    ...frontmatter,
    page_layout: {
      ...layout,
      ...(visibility.metadata === undefined ? {} : { show_metadata: visibility.metadata }),
    },
  };
}

/** A stored format value; anything unrecognized is a flowing page. That
 * includes the retired `slides` format: such a page reads as a document, and
 * its stored `page_layout` (format, presentation) is left as written. */
export function parsePageFormat(value: unknown): PageFormat {
  return PAGE_FORMATS.find((preset) => preset.id === value)?.id ?? "continuous";
}

export function readPageFormat(frontmatter: Record<string, unknown>): PageFormat {
  const layout = frontmatter.page_layout;
  if (!layout || typeof layout !== "object" || Array.isArray(layout)) return "continuous";
  return parsePageFormat((layout as Record<string, unknown>).format);
}

export function withPageFormat(frontmatter: Record<string, unknown>, format: PageFormat): Record<string, unknown> {
  const previous = frontmatter.page_layout;
  const layout = previous && typeof previous === "object" && !Array.isArray(previous) ? previous : {};
  return { ...frontmatter, page_layout: { ...layout, format } };
}

export function pageDimensions(format: FixedPageFormat) {
  return PAGE_FORMATS.find((preset) => preset.id === format)!;
}

/** Width ÷ height of a page's sheet. A flowing page has no shape of its own,
 * so it borrows A4 portrait — the silhouette of a document. */
export function pageAspect(format: PageFormat): number {
  const sheet = pageDimensions(format === "continuous" ? "a4" : format);
  return sheet.width / sheet.height;
}
