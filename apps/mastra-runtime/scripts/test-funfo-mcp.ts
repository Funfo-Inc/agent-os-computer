// Connect to the Funfo analytics MCP and dump the authoritative tools/list
// (raw JSON Schemas + descriptions). Verifies transport + schemas before we
// build against them; source of truth for docs/integrations/funfo-analytics-mcp.md.
// Run: npm run test:funfo-mcp   (override the endpoint with FUNFO_MCP_URL=...)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const URL_STR = process.env.FUNFO_MCP_URL ?? "http://35.73.240.79:8095/sse";

async function connect(kind: "sse" | "streamable") {
  const url = new URL(URL_STR);
  const client = new Client({ name: "funfo-probe", version: "0.0.0" }, { capabilities: {} });
  const transport =
    kind === "sse" ? new SSEClientTransport(url) : new StreamableHTTPClientTransport(url);
  await client.connect(transport);
  return client;
}

async function main() {
  console.log("PROBE URL:", URL_STR);
  let client: Awaited<ReturnType<typeof connect>> | undefined;
  let used = "";
  // Path is /sse → try legacy SSE first, then Streamable-HTTP.
  for (const kind of ["sse", "streamable"] as const) {
    try {
      client = await connect(kind);
      used = kind;
      break;
    } catch (e) {
      console.error(`[connect:${kind}] failed:`, e instanceof Error ? e.message : String(e));
    }
  }
  if (!client) {
    console.error("FATAL: could not connect via any transport");
    process.exit(2);
  }
  console.log("CONNECTED via:", used);
  try {
    console.log("serverInfo:", JSON.stringify(client.getServerVersion?.() ?? null));
    console.log("capabilities:", JSON.stringify(client.getServerCapabilities?.() ?? null));
  } catch {
    /* ignore */
  }
  const tools = await client.listTools();
  console.log("TOOL_COUNT:", tools.tools.length);
  if (process.env.FUNFO_MCP_DUMP) {
    console.log("=== TOOLS/LIST (raw) ===");
    console.log(JSON.stringify(tools, null, 2));
  }

  // Auth probe: actually CALL a tool (with a deliberately fake email by default,
  // so no real store data is returned) to see whether data comes back without a
  // token, whether it errors "unauthorized", or returns empty/"store not found".
  const callTool = process.env.FUNFO_MCP_CALL;
  if (callTool) {
    const email = process.env.FUNFO_MCP_EMAIL ?? "probe-nonexistent@example.com";
    const beginTime = process.env.FUNFO_MCP_BEGIN ?? "2025-01-01";
    const endTime = process.env.FUNFO_MCP_END ?? "2025-12-31";
    const args: Record<string, unknown> = { beginTime, endTime, userEmail: email };
    if (process.env.FUNFO_MCP_QNAME) args.questionnaireName = process.env.FUNFO_MCP_QNAME;
    console.log("\n=== TOOLS/CALL ===");
    console.log("tool:", callTool, "args:", JSON.stringify(args));
    try {
      const res = await client.callTool({ name: callTool, arguments: args });
      console.log("isError:", (res as { isError?: boolean }).isError ?? false);
      console.log("result:", JSON.stringify(res, null, 2).slice(0, 4000));
    } catch (e) {
      console.error("CALL THREW:", e instanceof Error ? e.message : String(e));
    }
  }
  await client.close();
}

main().catch((e) => {
  console.error("FATAL", e);
  process.exit(1);
});
