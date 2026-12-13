"use client";
import * as React from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { useT } from "@/lib/i18n";
import { createTextFinder, type FindState } from "@/lib/projects/search-dom";
import { searchTextMatches } from "@/lib/projects/search-text";
import { updateShellUrl } from "@/components/shell/navigation";

function subscribe(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
}
export function useProjectFind() {
  const search = React.useSyncExternalStore(
    subscribe,
    () => window.location.search,
    () => "",
  );
  const params = new URLSearchParams(search);
  return {
    query: (params.get("find") ?? "").slice(0, 500),
    rowId: params.get("row"),
  };
}
export function clearProjectFind() {
  const url = new URL(window.location.href);
  url.searchParams.delete("find");
  url.searchParams.delete("row");
  updateShellUrl(`${url.pathname}${url.search}${url.hash}`, "replace");
}
export function ProjectFindBar({
  query,
  total,
  active,
  onStep,
  pending = false,
  toolbarOffset = false,
}: FindState & {
  query: string;
  onStep: (delta: number) => void;
  pending?: boolean;
  toolbarOffset?: boolean;
}) {
  const t = useT();
  if (!query) return null;
  return (
    <div
      data-search-ignore
      style={{ top: toolbarOffset ? 72 : 0 }}
      className="sticky z-20 flex items-center justify-end gap-2 border-b bg-background px-4 py-2 text-xs print:hidden"
    >
      <Search className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="max-w-60 truncate font-medium" title={query}>
        {query}
      </span>
      <span className="min-w-16 text-muted-foreground" role="status">
        {pending
          ? t("Searching…")
          : total
            ? `${active} / ${total}`
            : t("No text matches")}
      </span>
      <button
        type="button"
        className="rounded p-1.5 hover:bg-muted disabled:opacity-30"
        aria-label={t("Previous match")}
        disabled={!total}
        onClick={() => onStep(-1)}
      >
        <ChevronUp className="size-3.5" />
      </button>
      <button
        type="button"
        className="rounded p-1.5 hover:bg-muted disabled:opacity-30"
        aria-label={t("Next match")}
        disabled={!total}
        onClick={() => onStep(1)}
      >
        <ChevronDown className="size-3.5" />
      </button>
      <button
        type="button"
        className="rounded p-1.5 hover:bg-muted"
        aria-label={t("Clear search highlights")}
        onClick={clearProjectFind}
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
export function ProjectFindContent({
  children,
  toolbarOffset = false,
}: {
  children: React.ReactNode;
  toolbarOffset?: boolean;
}) {
  const { query } = useProjectFind();
  const root = React.useRef<HTMLDivElement>(null);
  const finder = React.useRef<ReturnType<typeof createTextFinder> | null>(null);
  const [state, setState] = React.useState<FindState>({ total: 0, active: 0 });
  React.useEffect(() => {
    setState({ total: 0, active: 0 });
    if (!query || !root.current) return;
    const controller = createTextFinder(
      root.current,
      query,
      searchTextMatches,
      setState,
    );
    finder.current = controller;
    const reveal = () => controller.step(0);
    window.addEventListener("agent-os:reveal-search", reveal);
    return () => {
      window.removeEventListener("agent-os:reveal-search", reveal);
      controller.dispose();
      finder.current = null;
    };
  }, [query]);
  return (
    <div style={query && toolbarOffset ? { paddingTop: 72 } : undefined}>
      <ProjectFindBar
        toolbarOffset={toolbarOffset}
        query={query}
        {...state}
        onStep={(delta) => finder.current?.step(delta)}
      />
      <div ref={root} className={query && toolbarOffset ? "[&>[data-page-content]]:pt-4 [&>.paper-workspace]:pt-4" : undefined}>{children}</div>
    </div>
  );
}

export function useAppTextFinder(
  frame: React.RefObject<HTMLIFrameElement | null>,
  query: string,
  loaded: boolean,
) {
  const id = React.useId();
  const [state, setState] = React.useState<FindState>({ total: 0, active: 0 });
  const [pending, setPending] = React.useState(false);
  const send = React.useCallback(
    (delta = 0) => {
      frame.current?.contentWindow?.postMessage(
        { type: "funfo:find", id, query, delta },
        "*",
      );
    },
    [frame, id, query],
  );
  React.useEffect(() => {
    setState({ total: 0, active: 0 });
    setPending(Boolean(query));
    if (!loaded) return;
    const receive = (event: MessageEvent) => {
      const value = event.data;
      if (
        event.source !== frame.current?.contentWindow ||
        value?.type !== "funfo:find-result" ||
        value.id !== id
      )
        return;
      if (
        !Number.isInteger(value.total) ||
        !Number.isInteger(value.active) ||
        value.total < 0 ||
        value.active < 0 ||
        value.active > value.total
      )
        return;
      setState({ total: value.total, active: value.active });
      setPending(false);
    };
    const reveal = () => send();
    window.addEventListener("agent-os:reveal-search", reveal);
    window.addEventListener("message", receive);
    send();
    const timeout = window.setTimeout(() => setPending(false), 5000);
    return () => {
      window.removeEventListener("agent-os:reveal-search", reveal);
      window.removeEventListener("message", receive);
      window.clearTimeout(timeout);
    };
  }, [frame, query, loaded, send, id]);
  return { ...state, pending, onStep: send };
}
