"use client";

import * as React from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

import { MentionChipSpan } from "@/components/discussion/mention-chip";
import { projectSearchHitUrl, projectUrl } from "@/components/projects/project-paths";
import { updateShellUrl } from "@/components/shell/navigation";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { parseMentionHref } from "@/lib/projects/mentions";
import { cn } from "@/lib/utils";

// Task activity rendering: the compact Markdown renderer used for agent
// messages, status-only-line detection, and runtime-status translation.
//
// The card this file was extracted for is gone — a ticket's comments render
// through the shared discussion components now (`@/components/discussion/*`) —
// but the ticket channel still leans on everything below: it collapses a
// status-only line into a slim row and translates the English text the runtime
// persisted.

// A body is "status-only" when every non-empty line matches one of the
// known runtime-generated status sentences. Real agent replies are joined
// to those status headers with a blank line (`\n\n`), so the presence of
// any paragraph break already disqualifies the body from the slim row.
export function isTaskStatusOnlyBody(body: string): boolean {
  const trimmed = body.trim();
  if (!trimmed) return false;
  if (trimmed.includes("\n\n")) return false;
  const lines = trimmed.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return false;
  return lines.every(isTaskStatusOnlyLine);
}

export function isTaskStatusOnlyLine(line: string): boolean {
  if (TASK_ACTIVITY_TEXT_KEYS.has(line)) return true;
  return TASK_ACTIVITY_STATUS_PATTERNS.some((pattern) => pattern.test(line));
}

const TASK_ACTIVITY_STATUS_PATTERNS: RegExp[] = [
  /^Drive watch fired with \d+ new files?\.$/,
  /^Drive watch run finished successfully \(\d+ files?\)\.$/,
  /^Agent run failed: .+\. Next run scheduled for .+\.$/,
  /^Agent run failed: .+\. Retrying at .+ \(attempt \d+ of \d+\)\.$/,
  /^Agent run failed: .+$/,
  /^Drive watch run failed: .+$/,
  /^Next run scheduled for .+\.$/,
];

// Compact Markdown styling for the task feed. Mirrors the workspace-preview
// renderer's element mapping but uses tighter spacing so a one-line status
// reply doesn't render with the same vertical padding as a full document.
const TASK_FEED_MARKDOWN_COMPONENTS: Components = {
  h1: (props) => (
    <h1 {...props} className="mt-3 mb-1.5 text-base font-semibold first:mt-0" />
  ),
  h2: (props) => (
    <h2 {...props} className="mt-3 mb-1.5 text-sm font-semibold first:mt-0" />
  ),
  h3: (props) => (
    <h3 {...props} className="mt-2 mb-1 text-sm font-semibold first:mt-0" />
  ),
  h4: (props) => (
    <h4 {...props} className="mt-2 mb-1 text-sm font-medium first:mt-0" />
  ),
  p: (props) => (
    <p
      {...props}
      className="my-1.5 text-sm leading-6 first:mt-0 last:mb-0"
    />
  ),
  a: (props) => <FeedAnchor {...props} />,
  ul: (props) => (
    <ul {...props} className="my-1.5 list-disc space-y-0.5 pl-5 text-sm leading-6" />
  ),
  ol: (props) => (
    <ol {...props} className="my-1.5 list-decimal space-y-0.5 pl-5 text-sm leading-6" />
  ),
  li: (props) => <li {...props} className="leading-6" />,
  blockquote: (props) => (
    <blockquote
      {...props}
      className="my-2 border-l-2 border-muted-foreground/40 pl-3 text-sm text-muted-foreground"
    />
  ),
  code: ({ className, children, ...rest }) => {
    const inline = !className?.startsWith("language-");
    if (inline) {
      return <FeedInlineCode {...rest}>{children}</FeedInlineCode>;
    }
    return (
      <code {...rest} className={className}>
        {children}
      </code>
    );
  },
  pre: (props) => (
    <pre
      {...props}
      className="my-2 overflow-x-auto rounded-md bg-muted/60 p-2 font-mono text-[11px] leading-relaxed"
    />
  ),
  table: (props) => (
    <div className="my-2 overflow-x-auto">
      <table {...props} className="w-full border-collapse text-[12px]" />
    </div>
  ),
  thead: (props) => <thead {...props} className="bg-muted/60" />,
  th: (props) => (
    <th {...props} className="border-b px-2 py-1 text-left font-medium" />
  ),
  td: (props) => <td {...props} className="border-b px-2 py-1" />,
  hr: (props) => <hr {...props} className="my-3 border-border" />,
  img: ({ alt, ...rest }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img {...rest} alt={alt ?? ""} className="my-2 max-w-full rounded-md" />
  ),
};

