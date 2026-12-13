"use client";

import { ChevronDown, GitCompareArrows, Minus, Plus } from "lucide-react";
import * as React from "react";
import type { RuntimeAgentVersion } from "@/components/shell/types";
import {
  agentVersionChanges,
  instructionDiff,
  type DiffLine,
} from "@/lib/agents/version-diff";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function AgentVersionChanges({
  version,
  previous,
}: {
  version: RuntimeAgentVersion;
  previous: RuntimeAgentVersion | null;
}) {
  const t = useT();
  const changes = React.useMemo(
    () => (previous ? agentVersionChanges(version, previous) : []),
    [version, previous],
  );
  const diff = React.useMemo(() => {
    const change = changes.find((item) => item.field === "instructions");
    return change ? instructionDiff(change.before, change.after) : [];
  }, [changes]);
  if (!previous)
    return (
      <div className="rounded-lg border border-dashed px-5 py-8 text-center">
        <GitCompareArrows className="mx-auto mb-3 size-5 text-muted-foreground" />
        <p className="text-sm font-medium">
          {t(
            version.versionNumber === 1
              ? "Initial version"
              : "Previous version unavailable",
          )}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {t(
            version.versionNumber === 1
              ? "This is the first saved configuration."
              : "The previous snapshot is missing, so changes cannot be compared.",
          )}
        </p>
      </div>
    );
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <GitCompareArrows className="size-4 text-muted-foreground" />
        <h3 className="font-medium">
          {t("Changes from v{n}", { n: String(previous.versionNumber) })}
        </h3>
        <span className="text-xs text-muted-foreground">
          {t("{count} fields changed", { count: String(changes.length) })}
        </span>
      </div>
      {changes.length === 0 ? (
        <p className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground">
          {t("No configuration changes from the previous version.")}
        </p>
      ) : (
        <div className="divide-y overflow-hidden rounded-lg border">
          {changes.map((change) => (
            <details
              key={`${version.id}:${change.field}`}
              open={change.field !== "instructions" || undefined}
              className="group"
            >
              <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm hover:bg-muted/30 [&::-webkit-details-marker]:hidden">
                <ChevronDown className="size-3.5 shrink-0 -rotate-90 text-muted-foreground transition-transform group-open:rotate-0" />
                <span className="font-medium">{t(change.label)}</span>
                <span className="ml-auto flex items-center gap-2 text-xs tabular-nums">
                  {change.field === "instructions" ? (
                    <ChangeCounts
                      added={
                        diff.filter((line) => line.kind === "added").length
                      }
                      removed={
                        diff.filter((line) => line.kind === "removed").length
                      }
                    />
                  ) : change.added ? (
                    <ChangeCounts
                      added={change.added.length}
                      removed={change.removed?.length ?? 0}
                    />
                  ) : (
                    <span className="text-muted-foreground">
                      {t("Updated")}
                    </span>
                  )}
                </span>
              </summary>
              {change.field === "instructions" ? (
                <InstructionChanges lines={diff} />
              ) : change.added ? (
                <div className="flex flex-wrap gap-1.5 px-4 pb-4 pl-9">
                  {change.removed?.map((item) => (
                    <span
                      key={`-${item}`}
                      className="inline-flex max-w-full items-center gap-1 rounded-md bg-rose-500/10 px-2 py-1 font-mono text-xs text-rose-800 dark:text-rose-200"
                    >
                      <Minus
                        className="size-3 shrink-0"
                        aria-label={t("Removed")}
                      />
                      <span className="break-all">{item}</span>
                    </span>
                  ))}
                  {change.added.map((item) => (
                    <span
                      key={`+${item}`}
                      className="inline-flex max-w-full items-center gap-1 rounded-md bg-emerald-500/10 px-2 py-1 font-mono text-xs text-emerald-800 dark:text-emerald-200"
                    >
                      <Plus
                        className="size-3 shrink-0"
                        aria-label={t("Added")}
                      />
                      <span className="break-all">{item}</span>
                    </span>
                  ))}
                </div>
              ) : (
                <div className="space-y-2 px-4 pb-4 pl-9 text-xs">
                  <div className="flex items-start gap-2">
                    <span className="w-12 shrink-0 pt-1 text-muted-foreground">
                      {t("Before")}
                    </span>
                    <div className="min-w-0 whitespace-pre-wrap break-words rounded-md bg-rose-500/10 px-2 py-1 text-rose-800 dark:text-rose-200">
                      {change.before || t("None")}
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="w-12 shrink-0 pt-1 text-muted-foreground">
                      {t("After")}
                    </span>
                    <div className="min-w-0 whitespace-pre-wrap break-words rounded-md bg-emerald-500/10 px-2 py-1 text-emerald-800 dark:text-emerald-200">
                      {change.after || t("None")}
                    </div>
                  </div>
                </div>
              )}
            </details>
          ))}
        </div>
      )}
    </div>
  );
}

