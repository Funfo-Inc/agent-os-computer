import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { MastraEditor } from "@mastra/editor";

import type { RuntimeEnv } from "../config.js";
import { evictLiveMcpClient, evictLiveMcpTokens } from "../mcp-live.js";
import { connectionPersonFromRequestContext } from "../connection-person.js";
import { callAgentOsApi } from "../tool-http.js";
import { ASK_USER_CONTINUE_STEP, ASK_USER_DONE_STEP } from "./ask-user.js";
import { isRecord, readJson } from "./common.js";

/**
 * In-chat authorization for the agent's OAuth-connected MCP servers — the
 * same human-in-the-loop shape as the GBP auth tools (`gbp.ts`):
 *
 *   - `mcp_auth_setup` asks the control plane to make this agent's connection
 *     usable. The control plane first tries a SILENT repair (token refresh via
 *     the stored grant) — `status: "ready"`, nothing for the user to do. Only
 *     when re-consent is genuinely required does it return a sign-in `url`
 *     for the agent to share; the agent then ENDS ITS TURN and waits.
 *   - `mcp_auth_confirm` is a fast, non-blocking poll: can the control plane
 *     now mint an access token for this agent?
 *
 * Connecting is an EDIT of the agent (per-agent auth): the control plane
 *     refuses users without edit rights on it, and the resulting credentials
 *     belong to THIS agent's own connection row — a clone authorizing here
 *     never touches its source's account.
 *
 * These tools are attached automatically to every agent that has MCP clients
 * (`mcp_client_ids`) — no template or tool_names change needed. Both evict
 * the live MCP session/token caches on success so the very next turn talks to
 * the server with the fresh credentials (some servers bind downstream auth to
 * the session, so a stale session must be discarded, not reused).
 */

export const MCP_AUTH_SETUP_TOOL_ID = "mcp_auth_setup";
export const MCP_AUTH_CONFIRM_TOOL_ID = "mcp_auth_confirm";

// A repaired connection only helps THIS turn if its tools were already listed:
// agents resolve MCP tools once per turn (mcp-live.ts), so a server whose
// tools were missing at turn start stays missing until the next one. "Retry
// now" alone left the agent asking the user to retype the request (Sentry
// thread, 2026-09-28) — the one-click ask_user button re-sends it instead.
const RETRY_OR_CONTINUE =
  `If this server's tools are in your tool list, retry the original request now. If they were missing, they load on your next turn: ${ASK_USER_CONTINUE_STEP}.`;

export const MCP_AUTH_SYSTEM_PROMPT = `Some of your tools come from connected MCP servers that need a user sign-in (OAuth).
- If your MCP tools are missing, or an MCP tool fails with an authentication error (expired/invalid token, 401): call \`mcp_auth_setup\` (pass \`client\` if you have several MCP clients).
- \`status: "ready"\` means the connection was repaired silently (token refreshed). If the server's tools are in your tool list, retry the original request right away. If they were missing, they cannot appear mid-turn — your tools were fixed when this turn started, and they load on your next one. Do not ask the user to resend their request: ${ASK_USER_CONTINUE_STEP}.
- \`status: "awaiting_authorization"\` returns a sign-in \`url\`: share it with the user as a clickable link, then call \`ask_user\` with a single option like "Done" (\`allow_free_text: false\`) so they click it once they have signed in instead of typing it, and END YOUR TURN. When they answer, call \`mcp_auth_confirm\`; on \`ok\`, retry the original request (the same next-turn rule applies if the server's tools are still missing).
- If setup is refused because the user may not connect this agent, relay that the agent's owner or an agent computer admin must do it.`;

type ActingScope = { userId: string | null; ownerUserId: string | null };

function scopeFromContext(context: unknown): ActingScope {
  const rc = (context as { requestContext?: { get?: (k: string) => unknown } } | undefined)
    ?.requestContext;
  const userId = rc?.get?.("user_id");
  return {
    userId: typeof userId === "string" ? userId : null,
    // The person this turn acts for, never a shared thread's creator for its viewer.
    ownerUserId: connectionPersonFromRequestContext(rc),
  };
}

/** Stored server config fields mcp-live reads (the editor schema doesn't model `auth`). */
type StoredServerAuth = { auth?: { kind?: string; ref?: string } };

async function oauthRefFor(editor: MastraEditor, clientId: string): Promise<string | null> {
  const stored = (await editor.mcp.getById(clientId).catch(() => null)) as {
    servers?: Record<string, StoredServerAuth>;
  } | null;
  for (const cfg of Object.values(stored?.servers ?? {})) {
    if (cfg.auth?.kind === "oauth" && cfg.auth.ref) return cfg.auth.ref;
  }
  return null;
}

/**
 * Build the auth-flow tool pair for one agent. `mcpClientIds` and the acting
 * agent's slug are bound at agent-build time (same lifecycle as the MCP tools
 * function itself), so the tools always act on the right connection scope.
 */
