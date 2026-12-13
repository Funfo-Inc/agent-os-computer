/**
 * Workspace-ops report tools — `agent_report`, `volume_report`,
 * `security_report` (docs/plans/admin-agent-ops-redesign.md). The workspace
 * 管理者's read-only reporting kit: run totals for a period (per agent, and
 * per person split web / background / channel — usage-by-person.ts), the
 * storage status quo of the workspace volume, and a security-posture report.
 *
 * All three are ADMIN-ONLY twice over:
 *  - attachment-gated (`ADMIN_ONLY_TOOL_IDS` in tools.ts): only the workspace
 *    admin agent may carry them, enforced at save and at build; and
 *  - acting-user-gated: every call resolves the CALLING HUMAN's role via the
 *    control plane (`requireActingScope`) and refuses unless they are a
 *    workspace owner/admin — the same trust model as `agent_update`. The
 *    reports expose fleet-wide activity, storage, and configuration, which is
 *    exactly the visibility the human Audit/Settings pages already reserve
 *    for admins.
 *
 * The heavy lifting lives in the runtime's own `/admin/ops/*` endpoints
 * (routes/ops.ts) — the tools call them on loopback, plus one small
 * control-plane read each where the data only exists there (Drive usage,
 * agent visibility / connection state).
 */

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { callAgentOsApi, callRuntimeAdmin } from "../tool-http.js";
import { labelPeople, type PersonUsage } from "../usage-by-person.js";
import { requireActingScope } from "./agent-admin.js";
import { describeError, isRecord, readJson } from "./common.js";

export const AGENT_REPORT_TOOL_ID = "agent_report";
export const VOLUME_REPORT_TOOL_ID = "volume_report";
export const SECURITY_REPORT_TOOL_ID = "security_report";

/**
 * Resolve and enforce "the acting human is a workspace owner/admin".
 * Returns the acting user id for the control-plane halves of the reports.
 */
async function requireWorkspaceAdminActor(
  toolName: string,
  env: ReturnType<typeof loadEnv>,
  context: { requestContext?: { get?: (key: string) => unknown } } | undefined,
): Promise<string | null> {
  const actingUserId = context?.requestContext?.get?.("user_id") as string | undefined;
  const scope = await requireActingScope(toolName, env, actingUserId);
  if (scope.all !== true) {
    throw new Error(
      `${toolName} is an agent computer-wide report available to agent computer owners/admins only. The person you are helping does not hold that role, so this report cannot be shown in this conversation.`,
    );
  }
  return actingUserId?.trim() || null;
}

async function readOpsEndpoint(
  toolName: string,
  env: ReturnType<typeof loadEnv>,
  path: string,
): Promise<Record<string, unknown>> {
  const response = await callRuntimeAdmin(env, "GET", path);
  const json = await readJson(response);
  if (!response.ok || !isRecord(json)) {
    throw new Error(`${toolName} failed (HTTP ${response.status}): ${describeError(json)}`);
  }
  return json;
}

/**
 * One control-plane read backing a report. Best-effort by design: a 404 means
 * the deployment predates the route, anything else unreachable degrades to
 * `null` with a note — the runtime-local half of a report is still worth
 * returning on its own.
 */
async function readControlPlaneReport(
  env: ReturnType<typeof loadEnv>,
  path: string,
  actingUserId: string | null,
): Promise<Record<string, unknown> | null> {
  if (!env.agentOsApiUrl || !actingUserId) return null;
  try {
    const response = await callAgentOsApi(
      `${env.agentOsApiUrl}${path}`,
      env.gatewaySecret,
      { tenantId: env.tenantId, actingUserId },
      { timeoutMs: 15_000 },
    );
    if (response.status === 404) return null;
    const json = await readJson(response);
    if (!response.ok || !isRecord(json)) return null;
    return json;
  } catch {
    return null;
  }
}

