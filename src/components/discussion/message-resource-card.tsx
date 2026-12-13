"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  File,
  FileText,
  LayoutGrid,
  Loader2,
  Maximize2,
  Table2,
} from "lucide-react";
import toast from "react-hot-toast";

import {
  DB_TABLE_PATH_PREFIX,
  projectAssetViewerUrl,
  projectSearchHitUrl,
  projectUrl,
} from "@/components/projects/project-paths";
import type { ProjectDetail } from "@/components/projects/types";
import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useInView } from "@/hooks/use-in-view";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useLocale } from "@/lib/i18n";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";
import type { DriveObjectRow } from "@/lib/supabase/types";

const ProjectPageView = dynamic(
  () =>
    import("@/components/projects/project-page-view").then(
      (m) => m.ProjectPageView,
    ),
  { loading: () => <Loading /> },
);
const ProjectDbTableView = dynamic(
  () =>
    import("@/components/projects/project-db-table-view").then(
      (m) => m.ProjectDbTableView,
    ),
  { loading: () => <Loading /> },
);
const ProjectHtmlEmbed = dynamic(
  () =>
    import("@/components/projects/project-html-embed").then(
      (m) => m.ProjectHtmlEmbed,
    ),
  { loading: () => <Loading /> },
);
const DriveFileViewer = dynamic(
  () =>
    import("@/components/drive/drive-file-viewer").then(
      (m) => m.DriveFileViewer,
    ),
  { loading: () => <Loading /> },
);

export type MessageResourceRef =
  | { version: 1; kind: "project_page"; projectId: string; path: string }
  | { version: 1; kind: "project_table"; projectId: string; tableId: string }
  | {
      version: 1;
      kind: "project_app";
      projectId: string;
      path: string;
      tableIds?: string[];
    }
  | { version: 1; kind: "drive_file"; objectId: string };

const COPY = {
  en: {
    project_page: "Page",
    project_table: "Table",
    project_app: "Dashboard",
    drive_file: "Drive file",
    preview: "Preview here",
    collapse: "Collapse",
    expand: "Expand preview",
    open: "Open",
    download: "Download",
    unavailable: "This item is unavailable",
    retry: "Try again",
    loading: "Loading preview…",
    edit: "Edit here",
    view: "Read only",
    cloud: "Cloud storage (Drive)",
    downloadError: "Could not download this file. Please try again.",
  },
  ja: {
    project_page: "ページ",
    project_table: "テーブル",
    project_app: "ダッシュボード",
    drive_file: "ドライブのファイル",
    preview: "ここでプレビュー",
    collapse: "閉じる",
    expand: "プレビューを拡大",
    open: "開く",
    download: "ダウンロード",
    unavailable: "この項目は利用できません",
    retry: "再試行",
    loading: "プレビューを読み込み中…",
    edit: "ここで編集",
    view: "閲覧のみ",
    cloud: "クラウドストレージ（ドライブ）",
    downloadError:
      "ファイルをダウンロードできませんでした。再試行してください。",
  },
  "zh-CN": {
    project_page: "页面",
    project_table: "表格",
    project_app: "仪表盘",
    drive_file: "云盘文件",
    preview: "在此预览",
    collapse: "收起",
    expand: "展开预览",
    open: "打开",
    download: "下载",
    unavailable: "此项目不可用",
    retry: "重试",
    loading: "正在加载预览…",
    edit: "在此编辑",
    view: "只读",
    cloud: "云存储（云盘）",
    downloadError: "无法下载此文件，请重试。",
  },
};

function Loading() {
  const { locale } = useLocale();
  return (
    <p
      role="status"
      className="flex items-center justify-center gap-2 p-8 text-xs text-muted-foreground"
    >
      <Loader2 className="size-4 animate-spin" />
      {COPY[locale].loading}
    </p>
  );
}

