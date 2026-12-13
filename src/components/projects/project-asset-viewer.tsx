"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";

import { useT } from "@/lib/i18n";

import { useAnchorDiscussionDock } from "./anchor-discussion-dock";
import { sanitizeEmbedTableIds } from "./page-embeds";
import { ProjectHtmlEmbed } from "./project-html-embed";
import { useDbTables } from "./project-hooks";
import { useWidgetAppearance } from "./widget-appearance";
import { assetDisplayName } from "./project-identity";

/**
 * The standalone app/file view — the Apps tab with a bundle path open
 * (projects.md §4.3). The raw asset route serves under a no-network sandbox
 * CSP, so a data-fed report opened as a bare file waits for Table data that
 * can never arrive; this pane is the way to LOOK at an asset outside a Page
 * without losing the data bridge: the same sandboxed frame as a page's
 * `html:` embed, fed the same way, filling the pane.
 *
 * Which Tables to feed: explicit `?table=` params on the viewer URL win —
 * that's what a page embed's "open in new tab" carries, preserving the exact
 * subscriptions the page declared. Without any, the asset alone doesn't say
 * (subscriptions live in the page's embed link, not the file), so the viewer
 * feeds the project's own Tables in list order up to the embed cap. Both
 * lanes stay inside the §4.3 trust envelope: rows the reader could already
 * open in the grid, pushed into a frame that cannot fetch anything itself.
 */
export function ProjectAssetViewer({
  projectId,
  path,
}: {
  projectId: string;
  /** Bundle-relative asset path (e.g. `assets/report.html`). */
  path: string;
}): React.ReactElement {
  const t = useT();
  const searchParams = useSearchParams();
  const appearance = useWidgetAppearance(projectId);
  // `getAll` returns already-decoded values; the same validation gate as an
  // embed target's params keeps a hand-edited URL from smuggling separators.
  const explicit = sanitizeEmbedTableIds(searchParams?.getAll("table") ?? []);

  // The fallback feed. Skipped entirely when the URL names its subscriptions;
  // on a list error the viewer still renders the document — static, like the
  // raw file, rather than a dead pane.
  const { tables: projectTables, loading: tablesLoading } = useDbTables(projectId, {
    enabled: explicit.length === 0,
  });
  const tables =
    explicit.length > 0
      ? explicit
      : sanitizeEmbedTableIds(projectTables.map((table) => table.id));

  // What the reader calls this thing — the same name the card, the breadcrumb
  // and the discussion anchor use, with `.html` left out of it.
  const name = assetDisplayName(path);
  // The frame can't mount until the fallback subscriptions land (below), and
  // an app with nothing in it yet has nothing to discuss beside.
  const waiting = explicit.length === 0 && tablesLoading;
  // The app's own discussion channel, docked the way a page docks it
  // (docs/plans/artifact-discussion.md). Discussion docks alongside the frame;
  // its header can detach it when the app needs the full content width.
  const {
    entry: discussionEntry,
    window: discussionWindow,
  } = useAnchorDiscussionDock({
    projectId,
    entry: { sidebar: true },
    anchor: { kind: "app", ref: path, label: name },
    hidden: waiting,
  });

  // No chrome of its own: the shell's breadcrumb already reads
  // プロジェクト > <project> > アプリ > <file>, and its アプリ crumb leads back
  // where a back arrow would. A row repeating both under it was furniture.
  // The frame's gutter goes on a phone: an app built for a page wants every
  // one of the 390 pixels, and the frame drops its own border to match.
  const main = (
    <div className="flex h-full min-w-0 flex-1 flex-col p-4 max-md:p-0">
      {waiting ? (
        // Wait for the fallback subscriptions before mounting the frame — a
        // frame mounted with none would tell a data-fed report "no data" and
        // repaint moments later.
        <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {t("Loading…")}
        </div>
      ) : (
        <div className="min-h-0 flex-1">
          <ProjectHtmlEmbed
            key={path}
            theme={appearance.preference(path)}
            onThemeChange={(scheme) => appearance.setScheme(path, scheme)}
            projectId={projectId}
            path={path}
            label={name}
            tables={tables}
            // Only the URL's own `?table=` params are a subscription this
            // document asked for; the fallback above is the viewer guessing.
            tablesDeclared={explicit.length > 0}
            // Reopen the sidebar from the widget's existing action toolbar.
            captionActions={discussionEntry}
            fill
          />
        </div>
      )}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">{main}</div>
      {discussionWindow}
    </div>
  );
}
