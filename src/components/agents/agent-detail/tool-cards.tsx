"use client";

import { Layers, X } from "lucide-react";
import { McpIcon, ToolsIcon } from "@/components/icons/emblems";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/lib/i18n";
import { ToolDetails } from "../tool-details";

export type AttachedToolCardItem = {
  id: string;
  name: string;
  description: string | null;
  /**
   * "loading" while the catalog lookup is still in flight (renders a skeleton
   * chip — not the Missing badge, which would read as a verdict); `true` only
   * once the catalog confirmed the id is absent.
   */
  missing: boolean | "loading";
  /**
   * Set when a bundle the agent holds brings this tool along (a shared helper
   * such as the QR code tool with Lark): the line to show instead of a remove
   * button, which would only see the tool come back on save.
   */
  lockedReason?: string | null;
};

export function AttachedToolCard({
  item,
  kind,
  onRemove,
}: {
  item: AttachedToolCardItem;
  kind: "tool" | "mcp";
  onRemove: () => void;
}) {
  const t = useT();
  const Icon = kind === "mcp" ? McpIcon : ToolsIcon;
  return (
    <div className="rounded-lg border bg-background p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
            <Icon className="size-4 text-muted-foreground" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              {kind === "tool" && item.description ? (
                <ToolDetails tool={{ id: item.id, label: item.name, description: item.description }} trigger={
                  <button type="button" aria-label={t("View details for {name}", { name: item.name })}
                    className="truncate rounded-sm text-left text-sm font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {item.name}
                  </button>
                } />
              ) : <span className="truncate text-sm font-medium">{t(item.name)}</span>}
              {kind === "mcp" ? (
                <Badge variant="secondary" className="h-4 px-1 text-[9px]">
                  MCP
                </Badge>
              ) : null}
              {item.missing === "loading" ? (
                <Skeleton className="h-4 w-10 shrink-0 rounded-full" />
              ) : item.missing ? (
                <Badge variant="outline" className="h-4 px-1 text-[9px]">
                  {t("Missing")}
                </Badge>
              ) : null}
            </div>
            <div className="truncate text-[11px] text-muted-foreground">
              {item.description ? t(item.description) : item.id}
            </div>
          </div>
        </div>
        {item.lockedReason ? null : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onRemove}
            aria-label={t("Remove {name}", { name: item.name })}
            className="opacity-60 transition-opacity hover:opacity-100"
          >
            <X className="size-4" />
          </Button>
        )}
      </div>
      {item.lockedReason ? (
        <div className="mt-2 text-[11px] text-muted-foreground">{item.lockedReason}</div>
      ) : null}
    </div>
  );
}

export type AttachedBundleCardItem = {
  id: string;
  name: string;
  description: string;
  /** Display names of its tools on the agent. */
  toolNames: string[];
  skillCount: number;
  /** Display names of the bundles it brings along. */
  includes: string[];
  /** Display names of the bundles that bring THIS one along; it can't be removed while they stay. */
  keptBy: string[];
};

/**
 * A tool bundle on the agent (docs/tool-bundles.md): its tools and skills
 * travel together, so they show, and come off, as one card.
 */
export function AttachedBundleCard({
  item,
  onRemove,
}: {
  item: AttachedBundleCardItem;
  onRemove: () => void;
}) {
  const t = useT();
  return (
    <div className="rounded-lg border bg-background p-3 @md:col-span-2">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
            <Layers className="size-4 text-muted-foreground" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-sm font-medium">{item.name}</span>
              <Badge variant="secondary" className="h-4 px-1 text-[9px]">
                {t("Bundle")}
              </Badge>
              <span className="text-[11px] text-muted-foreground">
                {item.skillCount > 0
                  ? t("{tools} tools · {skills} skills", { tools: item.toolNames.length, skills: item.skillCount })
                  : t("{tools} tools", { tools: item.toolNames.length })}
              </span>
            </div>
            <div className="text-[11px] text-muted-foreground">{item.description}</div>
            <details className="mt-1">
              <summary className="cursor-pointer text-[11px] text-muted-foreground hover:text-foreground">
                {t("What's included")}
              </summary>
              <div className="mt-1 text-[11px] leading-4 text-muted-foreground">{item.toolNames.join(" · ")}</div>
            </details>
            {item.includes.length > 0 ? (
              <div className="mt-1 text-[11px] text-muted-foreground">
                {t("Also brings {bundles}", { bundles: item.includes.join(", ") })}
              </div>
            ) : null}
            {item.keptBy.length > 0 ? (
              <div className="mt-1 text-[11px] text-muted-foreground">
                {t("Comes with {bundles}", { bundles: item.keptBy.join(", ") })}
              </div>
            ) : null}
          </div>
        </div>
        {item.keptBy.length > 0 ? null : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onRemove}
            aria-label={t("Remove {name}", { name: item.name })}
            className="opacity-60 transition-opacity hover:opacity-100"
          >
            <X className="size-4" />
          </Button>
        )}
      </div>
    </div>
  );
}
