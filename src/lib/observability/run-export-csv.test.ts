import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  agentRunsToCsv,
  exportFilename,
  CSV_BOM,
  type AgentRunExportRow,
} from "@/lib/observability/run-export-csv";

const base: AgentRunExportRow = {
  startedAt: "2026-06-01T10:00:00.000Z",
  endedAt: "2026-06-01T10:00:30.000Z",
  durationMs: 30_000,
  agent: "Project Manager",
  status: "success",
  user: "wei@example.com",
  sessionId: "sess-1",
  traceId: "trace-1",
  runName: "agent run",
  inputPreview: "draft the update",
  outputPreview: "here it is",
  errorPreview: "",
  inputTokens: 1200,
  outputTokens: 340,
  estimatedCost: 0.03,
  costUnit: "USD",
};

function lines(csv: string): string[] {
  return csv.replace(CSV_BOM, "").trimEnd().split("\r\n");
}

describe("agentRunsToCsv", () => {
  it("writes a BOM and the header row even with no runs", () => {
    const csv = agentRunsToCsv([]);
    assert.ok(csv.startsWith(CSV_BOM), "Excel needs the BOM to read UTF-8");
    assert.equal(lines(csv).length, 1);
    assert.equal(
      lines(csv)[0],
      "started_at,ended_at,duration_ms,agent,status,user,session_id,trace_id,run_name," +
        "input_preview,output_preview,error,input_tokens,output_tokens,estimated_cost,cost_unit",
    );
  });

  it("emits one row per run in the given order", () => {
    const csv = agentRunsToCsv([base, { ...base, traceId: "trace-2" }]);
    const rows = lines(csv).slice(1);
    assert.equal(rows.length, 2);
    assert.ok(rows[0]?.includes("trace-1"));
    assert.ok(rows[1]?.includes("trace-2"));
  });

  it("quotes cells holding commas, quotes, or newlines", () => {
    const csv = agentRunsToCsv([
      { ...base, inputPreview: 'say "hi", then stop', outputPreview: "line one\nline two" },
    ]);
    assert.ok(csv.includes('"say ""hi"", then stop"'));
    assert.ok(csv.includes('"line one\nline two"'));
  });

  it("leaves empty cells for missing values rather than writing null", () => {
    const csv = agentRunsToCsv([
      { ...base, endedAt: null, durationMs: null, inputTokens: null, sessionId: null },
    ]);
    const row = lines(csv)[1] ?? "";
    assert.ok(!row.includes("null"));
    assert.ok(row.startsWith("2026-06-01T10:00:00.000Z,,,"));
  });

  it("defuses spreadsheet formulas in agent-supplied text", () => {
    // A prompt starting with "=" is evaluated on open in Excel/Sheets.
    const csv = agentRunsToCsv([{ ...base, inputPreview: "=HYPERLINK(\"http://x\")" }]);
    assert.ok(csv.includes("'=HYPERLINK"), "formula lead must be neutralized");
  });

  it("does not mistake a negative number for a formula", () => {
    const csv = agentRunsToCsv([{ ...base, estimatedCost: -0.5 }]);
    assert.ok(csv.includes(",-0.5,"));
    assert.ok(!csv.includes("'-0.5"));
  });
});

describe("exportFilename", () => {
  it("slugifies the agent name into a portable filename", () => {
    assert.equal(
      exportFilename("Project Manager", "2026-06-01", "2026-06-30"),
      "traces-project-manager-2026-06-01_2026-06-30.csv",
    );
  });

  it("falls back when the name has nothing ASCII to keep", () => {
    assert.equal(
      exportFilename("プロジェクト管理", "2026-06-01", "2026-06-30"),
      "traces-agent-2026-06-01_2026-06-30.csv",
    );
  });
});
