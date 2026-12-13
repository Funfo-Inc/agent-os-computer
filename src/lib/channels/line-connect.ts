import "server-only";

import { loadTenantRuntime, RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

import {
  lineChannelStatusFromRow,
  type LineChannelRow,
  type LineChannelStatus,
  type LineDmPolicy,
} from "./line-channel-status";

export type { LineChannelStatus, LineDmPolicy };

/**
 * Connecting an agent to a LINE Official Account, shared by the two places a
 * person does it: the agent's Channels tab (`/api/agents/:id/channels`) and the
 * LINE connection card (the `line` lane: the in-chat card, the composer chip and
 * the Connections tab, `/api/admin/tenants/:id/connections/line`).
 *
 * Both paths store the same `channel_connections` row, so connecting in one
 * place shows as connected in the other. LINE has no sign-in that hands over an
 * Official Account: the person pastes the channel's secret and access token,
 * the agent computer checks them with LINE, keeps them, and points the
 * channel's webhook at itself.
 */

/** Runtime's LINE bot identity (apps/mastra-runtime line-adapter.ts). */
type LineBotInfo = {
  userId: string;
  basicId: string;
  displayName: string;
  pictureUrl: string | null;
};

/** Runtime's register result (apps/mastra-runtime line-register.ts). */
type LineRegisterResult = {
  bot: LineBotInfo;
  webhookUrl: string;
  webhookSet: boolean;
};

export type LineConnection = {
  platform: "line";
  status: "active";
  displayName: string;
  externalAppId: string;
  avatarUrl: string | null;
  dmPolicy: LineDmPolicy;
  webhookUrl: string;
  webhookSet: boolean;
};

export type LineConnectResult =
  | { ok: true; connection: LineConnection }
  | { ok: false; error: string; status: number };

export async function connectLineChannel(input: {
  tenantId: string;
  agentSlug: string;
  channelSecret: unknown;
  channelAccessToken: unknown;
  dmPolicy: unknown;
  connectedByEmail: string | null;
  connectedByUserId: string;
}): Promise<LineConnectResult> {
  const channelSecret = typeof input.channelSecret === "string" ? input.channelSecret.trim() : "";
  const channelAccessToken =
    typeof input.channelAccessToken === "string" ? input.channelAccessToken.trim() : "";
  if (!channelSecret || !channelAccessToken) {
    return { ok: false, error: "channelSecret and channelAccessToken are required", status: 400 };
  }
  const dmPolicy: LineDmPolicy = input.dmPolicy === "open" ? "open" : "paired";

  // The webhook URL the LINE channel must POST to — built from the stable
  // runtime URL (survives sleep; changes only on re-provision).
  const runtimeRecord = await loadTenantRuntime(input.tenantId);
  if (!runtimeRecord.runtimeUrl) {
    return {
      ok: false,
      error: "this agent computer's runtime has no public URL yet — provision it first",
      status: 409,
    };
  }
  const webhookUrl = `${runtimeRecord.runtimeUrl.replace(/\/$/, "")}/api/agents/${encodeURIComponent(input.agentSlug)}/channels/line/webhook`;

  let result: LineRegisterResult;
  try {
    result = await tenantRuntimeApi<LineRegisterResult>(
      input.tenantId,
      "/admin/channels/line/register",
      {
        method: "POST",
        body: JSON.stringify({
          agentSlug: input.agentSlug,
          channelSecret,
          channelAccessToken,
          webhookUrl,
          dmPolicy,
        }),
        // Active: connecting must wake the runtime to validate + store creds.
        passive: false,
      },
    );
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 503 && err.bodyText.includes("asleep")) {
      return {
        ok: false,
        error: "agent computer is starting up — try connecting again in a moment",
        status: 503,
      };
    }
    // A 404 means the runtime image predates the LINE routes — mixed-version
    // window between control-plane deploy and tenant image update.
    if (err instanceof RuntimeHttpError && err.status === 404) {
      return {
        ok: false,
        error: "This agent computer doesn't support LINE yet — update it to the latest version first.",
        status: 409,
      };
    }
    const message =
      err instanceof RuntimeHttpError && err.bodyText
        ? runtimeErrorText(err.bodyText)
        : err instanceof Error
          ? err.message
          : String(err);
    // 422 from the register route = LINE rejected the pasted token.
    const status = err instanceof RuntimeHttpError && err.status === 422 ? 422 : 502;
    return { ok: false, error: message, status };
  }

  // Registration is synchronous: success means the adapter is live. NO
  // always-on pin — webhooks wake a scaled-to-zero runtime on their own.
  const externalAppId = result.bot.basicId || result.bot.userId;
  const metadata: Record<string, Json> = {
    displayName: result.bot.displayName,
    ...(result.bot.pictureUrl ? { avatarUrl: result.bot.pictureUrl } : {}),
    dmPolicy,
    webhookUrl: result.webhookUrl,
    webhookSet: result.webhookSet,
    ...(input.connectedByEmail ? { connectedBy: input.connectedByEmail } : {}),
    connectedByUserId: input.connectedByUserId,
  };
  await supabaseAdmin()
    .from("channel_connections")
    .upsert(
      {
        tenant_id: input.tenantId,
        agent_slug: input.agentSlug,
        platform: "line",
        status: "active",
        external_app_id: externalAppId,
        metadata,
      },
      { onConflict: "tenant_id,agent_slug,platform" },
    );

  return {
    ok: true,
    connection: {
      platform: "line",
      status: "active",
      displayName: result.bot.displayName,
      externalAppId,
      avatarUrl: result.bot.pictureUrl,
      dmPolicy,
      webhookUrl: result.webhookUrl,
      webhookSet: result.webhookSet,
    },
  };
}

