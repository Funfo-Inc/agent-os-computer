/**
 * `cli_manage` — the workspace 管理者's handle on Settings → CLI: list the
 * command-line tools the agent computer can carry (with installed and latest
 * versions), install a missing one, or update an installed one to its latest
 * release.
 *
 * ADMIN-ONLY twice over, like the ops reports (tools/workspace-ops.ts):
 *  - attachment-gated (`ADMIN_ONLY_TOOL_IDS` in tools.ts): only the workspace
 *    admin agent carries it — auto-attached by slug, refused everywhere else;
 *  - acting-user-gated: every call resolves the CALLING HUMAN's role
 *    (`requireActingScope`) and refuses unless they are an owner/admin, the
 *    same people Settings → CLI lets install and update. The control-plane
 *    route re-checks the role and the agent before touching anything.
 *
 * The work itself runs in the control plane (`POST /api/runtime/cli-tools`),
 * through the same install path as the Settings button: the install lock,
 * the per-tool install script (which keeps the previous copy when a new one
 * fails its checks), and the skill re-import. A CLI is shared by every agent
 * on the computer, which is why it is a 管理者 job and not a self-service one.
 * Uninstall stays in Settings → CLI: it also removes skills and agents.
 */

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";
import { requireActingScope } from "./agent-admin.js";
import { describeError, isRecord, readJson } from "./common.js";

export const CLI_MANAGE_TOOL_ID = "cli_manage";

/** A list is two probes on the agent computer; an install can run minutes (sf ≈ 3). */
const LIST_TIMEOUT_MS = 90_000;
const INSTALL_TIMEOUT_MS = 13 * 60_000;

type RequestContextLike = { get?: (key: string) => unknown } | undefined;

function contextValue(context: unknown, key: string): string | null {
  const rc = (context as { requestContext?: RequestContextLike } | undefined)?.requestContext;
  const value = rc?.get?.(key);
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export const cliManageTool = createTool({
  id: CLI_MANAGE_TOOL_ID,
  description:
    "Manage the command-line tools (CLIs) installed on this agent computer — the same list as Settings → CLI (Lark, Google Workspace, Salesforce, AWS, GitHub, Supabase, Vercel, Cloudflare, Claude Code, Codex). " +
    "`list` returns each CLI's key, whether it is installed, the installed version, the latest published version and whether an update is available. " +
    "`install` installs a CLI that is missing (its skills come with it; no specialist agent is created). `update` reinstalls an installed CLI at its latest release; if the new release fails its checks the previous version stays. " +
    "A CLI is shared by every agent on this agent computer, so install or update only when the person you are helping asks for it, and tell them the version before and after. Only agent computer owners/admins may use this. An install or update can take a few minutes; only one runs at a time. " +
    "Removing a CLI is done in Settings → CLI, not here.",
  inputSchema: z.object({
    action: z
      .enum(["list", "install", "update"])
      .describe("`list` to see every CLI and its versions; `install` or `update` one CLI."),
    cli: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .optional()
      .describe("The CLI's key from `list` (for example `lark-cli`, `github-cli`, `vercel-cli`). Required for install and update."),
  }),
  // Loose by design: the control-plane route owns the payload shape and the
  // description documents the fields.
  outputSchema: z.record(z.string(), z.unknown()),
  execute: async (input, context) => {
    const env = loadEnv();
    if (!env.agentOsApiUrl) {
      throw new Error(
        `${CLI_MANAGE_TOOL_ID}: this agent computer has no route to Agent OS, so its CLIs can only be managed from Settings → CLI.`,
      );
    }
    const actingUserId = contextValue(context, "user_id") ?? undefined;
    const scope = await requireActingScope(CLI_MANAGE_TOOL_ID, env, actingUserId);
    if (scope.all !== true) {
      throw new Error(
        `${CLI_MANAGE_TOOL_ID}: installing and updating CLIs changes them for every agent on this agent computer, so only agent computer owners/admins may do it. The person you are helping does not hold that role — ask an owner or admin, or use Settings → CLI.`,
      );
    }
    if (input.action !== "list" && !input.cli) {
      throw new Error(
        `${CLI_MANAGE_TOOL_ID}: \`cli\` is required to ${input.action} — call with action \`list\` to see the keys.`,
      );
    }

    const response = await callAgentOsApi(
      `${env.agentOsApiUrl}/api/runtime/cli-tools`,
      env.gatewaySecret,
      {
        tenantId: env.tenantId,
        actingUserId,
        agentSlug: contextValue(context, "agent_slug"),
        action: input.action,
        ...(input.cli ? { toolKey: input.cli } : {}),
      },
      { timeoutMs: input.action === "list" ? LIST_TIMEOUT_MS : INSTALL_TIMEOUT_MS },
    );
    if (response.status === 404) {
      const body = await readJson(response);
      // An unknown key is a 404 with a message; a deployment that predates the
      // route is a bare one.
      if (isRecord(body) && typeof body.error === "string") {
        throw new Error(`${CLI_MANAGE_TOOL_ID}: ${body.error}`);
      }
      throw new Error(
        `${CLI_MANAGE_TOOL_ID}: this Agent OS deployment is older than the agent computer and cannot manage CLIs yet — use Settings → CLI.`,
      );
    }
    const json = await readJson(response);
    if (!response.ok || !isRecord(json)) {
      throw new Error(
        `${CLI_MANAGE_TOOL_ID} ${input.action} failed (HTTP ${response.status}): ${describeError(json)}`,
      );
    }
    return json;
  },
});
