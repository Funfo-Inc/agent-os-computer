"use client";

import * as React from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { MarkdownFigurePre } from "@/components/markdown-figures/markdown-figure";
import { MarkdownTableCell } from "@/components/markdown-figures/markdown-table-cell";

import { useT } from "@/lib/i18n";

/**
 * Render Markdown via `react-markdown` + GFM (tables, task lists, autolinks,
 * strikethrough). We pass the raw text in; URL fetching is handled by the
 * dispatcher which fed text from the JSON-preview endpoint (cheap path,
 * capped at 256 KiB on the server).
 *
 * No `prose` plugin: we style each element directly so the preview's
 * typography stays consistent with the chat surface (and we don't add
 * another dependency just for typography defaults). If we ever bring
 * `@tailwindcss/typography` into the repo, swap this block for
 * `<div className="prose prose-sm ...">`.
 *
 * If the markdown is `truncated`, we surface a small banner so the reader
 * knows the bottom of the document is missing rather than the author
 * stopping mid-thought.
 */
export const markdownComponents: Components = {
  h1: (props) => (
    <h1
      {...props}
      className="mt-6 mb-3 text-2xl font-semibold tracking-tight first:mt-0"
    />
  ),
  h2: (props) => (
    <h2
      {...props}
      className="mt-6 mb-2 text-xl font-semibold tracking-tight first:mt-0"
    />
  ),
  h3: (props) => (
    <h3 {...props} className="mt-5 mb-2 text-lg font-semibold first:mt-0" />
  ),
  h4: (props) => (
    <h4 {...props} className="mt-4 mb-2 text-base font-semibold first:mt-0" />
  ),
  p: (props) => <p {...props} className="my-3 leading-relaxed" />,
  a: (props) => (
    <a
      {...props}
      target="_blank"
      rel="noopener noreferrer"
      className="text-primary underline underline-offset-2 hover:opacity-80"
    />
  ),
  ul: (props) => (
    <ul {...props} className="my-3 list-disc space-y-1 pl-6" />
  ),
  ol: (props) => (
    <ol {...props} className="my-3 list-decimal space-y-1 pl-6" />
  ),
  li: (props) => <li {...props} className="leading-relaxed" />,
  blockquote: (props) => (
    <blockquote
      {...props}
      className="my-4 border-l-2 border-muted-foreground/40 pl-4 text-muted-foreground"
    />
  ),
  code: ({ className, children, ...rest }) => {
    const inline = !className?.startsWith("language-");
    if (inline) {
      return (
        <code
          {...rest}
          className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]"
        >
          {children}
        </code>
      );
    }
    return (
      <code {...rest} className={className}>
        {children}
      </code>
    );
  },
  pre: (props) => (
    <MarkdownFigurePre
      {...props}
      className="my-4 overflow-x-auto rounded-md bg-muted/60 p-3 font-mono text-[12px] leading-relaxed"
    />
  ),
  table: (props) => (
    <div className="agent-os-markdown-table">
      <div className="overflow-x-auto">
        <table {...props} className="w-full border-collapse text-[12px]" />
      </div>
    </div>
  ),
  thead: (props) => <thead {...props} className="bg-muted/60" />,
  th: (props) => (
    <th {...props} className="border-b px-2 py-1.5 text-left font-medium" />
  ),
  td: MarkdownTableCell,
  hr: (props) => <hr {...props} className="my-6 border-border" />,
  img: ({ alt, ...rest }) => (
    // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
    <img {...rest} alt={alt ?? ""} className="my-3 max-w-full rounded-md" />
  ),
};

export function MarkdownRenderer({
  text,
  truncated,
  components,
}: {
  text: string;
  truncated?: boolean;
  /** Per-surface overrides layered over {@link markdownComponents}. A Project
   * Page passes an `img` that resolves bundle-relative srcs against its asset
   * route; the generic file preview has no bundle and passes nothing. Memoize
   * it at the call site — a fresh object each render remounts the tree. */
  components?: Components;
}) {
  const t = useT();
  const resolved = React.useMemo(
    () => (components ? { ...markdownComponents, ...components } : markdownComponents),
    [components],
  );
  return (
    <div className="h-full min-h-0 w-full overflow-auto">
      <div className="mx-auto max-w-3xl px-6 py-6 text-sm leading-relaxed">
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={resolved}>
          {text}
        </ReactMarkdown>
        {truncated ? (
          <p className="mt-6 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">
            {t("Preview truncated at 256 KiB — download the file to read the rest.")}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export default MarkdownRenderer;
