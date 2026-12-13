/**
 * CSV serialization for the per-agent run export. Pure — no I/O, no Supabase —
 * so the column contract and the escaping rules are testable on their own.
 *
 * Two things this file is careful about, both because the output is opened in
 * Excel/Sheets rather than by a parser we control:
 *
 *  - **UTF-8 BOM.** Excel reads a BOM-less CSV as the system code page, which
 *    mangles every Japanese and Chinese prompt in the export.
 *  - **Formula injection.** A cell starting `=`, `+`, `-`, `@` (or a control
 *    character Excel strips before dispatching) is evaluated on open, and
 *    these cells carry agent input verbatim. Such values are prefixed with a
 *    single quote — the spreadsheet convention for "this is text".
 */

export type AgentRunExportRow = {
  startedAt: string | null;
  endedAt: string | null;
  durationMs: number | null;
  agent: string;
  status: string;
  user: string;
  sessionId: string | null;
  traceId: string;
  runName: string;
  inputPreview: string;
  outputPreview: string;
  errorPreview: string;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCost: number | null;
  costUnit: string | null;
};

const COLUMNS: { header: string; value: (row: AgentRunExportRow) => unknown }[] = [
  { header: "started_at", value: (r) => r.startedAt },
  { header: "ended_at", value: (r) => r.endedAt },
  { header: "duration_ms", value: (r) => r.durationMs },
  { header: "agent", value: (r) => r.agent },
  { header: "status", value: (r) => r.status },
  { header: "user", value: (r) => r.user },
  { header: "session_id", value: (r) => r.sessionId },
  { header: "trace_id", value: (r) => r.traceId },
  { header: "run_name", value: (r) => r.runName },
  { header: "input_preview", value: (r) => r.inputPreview },
  { header: "output_preview", value: (r) => r.outputPreview },
  { header: "error", value: (r) => r.errorPreview },
  { header: "input_tokens", value: (r) => r.inputTokens },
  { header: "output_tokens", value: (r) => r.outputTokens },
  { header: "estimated_cost", value: (r) => r.estimatedCost },
  { header: "cost_unit", value: (r) => r.costUnit },
];

export const CSV_BOM = "﻿";

export function agentRunsToCsv(rows: readonly AgentRunExportRow[]): string {
  const lines = [COLUMNS.map((c) => c.header).join(",")];
  for (const row of rows) {
    lines.push(COLUMNS.map((c) => csvCell(c.value(row))).join(","));
  }
  // Trailing newline: POSIX tools and Excel both prefer a terminated last line.
  return `${CSV_BOM}${lines.join("\r\n")}\r\n`;
}

/** Leading characters a spreadsheet may treat as the start of a formula. */
const FORMULA_LEAD = /^[=+\-@\t\r]/;

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  // Numbers skip the formula guard: a negative cost is a number, not a formula,
  // and quoting it would turn the column into text.
  if (typeof value === "number") return String(value);
  const raw = String(value);
  const text = FORMULA_LEAD.test(raw) ? `'${raw}` : raw;
  if (!/[",\r\n]/.test(text)) return text;
  return `"${text.replaceAll('"', '""')}"`;
}

/**
 * `traces-<agent>-<start>_<end>.csv`, with the agent slugified so the name
 * survives a Content-Disposition header and a Windows filesystem.
 */
export function exportFilename(agent: string, startDay: string, endDay: string): string {
  const slug =
    agent
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "agent";
  return `traces-${slug}-${startDay}_${endDay}.csv`;
}
