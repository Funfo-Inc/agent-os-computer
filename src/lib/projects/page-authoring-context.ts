import { isHtmlPagePath } from "./artifact-anchors";
import { pageDimensions } from "@/components/projects/page-format";
import { translate } from "@/lib/i18n/translate";
import type { Locale } from "@/lib/i18n/locales";

/** Read the current file rather than pinning a stale layout snapshot in the
 * discussion's persistent memory. Dimensions share the renderer's presets. */
export function pageAuthoringContext(locale: Locale, projectId: string, path: string): string {
  if (isHtmlPagePath(path)) {
    return translate(locale,
      "Read the HTML Page {path} in Project {project_id} with project_read. Use source=true for markup. Follow project-authoring and edit with the current hash. Preserve each data-sheet ID and orientation. Keep every section within a single A4 sheet.",
      { path, project_id: projectId });
  }
  const portrait = pageDimensions("a4");
  const landscape = pageDimensions("a4-landscape");
  return [
    translate(locale,
      "The page is the file `projects/{project_id}/{path}` on your agent computer. Read it before you answer anything about its content — it may have changed since you last saw it.",
      { project_id: projectId, path }),
    translate(locale,
      "Read `page_layout` in the file's YAML frontmatter on every request. When creating or editing content, follow its current `format`, not a format remembered from earlier messages. Preserve `page_layout`, including presentation and visibility settings, unless the user asks to change them."),
    translate(locale,
      "`format: a4` is a portrait document ({portrait_width} × {portrait_height} mm); `format: a4-landscape` is a landscape document ({landscape_width} × {landscape_height} mm). Both use {margin} mm margins. Write printable document sections and size tables and images to fit the chosen orientation. `format: continuous`, or a missing format, is a flowing document without a fixed aspect ratio.",
      { portrait_width: portrait.width, portrait_height: portrait.height, landscape_width: landscape.width, landscape_height: landscape.height, margin: portrait.margin }),
    translate(locale,
      "If someone asks for slides or a presentation, don't restructure this page into slides. Make the deck as a separate file — a `.pptx` with the `pptx` skill if you have it, otherwise a self-contained HTML deck with the `html-design` skill — and share it in your reply. Add it to the Project only if they ask."),
  ].join("\n\n");
}