/**
 * In-app URL for a Project bundle path an agent mentioned
 * (`projects/<id>/…`), or null when it isn't one or doesn't map to a
 * viewable surface. Same rules as the workspace tree's link-out: the bare
 * bundle opens the project, and only files under `pages/` are pages.
 */
function projectPathUrl(target: string, workspaceSlug: string): string | null {
  const parts = target.split("/").filter(Boolean);
  if (parts[0] !== "projects" || !parts[1]) return null;
  const rest = parts.slice(2);
  if (rest.length === 0) return projectUrl(workspaceSlug, parts[1], "overview");
  if (rest[0] !== "pages" || rest.length < 2) return null;
  return projectSearchHitUrl(workspaceSlug, parts[1], rest.join("/"));
}

/** Modified clicks keep the real href (new tab); a plain click stays SPA. */
function navigateInApp(event: React.MouseEvent, href: string) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
    return;
  }
  event.preventDefault();
  updateShellUrl(href);
}

/**
 * Feed anchor: a link whose target is a Project bundle path navigates
 * in-app; everything else opens in a new tab as before.
 */
function FeedAnchor({ href, children, ...rest }: React.ComponentProps<"a">) {
  const workspaceSlug = useWorkspaceSlug();
  // A mention token the message body rewrote as a fragment link
  // (`mentionsToMarkdownLinks`) is a chip, not a link — the same chip a
  // plain-text message renders.
  const mention = parseMentionHref(href);
  if (mention) return <MentionChipSpan isMe={mention.isMe}>{children}</MentionChipSpan>;
  const inApp = href ? projectPathUrl(href, workspaceSlug) : null;
  const linkClass = "text-primary underline underline-offset-2 hover:opacity-80";
  const linked = <InsideAnchor>{children}</InsideAnchor>;
  if (!inApp) {
    return (
      <a {...rest} href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
        {linked}
      </a>
    );
  }
  return (
    <a
      {...rest}
      href={inApp}
      onClick={(event) => navigateInApp(event, inApp)}
      className={linkClass}
    >
      {linked}
    </a>
  );
}

/**
 * Marks the subtree a link already wraps. A markdown link whose text is a
 * bundle-path citation (`` [`projects/…/pages/x.md`](…) ``) would otherwise
 * have `FeedInlineCode` render a second anchor inside the first — invalid
 * HTML that React logs and the browser un-nests, taking the outer link's
 * click handler with it.
 */
const InsideAnchorContext = React.createContext(false);

function InsideAnchor({ children }: { children: React.ReactNode }): React.ReactElement {
  return <InsideAnchorContext.Provider value>{children}</InsideAnchorContext.Provider>;
}

/**
 * Inline code that is a bundle path becomes a link to the page it names —
 * agents cite their output as `` `projects/<id>/pages/…` ``, and a citation
 * you can't click is a scavenger hunt.
 */
function FeedInlineCode({ children, ...rest }: React.ComponentPropsWithoutRef<"code">) {
  const workspaceSlug = useWorkspaceSlug();
  const text =
    typeof children === "string"
      ? children
      : Array.isArray(children) && children.every((child) => typeof child === "string")
        ? children.join("")
        : null;
  const inApp = text ? projectPathUrl(text.trim(), workspaceSlug) : null;
  const insideAnchor = React.useContext(InsideAnchorContext);
  const codeClass = "rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]";
  // Inside a link the citation is already clickable — the enclosing anchor
  // wins, and nesting a second one is invalid HTML.
  if (!inApp || insideAnchor) {
    return (
      <code {...rest} className={codeClass}>
        {children}
      </code>
    );
  }
  return (
    <a
      href={inApp}
      onClick={(event) => navigateInApp(event, inApp)}
      className={cn(
        codeClass,
        "underline decoration-muted-foreground/40 underline-offset-2 hover:decoration-foreground",
      )}
    >
      {children}
    </a>
  );
}

