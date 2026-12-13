// Mastra dev entrypoint. NOT used by the Hono runtime in src/server.ts.
//
// The Hono server is the production-shaped per-tenant runtime that the control
// plane calls. Mastra Studio cannot drive that server because it speaks a
// different (richer) API contract than what we expose. So for local
// observability — Studio, agent chat playground, thread/message browser — we
// boot a parallel `mastra dev` server pointed at this entrypoint.
//
// Both processes share the same MASTRA_ROOT (and therefore the same SQLite
// file under data/mastra.db), so anything the Hono runtime writes is visible
// in Studio and vice versa.

import { tmpdir } from "node:os";
import { join } from "node:path";

import type { RuntimeEnv } from "../config.js";
import { createRuntimeState } from "../agents.js";

const env: RuntimeEnv = {
  tenantId: process.env.TENANT_ID || "local-dev",
  root:
    process.env.MASTRA_ROOT ||
    join(tmpdir(), "mastra-runtime-studio"),
  port: 8080,
  // Studio doesn't speak our auth header; this only matters for the Hono
  // server, which we are not booting here.
  gatewaySecret: "studio-dev-unused",
  defaultModel:
    process.env.MASTRA_DEFAULT_MODEL || "openai/gpt-6.1-terra",
  sandboxIsolation: process.env.MASTRA_SANDBOX_ISOLATION === "bwrap" ? "bwrap" : "none",
  sandboxFailOpen: process.env.MASTRA_SANDBOX_FAIL_OPEN === "1",
  auditIngestUrl: process.env.FUNFO_AUDIT_INGEST_URL || null,
  agentOsApiUrl: process.env.APP_URL || null,
  // Studio doesn't drive channels; leave the Slack provider unconfigured.
  slack: {
    encryptionKey: null,
    publicBaseUrl: null,
  },
};

const state = await createRuntimeState(env);

export const mastra = state.mastra;
