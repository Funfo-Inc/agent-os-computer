"use client";

import { AlertCircle, LayoutTemplate, Loader2 } from "lucide-react";
import * as React from "react";

import { SandboxedHtmlFrame } from "@/components/ui/sandboxed-html-frame";
import { htmlBlockFromToolArgs } from "@/lib/chat/html-block";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * Height the block is clamped to in the thread. Tall enough for a real
 * explainer, short enough that a long one doesn't push the conversation off
 * screen — past it the header offers "Show more" and the frame grows to its
 * natural height (docs/plans/show-html-tool.md).
 */
const BLOCK_CLAMP_PX = 720;

/**
 * The `show_html` block: an agent-authored HTML page rendered inline in the
 * thread, in a sandboxed no-network frame (`SandboxedHtmlFrame`) — same trust
 * model as the agent profile card.
 *
 * Rendered from the tool-call ARGUMENTS (like `show_qr`), so it re-renders from
 * the stored transcript on reload with nothing extra: no control-plane record,
 * no fetch. While the args stream in we show a placeholder rather than a
 * half-parsed document — an iframe re-rendering on every token flickers, and a
 * truncated page reads as broken.
 */
export function CopilotShowHtmlCard({
  parameters,
  status,
}: {
  parameters: unknown;
  status: "inProgress" | "executing" | "complete";
}) {
  const t = useT();
  const block = React.useMemo(() => htmlBlockFromToolArgs(parameters), [parameters]);
  const [expanded, setExpanded] = React.useState(false);
  // Raw height the document reported, so the toggle appears only when the page
  // is actually taller than the clamp. Untrusted (the frame clamps it) — used
  // here purely to decide whether to offer the affordance.
  const [contentHeight, setContentHeight] = React.useState(0);
  const streaming = status !== "complete";
  const title = block.title;

  if (streaming) {
    return (
      <BlockShell title={title ?? t("Visual explanation")}>
        <div className="flex items-center gap-2 px-3 py-6 text-[11px] text-muted-foreground">
          <Loader2 className="size-3 animate-spin" />
          {t("Preparing the visual…")}
        </div>
      </BlockShell>
    );
  }

  if (block.state === "empty") return null;

  if (block.state === "rejected") {
    return (
      <BlockShell title={title ?? t("Visual explanation")}>
        <div className="flex items-start gap-2 px-3 py-3 text-[11px] text-muted-foreground">
          <AlertCircle className="mt-0.5 size-3 shrink-0" />
          <span>{t("This visual couldn't be displayed.")}</span>
        </div>
      </BlockShell>
    );
  }

  const overflows = contentHeight > BLOCK_CLAMP_PX;

  return (
    <BlockShell
      title={title ?? t("Visual explanation")}
      action={
        overflows ? (
          <button
            type="button"
            className="shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? t("Show less") : t("Show more")}
          </button>
        ) : null
      }
    >
      <SandboxedHtmlFrame
        html={block.html}
        title={title ?? t("Visual explanation")}
        fit={expanded ? "natural" : "clamped"}
        maxPx={expanded ? undefined : BLOCK_CLAMP_PX}
        onContentHeight={setContentHeight}
        followAppScheme
        className="rounded-none"
      />
    </BlockShell>
  );
}

/** Card chrome shared by the block's streaming, rejected, and rendered states. */
function BlockShell({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      data-tool-card="true"
      data-tool-name="show_html"
      className={cn(
        "agent-os-html-block my-1.5 overflow-hidden rounded-xl border border-border",
        "bg-muted/20 shadow-sm",
      )}
    >
      <div className="flex items-center gap-2 border-b border-border bg-muted/50 px-3 py-2">
        <LayoutTemplate className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground" title={title}>
          {title}
        </span>
        {action}
      </div>
      {children}
    </div>
  );
}
