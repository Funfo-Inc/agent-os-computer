// Colors and names for the graph. The colors are CSS variables (globals.css), so
// the SVG follows the light and dark themes without any code reading them.

import type { GraphEntity } from "./project-graph-model";

/** A branch's color, or the neutral one past the palette (see `assignSlots`). */
export function slotColor(slot: number | null): string {
  return slot === null ? "var(--graph-neutral)" : `var(--graph-branch-${slot + 1})`;
}

/** Localized name for a kind of thing. A Page's frontmatter `type` is the
 * person's own word, so it shows as written. */
export function entityKindLabel(t: (key: string) => string, entity: Pick<GraphEntity, "kind" | "type">): string {
  switch (entity.kind) {
    case "project":
      return t("Project");
    case "folder":
      return t("Folder");
    case "table":
      return t("Table");
    case "row":
      return t("Row");
    default: {
      const type = entity.type?.trim();
      return !type || type === "Page" || type === "Document" ? t("Page") : type;
    }
  }
}
