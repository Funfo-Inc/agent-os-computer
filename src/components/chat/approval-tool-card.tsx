"use client";

import { Badge } from "@/components/ui/badge";
import { ChevronRight } from "lucide-react";
import * as React from "react";
import { isPlainObject, prettyJson } from "@/components/chat/stream-parsers";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Legacy providers can still mount this context; it never resumes a run. */
export const ApprovalStreamContext = React.createContext<
  ((stream: ReadableStream<Uint8Array>) => Promise<void>) | null
>(null);

export function approvalToolDisplayName(name: string, t?: (key: string) => string): string {
  const stripped = name
    .replace(/^mastra_/, "")
    .replace(/^mastra_workspace_/, "")
    .replace(/^workspace_/, "")
    .trim();
  if (!stripped) return t ? t("Tool call") : "Tool call";
  return stripped
    .split("_")
    .filter(Boolean)
    .map((part) =>
      TOOL_DISPLAY_ACRONYMS.has(part.toLowerCase())
        ? part.toUpperCase()
        : part.replace(/^\w/, (char) => char.toUpperCase()),
    )
    .join(" ");
}

const TOOL_DISPLAY_ACRONYMS = new Set(["api", "csv", "html", "json", "ocr", "pdf", "r2", "sql", "url"]);

export function CopilotApprovalToolCard({ parameters }: {
  parameters: unknown;
  status: "inProgress" | "executing" | "complete";
  result?: string;
}) {
  const t = useT();
  const params = isPlainObject(parameters) ? parameters : {};
  return (
    <details className="rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer text-muted-foreground">{t("Earlier confirmation request")}</summary>
      <p className="my-2">{t("Approval pauses have been retired. Reply in this conversation to continue.")}</p>
      <ApprovalArgsView value={params.args} />
    </details>
  );
}

const PRIMARY_ARG_KEYS = [
  "command",
  "code",
  "script",
  "sql",
  "query",
  "prompt",
  "content",
  "text",
  "filePath",
  "file_path",
  "path",
] as const;

function pickPrimaryArgKey(entries: [string, unknown][]): string | null {
  const byName = new Map(entries.map(([key, val]) => [key, val]));
  for (const candidate of PRIMARY_ARG_KEYS) {
    if (typeof byName.get(candidate) === "string") return candidate;
  }
  return null;
}

function isUninterestingValue(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (value === false) return true;
  if (typeof value === "string" && value.trim().length === 0) return true;
  return false;
}

export function ApprovalArgsView({ value }: { value: unknown }) {
  const t = useT();
  const [showAll, setShowAll] = React.useState(false);

  if (!isPlainObject(value)) {
    return (
      <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-md border bg-background p-2 font-mono text-[11px]">
        {prettyJson(value)}
      </pre>
    );
  }

  const entries = Object.entries(value);
  if (entries.length === 0) {
    return (
      <p className="text-[11px] text-muted-foreground italic">
        {t("No arguments")}
      </p>
    );
  }

  const primaryKey = pickPrimaryArgKey(entries);
  const primaryEntry = primaryKey
    ? (entries.find(([key]) => key === primaryKey) ?? null)
    : null;
  const secondary = entries.filter(([key]) => key !== primaryKey);
  const visibleSecondary = showAll
    ? secondary
    : secondary.filter(([, val]) => !isUninterestingValue(val));
  const hiddenCount = secondary.length - visibleSecondary.length;

  return (
    <div className="space-y-2">
      {primaryEntry ? (
        <ApprovalPrimaryArg
          name={primaryEntry[0]}
          value={String(primaryEntry[1])}
        />
      ) : null}
      {visibleSecondary.length > 0 ? (
        <dl className="space-y-1.5">
          {visibleSecondary.map(([key, val]) => (
            <ApprovalArgRow key={key} name={key} value={val} />
          ))}
        </dl>
      ) : null}
      {hiddenCount > 0 && !showAll ? (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          {t("Show {count} more parameters", { count: hiddenCount })}
        </button>
      ) : null}
      {showAll && hiddenCount > 0 ? (
        <button
          type="button"
          onClick={() => setShowAll(false)}
          className="text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          {t("Hide defaults")}
        </button>
      ) : null}
    </div>
  );
}

