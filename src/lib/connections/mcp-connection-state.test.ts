import assert from "node:assert/strict";
import { test } from "node:test";

import {
  attachedMcpConnections,
  mcpConnectionState,
} from "@/lib/connections/mcp-connection-state";

test("mcpConnectionState: active is done, error is error, anything else is pending", () => {
  assert.equal(mcpConnectionState("active"), "done");
  assert.equal(mcpConnectionState("error"), "error");
  assert.equal(mcpConnectionState("pending"), "pending");
  // An unconnected clone: the server exists, this agent has no row yet.
  assert.equal(mcpConnectionState(null), "pending");
  assert.equal(mcpConnectionState(undefined), "pending");
});

test("attachedMcpConnections keeps the route's order and drops ids with no row", () => {
  const rows = [{ clientId: "moneyforward" }, { clientId: "zapier" }, { clientId: "unrelated" }];
  assert.deepEqual(
    attachedMcpConnections(rows, ["zapier", "moneyforward", "removed-server"]),
    [{ clientId: "moneyforward" }, { clientId: "zapier" }],
  );
  assert.deepEqual(attachedMcpConnections(rows, []), []);
  assert.deepEqual(attachedMcpConnections(rows, null), []);
  assert.deepEqual(attachedMcpConnections(undefined, ["zapier"]), []);
});
