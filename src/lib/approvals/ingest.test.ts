import assert from "node:assert/strict";
import { test } from "node:test";
import { ensurePendingApprovalRow, ingestApprovalEvents } from "./ingest";

test("legacy approval events cannot create a queue row or an actionable card", async () => {
  const input = { tenantId: "t", agentId: "a", sessionId: "s", userId: "u" };
  const candidate = { runId: "run", toolCallId: "call", toolName: "send_email", args: { to: "example" }, kind: "tool-call-approval" as const };
  assert.equal(await ensurePendingApprovalRow({ ...input, candidate }), null);
  assert.deepEqual(await ingestApprovalEvents(`data: ${JSON.stringify({ type: candidate.kind, payload: candidate })}\n\n`, { ...input, seen: new Set() }), []);
});
