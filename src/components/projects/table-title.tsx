"use client";

import * as React from "react";

import { SearchHighlight } from "./search-highlight";
import { useT } from "@/lib/i18n";

/**
 * The table's display name. A heading, until "Rename table" is chosen from
 * the header menu — then, and only then, the same slot becomes a focused input
 * (Enter saves, Escape cancels, leaving the field saves). It used to be a
 * live full-width input at all times, which lit the whole row up as a form
 * field on hover and invited edits nobody meant to make.
 */
export function TableTitle({
  title,
  findQuery = "",
  editing,
  onSave,
  onDone,
}: {
  title: string;
  findQuery?: string;
  /** True while the person is renaming; the parent flips it from its menu. */
  editing: boolean;
  onSave: (title: string) => Promise<void>;
  /** The rename ended (saved or cancelled); the parent drops `editing`. */
  onDone: () => void;
}): React.ReactElement {
  const t = useT();
  const [value, setValue] = React.useState(title);
  const inputRef = React.useRef<HTMLInputElement>(null);
  // Enter both saves and unmounts the input; a blur can chase it. One exit.
  const finished = React.useRef(false);

  React.useEffect(() => {
    if (!editing) return;
    finished.current = false;
    setValue(title);
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing, title]);

  if (!editing) {
    return <h2 className="truncate text-lg font-semibold tracking-tight"><SearchHighlight text={title} query={findQuery} /></h2>;
  }

  const finish = (commit: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const next = value.trim();
    if (commit && next && next !== title) void onSave(next).catch(() => undefined);
    onDone();
  };
  return (
    <input
      ref={inputRef}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          finish(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          finish(false);
        }
      }}
      aria-label={t("Table name")}
      maxLength={200}
      className="w-full min-w-0 rounded-md bg-muted/40 px-1 text-lg font-semibold tracking-tight outline-none ring-2 ring-ring/40"
    />
  );
}
