"use client";

import * as React from "react";
import { Command, Search, X } from "lucide-react";

import { groupPaletteItems, type PaletteItem } from "@/components/shell/palette-items";
import { isImeKey, paletteKeyAction } from "@/components/shell/palette-keys";
import { useT } from "@/lib/i18n";

/**
 * The ⌘K palette: a search box over the rows the shell hands it
 * (`buildPaletteItems`). Focus stays in the box; ↑/↓ move a highlight through
 * the rows and Enter opens it. On a phone it is opened from the header's
 * search button and closed with its own button.
 */
export function CommandPalette({
  open,
  onOpenChange,
  items,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  items: PaletteItem[];
}) {
  const t = useT();
  const [query, setQuery] = React.useState("");
  // The highlighted row, by item id; none means the top row. ↑/↓ move it,
  // Enter opens it, and the pointer moves it to the row it's on. Kept by id,
  // not by position: the members and projects land a moment after the palette
  // opens, and rows arriving above must not move the highlight to another row.
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const panelRef = React.useRef<HTMLDivElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  // Only a key press scrolls the highlight into view; the pointer is already
  // on its row, and scrolling under it would move the highlight again.
  const scrollToActive = React.useRef(false);
  const baseId = React.useId();
  const listId = `${baseId}-list`;
  const optionId = (index: number) => `${baseId}-option-${index}`;

  React.useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveId(null);
    }
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // Esc while an input method composes cancels the conversion, not the palette.
      if (e.key === "Escape" && !isImeKey(e)) onOpenChange(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  React.useEffect(() => {
    if (!scrollToActive.current) return;
    scrollToActive.current = false;
    listRef.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  if (!open) return null;

  const groups = groupPaletteItems(items, query);
  // The rows in the order they're shown, which is what ↑/↓ walk through.
  const ordered = groups.flatMap(([, groupItems]) => groupItems);
  const indexById = new Map(ordered.map((item, index) => [item.id, index]));
  const activeIndex = ordered.length ? ((activeId && indexById.get(activeId)) || 0) : -1;

  const run = (item: PaletteItem) => {
    item.onRun();
    onOpenChange(false);
  };

  // On the whole dialog, not the search box: the keys work wherever focus is
  // inside it (a click on the scrollbar moves focus to the list).
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // An input method uses Tab too (it picks a suggestion): leave it alone.
    if (e.key === "Tab" && !isImeKey(e.nativeEvent)) {
      // The palette is modal: Tab stays inside it. On desktop the search box
      // is the only stop (rows are picked with the arrows); a phone-width
      // window adds the close button.
      const stops = Array.from(
        panelRef.current?.querySelectorAll<HTMLElement>('input, button:not([tabindex="-1"])') ?? [],
      ).filter((el) => el.offsetParent !== null);
      if (stops.length === 0) return;
      e.preventDefault();
      const at = stops.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (at <= 0 ? stops.length - 1 : at - 1) : (at + 1) % stops.length;
      stops[next]!.focus();
      return;
    }
    // Enter on the close button presses that button.
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "BUTTON") return;
    const action = paletteKeyAction(e.key, {
      active: activeIndex,
      count: ordered.length,
      composing: isImeKey(e.nativeEvent),
    });
    if (!action) return;
    e.preventDefault();
    if (action.kind === "run") {
      run(ordered[action.index]!);
      return;
    }
    scrollToActive.current = true;
    setActiveId(ordered[action.index]!.id);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("Command palette")}
      className="fixed inset-0 z-50 flex items-start justify-center bg-background/70 p-4 pt-[calc(1rem+env(safe-area-inset-top))] backdrop-blur-sm md:pt-[10vh]"
      onClick={() => onOpenChange(false)}
      onKeyDown={onKeyDown}
    >
      <div
        ref={panelRef}
        onClick={(e) => e.stopPropagation()}
        // A click on a section name or the padding must not take focus out of
        // the search box. The scrolling list itself is left alone, so its
        // scrollbar still drags.
        onMouseDown={(e) => {
          const target = e.target as HTMLElement;
          if (target !== listRef.current?.parentElement && !target.closest("input, button")) e.preventDefault();
        }}
        className="flex max-h-[min(80vh,640px)] w-full max-w-xl flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl"
      >
        <div className="flex items-center gap-2 border-b px-3 max-md:pr-1">
          <Search className="size-4 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveId(null);
            }}
            role="combobox"
            aria-label={t("Search")}
            aria-expanded={ordered.length > 0}
            aria-controls={ordered.length > 0 ? listId : undefined}
            aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
            aria-autocomplete="list"
            // A phone keyboard's return key reads "Go": it opens the top row.
            enterKeyHint="go"
            placeholder={t("Search agents, members, pinned threads, projects, pages…")}
            // 16px on a phone, or iOS zooms the page in when the box takes focus.
            className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm"
          />
          <kbd className="rounded border bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground max-md:hidden">
            Esc
          </kbd>
          {/* A phone has no Esc: tapping outside works, but say so with a button. */}
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label={t("Close")}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground md:hidden"
          >
            <X className="size-5" />
          </button>
        </div>
        {/* `pr-2` keeps the right-hand hints clear of the scrollbar — classic
            (always-visible) scrollbars take the width, overlay ones float in
            the padding; `scrollbar-gutter: stable` stops the list shifting
            sideways when it grows past one screenful. */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-2 [scrollbar-gutter:stable]">
          {ordered.length === 0 ? (
            <div className="p-6 text-center text-sm text-muted-foreground">
              {t("No results for")} &ldquo;{query}&rdquo;
            </div>
          ) : (
            <div ref={listRef} id={listId} role="listbox" aria-label={t("Command palette")} className="p-1">
              {groups.map(([group, groupItems], groupIndex) => (
                <div
                  key={group}
                  role="group"
                  // By index: section names have spaces, which split an id list.
                  aria-labelledby={`${baseId}-group-${groupIndex}`}
                  className="px-1 py-1"
                >
                  <div
                    id={`${baseId}-group-${groupIndex}`}
                    className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
                  >
                    {t(group)}
                  </div>
                  {groupItems.map((item) => {
                    const Icon = item.icon;
                    const index = indexById.get(item.id)!;
                    return (
                      // An option of the combobox above: focus stays in the
                      // search box, so the row is out of the Tab order.
                      <button
                        key={item.id}
                        id={optionId(index)}
                        type="button"
                        role="option"
                        aria-selected={index === activeIndex}
                        tabIndex={-1}
                        onClick={() => run(item)}
                        onPointerMove={() => setActiveId(item.id)}
                        className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left text-sm aria-selected:bg-accent aria-selected:text-accent-foreground max-md:min-h-11"
                      >
                        <Icon className="size-4 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        <span className="max-w-[45%] truncate text-xs text-muted-foreground">
                          {item.hint}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
        {/* Keyboard hints only: a phone has none of these keys. */}
        <div className="flex items-center justify-between border-t px-3 py-1.5 text-[11px] text-muted-foreground max-md:hidden">
          <span className="inline-flex items-center gap-3">
            <span>
              <kbd className="rounded border bg-muted px-1 py-0.5">↑</kbd>{" "}
              <kbd className="rounded border bg-muted px-1 py-0.5">↓</kbd> {t("navigate")}
            </span>
            <span>
              <kbd className="rounded border bg-muted px-1 py-0.5">↵</kbd> {t("open")}
            </span>
          </span>
          <span className="inline-flex items-center gap-1">
            <Command className="size-3" /> {t("K to toggle")}
          </span>
        </div>
      </div>
    </div>
  );
}
