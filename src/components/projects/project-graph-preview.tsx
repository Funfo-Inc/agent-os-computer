"use client";

import { Pin } from "lucide-react";
import * as React from "react";

import { PixelSprite } from "@/components/pixel-art/sprite";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/lib/i18n";

import { glyphForKind } from "./project-graph-glyphs";
import type { GraphEntity } from "./project-graph-model";
import { entityKindLabel } from "./project-graph-theme";
import { useProjectPage } from "./project-hooks";

/** Footprint the view uses to clamp the card inside the canvas. */
export const PREVIEW_CARD_WIDTH = 288;
export const PREVIEW_CARD_EST_HEIGHT = 176;

const EXCERPT_CHARS = 280;
const MAX_ROW_LINES = 6;

/** Markdown → plain-text excerpt: drop code fences and structural markers,
 * collapse links (incl. `[[wiki links]]`) to their labels. */
function pageExcerpt(body: string): string {
  const text = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, label?: string) => label || target)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > EXCERPT_CHARS ? `${text.slice(0, EXCERPT_CHARS - 1)}…` : text;
}

function cellText(value: unknown): string {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map(cellText).filter(Boolean).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** A Row doc carries its cells as `frontmatter` (see tables-index on the
 * runtime) — surface the first few non-empty ones as `key: value` lines. */
function rowLines(cells: Record<string, unknown>): Array<[string, string]> {
  return Object.entries(cells)
    .map(([key, value]): [string, string] => [key, cellText(value)])
    .filter(([, value]) => value.trim().length > 0)
    .slice(0, MAX_ROW_LINES);
}

/** A Table doc carries `{ fields: [...] }` as `frontmatter`. */
function tableFieldNames(frontmatter: Record<string, unknown>): string[] {
  const fields = frontmatter.fields;
  if (!Array.isArray(fields)) return [];
  return fields
    .map((f) => (f && typeof f === "object" && "name" in f ? String((f as { name: unknown }).name) : ""))
    .filter(Boolean);
}

/** What's in it: body excerpt for Pages, cell lines for rows, field names for
 * Tables. Fetched lazily through the cache the page editor shares, so a later
 * click opens warm. Folders have nothing to fetch. */
export function GraphEntityContent({
  projectId,
  entity,
}: {
  projectId: string;
  entity: GraphEntity;
}): React.ReactElement | null {
  const { page, loading } = useProjectPage(projectId, entity.path);
  if (loading) {
    return (
      <div className="space-y-1.5">
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-4/5" />
      </div>
    );
  }
  if (!page) return null;
  if (entity.kind === "row") {
    const lines = rowLines(page.frontmatter);
    if (lines.length === 0) return null;
    return (
      <dl className="space-y-0.5">
        {lines.map(([key, value]) => (
          <div key={key} className="flex gap-1.5 text-xs">
            <dt className="max-w-24 shrink-0 truncate text-muted-foreground">{key}</dt>
            <dd className="truncate">{value}</dd>
          </div>
        ))}
      </dl>
    );
  }
  if (entity.kind === "table") {
    const names = tableFieldNames(page.frontmatter);
    if (names.length === 0) return null;
    return <p className="line-clamp-3 text-xs text-muted-foreground">{names.join(" · ")}</p>;
  }
  const excerpt = pageExcerpt(page.body);
  return excerpt ? <p className="line-clamp-6 text-xs leading-relaxed text-muted-foreground">{excerpt}</p> : null;
}

/** Title line shared by the hover card and the details card. */
export function GraphEntityHeading({ entity }: { entity: GraphEntity }): React.ReactElement {
  const t = useT();
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="truncate text-sm font-medium">{entity.title}</span>
      <span className="flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] text-muted-foreground">
        {entity.pinned && <Pin className="size-3" aria-label={t("Pinned for agents")} />}
        <PixelSprite grid={glyphForKind(entity.kind)} palette={{ "#": "currentColor" }} className="size-3 shrink-0" />
        {entityKindLabel(t, entity)}
      </span>
    </div>
  );
}

/**
 * The hover card for a graph node. `pointer-events-none` keeps the canvas hover
 * alive underneath.
 */
export function GraphHoverPreview({
  projectId,
  entity,
  left,
  top,
}: {
  projectId: string;
  entity: GraphEntity;
  left: number;
  top: number;
}): React.ReactElement {
  const t = useT();
  return (
    <div
      className="pointer-events-none absolute z-20 rounded-lg border bg-popover p-3 text-popover-foreground shadow-md"
      style={{ left, top, width: PREVIEW_CARD_WIDTH }}
    >
      <GraphEntityHeading entity={entity} />
      <div className="mt-1.5 empty:hidden">
        <GraphEntityContent projectId={projectId} entity={entity} />
      </div>
      <p className="mt-1.5 text-[11px] text-muted-foreground">
        {entity.path === null
          ? t("{count} items inside", { count: entity.descendants })
          : t("{in} links in, {out} links out", { in: entity.linksIn.length, out: entity.linksOut.length })}
      </p>
    </div>
  );
}
