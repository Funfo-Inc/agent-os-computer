"use client";

import { ArrowUpRight, Crosshair, X } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useT } from "@/lib/i18n";

import type { GraphEntity, GraphModel } from "./project-graph-model";
import { GraphEntityContent, GraphEntityHeading } from "./project-graph-preview";

const MAX_LINKS_SHOWN = 8;

function LinkList({
  title,
  ids,
  model,
  onSelect,
}: {
  title: string;
  ids: readonly string[];
  model: GraphModel;
  onSelect: (id: string) => void;
}): React.ReactElement | null {
  const t = useT();
  if (ids.length === 0) return null;
  return (
    <div className="mt-3">
      <h4 className="mb-1 text-[11px] font-medium text-muted-foreground">
        {title} · {ids.length}
      </h4>
      <ul className="space-y-0.5">
        {ids.slice(0, MAX_LINKS_SHOWN).map((id) => (
          <li key={id}>
            <button
              type="button"
              onClick={() => onSelect(id)}
              className="w-full truncate rounded px-1.5 py-0.5 text-left text-xs hover:bg-muted max-md:py-2"
            >
              {model.byId.get(id)?.title ?? id}
            </button>
          </li>
        ))}
      </ul>
      {ids.length > MAX_LINKS_SHOWN && (
        <p className="mt-0.5 px-1.5 text-[11px] text-muted-foreground">
          {t("and {count} more", { count: ids.length - MAX_LINKS_SHOWN })}
        </p>
      )}
    </div>
  );
}

/**
 * The selected thing, kept open after the pointer moves on: what it says, what
 * links to it and from it, and the two ways onward. On a phone it's how the
 * graph is used at all, since there is no hover there.
 */
export function ProjectGraphDetails({
  projectId,
  entity,
  model,
  focused,
  onOpen,
  onFocus,
  onSelect,
  onClose,
}: {
  projectId: string;
  entity: GraphEntity;
  model: GraphModel;
  focused: boolean;
  onOpen: (path: string) => void;
  onFocus: (id: string) => void;
  onSelect: (id: string) => void;
  onClose: () => void;
}): React.ReactElement {
  const t = useT();
  return (
    <div className="absolute right-3 top-3 z-20 flex max-h-[calc(100%-1.5rem)] w-72 flex-col rounded-lg border bg-popover text-popover-foreground shadow-md max-md:inset-x-2 max-md:bottom-2 max-md:top-auto max-md:max-h-[55%] max-md:w-auto">
      <ScrollArea className="min-h-0 flex-1">
        <div className="p-3">
          <div className="flex items-start gap-1">
            <div className="min-w-0 flex-1">
              <GraphEntityHeading entity={entity} />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="-mr-1 -mt-1 size-6 shrink-0 max-md:size-9"
              aria-label={t("Close")}
              onClick={onClose}
            >
              <X className="size-3.5" />
            </Button>
          </div>
          <div className="mt-1.5 empty:hidden">
            <GraphEntityContent projectId={projectId} entity={entity} />
          </div>
          {entity.path === null && (
            <p className="mt-1.5 text-xs text-muted-foreground">
              {t("{count} items inside", { count: entity.descendants })}
            </p>
          )}
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {entity.path !== null && (
              <Button type="button" size="sm" variant="outline" onClick={() => onOpen(entity.path as string)}>
                <ArrowUpRight className="size-3.5" />
                {t("Open")}
              </Button>
            )}
            {!focused && (
              <Button type="button" size="sm" variant="outline" onClick={() => onFocus(entity.id)}>
                <Crosshair className="size-3.5" />
                {t("Focus")}
              </Button>
            )}
          </div>
          <LinkList title={t("Links to")} ids={entity.linksOut} model={model} onSelect={onSelect} />
          <LinkList title={t("Mentioned in")} ids={entity.linksIn} model={model} onSelect={onSelect} />
        </div>
      </ScrollArea>
    </div>
  );
}
