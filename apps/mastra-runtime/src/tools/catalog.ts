import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { listBundleCatalog } from "../bundles.js";
import { loadEnv } from "../config.js";
import { callRuntimeAdmin } from "../tool-http.js";
import { LANE_LABELS, type ConnectionLaneId } from "./auth-requirements.js";
import { describeError, isRecord, readJson } from "./common.js";
import { loadSpecialistRecipes, specialistRecipeSchema } from "./specialist-recipes.js";

export const TOOL_CATALOG_LIST_TOOL_ID = "tool_catalog_list";

// Every lane, read off LANE_LABELS (a Record the compiler holds to the full
// ConnectionLaneId union). A hand-kept copy here fell behind `claude-code`,
// `exa`, `salesforce` and `aws`, and the parse below then rejected the whole
// catalog, so the tool failed on every agent computer.
const CONNECTION_LANE_IDS = Object.keys(LANE_LABELS) as [ConnectionLaneId, ...ConnectionLaneId[]];

// Discovery shape: callers (the Leader, the editor UI) need a compact
// `{ id, label, description, category }` view per tool, plus the auth
// requirement metadata (`requiresAuth` / `lane` / `requiredSecrets` /
// `authNote`) so the creating agent knows what a tool needs BEFORE attaching
// it. `requiresAuth: "connection"` + `lane` names the per-agent connection
// lane (docs/plans/connection-lanes.md).
export const toolCatalogItemSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    description: z.string(),
    category: z.string().optional(),
    requiresAuth: z.enum(["secret", "connection"]).optional(),
    lane: z.enum(CONNECTION_LANE_IDS).optional(),
    requiredSecrets: z.array(z.array(z.string())).optional(),
    authNote: z.string().optional(),
    bundle: z.string().optional(),
  })
  .passthrough();

const toolBundleSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string(),
  tools: z.array(z.string()),
  skills: z.array(z.string()),
  includes: z.array(z.string()),
});

export const toolCatalogListTool = createTool({
  id: TOOL_CATALOG_LIST_TOOL_ID,
  description:
    "List every first-party tool the runtime ships, with id, label, description, and category. Call this BEFORE `agent_update` whenever you need to attach a tool to an agent — the returned `id` values are exactly the strings to put into `tool_names`. The catalog is the source of truth; do not guess tool ids from memory. Entries that need credentials carry auth metadata: `requiresAuth` (\"secret\" = a runtime secret; \"connection\" = a per-agent connection on the named `lane`, e.g. gbp/gws/github/freee/funfo-pos/lark), `requiredSecrets` (runtime-secret key groups; any key in a group satisfies it), and `authNote` (the exact next step). Attaching such a tool still succeeds without the credential — agent_create/agent_update report what's missing via `auth_warnings` — but relay the next step to the user. Built-in agent computer tools (`mastra_workspace_*`: shell execution, file read/write) are NOT listed here because every agent already has them automatically. Tools and skills that only work together come as `bundles` (a tool's `bundle` names its own): an agent holding any one tool or skill of a bundle gets all of it, so put any one of its tools in `tool_names` and the save adds the rest; an agent cannot hold part of a bundle, and taking one off means removing every tool and skill it brings. Also returns `recipes`: how each pre-built specialist is configured (tools, skills, connection lanes, MCP servers, required integration and whether it is installed) — when you build an agent for a service a specialist covers, start from its recipe instead of guessing ids, and consider offering the specialist itself from the Talent pool (talent_offer) when it already does the whole job.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    tools: z.array(toolCatalogItemSchema),
    bundles: z.array(toolBundleSchema),
    recipes: z.array(specialistRecipeSchema).optional(),
    note: z.string(),
  }),
  execute: async () => {
    const env = loadEnv();
    const response = await callRuntimeAdmin(env, "GET", "/admin/catalog/tools");
    const json = await readJson(response);
    if (!response.ok || !isRecord(json) || !Array.isArray(json.tools)) {
      throw new Error(
        `tool_catalog_list failed (HTTP ${response.status}): ${describeError(json)}`,
      );
    }
    const tools = z.array(toolCatalogItemSchema).parse(json.tools);
    // Same process, same data: served by the route, read directly as a fallback.
    const bundles = z.array(toolBundleSchema).safeParse(json.bundles).data ?? listBundleCatalog();
    // Best-effort: a control plane without the recipes route still gets the
    // catalog, which is what this tool has always promised.
    const { recipes, error } = await loadSpecialistRecipes(env);
    return {
      tools,
      bundles,
      ...(error ? {} : { recipes }),
      note: [
        "Built-in agent computer tools (mastra_workspace_*: execute shell commands, read/write/list/delete files) are provided to every agent automatically. They are not listed here, never appear in an agent's tool_names, and cannot be attached or detached — do not treat their absence as a missing capability.",
        error
          ? `Specialist recipes are unavailable right now (${error}).`
          : "A recipe's `tools` are job tools (the baseline every agent gets is added for you); attach its `skills` too, its `mcp` servers through mcp_client_ids, and tell the user to connect each of its `lanes` — the agent can show the card itself with request_connection. A recipe whose integration.installed is false needs that integration installed under Settings → Integrations first.",
      ].join(" "),
    };
  },
});