export function buildMcpAuthTools(
  env: RuntimeEnv,
  editor: MastraEditor,
  mcpClientIds: string[],
  agentSlug: string,
): Record<string, unknown> {
  const resolveClientId = (requested: string | undefined): { ok: true; id: string } | { ok: false; message: string } => {
    if (requested) {
      if (mcpClientIds.includes(requested)) return { ok: true, id: requested };
      return {
        ok: false,
        message: `Unknown MCP client "${requested}". This agent's MCP clients: ${mcpClientIds.join(", ")}.`,
      };
    }
    const only = mcpClientIds[0];
    if (mcpClientIds.length === 1 && only) return { ok: true, id: only };
    return {
      ok: false,
      message: `Pass \`client\` — this agent has several MCP clients: ${mcpClientIds.join(", ")}.`,
    };
  };

  const evictFor = async (clientId: string) => {
    evictLiveMcpClient(clientId);
    const ref = await oauthRefFor(editor, clientId);
    if (ref) evictLiveMcpTokens(ref);
  };

  const setup = createTool({
    id: MCP_AUTH_SETUP_TOOL_ID,
    description:
      'Make this agent\'s MCP server connection usable: silently refresh its token when possible ("ready"), otherwise return a sign-in URL for the user ("awaiting_authorization" — share the url as a link, end your turn, and confirm later with mcp_auth_confirm). Use when MCP tools are missing or fail with an authentication/expired-token error. The connection belongs to this agent; the connecting user needs edit rights on it.',
    inputSchema: z.object({
      client: z
        .string()
        .min(1)
        .optional()
        .describe("MCP client id to authorize. Optional when the agent has exactly one."),
    }),
    outputSchema: z.object({
      status: z.enum(["ready", "awaiting_authorization", "error"]),
      url: z.string().nullable(),
      message: z.string(),
    }),
    execute: async (input, context) => {
      const picked = resolveClientId(
        typeof (input as { client?: unknown })?.client === "string"
          ? ((input as { client: string }).client)
          : undefined,
      );
      if (!picked.ok) return { status: "error" as const, url: null, message: picked.message };
      const apiUrl = env.agentOsApiUrl;
      if (!apiUrl) {
        return {
          status: "error" as const,
          url: null,
          message: "The control plane is not configured on this runtime (missing APP_URL).",
        };
      }
      const scope = scopeFromContext(context);
      if (!scope.userId && !scope.ownerUserId) {
        return {
          status: "error" as const,
          url: null,
          message: "No signed-in user in this run — authorization must start from a user conversation.",
        };
      }
      let res: Response;
      try {
        res = await callAgentOsApi(`${apiUrl}/api/runtime/mcp-oauth/authorize-url`, env.gatewaySecret, {
          tenantId: env.tenantId,
          clientId: picked.id,
          agentSlug,
          userId: scope.userId ?? scope.ownerUserId,
        });
      } catch (err) {
        return {
          status: "error" as const,
          url: null,
          message: `Could not reach the control plane: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
      const body = await readJson(res);
      if (res.ok && isRecord(body) && body.status === "ready") {
        await evictFor(picked.id);
        return {
          status: "ready" as const,
          url: null,
          message: `The connection is authorized (token refreshed). ${RETRY_OR_CONTINUE}`,
        };
      }
      if (res.ok && isRecord(body) && typeof body.url === "string") {
        return {
          status: "awaiting_authorization" as const,
          url: body.url,
          message:
            `Share this sign-in link with the user, then ${ASK_USER_DONE_STEP}. When they answer, call mcp_auth_confirm.`,
        };
      }
      const message =
        isRecord(body) && typeof body.error === "string" ? body.error : `HTTP ${res.status}`;
      return { status: "error" as const, url: null, message };
    },
  });

  const confirm = createTool({
    id: MCP_AUTH_CONFIRM_TOOL_ID,
    description:
      "Check whether the user finished the MCP server sign-in started by mcp_auth_setup. Call AFTER the user says they authorized. Non-blocking: reports ok / pending.",
    inputSchema: z.object({
      client: z
        .string()
        .min(1)
        .optional()
        .describe("MCP client id to check. Optional when the agent has exactly one."),
    }),
    outputSchema: z.object({
      status: z.enum(["ok", "pending", "error"]),
      message: z.string(),
    }),
    execute: async (input, context) => {
      const picked = resolveClientId(
        typeof (input as { client?: unknown })?.client === "string"
          ? ((input as { client: string }).client)
          : undefined,
      );
      if (!picked.ok) return { status: "error" as const, message: picked.message };
      const apiUrl = env.agentOsApiUrl;
      if (!apiUrl) {
        return {
          status: "error" as const,
          message: "The control plane is not configured on this runtime (missing APP_URL).",
        };
      }
      const ref = await oauthRefFor(editor, picked.id);
      if (!ref) {
        return {
          status: "error" as const,
          message: `MCP client "${picked.id}" has no OAuth connection configured on this runtime.`,
        };
      }
      const scope = scopeFromContext(context);
      // "Did it work?" is simply "can the control plane mint a token for THIS
      // agent?" — the same call every MCP request makes.
      let res: Response;
      try {
        res = await callAgentOsApi(`${apiUrl}/api/runtime/mcp-oauth/token`, env.gatewaySecret, {
          tenantId: env.tenantId,
          ref,
          agentSlug,
          ...(scope.ownerUserId ? { ownerUserId: scope.ownerUserId } : {}),
        });
      } catch (err) {
        return {
          status: "error" as const,
          message: `Could not reach the control plane: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
      if (res.ok) {
        await evictFor(picked.id);
        return {
          status: "ok" as const,
          message: `Authorized. ${RETRY_OR_CONTINUE}`,
        };
      }
      if (res.status === 404 || res.status === 409) {
        return {
          status: "pending" as const,
          message:
            `Not authorized yet. Ask the user to finish the sign-in (or run mcp_auth_setup again for a fresh link), then ${ASK_USER_DONE_STEP}. When they answer, call mcp_auth_confirm again.`,
        };
      }
      const body = await readJson(res);
      const message =
        isRecord(body) && typeof body.error === "string" ? body.error : `HTTP ${res.status}`;
      return { status: "error" as const, message };
    },
  });

  return { [MCP_AUTH_SETUP_TOOL_ID]: setup, [MCP_AUTH_CONFIRM_TOOL_ID]: confirm };
}
