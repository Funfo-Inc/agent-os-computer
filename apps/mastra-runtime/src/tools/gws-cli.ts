import { join } from "node:path";

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { agentOwnFolder, writeAgentConfigFile } from "../agent-config-file.js";
import { agentGwsConfigHome, loadEnv } from "../config.js";
import { connectionPersonFromRequestContext } from "../connection-person.js";
import { callAgentOsApi } from "../tool-http.js";
import { readJson, isRecord } from "./common.js";
import { enableApisUrlFrom, MULTIPLE_GOOGLE_APPS } from "./google-own-app-hint.js";

/**
 * Google Workspace CLI auth bridge — `gws_pull_token`.
 *
 * The Workspace specialist drives the official `gws` CLI from its shell. The
 * CLI authenticates with `GOOGLE_WORKSPACE_CLI_TOKEN`, which the on-volume
 * `gws` wrapper reads from this agent's token file (`GWS_TOKEN_FILE`, injected
 * per agent by the sandbox env). This tool fills that file: it exchanges the
 * runtime's gateway secret for a short-lived access token minted by the
 * control plane (`/api/runtime/gws/token`) and writes it next to the agent's
 * config. The refresh token never reaches the runtime
 * (docs/plans/per-agent-auth.md); the user connects the Google account from
 * the agent's chat-page "Connect Google Workspace" card (browser OAuth consent).
 *
 * Access tokens last ~1h, so the agent calls this before its first `gws` use
 * in a session and again whenever a command reports an auth/401 error.
 *
 * With no connection, the control plane also says what the agent computer has
 * for a Google Cloud project of its own (`googleApp`, since 2026-12-06), and
 * the message tells the agent whether there is a setup to walk the person
 * through with the `google-app-setup` skill (`gwsNeedsAuthMessage`), as the
 * Google Ads and Google Analytics tools do.
 */

export const GWS_PULL_TOKEN_TOOL_ID = "gws_pull_token";

const CARD = "`request_connection` (lane 'gws')";

const NEEDS_CONNECTION = `No Google account is connected to this agent yet. Show the connect card with ${CARD} and end your turn: the person signs in with the Google account the agent should act as, their next message confirms the connection, and then you call this tool again. Where no card can be shown, ask them to open this agent's page and use the "Connect Google Workspace" card.`;
const NEEDS_RECONNECT = `The Google Workspace connection needs to be reconnected. Show the connect card with ${CARD} and end your turn, or, where no card can be shown, ask the person to open this agent's page and use the "Reconnect Google Workspace" card.`;
// The Mac app: no Google app of ours ships in it, so the sign-in needs the
// person's own project first.
const NEEDS_PROJECT_FIRST =
  " This agent computer has no Google Cloud project yet, and here Google Workspace signs in only through one of its own, so connecting starts with setting one up in Google Cloud, a first-time setup of about ten minutes that the person does themselves: walk them through it one step per message with the `google-app-setup` skill (its Google Workspace row), which says when to show the card.";
// The cloud: our own Google apps sign the agent in until an owner or admin
// saves a project.
const PROJECT_IS_A_CHOICE =
  " Nothing has to be set up first: connecting is one Google sign-in through Agent OS's Google Cloud project, so show the card. Only when the person asks for the agent computer's own Google Cloud project (its own API limits, or an organization that allows only its own project), walk an agent computer owner or admin through setting one up with the `google-app-setup` skill.";
const ENABLE_WORKSPACE_APIS =
  "https://console.cloud.google.com/flows/enableapi?apiid=gmail.googleapis.com,calendar-json.googleapis.com,drive.googleapis.com,docs.googleapis.com,sheets.googleapis.com,slides.googleapis.com,tasks.googleapis.com,people.googleapis.com,forms.googleapis.com";

/**
 * What "no connection" or "reconnect" tells the agent. The control plane says
 * what the agent computer has for a Google Cloud project of its own
 * (`googleApp`); an older one says nothing, and the plain message stands.
 *
 * A saved project is not asked about before the sign-in, as the card doesn't:
 * the Workspace APIs are the setup guide's own step 2, so only a project first
 * set up for another Google agent lacks them, and the card names those after
 * the sign-in. The agent still gets the link that turns them on.
 */
export function gwsNeedsAuthMessage(code: "not_connected" | "reconnect", body: unknown): string {
  const base = code === "reconnect" ? NEEDS_RECONNECT : NEEDS_CONNECTION;
  const app = isRecord(body) ? body.googleApp : undefined;
  if (app === "multiple") return base + MULTIPLE_GOOGLE_APPS;
  if (app === "missing") return base + NEEDS_PROJECT_FIRST;
  if (app === "optional") return base + PROJECT_IS_A_CHOICE;
  if (app === "saved") {
    return (
      base +
      " This agent computer already has its Google Cloud project, so there is nothing to set up: connecting is one Google sign-in on the card." +
      ` If the card then says a Google API is still turned off (a project first set up for another Google agent), this link turns the Google Workspace APIs on in that project: ${enableApisUrlFrom(body, ENABLE_WORKSPACE_APIS)} (they check the project named at the top and press Enable).` +
      " When the person wants to sign in through a different or a new Google Cloud project, the `google-app-setup` skill says how one is added."
    );
  }
  return base;
}