/** Identity-only references are resolved through the viewer's existing ACL-aware APIs. */
export function MessageResourceCard({
  resource,
  title,
  defaultOpen = false,
  onOpened,
}: {
  resource: MessageResourceRef;
  /** Optional product-authored label; resource authors cannot supply trusted metadata. */
  title?: string;
  defaultOpen?: boolean;
  onOpened?: () => void;
}) {
  const { locale } = useLocale();
  const c = COPY[locale];
  const slug = useWorkspaceSlug();
  const apiFetch = useWorkspaceApi();
  const fetchJson = useWorkspaceJsonFetcher();
  const projectId = resource.kind === "drive_file" ? null : resource.projectId;
  const project = useQuery({
    queryKey: ["message-resource", slug, "project", projectId],
    enabled: Boolean(projectId),
    queryFn: ({ signal }) =>
      fetchJson<ProjectDetail>(
        `/api/projects/${encodeURIComponent(projectId ?? "")}`,
        { signal },
      ),
    retry: false,
    staleTime: 0,
    refetchInterval: 30_000,
  });
  const file = useQuery({
    queryKey: [
      "message-resource",
      slug,
      "drive",
      resource.kind === "drive_file" ? resource.objectId : null,
    ],
    enabled: resource.kind === "drive_file",
    queryFn: ({ signal }) =>
      fetchJson<{ object: DriveObjectRow }>(
        `/api/drive/objects/${encodeURIComponent(resource.kind === "drive_file" ? resource.objectId : "")}`,
        { signal },
      ),
    retry: false,
    staleTime: 0,
    refetchInterval: 30_000,
  });
  const [open, setOpen] = React.useState(defaultOpen);
  const [expanded, setExpanded] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [downloading, setDownloading] = React.useState(false);
  const root = React.useRef<HTMLElement>(null);
  const expandButton = React.useRef<HTMLButtonElement>(null);
  const contentId = React.useId();
  const inView = useInView(root, { margin: "200px", initial: true });

  // Once a current access check fails, never keep showing cached metadata or content.
  const unavailable =
    resource.kind === "drive_file"
      ? !!file.error || (!!file.data && file.data.object.trashed_at !== null)
      : !!project.error;
  const row = !unavailable ? file.data?.object : undefined;
  const projectDetail = !unavailable ? project.data : undefined;
  const loading =
    resource.kind === "drive_file" ? file.isLoading : project.isLoading;
  const allowed =
    !unavailable && (resource.kind === "drive_file" ? !!row : !!projectDetail);
  const label = unavailable
    ? c.unavailable
    : row?.filename || title || c[resource.kind];
  const subtitle = unavailable
    ? ""
    : resource.kind === "drive_file"
      ? c.cloud
      : (projectDetail?.project.name ?? c[resource.kind]);
  const Icon =
    resource.kind === "project_page"
      ? FileText
      : resource.kind === "project_table"
        ? Table2
        : resource.kind === "project_app"
          ? LayoutGrid
          : File;
  const destination =
    resource.kind === "drive_file"
      ? `${buildModuleUrl(slug, "drive", "files")}?object=${encodeURIComponent(resource.objectId)}`
      : resource.kind === "project_table"
        ? projectUrl(
            slug,
            resource.projectId,
            "tables",
            `${DB_TABLE_PATH_PREFIX}${resource.tableId}`,
          )
        : resource.kind === "project_app"
          ? projectAssetViewerUrl(
              slug,
              resource.projectId,
              resource.path,
              resource.tableIds?.slice(0, 4),
            )
          : projectUrl(slug, resource.projectId, "pages", resource.path);

  function show() {
    setOpen((previous) => !previous);
    if (!open) onOpened?.();
  }
  async function download() {
    if (!row || downloading) return;
    setDownloading(true);
    try {
      const response = await apiFetch(
        `/api/drive/objects/${encodeURIComponent(row.id)}/download`,
        { cache: "no-store" },
      );
      const payload = (await response.json().catch(() => null)) as {
        url?: unknown;
      } | null;
      if (!response.ok || typeof payload?.url !== "string")
        throw new Error("download unavailable");
      const anchor = document.createElement("a");
      anchor.href = payload.url;
      anchor.download = row.filename;
      anchor.rel = "noopener noreferrer";
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
    } catch {
      toast.error(c.downloadError);
    } finally {
      setDownloading(false);
    }
  }
  function content() {
    if (!allowed)
      return loading ? (
        <Loading />
      ) : (
        <p className="p-6 text-sm text-muted-foreground">{c.unavailable}</p>
      );
    if (resource.kind === "project_page")
      return (
        <ProjectPageView
          projectId={resource.projectId}
          path={resource.path}
          onNavigate={(path) =>
            updateShellUrl(projectSearchHitUrl(slug, resource.projectId, path))
          }
        />
      );
    if (resource.kind === "project_table")
      return (
        <ProjectDbTableView
          projectId={resource.projectId}
          tableId={resource.tableId}
          canWrite={editing && projectDetail?.can_write === true}
          embedded
        />
      );
    if (resource.kind === "project_app")
      return (
        <ProjectHtmlEmbed
          projectId={resource.projectId}
          path={resource.path}
          label={label}
          tables={resource.tableIds?.slice(0, 4)}
        />
      );
    return row ? (
      <div className="h-[390px] min-h-0">
        <DriveFileViewer row={row} />
      </div>
    ) : null;
  }

  return (
    <section
      ref={root}
      className="min-w-0 overflow-hidden rounded-xl border bg-background"
    >
      <div className="flex items-center gap-2.5 px-3.5 py-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <Icon className="size-4.5" />
        </span>
        <button
          type="button"
          disabled={!allowed && !loading}
          onClick={show}
          aria-expanded={open}
          aria-controls={contentId}
          className="min-w-0 flex-1 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="block truncate text-sm font-medium">{label}</span>
          {subtitle && (
            <span className="block truncate text-xs text-muted-foreground">
              {subtitle}
            </span>
          )}
        </button>
        {loading ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        ) : (
          allowed && (
            <>
              <Button
                ref={expandButton}
                variant="ghost"
                size="icon-sm"
                onClick={() => {
                  setExpanded(true);
                  onOpened?.();
                }}
                aria-label={`${c.expand}: ${label}`}
              >
                <Maximize2 className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={show}
                aria-label={`${open ? c.collapse : c.preview}: ${label}`}
                aria-expanded={open}
                aria-controls={contentId}
              >
                {open ? <ChevronDown /> : <ChevronRight />}
              </Button>
            </>
          )
        )}
      </div>
      {open && (
        <div id={contentId} className="max-h-[520px] overflow-auto border-t">
          {!expanded && inView ? content() : <div className="h-40" />}
        </div>
      )}
      {allowed && (
        <div className="flex flex-wrap items-center justify-end gap-1 border-t px-2 py-1.5">
          {resource.kind === "project_table" && projectDetail?.can_write && (
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={editing}
              onClick={() => {
                setEditing((value) => !value);
                setOpen(true);
              }}
            >
              {editing ? c.view : c.edit}
            </Button>
          )}
          {row && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void download()}
              disabled={downloading}
            >
              {downloading ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Download className="size-3.5" />
              )}
              {c.download}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => updateShellUrl(destination)}
          >
            {c.open}
            <ExternalLink className="size-3.5" />
          </Button>
        </div>
      )}
      {unavailable && (
        <div className="border-t px-2 py-1.5 text-right">
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void (resource.kind === "drive_file"
                ? file.refetch()
                : project.refetch())
            }
          >
            {c.retry}
          </Button>
        </div>
      )}
      <Dialog open={expanded && allowed} onOpenChange={setExpanded}>
        <DialogContent
          className="w-[calc(100%-2rem)] max-w-5xl overflow-hidden"
          finalFocus={expandButton}
        >
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription>{subtitle}</DialogDescription>
          </DialogHeader>
          <div className="max-h-[75dvh] overflow-auto p-3">
            {expanded && content()}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
