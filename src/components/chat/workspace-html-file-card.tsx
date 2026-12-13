"use client";

import * as React from "react";
import { Loader2, Maximize2 } from "lucide-react";
import type { WorkspaceFileSelection } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { SandboxedHtmlFrame } from "@/components/ui/sandboxed-html-frame";
import { useWorkspaceFileMetadata } from "@/components/workspace-preview/use-workspace-file-metadata";
import { useInView } from "@/hooks/use-in-view";
import { useT } from "@/lib/i18n";

export function WorkspaceHtmlFileCard({ agentSlug, file, onOpen }: {
  agentSlug: string;
  file: WorkspaceFileSelection;
  onOpen: () => void;
}) {
  const t = useT();
  const root = React.useRef<HTMLSpanElement>(null);
  const nearby = useInView(root, { margin: "200px", once: true });

  const query = useWorkspaceFileMetadata(agentSlug, file.path, { enabled: nearby });
  const meta = query.data;

  let preview: React.ReactNode;
  if (query.isError) {
    preview = (
      <span role="status" className="flex min-h-15 flex-wrap items-center gap-2 py-2 ps-3 pe-16 text-xs text-muted-foreground">
        {t("Could not load this preview.")}
        <Button variant="ghost" size="sm" onClick={() => void query.refetch()}>{t("Retry")}</Button>
      </span>
    );
  } else if (!nearby || !meta) {
    preview = (
      <span role="status" className="flex min-h-32 items-center justify-center gap-2 px-16 text-xs text-muted-foreground">
        <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />{t("Loading visual…")}
      </span>
    );
  } else if (meta.truncated || meta.binary || !meta.content?.trim()) {
    preview = <span className="flex min-h-15 items-center py-3 ps-3 pe-16 text-xs text-muted-foreground">{t("Open the file for a full preview.")}</span>;
  } else {
    preview = (
      // Keep gestures and keyboard focus in the conversation. The full
      // viewer owns interactions with controls inside the report.
      <span inert className="pointer-events-none block">
        <SandboxedHtmlFrame
          html={meta.content}
          title={file.name}
          followAppScheme
          fit="natural"
          maxPx={480}
          className="block max-h-[65svh] rounded-none"
        />
      </span>
    );
  }

  // Use phrasing elements: a path can occur mid-paragraph, including just
  // after a bold label. A block-level element would split the Markdown <p>.
  return (
    <span
      ref={root}
      data-agent-os-workspace-ref="true"
      data-kind="html"
      className="relative my-2 block min-w-0 overflow-hidden rounded-xl border border-border bg-card text-card-foreground"
    >
      {preview}
      <Button
        variant="ghost"
        size="icon"
        className="absolute end-2 top-2 size-8 rounded-full border-border/50 bg-background/75 text-foreground shadow-sm hover:bg-background/95 focus-visible:bg-background pointer-coarse:size-11"
        onClick={onOpen}
        title={t("Expand preview")}
        aria-label={`${t("Expand preview")} · ${file.name}`}
      >
        <Maximize2 aria-hidden="true" className="size-4" />
      </Button>
    </span>
  );
}
