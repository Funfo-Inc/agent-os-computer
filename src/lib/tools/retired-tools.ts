/**
 * Known retired IDs may remain in saved agent configurations even though the
 * agent computer no longer executes them. Omit them from capability displays,
 * but keep the stored configuration and historical transcript renderers intact.
 * Do not infer retirement from missing display copy: newer/custom tools must
 * stay visible. See docs/plans/show-html-tool.md (retired in 0.80.0).
 */
export function isRetiredToolId(id: string): boolean {
  return id === "show_html";
}