export async function getLineChannelStatus(
  tenantId: string,
  agentSlug: string,
): Promise<LineChannelStatus> {
  const { data, error } = await supabaseAdmin()
    .from("channel_connections")
    .select("status, external_app_id, metadata, updated_at")
    .eq("tenant_id", tenantId)
    .eq("agent_slug", agentSlug)
    .eq("platform", "line")
    .maybeSingle<LineChannelRow>();
  if (error) throw new Error(`LINE channel lookup failed: ${error.message}`);
  return lineChannelStatusFromRow(data ?? null);
}

/**
 * Disconnect the agent's LINE channel: the agent computer drops the stored
 * credentials, then the row reads disabled. Same order and best-effort runtime
 * call as the Channels tab's disconnect, so an unreachable computer still
 * leaves the row matching what the person asked for.
 */
export async function disconnectLineChannel(tenantId: string, agentSlug: string): Promise<void> {
  try {
    await tenantRuntimeApi(tenantId, "/admin/channels/line/disconnect", {
      method: "POST",
      body: JSON.stringify({ agentSlug }),
      passive: false,
    });
  } catch (err) {
    if (!(err instanceof RuntimeHttpError) || err.status !== 404) {
      const message =
        err instanceof RuntimeHttpError && err.bodyText
          ? runtimeErrorText(err.bodyText)
          : err instanceof Error
            ? err.message
            : String(err);
      console.warn(`LINE channel disconnect runtime call failed for ${agentSlug}: ${message}`);
    }
  }
  await supabaseAdmin()
    .from("channel_connections")
    .update({ status: "disabled" })
    .eq("tenant_id", tenantId)
    .eq("agent_slug", agentSlug)
    .eq("platform", "line");
}

/** The runtime returns `{ error: "..." }` JSON on provider failures. */
function runtimeErrorText(bodyText: string): string {
  try {
    const parsed = JSON.parse(bodyText) as { error?: unknown };
    if (typeof parsed.error === "string") return parsed.error;
  } catch {
    // not JSON
  }
  return bodyText.slice(0, 300);
}
