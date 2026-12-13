"use client";

import * as React from "react";

/**
 * The properties strip's values — the frontmatter a Page carries above its
 * body (`source`, `date`, `author`, whatever the agent wrote).
 *
 * A value that addresses something on the web is rendered as a link. Agents
 * routinely record where a page came from in `source`, and as plain text that
 * was a URL the reader had to select and paste by hand. Everything else stays
 * text: this linkifies what is unambiguously a link, never a bare word that
 * happens to look like a host.
 */

/** `value` as an http(s)/mailto URL, or `null` when it isn't one. */
export function propertyUrl(value: string): string | null {
  const trimmed = value.trim();
  // A URL is the whole value or it is prose that mentions one — and prose
  // belongs in the body, not in a frontmatter field rendered as a link.
  if (!trimmed || /\s/.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:"
      ? trimmed
      : null;
  } catch {
    return null;
  }
}

export function PropertyValue({ value, wrap = false }: { value: string; wrap?: boolean }): React.ReactElement {
  const url = propertyUrl(value);
  const layout = wrap ? "min-w-0 whitespace-normal break-words" : "truncate";
  if (!url) return <span className={layout}>{value}</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`${layout} text-primary underline underline-offset-2 hover:opacity-80`}
    >
      {value}
    </a>
  );
}