const MARKDOWN_PLUGINS = [remarkGfm];
const MARKDOWN_PLUGINS_WITH_BREAKS = [remarkGfm, remarkBreaks];

// `breaks` renders every newline as a line break instead of CommonMark's soft
// break (which collapses to a space). Turn it on for text a person typed into a
// chat composer, where Shift+Enter is a deliberate new line.
export function TaskFeedMarkdown({
  text,
  breaks = false,
}: {
  text: string;
  breaks?: boolean;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={breaks ? MARKDOWN_PLUGINS_WITH_BREAKS : MARKDOWN_PLUGINS}
      components={TASK_FEED_MARKDOWN_COMPONENTS}
    >
      {text}
    </ReactMarkdown>
  );
}

export type Translator = ReturnType<typeof useT>;

export function translateTaskActivityBody(body: string, t: Translator): string {
  return body
    .split("\n")
    .map((line) => translateTaskActivityLine(line, t))
    .join("\n");
}

export function translateTaskActivityLine(line: string, t: Translator): string {
  const exact = TASK_ACTIVITY_TEXT_KEYS.get(line.trim());
  if (exact) return t(exact);

  const driveFired = /^Drive watch fired with (\d+) new files?\.$/.exec(line.trim());
  if (driveFired) {
    const count = Number.parseInt(driveFired[1] ?? "0", 10);
    return t("Drive watch fired with {count} new {fileLabel}.", {
      count,
      fileLabel: count === 1 ? t("file") : t("files"),
    });
  }

  const driveSuccess = /^Drive watch run finished successfully \((\d+) files?\)\.$/.exec(
    line.trim(),
  );
  if (driveSuccess) {
    const count = Number.parseInt(driveSuccess[1] ?? "0", 10);
    return t("Drive watch run finished successfully ({count} {fileLabel}).", {
      count,
      fileLabel: count === 1 ? t("file") : t("files"),
    });
  }

  const failedWithNext =
    /^Agent run failed: (.+)\. Next run scheduled for (.+)\.$/.exec(line.trim());
  if (failedWithNext) {
    return t("Agent run failed: {message}. Next run scheduled for {time}.", {
      message: failedWithNext[1],
      time: formatActivityTime(failedWithNext[2]),
    });
  }

  const failedWithRetry =
    /^Agent run failed: (.+)\. Retrying at (.+) \(attempt (\d+) of (\d+)\)\.$/.exec(line.trim());
  if (failedWithRetry) {
    return t("Agent run failed: {message}. Retrying at {time} (attempt {attempt} of {max}).", {
      message: failedWithRetry[1],
      time: formatActivityTime(failedWithRetry[2]),
      attempt: failedWithRetry[3],
      max: failedWithRetry[4],
    });
  }

  const failed = /^Agent run failed: (.+)$/.exec(line.trim());
  if (failed) {
    return t("Agent run failed: {message}", { message: failed[1] });
  }

  const driveFailed = /^Drive watch run failed: (.+)$/.exec(line.trim());
  if (driveFailed) {
    return t("Drive watch run failed: {message}", { message: driveFailed[1] });
  }

  const nextRun = /^Next run scheduled for (.+)\.$/.exec(line.trim());
  if (nextRun) {
    return t("Next run scheduled for {time}.", { time: formatActivityTime(nextRun[1]) });
  }

  return line;
}

/**
 * The reconcile persists schedule times as raw ISO strings
 * ("2026-08-12T14:00:00.000Z"); render them in the viewer's timezone the way
 * the discussion timestamps already do. Anything unparsable passes through.
 */
function formatActivityTime(value: string): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return value;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(parsed));
}

const TASK_ACTIVITY_TEXT_KEYS = new Map<string, string>([
  ["Manual agent run queued.", "Manual agent run queued."],
  [
    "Agent run queued from the scheduled start date.",
    "Agent run queued from the scheduled start date.",
  ],
  ["Agent run finished successfully.", "Agent run finished successfully."],
  ["Agent run was cancelled.", "Agent run was cancelled."],
]);

