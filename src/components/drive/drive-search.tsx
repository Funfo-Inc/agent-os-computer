"use client";

import { Search } from "lucide-react";
import * as React from "react";

import { updateShellUrl, urlWithParams } from "@/components/shell/navigation";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n";

/**
 * Drive file search in the shell header. The query round-trips through the
 * URL's `?q=` param — DriveBrowser reads it to filter the current listing —
 * so a search survives reloads, deep links, and back/forward. The input keeps
 * local state and writes the URL on a short debounce so the shell doesn't
 * re-render on every keystroke.
 */
export function DriveSearch({
  searchParams,
}: {
  searchParams?: URLSearchParams;
}): React.ReactElement {
  const t = useT();
  const routeQuery = searchParams?.get("q") ?? "";
  const [input, setInput] = React.useState(routeQuery);
  // Last value this input wrote to the URL. Distinguishes our own debounced
  // writes (input already shows them) from external changes — back/forward,
  // or folder navigation clearing the query — that must overwrite the input.
  const writtenRef = React.useRef(routeQuery);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    if (routeQuery === writtenRef.current) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    writtenRef.current = routeQuery;
    setInput(routeQuery);
  }, [routeQuery]);

  // Drop a pending write on unmount so switching modules mid-typing doesn't
  // stamp `?q=` onto the next page's URL.
  React.useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const write = (value: string) => {
    writtenRef.current = value;
    const params = new URLSearchParams(window.location.search);
    if (value) params.set("q", value);
    else params.delete("q");
    updateShellUrl(urlWithParams(window.location.pathname, params), "replace");
  };

  return (
    <div className="relative w-full max-w-xs">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={input}
        onChange={(e) => {
          const value = e.target.value;
          setInput(value);
          if (timerRef.current) clearTimeout(timerRef.current);
          timerRef.current = setTimeout(() => write(value), 200);
        }}
        placeholder={t("Search files…")}
        className="h-8 pl-8"
      />
    </div>
  );
}