const PRIMARY_PREVIEW_LINES = 6;

function ApprovalPrimaryArg({ name, value }: { name: string; value: string }) {
  const t = useT();
  const lines = value.split(/\r?\n/);
  const isTruncated = lines.length > PRIMARY_PREVIEW_LINES;
  const [expanded, setExpanded] = React.useState(false);
  const preview = expanded ? value : lines.slice(0, PRIMARY_PREVIEW_LINES).join("\n");
  return (
    <div className="space-y-1">
      <div className="font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
        {name}
      </div>
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md border bg-background p-2 font-mono text-[11px] leading-relaxed text-foreground/90">
        {preview}
      </pre>
      {isTruncated ? (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          {expanded
            ? t("Show less")
            : t("Show {count} more lines", {
                count: lines.length - PRIMARY_PREVIEW_LINES,
              })}
        </button>
      ) : null}
    </div>
  );
}

const RESULT_PREVIEW_LINES = 3;

function ApprovalResultView({ result }: { result: string }) {
  const t = useT();
  const lines = result.split(/\r?\n/);
  const isTruncated = lines.length > RESULT_PREVIEW_LINES;
  const [expanded, setExpanded] = React.useState(false);
  const preview = expanded ? result : lines.slice(0, RESULT_PREVIEW_LINES).join("\n");
  return (
    <div className="space-y-1">
      <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        {t("Result")}
      </p>
      <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded-md border bg-background p-2 font-mono text-[11px] leading-relaxed text-foreground/90">
        {preview}
      </pre>
      {isTruncated ? (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          {expanded
            ? t("Show less")
            : t("Show {count} more lines", {
                count: lines.length - RESULT_PREVIEW_LINES,
              })}
        </button>
      ) : null}
    </div>
  );
}

function ApprovalArgRow({ name, value }: { name: string; value: unknown }) {
  const labelClass =
    "shrink-0 font-mono text-[11px] font-medium text-muted-foreground";

  if (typeof value === "boolean") {
    return (
      <div className="flex items-center gap-2">
        <dt className={labelClass}>{name}</dt>
        <dd>
          <Badge
            variant="secondary"
            className={cn(
              "h-5 px-1.5 text-[10px]",
              value
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-muted-foreground/30 bg-muted text-muted-foreground",
            )}
          >
            {value ? "true" : "false"}
          </Badge>
        </dd>
      </div>
    );
  }

  if (value === null || value === undefined) {
    return (
      <div className="flex items-center gap-2">
        <dt className={labelClass}>{name}</dt>
        <dd className="font-mono text-[11px] text-muted-foreground italic">
          {value === null ? "null" : "undefined"}
        </dd>
      </div>
    );
  }

  if (typeof value === "number") {
    return (
      <div className="flex items-center gap-2">
        <dt className={labelClass}>{name}</dt>
        <dd className="font-mono text-[11px] text-foreground">{String(value)}</dd>
      </div>
    );
  }

  if (typeof value === "string") {
    const isMultiline = /\n/.test(value) || value.length > 80;
    if (isMultiline) {
      return (
        <div className="space-y-1">
          <dt className={labelClass}>{name}</dt>
          <dd>
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md border bg-background p-2 font-mono text-[11px] leading-relaxed text-foreground/90">
              {value}
            </pre>
          </dd>
        </div>
      );
    }
    return (
      <div className="flex items-baseline gap-2">
        <dt className={labelClass}>{name}</dt>
        <dd className="break-all font-mono text-[11px] text-foreground/90">
          {value}
        </dd>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <dt className={labelClass}>{name}</dt>
      <dd>
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md border bg-background p-2 font-mono text-[11px]">
          {prettyJson(value)}
        </pre>
      </dd>
    </div>
  );
}
