"use client";

import * as React from "react";
import { ArrowUpRight, Loader2, Search, X } from "lucide-react";
import { PagesIcon, TablesIcon } from "@/components/icons/emblems";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { useDebouncedCallback, useProjectSearch } from "./project-hooks";
import { SearchHighlight } from "./search-highlight";
import type { ProjectSearchResult } from "./types";

const kinds = ["All", "Pages", "Tables"] as const;
type Kind = (typeof kinds)[number];
const KIND_LABELS: Record<Kind, string> = {
  All: "All",
  Pages: "Pages",
  Tables: "Tables",
};
export function searchResultKind(
  hit: Pick<ProjectSearchResult, "path" | "type">,
): Kind {
  return hit.path.startsWith("~") ? "Tables" : "Pages";
}
const icons = {
  Pages: PagesIcon,
  Tables: TablesIcon,
  All: Search,
};

/** Project-scoped combobox. Results stay attached to the query that produced them. */
export function ProjectSearch({
  projectId,
  onSelect,
}: {
  projectId: string;
  onSelect: (path: string, query: string) => void;
}): React.ReactElement {
  const t = useT();
  const listboxId = React.useId();
  const root = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [input, setInput] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [kind, setKind] = React.useState<Kind>("All");
  const [activeIndex, setActiveIndex] = React.useState(0);
  const debounce = useDebouncedCallback(setQuery, 250);
  const { results, loading, error } = useProjectSearch(projectId, query, {
    enabled: open,
    kind,
  });
  const pending = input.trim() !== query.trim() || loading;
  const all = results?.results ?? [];
  const hits = pending
    ? []
    : all.filter((hit) => kind === "All" || searchResultKind(hit) === kind);
  const active = Math.min(activeIndex, Math.max(0, hits.length - 1));
  const show = open;
  React.useEffect(() => {
    setActiveIndex(0);
  }, [results, kind, input]);
  React.useEffect(() => {
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);
  const activeRef = React.useRef<HTMLLIElement>(null);
  React.useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const pick = (hit: ProjectSearchResult) => {
    onSelect(hit.path, query.trim());
    setOpen(false);
    inputRef.current?.blur();
  };
  return (
    <div
      ref={root}
      className="relative w-64 max-w-full"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={inputRef}
          value={input}
          maxLength={500}
          onChange={(event) => {
            setInput(event.target.value);
            debounce.run(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Escape") {
              event.preventDefault();
              setOpen(false);
              return;
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setOpen(true);
              setActiveIndex(
                Math.max(
                  0,
                  Math.min(
                    hits.length - 1,
                    active + (event.key === "ArrowDown" ? 1 : -1),
                  ),
                ),
              );
            } else if (event.key === "Enter" && show && hits[active]) {
              event.preventDefault();
              pick(hits[active]);
            }
          }}
          placeholder={t("Search this project…")}
          aria-label={t("Search this project…")}
          className="h-8 rounded-lg pl-8 pr-8 text-foreground"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={show}
          aria-controls={show && hits.length ? listboxId : undefined}
          aria-activedescendant={
            show && hits.length ? `${listboxId}-${active}` : undefined
          }
        />
        {input && (
          <button
            type="button"
            aria-label={t("Clear search")}
            onClick={() => {
              setInput("");
              debounce.run("");
              setQuery("");
              inputRef.current?.focus();
            }}
            className="absolute right-1 top-1 flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
      {show && (
        <div className="absolute right-0 z-50 mt-2 w-[32rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-xl">
          <div
            className="flex gap-1 border-b p-2"
            role="group"
            aria-label={t("Search in")}
          >
            {kinds.map((item) => {
              const Icon = icons[item];
              return (
                <button
                  type="button"
                  key={item}
                  aria-pressed={kind === item}
                  onClick={() => {
                    setKind(item);
                    inputRef.current?.focus();
                  }}
                  className={cn(
                    "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs transition-colors hover:bg-muted",
                    kind === item
                      ? "bg-muted font-medium text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  {item !== "All" && <Icon className="size-3.5" />}
                  {t(KIND_LABELS[item])}
                </button>
              );
            })}
          </div>
          <div role="status" className="sr-only">
            {pending
              ? t("Searching…")
              : t("{count} results", { count: hits.length })}
          </div>
          {!input.trim() ? (
            <div className="px-5 py-8 text-center text-sm text-muted-foreground">
              {t("Find pages and table rows in this project.")}
            </div>
          ) : pending ? (
            <div className="flex items-center gap-2 px-5 py-7 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {t("Searching…")}
            </div>
          ) : error ? (
            <p className="px-5 py-7 text-sm text-destructive">
              {t("Search failed — try again.")}
            </p>
          ) : !hits.length ? (
            <div className="px-5 py-8 text-center">
              <p className="text-sm">{t("No results.")}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("Try another word or search all content.")}
              </p>
            </div>
          ) : (
            <ul
              id={listboxId}
              role="listbox"
              aria-label={t("Search results")}
              className="max-h-[min(28rem,65vh)] overflow-y-auto p-1.5"
            >
              {hits.map((hit, index) => {
                const hitKind = searchResultKind(hit);
                const Icon = icons[hitKind];
                return (
                  <li
                    key={hit.path}
                    id={`${listboxId}-${index}`}
                    role="option"
                    aria-selected={index === active}
                    ref={index === active ? activeRef : undefined}
                  >
                    <button
                      type="button"
                      tabIndex={-1}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => pick(hit)}
                      onMouseMove={() => setActiveIndex(index)}
                      className={cn(
                        "group flex w-full gap-3 rounded-lg px-3 py-3 text-left",
                        index === active && "bg-muted/70",
                      )}
                    >
                      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border bg-background">
                        <Icon className="size-4 text-muted-foreground" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium">
                            <SearchHighlight text={hit.title} query={query} />
                          </span>
                          <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                            {t(
                              hitKind === "Tables"
                                ? hit.type === "Row"
                                  ? "Table row"
                                  : "Table"
                                : "Page",
                            )}
                          </span>
                        </span>
                        {hit.context && (
                          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                            {hit.context}
                          </span>
                        )}
                        {hit.snippet && (
                          <span className="mt-1 block line-clamp-2 text-xs leading-5 text-muted-foreground">
                            <SearchHighlight text={hit.snippet} query={query} />
                          </span>
                        )}
                      </span>
                      <ArrowUpRight
                        className={cn(
                          "mt-1 size-3.5 shrink-0 text-muted-foreground",
                          index !== active && "opacity-0",
                        )}
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex items-center justify-between border-t px-4 py-2 text-[11px] text-muted-foreground">
            <span>{t("↑ ↓ to navigate · Enter to open")}</span>
            <span>{t("Esc to close")}</span>
          </div>
        </div>
      )}
    </div>
  );
}
