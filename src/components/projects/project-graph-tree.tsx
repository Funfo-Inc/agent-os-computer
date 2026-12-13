"use client";

import { ChevronRight, Pin, Search } from "lucide-react";
import * as React from "react";

import { PixelSprite } from "@/components/pixel-art/sprite";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { glyphForKind } from "./project-graph-glyphs";
import { ancestorIds, searchGraph, type GraphEntity, type GraphModel } from "./project-graph-model";

/**
 * The same things as the graph, as a list: the way in by name, the keyboard path
 * (the SVG's circles aren't tab stops), and the one view that reads on a phone.
 * Only opened branches render, so a Table of a thousand rows costs one row until
 * someone asks for it.
 */

function TreeRow({
  entity,
  depth,
  selected,
  expanded,
  onSelect,
  onToggle,
}: {
  entity: GraphEntity;
  depth: number;
  selected: boolean;
  expanded: boolean;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
}): React.ReactElement {
  const t = useT();
  const expandable = entity.childIds.length > 0;
  return (
    <div
      className={cn(
        "group flex items-center gap-0.5 rounded-md pr-1.5 text-sm hover:bg-muted max-md:min-h-10",
        selected && "bg-muted",
      )}
      style={{ paddingLeft: depth * 12 + 2 }}
    >
      {expandable ? (
        <button
          type="button"
          className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground max-md:size-9"
          aria-label={expanded ? t("Collapse") : t("Expand")}
          aria-expanded={expanded}
          onClick={() => onToggle(entity.id)}
        >
          <ChevronRight className={cn("size-3.5 transition-transform", expanded && "rotate-90")} />
        </button>
      ) : (
        <span className="size-6 shrink-0 max-md:size-9" />
      )}
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left"
        aria-current={selected ? "true" : undefined}
        onClick={() => onSelect(entity.id)}
      >
        <PixelSprite
          grid={glyphForKind(entity.kind)}
          palette={{ "#": "currentColor" }}
          className="size-3 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0 flex-1 truncate">{entity.title}</span>
        {entity.pinned && <Pin className="size-3 shrink-0 text-muted-foreground" aria-label={t("Pinned for agents")} />}
        {expandable && (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{entity.descendants}</span>
        )}
      </button>
    </div>
  );
}

export function ProjectGraphTree({
  model,
  selectedId,
  onSelect,
}: {
  model: GraphModel;
  selectedId: string | null;
  onSelect: (id: string) => void;
}): React.ReactElement {
  const t = useT();
  const [query, setQuery] = React.useState("");
  const [expanded, setExpanded] = React.useState<ReadonlySet<string>>(new Set());

  // Open the way down to whatever got selected, from the graph or a search.
  React.useEffect(() => {
    if (!selectedId) return;
    const ancestors = ancestorIds(model, selectedId);
    setExpanded((current) => {
      if (ancestors.every((id) => current.has(id))) return current;
      return new Set([...current, ...ancestors]);
    });
  }, [model, selectedId]);

  const toggle = React.useCallback((id: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);

  const hits = React.useMemo(() => searchGraph(model, query), [model, query]);
  const searching = query.trim().length > 0;

  const rows: React.ReactNode[] = [];
  const walk = (ids: readonly string[], depth: number) => {
    for (const id of ids) {
      const entity = model.byId.get(id);
      if (!entity) continue;
      const open = expanded.has(id);
      rows.push(
        <TreeRow
          key={id}
          entity={entity}
          depth={depth}
          selected={selectedId === id}
          expanded={open}
          onSelect={onSelect}
          onToggle={toggle}
        />,
      );
      if (open) walk(entity.childIds, depth + 1);
    }
  };
  if (!searching) walk(model.root.childIds, 0);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="relative border-b p-2">
        <Search className="pointer-events-none absolute left-4 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("Search by name")}
          aria-label={t("Search by name")}
          className="h-8 w-full rounded-md border bg-background pl-7 pr-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50 max-md:h-10 max-md:text-base"
        />
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="p-1.5">
          {searching
            ? hits.map((entity) => (
                <TreeRow
                  key={entity.id}
                  entity={entity}
                  depth={0}
                  selected={selectedId === entity.id}
                  expanded={false}
                  onSelect={onSelect}
                  onToggle={toggle}
                />
              ))
            : rows}
          {searching && hits.length === 0 && (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">{t("No matches")}</p>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
