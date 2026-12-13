export const DISCUSSION_DOCK_DEFAULT_WIDTH = 400;
export const DISCUSSION_DOCK_MIN_WIDTH = 320;
const MIN_ARTIFACT_WIDTH = 400;

/** The widest the docked panel can be in this pane: whatever leaves the
 * artifact beside it its own minimum. There is no fixed ceiling, so a wide
 * screen can give the discussion most of the pane. Zero means the artifact
 * and discussion cannot both fit: use the floating window (or the phone
 * sheet) without reserving any artifact space. */
export function discussionDockMaxWidth(availableWidth: number): number {
  if (!Number.isFinite(availableWidth) || availableWidth < MIN_ARTIFACT_WIDTH + DISCUSSION_DOCK_MIN_WIDTH) {
    return 0;
  }
  return availableWidth - MIN_ARTIFACT_WIDTH;
}

export function discussionDockWidth(availableWidth: number, preferredWidth: number): number {
  const maxWidth = discussionDockMaxWidth(availableWidth);
  if (maxWidth === 0) return 0;
  const preferred = Number.isFinite(preferredWidth) ? preferredWidth : DISCUSSION_DOCK_DEFAULT_WIDTH;
  return Math.min(Math.max(DISCUSSION_DOCK_MIN_WIDTH, preferred), maxWidth);
}

export type DiscussionPanelPreference = { floating: boolean; width: number };

export function parseDiscussionPanelPreference(value: string | null): DiscussionPanelPreference {
  const fallback = { floating: false, width: DISCUSSION_DOCK_DEFAULT_WIDTH };
  if (!value) return fallback;
  try {
    const parsed = JSON.parse(value);
    if (!parsed || typeof parsed !== "object") return fallback;
    return {
      floating: parsed.floating === true,
      width: typeof parsed.width === "number" && Number.isFinite(parsed.width)
        ? Math.max(DISCUSSION_DOCK_MIN_WIDTH, parsed.width)
        : DISCUSSION_DOCK_DEFAULT_WIDTH,
    };
  } catch {
    return fallback;
  }
}
