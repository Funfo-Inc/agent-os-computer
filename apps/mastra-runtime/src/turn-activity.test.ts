import assert from "node:assert/strict";
import { test } from "node:test";
import { activityForCard, activityPreview } from "./turn-activity.js";

test("shared activity omits privileged tools and redacts nested secrets and signed links", () => {
  for (const tool of ["keychain_get", "mastra_workspace_execute_command", "mastra_workspace_read_file", "browser_eval", "oauth_connect", "updateWorkingMemory"]) {
    assert.equal(activityPreview({ anything: "private" }, tool), undefined);
  }
  const preview = activityPreview({ nested: { access_token: "private-a", password: "private-b", url: "https://u:private-c@example.com/x?token=private-d" }, message: "Bearer private-e sk-privatef" }, "project_read")!;
  for (const secret of ["private-a", "private-b", "private-c", "private-d", "private-e", "sk-privatef"]) assert.ok(!preview.includes(secret), secret);
  assert.match(preview, /redacted/);
});

test("activity stays bounded and serializes only the public card fields", () => {
  assert.ok(activityPreview("a".repeat(100_000), "project_read")!.length <= 801);
  const steps = Array.from({ length: 100 }, (_, id) => ({ id: String(id), tool: "project_read", label: "Reading", status: "done" as const, internal: "private" }));
  const kept = activityForCard(steps);
  assert.equal(kept.length, 24);
  assert.equal(kept[0]?.id, "76");
  assert.equal(JSON.stringify(kept).includes("private"), false);
});
