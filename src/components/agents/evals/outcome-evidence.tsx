"use client";
import type { EvalOutcome } from "@/lib/evals/types";
import { useLocale } from "@/lib/i18n";
import { duration } from "./model-comparison";
const display = (value: unknown) =>
  typeof value === "string" ? value : JSON.stringify(value, null, 2);
export function OutcomeEvidence({ outcome }: { outcome: EvalOutcome }) {
  const { t } = useLocale();
  if (!outcome.evidence) return null;
  return (
    <div className="mt-4 space-y-3 border-t pt-3">
      <p className="text-xs text-muted-foreground">
        {t("Time")}: {duration(outcome.duration_ms)} · {t("Tokens")}:{" "}
        {outcome.input_tokens == null || outcome.output_tokens == null
          ? "—"
          : (outcome.input_tokens + outcome.output_tokens).toLocaleString()}
      </p>
      {!!outcome.criteria?.length && (
        <ul className="space-y-2">
          {outcome.criteria.map((c) => (
            <li
              key={c.id}
              className="rounded-lg bg-background p-3 text-xs leading-5"
            >
              <span className="font-medium">
                {t(
                  c.verdict === "pass"
                    ? "Passed"
                    : c.verdict === "unknown"
                      ? "Needs review"
                      : "Failed",
                )}{" "}
                · {t(c.kind === "must_not" ? "Must not do" : "Must do")}: {c.criterion}
              </span>
              <p className="mt-1 text-muted-foreground">{c.critique}</p>
            </li>
          ))}
        </ul>
      )}
      <details className="rounded-lg border bg-background p-3">
        <summary className="cursor-pointer text-xs font-medium">
          {t("Tool results and output files")} (
          {outcome.evidence.toolCalls.length +
            (outcome.evidence.artifacts?.length ?? 0)}
          )
        </summary>
        <div className="mt-3 space-y-3">
          {outcome.evidence.toolCalls.map((call, i) => (
            <details key={i} className="rounded border p-3">
              <summary className="cursor-pointer break-all text-xs">
                <span className="font-mono">{call.tool}</span> ·{" "}
                {t(
                  call.status === "ok"
                    ? "Completed"
                    : call.status === "pending"
                      ? "Needs review"
                      : "Failed",
                )}
              </summary>
              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all text-[11px] leading-5">
                {display(call.args)}
                {"\n\n"}
                {display(call.result ?? call.detail ?? "—")}
              </pre>
            </details>
          ))}
          {outcome.evidence.artifacts?.map((file) => (
            <details key={file.path} className="rounded border p-3">
              <summary className="cursor-pointer break-all text-xs">
                {file.path} · {file.bytes.toLocaleString()} B
              </summary>
              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all text-[11px] leading-5">
                {file.text ?? t("Contents not inspected")}
              </pre>
              {file.note && (
                <p className="mt-2 text-xs text-muted-foreground">
                  {t(
                    "Evidence may be incomplete. Review the saved file when needed.",
                  )}
                </p>
              )}
            </details>
          ))}
        </div>
      </details>
    </div>
  );
}
