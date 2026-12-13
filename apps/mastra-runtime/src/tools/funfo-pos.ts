import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";
import { isRecord, readJson } from "./common.js";

export const FUNFO_POS_DAILY_SALES_TOOL_ID = "funfo_pos_daily_sales";

// The reconciliation source of truth. The POS credential is org-scoped (its
// token can read EVERY store of the chain), so it never lives on the runtime:
// this tool is a thin client for the control-plane proxy
// (/api/runtime/funfo-pos/matrix), which holds the agent's stored credential,
// calls the POS API, and enforces per-user store scoping before data comes
// back — members get exactly the store registered under their sign-in email,
// owners/admins get the whole org (or an explicit store_emails selection).
// The credential itself is entered on the agent's page (Connections tab →
// "Connect funfo POS" card); never accept it in chat.

const POS_PROXY_TIMEOUT_MS = 60_000;

type PosToolScope = { agentSlug?: string; userId?: string; ownerUserId?: string };

function scopeFromContext(context: unknown): PosToolScope {
  const rc = (context as { requestContext?: { get?: (k: string) => unknown } } | undefined)
    ?.requestContext;
  const agentSlug = rc?.get?.("agent_slug");
  const userId = rc?.get?.("user_id");
  const owner = rc?.get?.("owner_user_id");
  return {
    ...(typeof agentSlug === "string" ? { agentSlug } : {}),
    ...(typeof userId === "string" ? { userId } : {}),
    ...(typeof owner === "string" ? { ownerUserId: owner } : {}),
  };
}

const matrixShape = z
  .object({
    orgId: z.string(),
    beginDate: z.string(),
    endDate: z.string(),
    columns: z.array(
      z.object({
        key: z.string(),
        label: z.string(),
        total: z.number().describe("Org/selection-wide total for this payment method, integer yen."),
        cash: z.boolean().describe("True for the cash method (pinned first)."),
      }),
    ),
    methodTotalPercents: z.record(z.string(), z.number()),
    grandTotal: z.number(),
    rows: z.array(
      z.object({
        storeEmail: z.string(),
        storeName: z.string(),
        total: z.number(),
        cells: z
          .record(
            z.string(),
            z.object({
              amount: z.number().nullable(),
              percent: z.number().nullable(),
            }),
          )
          .describe("Keyed by columns[].key; a null cell = no sales on that method."),
      }),
    ),
  })
  .passthrough();

export const funfoPosDailySalesTool = createTool({
  id: FUNFO_POS_DAILY_SALES_TOOL_ID,
  description:
    "Fetch per-store, per-payment-method sales totals from the funfo POS system (the reconciliation source of truth) for a business date or a short range. Store scoping is enforced by the platform: members get the store registered under their sign-in email, agent computer admins get the whole organization (and only they may pass store_emails). Needs the agent's funfo POS connection — show the connect card in chat with `request_connection` (lane 'funfo-pos'), or point at this agent's Connections tab; if the tool says it is not connected, ask the user for the POS totals manually instead of failing the task, and never accept POS credentials as chat messages.",
  inputSchema: z.object({
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
      .describe("Business date to fetch, YYYY-MM-DD."),
    end_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "end_date must be YYYY-MM-DD")
      .optional()
      .describe("Optional range end (inclusive, max 31 days). Omit for a single day."),
    store_emails: z
      .array(z.string().min(1))
      .optional()
      .describe(
        "Explicit store selection by registered store email — agent computer owners/admins only; member calls are scoped to their own store automatically.",
      ),
  }),
  outputSchema: z.object({
    org_id: z.string(),
    scope: z
      .enum(["own_store", "org_wide", "explicit"])
      .describe("The store scoping the platform applied to this call."),
    matched_store_email: z
      .string()
      .nullable()
      .describe("On own_store scope: the caller's store email the data was filtered to."),
    matrix: matrixShape.describe("The POS payment matrix, verbatim from the POS system."),
  }),
  execute: async (input, context) => {
    const env = loadEnv();
    const scope = scopeFromContext(context);
    if (!env.agentOsApiUrl) {
      throw new Error(
        "The platform API is not reachable from this agent computer (missing app URL) — ask the user for the day's POS totals per channel and note the POS side was manual.",
      );
    }
    if (!scope.agentSlug) {
      throw new Error("Could not resolve the executing agent for the POS request.");
    }

    let res: Response;
    try {
      res = await callAgentOsApi(
        `${env.agentOsApiUrl}/api/runtime/funfo-pos/matrix`,
        env.gatewaySecret,
        {
          tenantId: env.tenantId,
          agentSlug: scope.agentSlug,
          ...(scope.userId ? { userId: scope.userId } : {}),
          ...(scope.ownerUserId ? { ownerUserId: scope.ownerUserId } : {}),
          beginDate: input.date,
          ...(input.end_date ? { endDate: input.end_date } : {}),
          ...(input.store_emails && input.store_emails.length > 0
            ? { storeEmails: input.store_emails }
            : {}),
        },
        { timeoutMs: POS_PROXY_TIMEOUT_MS },
      );
    } catch (err) {
      throw new Error(
        `Could not reach the platform for the POS check: ${
          err instanceof Error ? err.message : String(err)
        }. Fall back to asking the user for the day's POS totals.`,
      );
    }

    const body = await readJson(res);
    if (res.ok && isRecord(body) && typeof body.orgId === "string") {
      return {
        org_id: body.orgId,
        scope: (body.scope === "org_wide" || body.scope === "explicit"
          ? body.scope
          : "own_store") as "own_store" | "org_wide" | "explicit",
        matched_store_email:
          typeof body.matchedStoreEmail === "string" ? body.matchedStoreEmail : null,
        matrix: body.matrix as z.infer<typeof matrixShape>,
      };
    }

    const code = isRecord(body) && typeof body.code === "string" ? body.code : null;
    const detail = isRecord(body) && typeof body.error === "string" ? body.error : `HTTP ${res.status}`;
    switch (code ?? res.status) {
      case "not_connected":
      case 404:
        throw new Error(
          'This agent has no funfo POS connection yet. Ask the user to open this agent\'s page and enter the organization\'s POS credentials on the "Connect funfo POS" card (do NOT accept the credentials in chat). Until then, ask the user for the day\'s POS totals per channel and note in the recorded result that the POS side was provided manually.',
        );
      case "not_configured":
      case 503:
        throw new Error(
          "The POS API is not configured on this platform deployment yet. Ask the user for the day's POS totals per channel and note in the recorded result that the POS side was provided manually.",
        );
      case "org_mismatch":
      case 409:
        throw new Error(
          `The POS connection needs to be re-verified (${detail}). Show the reconnect card in this chat with \`request_connection\` (lane 'funfo-pos'), or ask the user to reconnect from this agent's Connections tab; use manually provided POS totals meanwhile.`,
        );
      case "no_matching_store":
      case 422:
        throw new Error(
          `${detail}. This is a setup problem, not an empty business day — the member's sign-in email must match the store's registered email in the POS system. Use manually provided POS totals for this run.`,
        );
      case "store_selection_forbidden":
        throw new Error(
          "store_emails is limited to agent computer owners/admins — retry without it; your call is automatically scoped to the caller's own store.",
        );
      default:
        throw new Error(`funfo POS request failed: ${detail}`);
    }
  },
});