type GwsToolScope = { agentSlug?: string; ownerUserId?: string; userId?: string };

function scopeFromContext(context: unknown): GwsToolScope {
  const rc = (context as { requestContext?: { get?: (k: string) => unknown } } | undefined)
    ?.requestContext;
  const agentSlug = rc?.get?.("agent_slug");
  const userId = rc?.get?.("user_id");
  // The person this turn acts for, never a shared thread's creator for its viewer.
  const owner = connectionPersonFromRequestContext(rc);
  return {
    ...(typeof agentSlug === "string" ? { agentSlug } : {}),
    ...(owner ? { ownerUserId: owner } : {}),
    ...(typeof userId === "string" ? { userId } : {}),
  };
}

const pullTokenOutput = z.object({
  status: z.enum(["ok", "no_connection", "reconnect", "error"]),
  message: z.string(),
  expiresInMinutes: z.number().nullable(),
});

export const gwsPullTokenTool = createTool({
  id: GWS_PULL_TOKEN_TOOL_ID,
  description:
    "Refresh this agent's Google Workspace access token for the `gws` CLI. Call once before the first `gws` shell command in a session, and again whenever a `gws` command fails with an authentication/401 error, then retry the command. If it reports no connection, do what its message says: show the connect card, or, when the agent computer needs its own Google Cloud project first, walk the person through setting one up with the `google-app-setup` skill. Never run `gws auth` commands yourself.",
  inputSchema: z.object({}),
  outputSchema: pullTokenOutput,
  execute: async (_input, context) => {
    const scope = scopeFromContext(context);
    const env = loadEnv();
    if (!scope.agentSlug) {
      return {
        status: "error" as const,
        message: "Could not resolve the executing agent for the token request.",
        expiresInMinutes: null,
      };
    }
    if (!env.agentOsApiUrl) {
      return {
        status: "error" as const,
        message: "Control plane not configured (missing agentOsApiUrl).",
        expiresInMinutes: null,
      };
    }

    let res: Response;
    try {
      res = await callAgentOsApi(`${env.agentOsApiUrl}/api/runtime/gws/token`, env.gatewaySecret, {
        tenantId: env.tenantId,
        agentSlug: scope.agentSlug,
        ...(scope.ownerUserId ? { ownerUserId: scope.ownerUserId } : {}),
      });
    } catch (err) {
      return {
        status: "error" as const,
        message: `Could not reach the control plane for a token: ${
          err instanceof Error ? err.message : String(err)
        }`,
        expiresInMinutes: null,
      };
    }

    const body = await readJson(res);
    if (res.status === 404) {
      return {
        status: "no_connection" as const,
        message: gwsNeedsAuthMessage("not_connected", body),
        expiresInMinutes: null,
      };
    }
    if (res.status === 409) {
      return {
        status: "reconnect" as const,
        message: gwsNeedsAuthMessage("reconnect", body),
        expiresInMinutes: null,
      };
    }
    if (!res.ok || !isRecord(body) || typeof body.accessToken !== "string") {
      return {
        status: "error" as const,
        message: `Token mint failed (HTTP ${res.status}).`,
        expiresInMinutes: null,
      };
    }

    // Write where the `gws` wrapper looks (GWS_TOKEN_FILE): the raw token,
    // plus a sibling `.expires` (epoch seconds) so the wrapper can warn when
    // a stale token is about to be used. Dir 0700 / files 0600 — under uid
    // isolation this keeps the token private to this agent.
    const home = agentGwsConfigHome(env.root, scope.agentSlug);
    const tokenPath = join(home, "token");
    const expiresAtMs =
      typeof body.expiresAt === "number" && body.expiresAt > Date.now()
        ? body.expiresAt
        : Date.now() + 55 * 60_000;
    try {
      // Never through a link the agent's commands planted (agent-config-file.ts).
      const base = agentOwnFolder(env.root, scope.agentSlug);
      await writeAgentConfigFile(base, tokenPath, body.accessToken);
      await writeAgentConfigFile(base, `${tokenPath}.expires`, String(Math.floor(expiresAtMs / 1000)));
    } catch (err) {
      return {
        status: "error" as const,
        message: `Could not write the token file: ${
          err instanceof Error ? err.message : String(err)
        }`,
        expiresInMinutes: null,
      };
    }

    const expiresInMinutes = Math.max(1, Math.round((expiresAtMs - Date.now()) / 60_000));
    return {
      status: "ok" as const,
      message: `Google Workspace token refreshed — \`gws\` commands are authenticated for about ${expiresInMinutes} minutes.`,
      expiresInMinutes,
    };
  },
});