const agentReportTool = createTool({
  id: AGENT_REPORT_TOOL_ID,
  description:
    "Agent computer-wide agent run report for a period (agent computer owners/admins only): how many runs each agent performed, how many succeeded / errored / are still running, average run duration, last-run time, and token usage per agent plus overall totals. " +
    "It also breaks usage down by person (`byPerson`): which people used which agents, with runs and tokens split into three lanes — `web` (someone chatting in the app), `background` (unattended runs: tasks, scheduled tasks, group mentions, project discussions, agent-to-agent dispatch, …, itemized in `byTrigger`), and `channel` (messages from Lark / LINE / Slack / Teams, credited to the external sender). A background run is credited to the member it ran for: the task's creator, the member who mentioned the agent, or the member whose chat dispatched it. `byLane` holds the same three lanes for the whole agent computer. " +
    "Use it to answer \"who used which agents and how many tokens\", \"how much work runs in the background vs in chat\", \"how busy were the agents this week\", \"which agent errors the most\", or as the first step of a quality sweep — it names the agents worth a closer look (follow up with agent_assessment on those). Counts come from this agent computer's run records; message contents are never included. Numbers are totals for the period, `avgDurationMs` is milliseconds, token fields are token counts. The per-person numbers cover runs that STARTED in the period, so their sum can differ slightly from the per-agent token totals, which count every model call inside the period.",
  inputSchema: z.object({
    days: z
      .number()
      .int()
      .min(1)
      .max(90)
      .optional()
      .describe("Reporting window in days, counting back from now. Defaults to 7."),
  }),
  // Loose by design: the report is a JSON blob whose exact shape the
  // /admin/ops endpoint owns — the description documents the fields.
  outputSchema: z.record(z.string(), z.unknown()),
  execute: async (input, context) => {
    const env = loadEnv();
    const actingUserId = await requireWorkspaceAdminActor(AGENT_REPORT_TOOL_ID, env, context);
    const days = input.days ?? 7;
    const json = await readOpsEndpoint(
      AGENT_REPORT_TOOL_ID,
      env,
      `/admin/ops/agent-report?days=${days}`,
    );
    if (Array.isArray(json.byPerson)) {
      // Names live in the control plane; the runtime only knows member ids.
      const roster = await readControlPlaneReport(env, "/api/runtime/members/list", actingUserId);
      const members = Array.isArray(roster?.members)
        ? roster.members.flatMap((m) =>
            isRecord(m) && typeof m.userId === "string"
              ? [
                  {
                    userId: m.userId,
                    name: typeof m.name === "string" ? m.name : null,
                    role: typeof m.role === "string" ? m.role : null,
                  },
                ]
              : [],
          )
        : null;
      json.byPerson = labelPeople(json.byPerson as PersonUsage[], members);
      if (!members) {
        json.note =
          "The member roster was unavailable, so people are identified by the first 8 characters of their user id.";
      }
    }
    return json;
  },
});

const volumeReportTool = createTool({
  id: VOLUME_REPORT_TOOL_ID,
  description:
    "Storage status quo of this agent computer (agent computer owners/admins only): total/free bytes on the agent computer volume, per-agent disk usage split into workspace files / skills / tool configuration, database and system file sizes, per-thread workspace folders untouched for 30+ days (cleanup candidates), the largest files, and Drive usage against its cap. READ-ONLY — it reports and recommends but never deletes; cleanup stays a human decision. All sizes are bytes.",
  inputSchema: z.object({}),
  outputSchema: z.record(z.string(), z.unknown()),
  execute: async (_input, context) => {
    const env = loadEnv();
    const actingUserId = await requireWorkspaceAdminActor(VOLUME_REPORT_TOOL_ID, env, context);
    const json = await readOpsEndpoint(VOLUME_REPORT_TOOL_ID, env, "/admin/ops/volume-report");
    const drive = await readControlPlaneReport(
      env,
      "/api/runtime/workspace/drive-usage",
      actingUserId,
    );
    return { ...json, drive };
  },
});

const securityReportTool = createTool({
  id: SECURITY_REPORT_TOOL_ID,
  description:
    "Security-posture report for this agent computer (agent computer owners/admins only). Checks configuration hygiene: agents whose attached tools are missing their credentials; secret-shaped strings (API keys, tokens, private keys) accidentally left in agent workspace files or Project files — reported as masked prefixes, never full values; public agents that carry outward-acting tools (email, messaging, posting, agent administration); external connections still pending authorization; and membership posture (admin/owner counts, aging invitations). This is hygiene reporting to act on, not a guarantee — findings name the exact next step. READ-ONLY.",
  inputSchema: z.object({}),
  outputSchema: z.record(z.string(), z.unknown()),
  execute: async (_input, context) => {
    const env = loadEnv();
    const actingUserId = await requireWorkspaceAdminActor(SECURITY_REPORT_TOOL_ID, env, context);
    const json = await readOpsEndpoint(SECURITY_REPORT_TOOL_ID, env, "/admin/ops/security-report");
    const controlPlane = await readControlPlaneReport(
      env,
      "/api/runtime/workspace/security-report",
      actingUserId,
    );
    return {
      ...json,
      controlPlane,
      ...(controlPlane === null
        ? {
            note: "Workspace-level checks (agent visibility risks, pending connections, membership) were unavailable — this covers the runtime-local checks only.",
          }
        : {}),
    };
  },
});

export { agentReportTool, securityReportTool, volumeReportTool };