function ChangeCounts({ added, removed }: { added: number; removed: number }) {
  const t = useT();
  return (
    <>
      {added > 0 && (
        <span
          className="text-emerald-700 dark:text-emerald-300"
          aria-label={t("{count} added", { count: String(added) })}
        >
          +{added}
        </span>
      )}
      {removed > 0 && (
        <span
          className="text-rose-700 dark:text-rose-300"
          aria-label={t("{count} removed", { count: String(removed) })}
        >
          −{removed}
        </span>
      )}
    </>
  );
}

function InstructionChanges({ lines }: { lines: DiffLine[] }) {
  const t = useT();
  const [showAll, setShowAll] = React.useState(false);
  const visible = new Set<number>();
  lines.forEach((line, index) => {
    if (line.kind !== "same")
      for (
        let n = Math.max(0, index - 2);
        n <= Math.min(lines.length - 1, index + 2);
        n++
      )
        visible.add(n);
  });
  const rows: React.ReactNode[] = [];
  let omitted = 0;
  const flush = (key: number) => {
    if (omitted)
      rows.push(
        <div
          key={`skip-${key}`}
          className="border-y border-dashed px-4 py-2 text-[11px] text-muted-foreground"
        >
          {t("{count} unchanged lines", { count: String(omitted) })}
        </div>,
      );
    omitted = 0;
  };
  lines.forEach((line, index) => {
    if (!showAll && !visible.has(index)) {
      omitted++;
      return;
    }
    flush(index);
    rows.push(
      <div
        key={index}
        className={cn(
          "flex px-3 py-0.5 font-mono text-xs leading-5",
          line.kind === "added"
            ? "bg-emerald-500/10 text-emerald-950 dark:text-emerald-100"
            : line.kind === "removed"
              ? "bg-rose-500/10 text-rose-950 dark:text-rose-100"
              : "text-muted-foreground",
        )}
      >
        <span
          className="w-6 shrink-0 select-none"
          aria-label={
            line.kind === "same"
              ? undefined
              : t(line.kind === "added" ? "Added" : "Removed")
          }
        >
          {line.kind === "added" ? "+" : line.kind === "removed" ? "−" : " "}
        </span>
        <span className="min-w-0 whitespace-pre-wrap break-words">
          {line.text.replace(/\n$/, "") || "\u00a0"}
        </span>
      </div>,
    );
  });
  flush(lines.length);
  return (
    <div className="border-t">
      <div className="max-h-[28rem] overflow-auto py-2">{rows}</div>
      {visible.size < lines.length && (
        <button
          type="button"
          className="w-full border-t py-2 text-xs text-muted-foreground hover:bg-muted/30 hover:text-foreground"
          onClick={() => setShowAll(!showAll)}
        >
          {t(showAll ? "Hide unchanged lines" : "Show unchanged lines")}
        </button>
      )}
    </div>
  );
}
