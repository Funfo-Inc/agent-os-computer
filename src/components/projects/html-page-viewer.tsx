"use client";

import * as React from "react";
import { PinOff } from "lucide-react";
import toast from "react-hot-toast";
import { useViewerProfile } from "@/components/chat/use-viewer-profile";
import { updateShellUrl } from "@/components/shell/navigation";
import { Button } from "@/components/ui/button";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { HtmlPageReader } from "./html-page-reader";
import { pagePinKey } from "./html-sheet";
import { sanitizeEmbedTableIds } from "./page-embeds";
import { useProjectPage } from "./project-hooks";
import { ProjectHtmlEmbed } from "./project-html-embed";
import { PROJECT_VIEW_POLL_MS } from "./project-live-refresh";
import { projectSearchHitUrl, projectUrl } from "./project-paths";
import type { ProjectPage } from "./types";
import type { SheetFrame } from "./use-html-sheet-bridge";

export function pageTables(page: ProjectPage) {
  const value = page.frontmatter.tables;
  return sanitizeEmbedTableIds(Array.isArray(value) ? value.filter(id => typeof id === "string") : []);
}

function PageFrame({ page, frame }: { page: ProjectPage; frame: SheetFrame }) {
  const tables = React.useMemo(() => pageTables(page), [page]);
  const slug = useWorkspaceSlug();
  const t = useT();
  const [link, setLink] = React.useState<string | null>(null);
  // A frame can suggest a link but never navigate the shell. Only offer
  // targets already verified by the Project graph, and require a host click.
  const target = page.outgoing.find(edge => edge.path === link && edge.rel === "link");
  const openLink = (href: string) => {
    const parts = page.path.split("/").slice(0, -1);
    for (const segment of href.split("/")) {
      if (segment === "..") parts.pop();
      else if (segment && segment !== ".") parts.push(segment);
    }
    setLink(parts.join("/"));
  };
  return <>
    <ProjectHtmlEmbed key={frame.revision} projectId={page.project_id} path={page.path} label={page.title}
      tables={tables} theme="light" paper sheet={{ ...frame, onLink: openLink }} />
    {target && <div className="absolute inset-x-4 bottom-4 flex items-center justify-center gap-1 rounded-lg border bg-background p-2 shadow print:hidden">
      <Button onClick={() => updateShellUrl(projectSearchHitUrl(slug, page.project_id, target.path))}>
        {t("Open page")} · {target.title}
      </Button>
      <Button variant="ghost" onClick={() => setLink(null)}>{t("Cancel")}</Button>
    </div>}
  </>;
}

export function HtmlPageViewer({ page, actions, onQuote }: {
  page: ProjectPage; actions: React.ReactNode; onQuote?: (text: string, id: string) => void;
}) {
  const t = useT();
  const viewer = useViewerProfile();
  const slug = useWorkspaceSlug();
  const pin = (id: string) => {
    if (!viewer) return;
    try {
      localStorage.setItem(pagePinKey(viewer.userId, page.project_id, page.path), id);
      const params = new URLSearchParams({ kind: "page", ref: page.path });
      updateShellUrl(projectUrl(slug, page.project_id, "chats") + "?" + params);
    } catch {
      toast.error(t("Could not change the pin. Try again."));
    }
  };
  return <HtmlPageReader sheets={page.sheets ?? []} revision={page.hash ?? ""} actions={actions}
    onQuote={onQuote} onPin={viewer ? pin : undefined} renderFrame={frame => <PageFrame frame={frame} page={page} />} />;
}

export function PinnedPage({ projectId, path }: { projectId: string; path: string }) {
  const viewer = useViewerProfile();
  const t = useT();
  const key = viewer ? pagePinKey(viewer.userId, projectId, path) : null;
  const subscribe = React.useCallback((notify: () => void) => {
    window.addEventListener("storage", notify);
    window.addEventListener("agent-os:pin-changed", notify);
    return () => {
      window.removeEventListener("storage", notify);
      window.removeEventListener("agent-os:pin-changed", notify);
    };
  }, []);
  const id = React.useSyncExternalStore(subscribe, () => {
    try { return key ? localStorage.getItem(key) : null; } catch { return null; }
  }, () => null);
  const { page, loading, error } = useProjectPage(projectId, id ? path : null, { pollMs: PROJECT_VIEW_POLL_MS });
  if (!id || !key) return null;
  const unpin = () => {
    try {
      localStorage.removeItem(key);
      window.dispatchEvent(new Event("agent-os:pin-changed"));
    } catch { toast.error(t("Could not change the pin. Try again.")); }
  };
  return <aside className="order-first min-h-0 min-w-0 basis-[40%] overflow-hidden border-b @3xl/conversation:order-last @3xl/conversation:basis-[46%] @3xl/conversation:border-b-0 @3xl/conversation:border-l">
    {loading ? <p className="p-4 text-sm">{t("Loading…")}</p> : error || !page
      ? <Button variant="ghost" onClick={unpin}><PinOff />{t("Unpin from chat")}</Button>
      : <HtmlPageReader sheets={page.sheets ?? []} revision={page.hash ?? ""} pinned={id} onUnpin={unpin}
          renderFrame={frame => <PageFrame frame={frame} page={page} />} />}
  </aside>;
}
