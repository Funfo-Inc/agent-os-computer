"use client";

import { useT } from "@/lib/i18n";
import { useAnchorDiscussionDock } from "./anchor-discussion-dock";
import { useProjectChannel } from "./discussion-hooks";

/** Collection entries share the project discussion; items keep their own anchors. */
export function useProjectCreationDock({ projectId, projectName, kind, enabled }: {
  projectId: string;
  projectName: string;
  kind: "pages" | "tables" | "dashboards" | null;
  enabled: boolean;
}) {
  const t = useT();
  const { channel } = useProjectChannel(enabled && kind ? projectId : null);
  const entries = {
    pages: { title: t("What would you like to create?"), suggestions: [t("Draft an A4 guide."), t("Build a landscape dashboard."), t("Make an opening checklist.")] },
    tables: { title: t("What would you like to track?"), suggestions: [t("Create a tracker for this project."), t("Suggest table fields."), t("Review this project's data.")] },
    dashboards: { title: t("What would you like to visualize?"), suggestions: [t("Show this project's progress."), t("Compare the findings."), t("Build a summary dashboard.")] },
  };
  const discussion = useAnchorDiscussionDock({
    projectId,
    anchor: enabled && kind && channel ? { kind: "topic", ref: channel.id, label: projectName } : null,
    entry: kind ? entries[kind] : undefined,
  });
  return { entry: discussion.entry, dock: discussion.window };
}
