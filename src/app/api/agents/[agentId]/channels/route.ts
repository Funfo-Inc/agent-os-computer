import { after, NextResponse, type NextRequest } from "next/server";

import { agentAvatarPng } from "@/lib/agents/avatar-png";
import type { TenantRole } from "@/lib/agents/run-access";
import { canEditAgentBySlug, canReadAgentChannelsBySlug } from "@/lib/api/agent-edit-guard";
import { currentTenant } from "@/lib/api/current-tenant";
import { isLocalEdition } from "@/lib/local-edition";
import { larkCanReconnect, larkHasCurrentBot, larkMetadataWithoutError } from "@/lib/channels/lark-connection";
import { connectLineChannel } from "@/lib/channels/line-connect";
import { ensureReceptionProject, loadReceptionAgent } from "@/lib/reception/project";
import { loadTenantRuntime, RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";
import { ALWAYS_ON_PLATFORMS } from "@/lib/runtime/always-on-channels";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";
import { agentRefFilter } from "@/lib/agents/agent-ref";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// connect() creates a Slack app via the manifest API and may wake a
// scaled-to-zero runtime first (cold start) — give it room.
export const maxDuration = 200;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** The commands switch, sent to an agent computer older than 0.295.0, which ignores it. */
const VISITOR_COMMANDS_NEEDS_UPDATE_ERROR =
  "This agent computer can't run commands for people outside the team yet. Update it to the latest version first.";

/** The Slack channel-messages switch, sent to an agent computer older than 0.325.0, which has no such setting. */
const SLACK_CHANNEL_MESSAGES_NEEDS_UPDATE_ERROR =
  "This agent computer can't read recent channel messages yet. Update it to the latest version first.";

/** The LINE groups switch, sent to an agent computer older than 0.296.0, which ignores it. */
const LINE_GROUPS_NEEDS_UPDATE_ERROR =
  "This agent computer can't answer in LINE groups yet. Update it to the latest version first.";

type Params = { params: Promise<{ agentId: string }> };

// Platforms the API accepts. Slack uses the runtime's @mastra/slack OAuth
// provider; Lark uses the per-agent WebSocket adapter (scan-to-create QR +
// always-on); LINE uses the per-agent webhook adapter (pasted Messaging API
// creds, sleep-friendly); Teams uses the per-agent webhook adapter too (pasted
// Entra app creds, BYO bot, sleep-friendly); iMessage uses the per-agent
// webhook adapter over a Photon project (pasted project ID + secret,
// sleep-friendly); Discord uses the per-agent Gateway adapter (pasted bot token,
// BYO bot, always-on like Lark); WeChat uses ClawBot's iLink long-poll (QR
// login like Lark, always-on); email uses the per-agent webhook adapter over an
// AgentMail inbox (pasted API key + address, sleep-friendly). (The public web chat widget is served by the
// serverless API lane, not a runtime channel adapter.)
const SUPPORTED_PLATFORMS = new Set([
  "slack",
  "lark",
  "line",
  "voice",
  "teams",
  "imessage",
  "discord",
  "wechat",
  "email",
]);

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The runtime keys agents by SLUG (`mastra.addAgent(agent, slug)` →
 * `SlackProvider.connect(agentId)` resolves that slug). The agent-detail UI
 * passes the slug as `:agentId`, but we resolve through the `agents` table so a
 * DB id also works — and so we never hand the runtime a value that doesn't map
 * to a registered agent.
 */
async function resolveAgentSlug(
  tenantId: string,
  value: string,
): Promise<string | null> {
  const admin = supabaseAdmin();
  // `id.eq.<value>` errors on a non-UUID (invalid uuid syntax), so only widen
  // the filter to the id column when the value looks like one.
  const filter = agentRefFilter(value);
  const { data } = await admin
    .from("agents")
    .select("slug")
    .eq("tenant_id", tenantId)
    .or(filter)
    .maybeSingle<{ slug: string }>();
  return data?.slug ?? null;
}

/**
 * Who may wire an agent up to a messaging platform.
 *
 * A channel is part of the agent's own config — where it can be reached — so
 * this follows the same per-agent edit rule as `PATCH /api/agents/[agentId]`
 * (see `src/lib/agents/edit-access.ts`): the agent's owner and its
 * collaborators, **whatever their workspace role**, plus workspace
 * owners/admins on workspace-shared agents. Connecting is deliberately NOT a
 * workspace-admin action: a member who owns an agent must be able to put it in
 * Slack / Lark / LINE themselves, exactly as they can change its instructions.
 *
 * The credentials involved are that agent's alone (its own Slack App-Config
 * chain, its own Lark app, its own LINE channel), so the blast radius of a
 * member connecting their own agent stops at that agent.
 *
 * Returns a 403 response to return as-is, or `null` when the caller may edit.
 */
async function forbiddenUnlessAgentEditable(
  tenant: { tenantId: string; userId: string; role: TenantRole },
  slug: string,
  action: string,
): Promise<Response | null> {
  const canEdit = await canEditAgentBySlug({
    tenantId: tenant.tenantId,
    agentSlug: slug,
    userId: tenant.userId,
    callerRole: tenant.role,
  });
  if (canEdit) return null;
  return NextResponse.json(
    { error: `only this agent's owner or collaborators can ${action}` },
    { status: 403, headers: NO_STORE },
  );
}

// Minimal mirrors of the runtime's @mastra/core channel contracts. The control
// plane can't import the runtime-only package, so we restate just the fields we
// read. Kept in sync with apps/mastra-runtime SlackProvider responses.
type ChannelConnectResult =
  | { type: "oauth"; authorizationUrl: string; installationId: string }
  | { type: "deep_link"; url: string; installationId: string }
  | { type: "immediate"; installationId: string };

type ChannelInstallationInfo = {
  id: string;
  platform: string;
  agentId: string;
  status: "active" | "pending";
  displayName?: string;
};

type ChannelConnectionView = {
  platform: string;
  status: string;
  displayName: string | null;
  externalAppId: string | null;
  updatedAt: string | null;
  // Lark only: the scan-to-create QR URL while a registration handshake is live.
  qrUrl?: string | null;
  // Seconds the live QR stays valid (Lark, while awaiting the scan).
  expireIn?: number | null;
  // Provider failure detail, surfaced under the card when status is `error`.
  lastError?: string | null;
  // Lark only: the agent computer is still retrying this failure by itself.
  retrying?: boolean;
  // Lark/Slack: the connected bot app's identity — avatar as shown in the
  // platform, and who connected it. displayName carries the bot's name;
  // externalAppId the minted app id (Lark `cli_…`, Slack `A…`).
  avatarUrl?: string | null;
  // Lark only: the brand the app lives on ("lark" | "feishu").
  domain?: string | null;
  connectedBy?: string | null;
  // Slack only: the workspace the app is installed into — distinct from
  // displayName, which is the bot's own name.
  teamName?: string | null;
  // LINE / iMessage: who may DM the agent ("paired" | "open"). LINE also
  // carries the webhook URL the operator may need to paste into the LINE
  // Developers Console.
  dmPolicy?: string | null;
  // LINE / iMessage, open to anyone: a visitor's turn may run commands, in a
  // sandbox holding only their own folder and the agent's Lark bot sign-in
  // (docs/channels/visitor-turns.md).
  visitorCommands?: boolean;
  // LINE only: the agent answers @-mentions in LINE groups the account is in
  // (docs/channels/line-official-account.md).
  groups?: boolean;
  // Slack only: a mention in a channel brings the channel's recent messages
  // with it, and the agent may read further back (docs/integrations/channels.md).
  // Absent until the agent computer has reported it (0.325.0), so the card
  // shows no switch for a computer that has no such setting.
  channelMessages?: boolean;
  webhookUrl?: string | null;
  // iMessage only: "shared" (Photon's shared pool — each person texts their
  // own assigned number) | "dedicated" (everyone texts externalAppId).
  lineType?: string | null;
  // Teams only: the Entra tenant the bot app lives in and its app type
  // ("SingleTenant" | "MultiTenant"); externalAppId carries the Entra app id.
  tenantId?: string | null;
  appType?: string | null;
  // Discord only: the "add to server" link for the bot (externalAppId carries
  // the Discord application id).
  inviteUrl?: string | null;
  // WeChat only, while the QR handshake waits on the phone: WeChat showed a
  // number the person must type into the card, and whether the last one was
  // wrong.
  needsCode?: boolean;
  codeRejected?: boolean;
  // WeChat only: the QR was scanned and WeChat waits for the phone to confirm.
  scanned?: boolean;
};

// Runtime's WeChat login handshake (apps/mastra-runtime wechat-register.ts).
type WechatRegistration = {
  status: "awaiting_scan" | "scanned" | "needs_code" | "completed" | "error";
  qrUrl?: string;
  expireIn?: number;
  codeRejected?: boolean;
  error?: string;
  /**
   * A receive failure on a live connection (the runtime clears it on its next
   * good poll), not a failed handshake — shown on the card, never persisted,
   * or the stored row would stay `error` after the runtime recovered.
   */
  transient?: boolean;
};

// Runtime's Discord registration result (apps/mastra-runtime
// discord-register.ts). Carries the bot identity — never the token.
type DiscordRegisterResult = {
  bot: { applicationId: string; name: string; avatarUrl: string | null; inviteUrl: string };
};

// Runtime's email registration result (apps/mastra-runtime email-register.ts).
// Carries the inbox identity, never the API key.
type EmailRegisterResult = {
  inboxId: string;
  email: string;
  displayName: string | null;
  webhookUrl: string;
};

// Runtime's iMessage registration result (apps/mastra-runtime
// imessage-register.ts). Carries the line setup — never the Photon secret.
type ImessageRegisterResult = {
  lineType: "shared" | "dedicated";
  phoneNumber: string | null;
  webhookUrl: string;
};

// Runtime's Teams registration result (apps/mastra-runtime teams-register.ts).
// Carries the bot identity — never the client secret.
type TeamsRegisterResult = {
  bot: {
    appId: string;
    tenantId: string | null;
    appType: "SingleTenant" | "MultiTenant";
    displayName: string;
  };
  webhookUrl: string;
};

// Runtime's voice registration result (apps/mastra-runtime voice/register.ts).
// Carries the number and what it was pointed at — never the Twilio credentials.
type VoiceRegisterResult = {
  phoneNumber: string;
  friendlyName: string | null;
  accountSid: string;
  webhookUrl: string;
  webhookSet: boolean;
};

// Runtime's Slack bot identity (apps/mastra-runtime slack-bot-info.ts) — the
// safe subset of the stored install; never carries tokens.
type SlackBotInfo = {
  appId: string;
  botUserId: string;
  name: string | null;
  avatarUrl: string | null;
  teamId: string;
  teamName: string | null;
};

// Runtime's register-flow Slack state (apps/mastra-runtime slack-register.ts):
// the agent_view path that replaced the legacy provider for new connections.
type SlackAgentStatus = {
  socket?: { connected: boolean; error: string | null };
  registered: boolean;
  installed: boolean;
  enabled: boolean;
  /** From 0.325.0: the agent reads a channel's recent messages when mentioned there. */
  channelMessages?: boolean;
  appId: string | null;
  teamId: string | null;
  teamName: string | null;
  bot: { botUserId: string; name: string | null; avatarUrl: string | null } | null;
};

type SlackRegisterResult = {
  appId: string;
  authorizationUrl: string;
  reusedApp: boolean;
};

// Runtime's Lark bot identity (apps/mastra-runtime lark-bot-info.ts).
type LarkBotInfo = {
  name: string;
  avatarUrl: string | null;
  openId: string | null;
};

// Runtime's Lark registration state (apps/mastra-runtime lark-register.ts).
type LarkRegistration = {
  status: "pending" | "awaiting_scan" | "completed" | "error" | "expired";
  qrUrl?: string;
  expireIn?: number;
  error?: string;
  appId?: string;
  domain?: "lark" | "feishu";
  bot?: LarkBotInfo | null;
  /** A connect failure the agent computer is still retrying by itself (≥ 0.214.0). */
  retrying?: boolean;
};

// Runtime's answer to POST /admin/channels/lark/reconnect.
type LarkReconnectOutcome = {
  connected: boolean;
  error: string | null;
  retrying: boolean;
};

async function upsertConnection(
  tenantId: string,
  agentSlug: string,
  platform: string,
  status: string,
  externalAppId: string | null,
  metadata: Json,
): Promise<void> {
  await supabaseAdmin()
    .from("channel_connections")
    .upsert(
      {
        tenant_id: tenantId,
        agent_slug: agentSlug,
        platform,
        status,
        external_app_id: externalAppId,
        metadata,
      },
      { onConflict: "tenant_id,agent_slug,platform" },
    );
}

function metadataString(metadata: unknown, key: string): string | null {
  if (!metadata || typeof metadata !== "object") return null;
  const value = (metadata as Record<string, unknown>)[key];
  return typeof value === "string" ? value : null;
}

function metadataDisplayName(metadata: unknown): string | null {
  return metadataString(metadata, "displayName");
}

function metadataLastError(metadata: unknown): string | null {
  return metadataString(metadata, "lastError");
}

/** Existing metadata as a spreadable record, so upserts merge instead of wipe. */
function metadataRecord(metadata: unknown): Record<string, Json> {
  return metadata && typeof metadata === "object" && !Array.isArray(metadata)
    ? (metadata as Record<string, Json>)
    : {};
}

/** The bot-identity metadata keys a runtime bot-info payload contributes. */
function botIdentityPatch(
  appId: string | null | undefined,
  domain: string | null | undefined,
  bot: LarkBotInfo | null | undefined,
): Record<string, Json> {
  return {
    ...(bot?.name ? { displayName: bot.name } : {}),
    ...(bot?.avatarUrl ? { avatarUrl: bot.avatarUrl } : {}),
    ...(domain ? { domain } : {}),
    ...(appId ? { appId } : {}),
  };
}

/**
 * Which Slack bot this agent is — resolved from the runtime's stored install
 * (apps/mastra-runtime slack-bot-info.ts). Passive and best-effort: a runtime
 * that is asleep, or an image predating the route, just yields null and the
 * mirror keeps whatever identity it already had.
 */
async function fetchSlackBotInfo(
  tenantId: string,
  agentSlug: string,
): Promise<SlackBotInfo | null> {
  try {
    const body = await tenantRuntimeApi<{ bot?: SlackBotInfo | null }>(
      tenantId,
      `/admin/channels/slack/bot-info?agentSlug=${encodeURIComponent(agentSlug)}`,
    );
    return body.bot ?? null;
  } catch {
    return null;
  }
}

/**
 * Reconcile the mirror against the runtime's Slack state (a passive read —
 * never wakes a sleeping runtime) so a connection that finished its OAuth
 * round-trip flips from `pending` → `active` in the UI. Returns the reconciled
 * Slack view, or null if the runtime is asleep/unreachable or has nothing to
 * report (the caller then falls back to the stored mirror row).
 *
 * Two sources, newest first: the register flow's per-agent status
 * (`/admin/channels/slack/status`, the agent_view path all new connects use),
 * then the legacy provider's installation list for agents connected before the
 * migration. An agent registered under the new flow never falls through to the
 * legacy list — its state is authoritative even mid-OAuth.
 */
async function reconcileSlack(
  tenantId: string,
  agentSlug: string,
  existing: { externalAppId: string | null; metadata: unknown } | null,
): Promise<ChannelConnectionView | null> {
  let agentStatus: SlackAgentStatus | null = null;
  try {
    agentStatus = await tenantRuntimeApi<SlackAgentStatus>(
      tenantId,
      `/admin/channels/slack/status?agentSlug=${encodeURIComponent(agentSlug)}`,
    );
  } catch {
    // Asleep, unreachable, or an image predating the register flow — try the
    // legacy install list below (same failure modes handled there).
  }
  if (agentStatus?.registered) {
    // Disconnected (flag off, install retained for a future re-connect):
    // the stored mirror row — `disabled` — is authoritative.
    if (!agentStatus.enabled && agentStatus.installed) return null;
    const socket = agentStatus.socket;
    const connState = socket?.error ? "error"
      : agentStatus.enabled && agentStatus.installed && (!socket || socket.connected) ? "active" : "pending";
    const metadata: Record<string, Json> = {
      ...metadataRecord(existing?.metadata),
      ...(socket ? { lastError: socket.error } : {}),
      ...(agentStatus.teamName ? { teamName: agentStatus.teamName } : {}),
      ...(agentStatus.bot?.name ? { displayName: agentStatus.bot.name } : {}),
      ...(agentStatus.bot?.avatarUrl ? { avatarUrl: agentStatus.bot.avatarUrl } : {}),
      ...(agentStatus.appId ? { appId: agentStatus.appId } : {}),
      // What the agent holds is what the card shows (0.325.0 reports it).
      ...(typeof agentStatus.channelMessages === "boolean" ? { channelMessages: agentStatus.channelMessages } : {}),
    };
    const externalAppId = agentStatus.appId ?? existing?.externalAppId ?? null;
    await upsertConnection(tenantId, agentSlug, "slack", connState, externalAppId, metadata);
    return {
      platform: "slack",
      status: connState,
      lastError: socket?.error ?? null,
      displayName: metadataDisplayName(metadata),
      externalAppId,
      updatedAt: null,
      avatarUrl: metadataString(metadata, "avatarUrl"),
      teamName: metadataString(metadata, "teamName"),
      connectedBy: metadataString(metadata, "connectedBy"),
      ...slackChannelMessages(metadata),
    };
  }

  if (isLocalEdition()) return null;

  let installations: ChannelInstallationInfo[];
  try {
    const body = await tenantRuntimeApi<{ installations?: ChannelInstallationInfo[] }>(
      tenantId,
      "/slack/installations",
    );
    installations = Array.isArray(body.installations) ? body.installations : [];
  } catch {
    // Asleep (synthetic 503) or unreachable — leave the mirror untouched.
    return null;
  }

  const install = installations.find(
    (item) => item.platform === "slack" && item.agentId === agentSlug,
  );
  if (!install) return null;

  const status = install.status === "active" ? "active" : "pending";
  const needsIdentity =
    status === "active" &&
    (!metadataDisplayName(existing?.metadata) || !metadataString(existing?.metadata, "appId"));
  const bot = needsIdentity ? await fetchSlackBotInfo(tenantId, agentSlug) : null;

  const carried = metadataRecord(existing?.metadata);
  // Rows written before per-agent bot identity stored the WORKSPACE name under
  // `displayName`. Drop it rather than carry it forward — labelling the
  // workspace as the bot's name is worse than showing no name at all.
  if (!bot?.name && carried.displayName === install.displayName) delete carried.displayName;
  const metadata: Record<string, Json> = {
    ...carried,
    // The install list's displayName is the Slack WORKSPACE name, not the bot's.
    ...(install.displayName ? { teamName: install.displayName } : {}),
    ...(bot?.name ? { displayName: bot.name } : {}),
    ...(bot?.avatarUrl ? { avatarUrl: bot.avatarUrl } : {}),
    ...(bot?.appId ? { appId: bot.appId } : {}),
  };
  const externalAppId = bot?.appId ?? existing?.externalAppId ?? null;
  await upsertConnection(tenantId, agentSlug, "slack", status, externalAppId, metadata);
  return {
    platform: "slack",
    status,
    displayName: metadataDisplayName(metadata),
    externalAppId,
    updatedAt: null,
    avatarUrl: metadataString(metadata, "avatarUrl"),
    teamName: metadataString(metadata, "teamName"),
    connectedBy: metadataString(metadata, "connectedBy"),
  };
}

function larkStatus(status: LarkRegistration["status"]): string {
  if (status === "completed") return "active";
  if (status === "awaiting_scan" || status === "pending") return "pending";
  return "error"; // error | expired
}

/**
 * Poll the runtime's in-flight Lark registration and reflect it into the mirror.
 * The registration state is ephemeral (in-memory on the runtime) and only exists
 * DURING a connect handshake — once it completes (or after a runtime restart) the
 * runtime reports `null`, at which point the stored mirror row is authoritative
 * and we leave it untouched. Surfaces the live QR url while awaiting the scan,
 * and persists the minted app's bot identity (name/avatar/app id/brand) once the
 * handshake completes. Metadata merges over the stored row's (`existing`) so a
 * status flip never wipes the connectedBy stamp or an earlier bot identity.
 */
async function reconcileLark(
  tenantId: string,
  agentSlug: string,
  existing: { status: string; externalAppId: string | null; metadata: unknown } | null,
): Promise<ChannelConnectionView | null> {
  let registration: LarkRegistration | null;
  try {
    const body = await tenantRuntimeApi<{ registration?: LarkRegistration | null }>(
      tenantId,
      `/admin/channels/lark/register?agentSlug=${encodeURIComponent(agentSlug)}`,
    );
    registration = body.registration ?? null;
  } catch {
    return null; // asleep / unreachable / route missing → keep the stored mirror
  }
  if (!registration) {
    // No live handshake → the stored mirror wins. Except a stored error on a bot
    // that still exists: the agent computer answered and has no failure to report,
    // so the connection recovered. Left alone, the card would show the old error
    // for good, with Reconnect as the only way out of it.
    return existing && larkCanReconnect(existing)
      ? markLarkConnected(tenantId, agentSlug, existing.externalAppId, existing.metadata)
      : null;
  }

  const status = larkStatus(registration.status);
  const metadata: Record<string, Json> = {
    ...metadataRecord(existing?.metadata),
    ...(registration.error ? { lastError: registration.error } : {}),
    ...botIdentityPatch(registration.appId, registration.domain, registration.bot),
  };
  const externalAppId = registration.appId ?? existing?.externalAppId ?? null;
  await upsertConnection(tenantId, agentSlug, "lark", status, externalAppId, metadata);
  return {
    platform: "lark",
    status,
    displayName: metadataDisplayName(metadata),
    externalAppId,
    updatedAt: null,
    qrUrl: registration.qrUrl ?? null,
    expireIn: registration.expireIn ?? null,
    lastError: registration.error ?? null,
    retrying: registration.retrying === true,
    avatarUrl: metadataString(metadata, "avatarUrl"),
    domain: metadataString(metadata, "domain"),
    connectedBy: metadataString(metadata, "connectedBy"),
  };
}

/** Store a Lark connection as healthy and return what the card shows. */
async function markLarkConnected(
  tenantId: string,
  agentSlug: string,
  externalAppId: string | null,
  storedMetadata: unknown,
): Promise<ChannelConnectionView> {
  const metadata = larkMetadataWithoutError(storedMetadata) as Record<string, Json>;
  await upsertConnection(tenantId, agentSlug, "lark", "active", externalAppId, metadata);
  return {
    platform: "lark",
    status: "active",
    displayName: metadataDisplayName(metadata),
    externalAppId,
    updatedAt: null,
    lastError: null,
    avatarUrl: metadataString(metadata, "avatarUrl"),
    domain: metadataString(metadata, "domain"),
    connectedBy: metadataString(metadata, "connectedBy"),
  };
}

/**
 * Try an agent's existing Lark bot again, without minting a new app. Answers 200
 * either way: a failed attempt is the connection's state, shown on its card, and
 * not a failure of this request.
 */
async function reconnectLarkBot(
  tenantId: string,
  agentSlug: string,
  externalAppId: string,
  storedMetadata: unknown,
): Promise<Response> {
  const call = { method: "POST", body: JSON.stringify({ agentSlug }), passive: false };
  try {
    let outcome: LarkReconnectOutcome;
    try {
      outcome = await tenantRuntimeApi<LarkReconnectOutcome>(tenantId, "/admin/channels/lark/reconnect", call);
    } catch (err) {
      if (!(err instanceof RuntimeHttpError) || err.status !== 404) throw err;
      // An agent computer older than 0.214.0 has no single-bot reconnect. A reload
      // reconnects all its channels; the next read of the listing shows the result.
      await tenantRuntimeApi(tenantId, "/admin/reload", { method: "POST", passive: false });
      return NextResponse.json({ reconnected: true, error: null }, { headers: NO_STORE });
    }
    if (outcome.connected) {
      await markLarkConnected(tenantId, agentSlug, externalAppId, storedMetadata);
    } else {
      await upsertConnection(tenantId, agentSlug, "lark", "error", externalAppId, {
        ...metadataRecord(storedMetadata),
        ...(outcome.error ? { lastError: outcome.error } : {}),
      });
    }
    return NextResponse.json({ reconnected: outcome.connected, error: outcome.error }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 503 && err.bodyText.includes("asleep")) {
      return NextResponse.json(
        { error: "agent computer is starting up — try connecting again in a moment" },
        { status: 503, headers: NO_STORE },
      );
    }
    const message =
      err instanceof RuntimeHttpError && err.bodyText
        ? extractError(err.bodyText)
        : err instanceof Error
          ? err.message
          : String(err);
    return NextResponse.json({ error: message }, { status: 502, headers: NO_STORE });
  }
}

function wechatStatus(status: WechatRegistration["status"]): string {
  if (status === "completed") return "active";
  if (status === "error") return "error";
  return "pending"; // awaiting_scan | scanned | needs_code
}

/**
 * Reflect the runtime's WeChat QR handshake (or, once connected, its receive
 * failures — reported as a synthetic `error` registration) into the mirror,
 * Lark-style. No live handshake and no failure → the stored row is
 * authoritative. Passive: WeChat workspaces run always-on.
 */
async function reconcileWechat(
  tenantId: string,
  agentSlug: string,
  existing: { externalAppId: string | null; metadata: unknown } | null,
): Promise<ChannelConnectionView | null> {
  let registration: WechatRegistration | null;
  try {
    const body = await tenantRuntimeApi<{ registration?: WechatRegistration | null }>(
      tenantId,
      `/admin/channels/wechat/register?agentSlug=${encodeURIComponent(agentSlug)}`,
    );
    registration = body.registration ?? null;
  } catch {
    return null;
  }
  if (!registration) return null;

  const status = wechatStatus(registration.status);
  const metadata: Record<string, Json> = {
    ...metadataRecord(existing?.metadata),
    ...(registration.error ? { lastError: registration.error } : {}),
  };
  // Only a finished handshake is worth persisting; the in-between states live
  // on the runtime and are re-read on every poll. A transient receive failure
  // is view-only (like Discord's gateway error): once the runtime recovers it
  // reports nothing, and the stored `active` row must be what the card shows.
  const finished = registration.status === "completed" || registration.status === "error";
  if (finished && !registration.transient) {
    await upsertConnection(tenantId, agentSlug, "wechat", status, existing?.externalAppId ?? null, metadata);
  }
  return {
    platform: "wechat",
    status,
    displayName: metadataDisplayName(metadata),
    externalAppId: existing?.externalAppId ?? null,
    updatedAt: null,
    qrUrl: registration.qrUrl ?? null,
    expireIn: registration.expireIn ?? null,
    lastError: registration.error ?? null,
    connectedBy: metadataString(metadata, "connectedBy"),
    needsCode: registration.status === "needs_code",
    codeRejected: registration.codeRejected === true,
    scanned: registration.status === "scanned",
  };
}

/**
 * Lazily backfill an active Lark connection's bot identity from the runtime's
 * durable creds (`/admin/channels/lark/bot-info`) — covers connections made
 * before identity was captured at registration time. Passive: never wakes a
 * sleeping runtime (Lark workspaces run always-on anyway), and once the name +
 * app id are persisted the caller's "missing identity" check stops firing.
 */
async function backfillLarkBotIdentity(
  tenantId: string,
  agentSlug: string,
  view: ChannelConnectionView,
  existingMetadata: unknown,
): Promise<ChannelConnectionView> {
  let body: { appId?: string | null; domain?: string | null; bot?: LarkBotInfo | null };
  try {
    body = await tenantRuntimeApi<{
      appId?: string | null;
      domain?: string | null;
      bot?: LarkBotInfo | null;
    }>(tenantId, `/admin/channels/lark/bot-info?agentSlug=${encodeURIComponent(agentSlug)}`);
  } catch {
    return view; // asleep / unreachable / pre-identity image → keep what we have
  }
  if (!body.appId) return view;

  const metadata: Record<string, Json> = {
    ...metadataRecord(existingMetadata),
    ...botIdentityPatch(body.appId, body.domain, body.bot),
  };
  await upsertConnection(tenantId, agentSlug, "lark", view.status, body.appId, metadata);
  return {
    ...view,
    displayName: metadataDisplayName(metadata) ?? view.displayName,
    externalAppId: body.appId,
    avatarUrl: metadataString(metadata, "avatarUrl") ?? view.avatarUrl ?? null,
    domain: metadataString(metadata, "domain") ?? view.domain ?? null,
  };
}

/**
 * The runtime's last Discord Gateway failure for this agent, or null when the
 * session is healthy. Passive: Discord-connected workspaces run always-on, and
 * an unreachable runtime just reports nothing.
 */
async function fetchDiscordGatewayError(tenantId: string, agentSlug: string): Promise<string | null> {
  try {
    const body = await tenantRuntimeApi<{ error?: string | null }>(
      tenantId,
      `/admin/channels/discord/status?agentSlug=${encodeURIComponent(agentSlug)}`,
    );
    return typeof body.error === "string" && body.error ? body.error : null;
  } catch {
    return null;
  }
}

/**
 * Pin the workspace always-on. Lark's WebSocket listener can't survive
 * scale-to-zero, so a Lark-connected runtime must stay up. The actual wake
 * happens when the connect proxy hits the runtime (a non-passive call).
 */
async function ensureAlwaysOn(tenantId: string): Promise<void> {
  await supabaseAdmin()
    .from("workspace_runtimes")
    .update({ auto_sleep_enabled: false })
    .eq("tenant_id", tenantId);
}

/**
 * Undo the always-on pin once the LAST connection that needs it goes away.
 *
 * Counting ALL of ALWAYS_ON_PLATFORMS matters: checking only Lark would let a
 * Lark disconnect put a workspace with a live phone line back to sleep, and the
 * next caller would reach a cold runtime. Best-effort: if the user pinned
 * always-on for another reason they can re-pin it from workspace settings (we
 * have no record of why it was pinned).
 */
async function restoreAutoSleepIfNoAlwaysOnChannel(tenantId: string): Promise<boolean> {
  const { count } = await supabaseAdmin()
    .from("channel_connections")
    .select("platform", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .in("platform", [...ALWAYS_ON_PLATFORMS])
    .neq("status", "disabled");
  if (count && count > 0) return false;
  await supabaseAdmin()
    .from("workspace_runtimes")
    .update({ auto_sleep_enabled: true })
    .eq("tenant_id", tenantId);
  return true;
}

/** GET → the agent's channel connections (mirror rows, live-reconciled). */
export async function GET(req: NextRequest, { params }: Params): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { agentId } = await params;
  const slug = await resolveAgentSlug(tenant.tenantId, agentId);
  if (!slug) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  if (
    !(await canReadAgentChannelsBySlug({
      tenantId: tenant.tenantId,
      agentSlug: slug,
      userId: tenant.userId,
      callerRole: tenant.role,
    }))
  ) {
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }

  const { data: rows } = await supabaseAdmin()
    .from("channel_connections")
    .select("platform, status, external_app_id, metadata, updated_at")
    .eq("tenant_id", tenant.tenantId)
    .eq("agent_slug", slug);

  const byPlatform = new Map<string, ChannelConnectionView>();
  for (const row of rows ?? []) {
    byPlatform.set(row.platform, {
      platform: row.platform,
      status: row.status,
      displayName: metadataDisplayName(row.metadata),
      externalAppId: row.external_app_id,
      updatedAt: row.updated_at,
      // Surface the last provider error for an `error` row (no live handshake).
      lastError: row.status === "error" ? metadataLastError(row.metadata) : null,
      avatarUrl: metadataString(row.metadata, "avatarUrl"),
      domain: metadataString(row.metadata, "domain"),
      connectedBy: metadataString(row.metadata, "connectedBy"),
      teamName: metadataString(row.metadata, "teamName"),
      dmPolicy: metadataString(row.metadata, "dmPolicy"),
      visitorCommands: metadataRecord(row.metadata).visitorCommands === true,
      groups: metadataRecord(row.metadata).groups === true,
      ...(row.platform === "slack" ? slackChannelMessages(row.metadata) : {}),
      webhookUrl: metadataString(row.metadata, "webhookUrl"),
      lineType: metadataString(row.metadata, "lineType"),
      tenantId: metadataString(row.metadata, "tenantId"),
      appType: metadataString(row.metadata, "appType"),
      inviteUrl: metadataString(row.metadata, "inviteUrl"),
    });
  }

  const larkRow = (rows ?? []).find((row) => row.platform === "lark") ?? null;
  const wechatRow = (rows ?? []).find((row) => row.platform === "wechat") ?? null;
  const slackRow = (rows ?? []).find((row) => row.platform === "slack") ?? null;

  // Live-reconcile against the runtime: Slack (completed OAuth → active) and
  // Lark (in-flight scan handshake → pending/QR/active). Both no-op to the
  // stored mirror when the runtime is asleep/unreachable.
  const [slackView, larkView] = await Promise.all([
    reconcileSlack(
      tenant.tenantId,
      slug,
      slackRow
        ? { externalAppId: slackRow.external_app_id, metadata: slackRow.metadata }
        : null,
    ),
    reconcileLark(
      tenant.tenantId,
      slug,
      larkRow
        ? { status: larkRow.status, externalAppId: larkRow.external_app_id, metadata: larkRow.metadata }
        : null,
    ),
  ]);
  if (slackView) byPlatform.set("slack", slackView);
  if (larkView) byPlatform.set("lark", larkView);

  // WeChat: an in-flight QR handshake, or a connected account's receive
  // failure. Skipped for a disconnected row — nothing on the runtime to read.
  if (wechatRow && wechatRow.status !== "disabled") {
    const wechatView = await reconcileWechat(tenant.tenantId, slug, {
      externalAppId: wechatRow.external_app_id,
      metadata: wechatRow.metadata,
    });
    if (wechatView) byPlatform.set("wechat", wechatView);
  }

  // A Discord connect only proves the token; the Gateway session opens
  // afterwards and can still be refused (intent switched off, token reset).
  // Surface the runtime's last failure on the card — view-only, so a
  // recovered session reads as connected again on the next load.
  const discord = byPlatform.get("discord");
  if (discord && discord.status === "active") {
    const failure = await fetchDiscordGatewayError(tenant.tenantId, slug);
    if (failure) byPlatform.set("discord", { ...discord, status: "error", lastError: failure });
  }

  // An active Lark connection that predates identity capture has no bot name /
  // app id yet — resolve it from the runtime's durable creds and persist it.
  const lark = byPlatform.get("lark");
  if (lark && lark.status === "active" && (!lark.displayName || !lark.externalAppId)) {
    byPlatform.set(
      "lark",
      await backfillLarkBotIdentity(tenant.tenantId, slug, lark, larkRow?.metadata),
    );
  }

  // The Teams messaging endpoint for THIS agent, precomputed from the stable
  // runtime URL (a DB read — no runtime call, no wake). Unlike LINE, where the
  // webhook can be set via API after the paste, the Azure Bot's endpoint must
  // be known to the operator BEFORE they register the bot (`teams app create
  // --endpoint …`), so the connect form needs it pre-connect.
  const runtimeRecord = await loadTenantRuntime(tenant.tenantId).catch(() => null);
  const teamsWebhookUrl = runtimeRecord?.runtimeUrl
    ? `${runtimeRecord.runtimeUrl.replace(/\/$/, "")}/api/agents/${encodeURIComponent(slug)}/channels/teams/webhook`
    : null;

  return NextResponse.json(
    { channels: [...byPlatform.values()], teamsWebhookUrl },
    { headers: NO_STORE },
  );
}

/** POST → connect a platform. Returns the OAuth authorization URL for Slack. */
export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  const { agentId } = await params;
  const slug = await resolveAgentSlug(tenant.tenantId, agentId);
  if (!slug) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  const forbidden = await forbiddenUnlessAgentEditable(tenant, slug, "connect channels");
  if (forbidden) return forbidden;

  const body = (await request.json().catch(() => null)) as
    | {
        platform?: unknown;
        returnUrl?: unknown;
        allowedOrigins?: unknown;
        credentials?: unknown;
        dmPolicy?: unknown;
        directMessages?: unknown;
      }
    | null;
  const platform = typeof body?.platform === "string" ? body.platform : "";
  if (!SUPPORTED_PLATFORMS.has(platform)) {
    return NextResponse.json(
      { error: `unsupported channel platform: ${platform || "(none)"}` },
      { status: 400, headers: NO_STORE },
    );
  }

  if (platform === "slack" && isLocalEdition()) {
    const credentials = body?.credentials as { appToken?: unknown; botToken?: unknown } | null;
    if (typeof credentials?.appToken !== "string" || typeof credentials.botToken !== "string") {
      return NextResponse.json({ error: "Enter this Slack app's app-level token and bot token." }, { status: 400, headers: NO_STORE });
    }
    type SocketBot = { appId: string; name: string | null; teamName: string | null };
    let result: { bot: SocketBot };
    try {
      result = await tenantRuntimeApi<{ bot: SocketBot }>(tenant.tenantId, "/admin/channels/slack/socket", {
        method: "POST",
        body: JSON.stringify({ agentSlug: slug, appToken: credentials.appToken.trim(), botToken: credentials.botToken.trim() }),
        passive: false,
      });
    } catch (err) {
      if (err instanceof RuntimeHttpError && err.status === 404) {
        return NextResponse.json({ error: "Update the Mac app to use Slack Socket Mode." }, { status: 409, headers: NO_STORE });
      }
      const status = err instanceof RuntimeHttpError ? err.status : 502;
      const error = err instanceof RuntimeHttpError ? extractError(err.bodyText) : "Could not connect to Slack.";
      return NextResponse.json({ error }, { status, headers: NO_STORE });
    }
    const { bot } = result;
    await upsertConnection(tenant.tenantId, slug, platform, "pending", bot.appId, {
      appId: bot.appId, displayName: bot.name, teamName: bot.teamName, connectedByUserId: tenant.userId,
      ...(tenant.userEmail ? { connectedBy: tenant.userEmail } : {}),
    });
    return NextResponse.json({ bot }, { headers: NO_STORE });
  }

  // --- LINE: synchronous credential paste (no OAuth, no QR handshake) --------
  // Shared with the LINE connection card (the `line` lane), so both store the
  // same row (src/lib/channels/line-connect.ts).
  if (platform === "line") {
    const credentials = (body?.credentials ?? {}) as Record<string, unknown>;
    const connected = await connectLineChannel({
      tenantId: tenant.tenantId,
      agentSlug: slug,
      channelSecret: credentials.channelSecret,
      channelAccessToken: credentials.channelAccessToken,
      dmPolicy: body?.dmPolicy,
      connectedByEmail: tenant.userEmail ?? null,
      connectedByUserId: tenant.userId,
    });
    if (!connected.ok) {
      return NextResponse.json({ error: connected.error }, { status: connected.status, headers: NO_STORE });
    }
    return NextResponse.json({ connection: connected.connection }, { headers: NO_STORE });
  }

  // --- WeChat: ClawBot QR login over the iLink long-poll, always-on --------
  if (platform === "wechat") {
    // Pin always-on FIRST: the receive loop is a long-poll that can't survive
    // scale-to-zero. The register proxy below then wakes the runtime.
    await ensureAlwaysOn(tenant.tenantId);
    let registration: WechatRegistration;
    try {
      const started = await tenantRuntimeApi<{ registration: WechatRegistration }>(
        tenant.tenantId,
        "/admin/channels/wechat/register",
        { method: "POST", body: JSON.stringify({ agentSlug: slug }), passive: false },
      );
      registration = started.registration;
    } catch (err) {
      await restoreAutoSleepIfNoAlwaysOnChannel(tenant.tenantId);
      if (err instanceof RuntimeHttpError && err.status === 503 && err.bodyText.includes("asleep")) {
        return NextResponse.json(
          { error: "agent computer is starting up — try connecting again in a moment" },
          { status: 503, headers: NO_STORE },
        );
      }
      if (err instanceof RuntimeHttpError && err.status === 404) {
        return NextResponse.json(
          {
            error:
              "This agent computer doesn't support WeChat yet — update it to the latest version first.",
          },
          { status: 409, headers: NO_STORE },
        );
      }
      const message =
        err instanceof RuntimeHttpError && err.bodyText
          ? extractError(err.bodyText)
          : err instanceof Error
            ? err.message
            : String(err);
      return NextResponse.json({ error: message }, { status: 502, headers: NO_STORE });
    }
    // A fresh scan may bind a different WeChat: reset the row's identity and
    // stamp who connected it (the member whose WeChat this becomes).
    await upsertConnection(tenant.tenantId, slug, "wechat", wechatStatus(registration.status), null, {
      ...(tenant.userEmail ? { connectedBy: tenant.userEmail } : {}),
      connectedByUserId: tenant.userId,
    });
    return NextResponse.json({ registration }, { headers: NO_STORE });
  }

  // --- Discord: synchronous bot-token paste (BYO bot), always-on like Lark ---
  if (platform === "discord") {
    const credentials = (body?.credentials ?? {}) as Record<string, unknown>;
    const botToken = typeof credentials.botToken === "string" ? credentials.botToken.trim() : "";
    if (!botToken) {
      return NextResponse.json(
        { error: "botToken is required" },
        { status: 400, headers: NO_STORE },
      );
    }

    // Pin always-on BEFORE registering: Discord delivers messages over a
    // Gateway WebSocket only, which can't survive scale-to-zero. The register
    // proxy below then wakes the runtime (non-passive call).
    await ensureAlwaysOn(tenant.tenantId);

    let result: DiscordRegisterResult;
    try {
      result = await tenantRuntimeApi<DiscordRegisterResult>(
        tenant.tenantId,
        "/admin/channels/discord/register",
        {
          method: "POST",
          body: JSON.stringify({ agentSlug: slug, botToken }),
          passive: false,
        },
      );
    } catch (err) {
      // Registration failed, so nothing is holding the pin we just took.
      await restoreAutoSleepIfNoAlwaysOnChannel(tenant.tenantId);
      if (err instanceof RuntimeHttpError && err.status === 503 && err.bodyText.includes("asleep")) {
        return NextResponse.json(
          { error: "agent computer is starting up — try connecting again in a moment" },
          { status: 503, headers: NO_STORE },
        );
      }
      // A 404 means the runtime image predates the Discord routes (the
      // register route answers an unknown agent with 409, not 404).
      if (err instanceof RuntimeHttpError && err.status === 404) {
        return NextResponse.json(
          {
            error:
              "This agent computer doesn't support Discord yet — update it to the latest version first.",
          },
          { status: 409, headers: NO_STORE },
        );
      }
      const message =
        err instanceof RuntimeHttpError && err.bodyText
          ? extractError(err.bodyText)
          : err instanceof Error
            ? err.message
            : String(err);
      // 422 = Discord rejected the token, or the app is missing the Message
      // Content intent / is a public bot (the message says which).
      const status = err instanceof RuntimeHttpError && err.status === 422 ? 422 : 502;
      return NextResponse.json({ error: message }, { status, headers: NO_STORE });
    }

    // The application id is the external identifier; the token never reaches
    // this table.
    await upsertConnection(tenant.tenantId, slug, "discord", "active", result.bot.applicationId, {
      displayName: result.bot.name,
      ...(result.bot.avatarUrl ? { avatarUrl: result.bot.avatarUrl } : {}),
      inviteUrl: result.bot.inviteUrl,
      ...(tenant.userEmail ? { connectedBy: tenant.userEmail } : {}),
      connectedByUserId: tenant.userId,
    });
    return NextResponse.json(
      {
        connection: {
          platform: "discord",
          status: "active",
          displayName: result.bot.name,
          externalAppId: result.bot.applicationId,
          avatarUrl: result.bot.avatarUrl,
          inviteUrl: result.bot.inviteUrl,
        },
      },
      { headers: NO_STORE },
    );
  }

  // --- iMessage: synchronous Photon project paste, like LINE ----------------
  if (platform === "imessage") {
    const credentials = (body?.credentials ?? {}) as Record<string, unknown>;
    const projectId = typeof credentials.projectId === "string" ? credentials.projectId.trim() : "";
    const projectSecret =
      typeof credentials.projectSecret === "string" ? credentials.projectSecret.trim() : "";
    if (!projectId || !projectSecret) {
      return NextResponse.json(
        { error: "projectId and projectSecret are required" },
        { status: 400, headers: NO_STORE },
      );
    }
    const dmPolicy = body?.dmPolicy === "open" ? "open" : "paired";

    // The URL Photon's webhook POSTs to — built from the stable runtime URL
    // (survives sleep; changes only on re-provision). The runtime registers
    // the webhook itself, so the operator never pastes it.
    const runtimeRecord = await loadTenantRuntime(tenant.tenantId);
    if (!runtimeRecord.runtimeUrl) {
      return NextResponse.json(
        { error: "this agent computer's runtime has no public URL yet — provision it first" },
        { status: 409, headers: NO_STORE },
      );
    }
    const webhookUrl = `${runtimeRecord.runtimeUrl.replace(/\/$/, "")}/api/agents/${encodeURIComponent(slug)}/channels/imessage/webhook`;

    let result: ImessageRegisterResult;
    try {
      result = await tenantRuntimeApi<ImessageRegisterResult>(
        tenant.tenantId,
        "/admin/channels/imessage/register",
        {
          method: "POST",
          body: JSON.stringify({ agentSlug: slug, projectId, projectSecret, webhookUrl, dmPolicy }),
          // Active: connecting must wake the runtime to validate + store creds.
          passive: false,
        },
      );
    } catch (err) {
      if (err instanceof RuntimeHttpError && err.status === 503 && err.bodyText.includes("asleep")) {
        return NextResponse.json(
          { error: "agent computer is starting up — try connecting again in a moment" },
          { status: 503, headers: NO_STORE },
        );
      }
      // A 404 means the runtime image predates the iMessage routes —
      // mixed-version window between control-plane deploy and image update.
      // (The register route answers an unknown agent with 409, not 404.)
      if (err instanceof RuntimeHttpError && err.status === 404) {
        return NextResponse.json(
          {
            error:
              "This agent computer doesn't support iMessage yet — update it to the latest version first.",
          },
          { status: 409, headers: NO_STORE },
        );
      }
      // A 400 naming the old fields: an agent computer still on the Linq
      // connector (before 0.215.0).
      if (err instanceof RuntimeHttpError && err.status === 400 && err.bodyText.includes("apiKey")) {
        return NextResponse.json(
          {
            error:
              "This agent computer needs an update before iMessage can connect through Photon — update it to the latest version first.",
          },
          { status: 409, headers: NO_STORE },
        );
      }
      const message =
        err instanceof RuntimeHttpError && err.bodyText
          ? extractError(err.bodyText)
          : err instanceof Error
            ? err.message
            : String(err);
      // 422 from the register route = Photon rejected the project ID/secret.
      const status = err instanceof RuntimeHttpError && err.status === 422 ? 422 : 502;
      return NextResponse.json({ error: message }, { status, headers: NO_STORE });
    }

    // Registration is synchronous: success means the adapter is live. NO
    // always-on pin — Photon retries webhooks briefly while a sleeping runtime
    // wakes. The dedicated number (or the project id, on a shared pool, where
    // every person gets their own number) is the external identifier. No
    // credential reaches this table.
    const lineLabel = result.phoneNumber ?? "Photon shared pool";
    await upsertConnection(tenant.tenantId, slug, "imessage", "active", result.phoneNumber ?? projectId, {
      displayName: lineLabel,
      ...(result.phoneNumber ? { phoneNumber: result.phoneNumber } : {}),
      lineType: result.lineType,
      projectId,
      dmPolicy,
      webhookUrl: result.webhookUrl,
      ...(tenant.userEmail ? { connectedBy: tenant.userEmail } : {}),
      connectedByUserId: tenant.userId,
    });
    return NextResponse.json(
      {
        connection: {
          platform: "imessage",
          status: "active",
          displayName: lineLabel,
          externalAppId: result.phoneNumber ?? projectId,
          dmPolicy,
          lineType: result.lineType,
        },
      },
      { headers: NO_STORE },
    );
  }

  // --- Email: synchronous AgentMail paste, like LINE ------------------------
  if (platform === "email") {
    const credentials = (body?.credentials ?? {}) as Record<string, unknown>;
    const apiKey = typeof credentials.apiKey === "string" ? credentials.apiKey.trim() : "";
    const inbox = typeof credentials.inbox === "string" ? credentials.inbox.trim() : "";
    if (!apiKey || !inbox) {
      return NextResponse.json({ error: "apiKey and inbox are required" }, { status: 400, headers: NO_STORE });
    }
    const runtimeRecord = await loadTenantRuntime(tenant.tenantId);
    if (!runtimeRecord.runtimeUrl) {
      return NextResponse.json(
        { error: "this agent computer's runtime has no public URL yet — provision it first" },
        { status: 409, headers: NO_STORE },
      );
    }
    const webhookUrl = `${runtimeRecord.runtimeUrl.replace(/\/$/, "")}/api/agents/${encodeURIComponent(slug)}/channels/email/webhook`;

    let result: EmailRegisterResult;
    try {
      result = await tenantRuntimeApi<EmailRegisterResult>(tenant.tenantId, "/admin/channels/email/register", {
        method: "POST",
        body: JSON.stringify({ agentSlug: slug, apiKey, inbox, webhookUrl }),
        // Active: connecting must wake the runtime to validate + store creds.
        passive: false,
      });
    } catch (err) {
      if (err instanceof RuntimeHttpError && err.status === 503 && err.bodyText.includes("asleep")) {
        return NextResponse.json(
          { error: "agent computer is starting up — try connecting again in a moment" },
          { status: 503, headers: NO_STORE },
        );
      }
      // A 404 means the runtime image predates the email routes: the
      // mixed-version window between a control-plane deploy and an image update.
      if (err instanceof RuntimeHttpError && err.status === 404) {
        return NextResponse.json(
          { error: "This agent computer doesn't support email yet — update it to the latest version first." },
          { status: 409, headers: NO_STORE },
        );
      }
      const message =
        err instanceof RuntimeHttpError && err.bodyText
          ? extractError(err.bodyText)
          : err instanceof Error
            ? err.message
            : String(err);
      // 422 from the register route = AgentMail rejected the key or the inbox.
      const status = err instanceof RuntimeHttpError && err.status === 422 ? 422 : 502;
      return NextResponse.json({ error: message }, { status, headers: NO_STORE });
    }

    // Registration is synchronous: success means the adapter is live. No
    // credential reaches this table.
    await upsertConnection(tenant.tenantId, slug, "email", "active", result.email, {
      displayName: result.email,
      inboxId: result.inboxId,
      webhookUrl: result.webhookUrl,
      ...(tenant.userEmail ? { connectedBy: tenant.userEmail } : {}),
      connectedByUserId: tenant.userId,
    });
    return NextResponse.json(
      {
        connection: {
          platform: "email",
          status: "active",
          displayName: result.email,
          externalAppId: result.email,
        },
      },
      { headers: NO_STORE },
    );
  }

  // --- Voice: synchronous Twilio credential paste, like LINE ----------------
  if (platform === "voice") {
    const credentials = (body?.credentials ?? {}) as Record<string, unknown>;
    const accountSid =
      typeof credentials.accountSid === "string" ? credentials.accountSid.trim() : "";
    const authToken = typeof credentials.authToken === "string" ? credentials.authToken.trim() : "";
    const phoneNumber =
      typeof credentials.phoneNumber === "string" ? credentials.phoneNumber.trim() : "";
    if (!accountSid || !authToken || !phoneNumber) {
      return NextResponse.json(
        { error: "accountSid, authToken and phoneNumber are required" },
        { status: 400, headers: NO_STORE },
      );
    }

    const runtimeRecord = await loadTenantRuntime(tenant.tenantId);
    if (!runtimeRecord.runtimeUrl) {
      return NextResponse.json(
        { error: "this agent computer's runtime has no public URL yet — provision it first" },
        { status: 409, headers: NO_STORE },
      );
    }
    const base = runtimeRecord.runtimeUrl.replace(/\/$/, "");
    const webhookUrl = `${base}/api/agents/${encodeURIComponent(slug)}/channels/voice/incoming`;

    // Pin always-on BEFORE registering: a phone line that sleeps is not a phone
    // line — a caller will not wait out a cold start, and unlike a webhook there
    // is no retry. The register proxy below then wakes the runtime.
    await ensureAlwaysOn(tenant.tenantId);

    let result: VoiceRegisterResult;
    try {
      result = await tenantRuntimeApi<VoiceRegisterResult>(
        tenant.tenantId,
        "/admin/channels/voice/register",
        {
          method: "POST",
          body: JSON.stringify({ agentSlug: slug, accountSid, authToken, phoneNumber, webhookUrl }),
          passive: false,
        },
      );
    } catch (err) {
      // Registration failed, so nothing is holding the pin we just took.
      await restoreAutoSleepIfNoAlwaysOnChannel(tenant.tenantId);
      if (err instanceof RuntimeHttpError && err.status === 503 && err.bodyText.includes("asleep")) {
        return NextResponse.json(
          { error: "agent computer is starting up — try connecting again in a moment" },
          { status: 503, headers: NO_STORE },
        );
      }
      if (err instanceof RuntimeHttpError && err.status === 404) {
        return NextResponse.json(
          {
            error:
              "This agent computer doesn't support voice yet — update it to the latest version first.",
          },
          { status: 409, headers: NO_STORE },
        );
      }
      const message =
        err instanceof RuntimeHttpError && err.bodyText
          ? extractError(err.bodyText)
          : err instanceof Error
            ? err.message
            : String(err);
      // 422 = Twilio rejected the credentials or does not own the number.
      const status = err instanceof RuntimeHttpError && err.status === 422 ? 422 : 502;
      return NextResponse.json({ error: message }, { status, headers: NO_STORE });
    }

    // The phone number is the external identifier: public, and the thing the UI
    // shows. No credential reaches this table.
    await upsertConnection(tenant.tenantId, slug, "voice", "active", result.phoneNumber, {
      displayName: result.friendlyName ?? result.phoneNumber,
      phoneNumber: result.phoneNumber,
      webhookUrl: result.webhookUrl,
      webhookSet: result.webhookSet,
      ...(tenant.userEmail ? { connectedBy: tenant.userEmail } : {}),
      connectedByUserId: tenant.userId,
    });
    // Every agent that takes calls gets a Reception project — the guide it
    // answers from and the table its messages land in. Idempotent, so a
    // reconnect (or a receptionist that already has one) changes nothing.
    // Off the response path: a failure here only costs the guide until the
    // first message, which creates the project itself.
    const seedReception = async () => {
      try {
        const agent = await loadReceptionAgent(supabaseAdmin(), tenant.tenantId, slug);
        if (agent) await ensureReceptionProject({ tenantId: tenant.tenantId, agent });
      } catch (error) {
        console.warn("[channels/voice] Reception project setup failed", error);
      }
    };
    try {
      after(seedReception);
    } catch {
      void seedReception();
    }
    return NextResponse.json(
      { ok: true, platform: "voice", phoneNumber: result.phoneNumber },
      { headers: NO_STORE },
    );
  }

  // --- Teams: synchronous Entra credential paste (BYO bot), like LINE -------
  if (platform === "teams") {
    const credentials = (body?.credentials ?? {}) as Record<string, unknown>;
    const appId = typeof credentials.appId === "string" ? credentials.appId.trim() : "";
    const appPassword =
      typeof credentials.appPassword === "string" ? credentials.appPassword.trim() : "";
    const tenantIdInput =
      typeof credentials.tenantId === "string" ? credentials.tenantId.trim() : "";
    const appType = credentials.appType === "MultiTenant" ? "MultiTenant" : "SingleTenant";
    if (!appId || !appPassword) {
      return NextResponse.json(
        { error: "appId and appPassword are required" },
        { status: 400, headers: NO_STORE },
      );
    }
    if (appType === "SingleTenant" && !tenantIdInput) {
      return NextResponse.json(
        { error: "tenantId is required for single-tenant apps" },
        { status: 400, headers: NO_STORE },
      );
    }

    // The messaging endpoint the operator's Azure Bot must POST to — built from
    // the stable runtime URL (survives sleep; changes only on re-provision).
    const runtimeRecord = await loadTenantRuntime(tenant.tenantId);
    if (!runtimeRecord.runtimeUrl) {
      return NextResponse.json(
        { error: "this agent computer's runtime has no public URL yet — provision it first" },
        { status: 409, headers: NO_STORE },
      );
    }
    const webhookUrl = `${runtimeRecord.runtimeUrl.replace(/\/$/, "")}/api/agents/${encodeURIComponent(slug)}/channels/teams/webhook`;

    let result: TeamsRegisterResult;
    try {
      result = await tenantRuntimeApi<TeamsRegisterResult>(
        tenant.tenantId,
        "/admin/channels/teams/register",
        {
          method: "POST",
          body: JSON.stringify({
            agentSlug: slug,
            appId,
            appPassword,
            tenantId: tenantIdInput || null,
            appType,
            webhookUrl,
          }),
          // Active: connecting must wake the runtime to validate + store creds.
          passive: false,
        },
      );
    } catch (err) {
      if (err instanceof RuntimeHttpError && err.status === 503 && err.bodyText.includes("asleep")) {
        return NextResponse.json(
          { error: "agent computer is starting up — try connecting again in a moment" },
          { status: 503, headers: NO_STORE },
        );
      }
      // A 404 means the runtime image predates the Teams routes — mixed-version
      // window between control-plane deploy and tenant image update.
      if (err instanceof RuntimeHttpError && err.status === 404) {
        return NextResponse.json(
          { error: "This agent computer doesn't support Teams yet — update it to the latest version first." },
          { status: 409, headers: NO_STORE },
        );
      }
      const message =
        err instanceof RuntimeHttpError && err.bodyText
          ? extractError(err.bodyText)
          : err instanceof Error
            ? err.message
            : String(err);
      // 422 from the register route = Microsoft Entra rejected the credentials.
      const status = err instanceof RuntimeHttpError && err.status === 422 ? 422 : 502;
      return NextResponse.json({ error: message }, { status, headers: NO_STORE });
    }

    // Registration is synchronous: success means the adapter is live. NO
    // always-on pin — webhooks wake a scaled-to-zero runtime on their own.
    // The Entra app id is the external identifier; the client secret never
    // reaches this table.
    await upsertConnection(tenant.tenantId, slug, "teams", "active", result.bot.appId, {
      displayName: result.bot.displayName,
      appId: result.bot.appId,
      ...(result.bot.tenantId ? { tenantId: result.bot.tenantId } : {}),
      appType: result.bot.appType,
      webhookUrl: result.webhookUrl,
      ...(tenant.userEmail ? { connectedBy: tenant.userEmail } : {}),
      connectedByUserId: tenant.userId,
    });
    return NextResponse.json(
      {
        connection: {
          platform: "teams",
          status: "active",
          displayName: result.bot.displayName,
          externalAppId: result.bot.appId,
          tenantId: result.bot.tenantId,
          appType: result.bot.appType,
          webhookUrl: result.webhookUrl,
        },
      },
      { headers: NO_STORE },
    );
  }

  // --- Lark: scan-to-create over a WebSocket adapter (no OAuth redirect) -----
  if (platform === "lark") {
    // A scan mints a new app. An agent that already has a bot gets that bot back
    // instead, whichever surface or stale tab sent this. Replacing it takes
    // Disconnect first. Always-on is left as it is: nothing new is being connected.
    const { data: currentRow } = await supabaseAdmin()
      .from("channel_connections")
      .select("status, external_app_id, metadata")
      .eq("tenant_id", tenant.tenantId)
      .eq("agent_slug", slug)
      .eq("platform", "lark")
      .maybeSingle();
    if (
      currentRow?.external_app_id &&
      larkHasCurrentBot({ status: currentRow.status, externalAppId: currentRow.external_app_id })
    ) {
      return reconnectLarkBot(tenant.tenantId, slug, currentRow.external_app_id, currentRow.metadata);
    }

    // Pin always-on FIRST: the WS listener can't survive scale-to-zero. The
    // register proxy below then wakes the runtime (non-passive call).
    await ensureAlwaysOn(tenant.tenantId);
    let registration: LarkRegistration;
    try {
      const body2 = await tenantRuntimeApi<{ registration: LarkRegistration }>(
        tenant.tenantId,
        "/admin/channels/lark/register",
        { method: "POST", body: JSON.stringify({ agentSlug: slug }), passive: false },
      );
      registration = body2.registration;
    } catch (err) {
      if (err instanceof RuntimeHttpError && err.status === 503 && err.bodyText.includes("asleep")) {
        return NextResponse.json(
          { error: "agent computer is starting up — try connecting again in a moment" },
          { status: 503, headers: NO_STORE },
        );
      }
      const message =
        err instanceof RuntimeHttpError && err.bodyText
          ? extractError(err.bodyText)
          : err instanceof Error
            ? err.message
            : String(err);
      return NextResponse.json({ error: message }, { status: 502, headers: NO_STORE });
    }
    // Fresh registration → fresh Lark app: reset the row's identity (any prior
    // bot name/app id is for an app this scan replaces) and stamp who connected
    // it, so the UI can show "Connected by …" alongside the bot identity.
    await upsertConnection(tenant.tenantId, slug, "lark", larkStatus(registration.status), null, {
      ...(tenant.userEmail ? { connectedBy: tenant.userEmail } : {}),
      connectedByUserId: tenant.userId,
    });
    return NextResponse.json({ registration }, { headers: NO_STORE });
  }

  // The runtime redirects the browser here after OAuth completes. It's the
  // connecting member's own current page (their browser origin), so passing it
  // back just returns them to where they started; validate it parses as a URL.
  let redirectUrl: string | undefined;
  if (typeof body?.returnUrl === "string") {
    try {
      const parsed = new URL(body.returnUrl);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        redirectUrl = parsed.toString();
      }
    } catch {
      redirectUrl = undefined;
    }
  }

  // --- Slack: mint an agent_view app + OAuth install (register flow) --------
  // The agent's pixel avatar (the same art the web app renders) rides along
  // as the minted app's icon. Best-effort at every layer: a render failure
  // here just omits the field, and the runtime never fails a register over an
  // icon upload. An older runtime image ignores the extra field.
  let iconPng: string | undefined;
  try {
    const { data: agentRow } = await supabaseAdmin()
      .from("agents")
      .select("name")
      .eq("tenant_id", tenant.tenantId)
      .eq("slug", slug)
      .maybeSingle<{ name: string | null }>();
    iconPng = agentAvatarPng({ slug, name: agentRow?.name ?? null }).toString("base64");
  } catch {
    iconPng = undefined;
  }
  let register: SlackRegisterResult;
  try {
    register = await tenantRuntimeApi<SlackRegisterResult>(
      tenant.tenantId,
      "/admin/channels/slack/register",
      {
        method: "POST",
        body: JSON.stringify({
          agentSlug: slug,
          ...(redirectUrl ? { returnUrl: redirectUrl } : {}),
          ...(iconPng ? { iconPng } : {}),
          // Who can reach the bot (its Messages tab). Absent = keep what the
          // app has in Slack. An older runtime image ignores the field.
          ...(typeof body?.directMessages === "boolean"
            ? { directMessages: body.directMessages }
            : {}),
        }),
        // Active: connecting must wake the runtime to mint the Slack app.
        passive: false,
      },
    );
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 503 && err.bodyText.includes("asleep")) {
      return NextResponse.json(
        { error: "agent computer is starting up — try connecting again in a moment" },
        { status: 503, headers: NO_STORE },
      );
    }
    // 409 + code from the register route = no usable App-Config chain (never
    // pasted, or a consumed pre-migration chain). Pass the typed code through
    // so the Channels tab opens the setup form, with the runtime's message —
    // it says whether this is first-time setup or a required re-paste.
    if (err instanceof RuntimeHttpError && err.status === 409 && err.bodyText.includes("slack_not_configured")) {
      return NextResponse.json(
        { error: extractError(err.bodyText), code: "slack_not_configured" },
        { status: 409, headers: NO_STORE },
      );
    }
    // A 404 means the runtime image predates the register flow — fall back to
    // the legacy provider connect that image still ships.
    if (err instanceof RuntimeHttpError && err.status === 404) {
      return legacySlackConnect(tenant, slug, redirectUrl);
    }
    const message =
      err instanceof RuntimeHttpError && err.bodyText
        ? extractError(err.bodyText)
        : err instanceof Error
          ? err.message
          : String(err);
    // 422 from the register route = Slack rejected the manifest.
    const status = err instanceof RuntimeHttpError && err.status === 422 ? 422 : 502;
    return NextResponse.json({ error: message }, { status, headers: NO_STORE });
  }

  // The app is minted (or updated in place on a re-connect) but not yet
  // installed — the OAuth round-trip is still ahead, so the row is `pending`
  // until the GET reconcile sees the install land. Reset the row's identity
  // and stamp who connected it.
  await upsertConnection(tenant.tenantId, slug, platform, "pending", register.appId, {
    ...(tenant.userEmail ? { connectedBy: tenant.userEmail } : {}),
    connectedByUserId: tenant.userId,
    appId: register.appId,
  });

  return NextResponse.json(
    { authorizationUrl: register.authorizationUrl },
    { headers: NO_STORE },
  );
}

/**
 * The pre-migration Slack connect: `SlackProvider.connect()` on the runtime
 * mints an assistant_view app and returns its own OAuth URL. Only reachable
 * when the tenant's runtime image predates `/admin/channels/slack/register`
 * — kept so those tenants aren't bricked during the mixed-version window,
 * though Slack may refuse the minted app (assistant_view is closed to new
 * apps), at which point the real fix is a runtime image update.
 */
async function legacySlackConnect(
  tenant: { tenantId: string; userEmail: string | null; userId: string },
  slug: string,
  redirectUrl: string | undefined,
): Promise<Response> {
  let result: ChannelConnectResult & { error?: string };
  try {
    result = await tenantRuntimeApi<ChannelConnectResult & { error?: string }>(
      tenant.tenantId,
      "/slack/connect",
      {
        method: "POST",
        body: JSON.stringify({ agentId: slug, ...(redirectUrl ? { redirectUrl } : {}) }),
        passive: false,
      },
    );
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 503 && err.bodyText.includes("asleep")) {
      return NextResponse.json(
        { error: "agent computer is starting up — try connecting again in a moment" },
        { status: 503, headers: NO_STORE },
      );
    }
    // The provider starts UNconfigured until the workspace saves its own Slack
    // App-Config pair; `connect()` then fails with "SlackProvider is not
    // configured". Surface that as the same typed 409 as the register flow.
    if (
      err instanceof RuntimeHttpError &&
      /not configured/i.test(err.bodyText)
    ) {
      return NextResponse.json(
        {
          error: "This agent computer hasn't set up Slack yet.",
          code: "slack_not_configured",
        },
        { status: 409, headers: NO_STORE },
      );
    }
    // A 404 here means the image predates even the always-mounted provider —
    // the tenant needs a runtime update before Slack works at all.
    if (err instanceof RuntimeHttpError && err.status === 404) {
      return NextResponse.json(
        {
          error:
            "This agent computer doesn't support Slack yet — update it to the latest version first.",
          code: "slack_runtime_outdated",
        },
        { status: 409, headers: NO_STORE },
      );
    }
    const message =
      err instanceof RuntimeHttpError && err.bodyText
        ? extractError(err.bodyText)
        : err instanceof Error
          ? err.message
          : String(err);
    return NextResponse.json({ error: message }, { status: 502, headers: NO_STORE });
  }

  // A fresh connect mints a fresh Slack app: reset the row's identity (any prior
  // bot name/app id belonged to the app this replaces) and stamp who connected
  // it. `external_app_id` stays null until the GET reconcile learns the minted
  // Slack app id — the installation id is a runtime-local handle, not something
  // the mirror or the UI can do anything with.
  await upsertConnection(tenant.tenantId, slug, "slack", "pending", null, {
    ...(tenant.userEmail ? { connectedBy: tenant.userEmail } : {}),
    connectedByUserId: tenant.userId,
  });

  if (result.type === "oauth") {
    return NextResponse.json(
      { authorizationUrl: result.authorizationUrl, installationId: result.installationId },
      { headers: NO_STORE },
    );
  }
  // deep_link / immediate are not used by Slack, but pass them through so a
  // future provider's result still reaches the UI rather than being swallowed.
  return NextResponse.json({ result }, { headers: NO_STORE });
}

/** PATCH → update a connected platform's settings (LINE / iMessage dmPolicy and commands, LINE groups, Slack channel messages). */
export async function PATCH(request: NextRequest, { params }: Params): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  const { agentId } = await params;
  const slug = await resolveAgentSlug(tenant.tenantId, agentId);
  if (!slug) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  const forbidden = await forbiddenUnlessAgentEditable(tenant, slug, "change channel settings");
  if (forbidden) return forbidden;

  const body = (await request.json().catch(() => null)) as
    | { platform?: unknown; dmPolicy?: unknown; visitorCommands?: unknown; groups?: unknown; channelMessages?: unknown }
    | null;
  if (body?.platform === "slack") {
    return patchSlackChannelMessages(tenant.tenantId, slug, body.channelMessages);
  }
  // Whether a visitor's turn on an open line may run commands. Sent only by
  // its own switch; the "who can chat" buttons leave it out, and the agent
  // computer then keeps what it has (off for linked members only).
  const visitorCommands =
    typeof body?.visitorCommands === "boolean" ? body.visitorCommands : undefined;
  // Whether a LINE agent answers @-mentions in groups. Sent only by its own
  // switch; left out, the agent computer keeps what it has.
  const groups = typeof body?.groups === "boolean" ? body.groups : undefined;
  // Both pairing-gated platforms share the dmPolicy setting and route shape.
  const platform = body?.platform === "line" || body?.platform === "imessage" ? body.platform : null;
  if (!platform) {
    return NextResponse.json(
      { error: "only the line, imessage and slack platforms have updatable settings" },
      { status: 400, headers: NO_STORE },
    );
  }
  const dmPolicy =
    body?.dmPolicy === "open" ? "open" : body?.dmPolicy === "paired" ? "paired" : null;
  if (!dmPolicy) {
    return NextResponse.json(
      { error: "dmPolicy must be 'paired' or 'open'" },
      { status: 400, headers: NO_STORE },
    );
  }

  if (groups !== undefined && platform !== "line") {
    return NextResponse.json(
      { error: "only LINE answers in groups" },
      { status: 400, headers: NO_STORE },
    );
  }

  let applied: { visitorCommands?: unknown; groups?: unknown } | null = null;
  try {
    applied = await tenantRuntimeApi<{ visitorCommands?: unknown; groups?: unknown }>(
      tenant.tenantId,
      `/admin/channels/${platform}/config`,
      {
        method: "POST",
        body: JSON.stringify({
          agentSlug: slug,
          dmPolicy,
          ...(visitorCommands === undefined ? {} : { visitorCommands }),
          ...(groups === undefined ? {} : { groups }),
        }),
        // Active: the policy lives in the runtime's agent config.
        passive: false,
      },
    );
  } catch (err) {
    const message =
      err instanceof RuntimeHttpError && err.bodyText
        ? extractError(err.bodyText)
        : err instanceof Error
          ? err.message
          : String(err);
    // 409 = the agent computer can't switch commands on (no command sandbox).
    const status = err instanceof RuntimeHttpError && err.status === 409 ? 409 : 502;
    return NextResponse.json({ error: message }, { status, headers: NO_STORE });
  }
  // What the agent computer holds now is what the card shows. One older than
  // 0.295.0 ignores the setting and doesn't report it: say so rather than
  // show a switch that does nothing.
  const commandsOn = applied?.visitorCommands === true;
  if (visitorCommands === true && !commandsOn) {
    return NextResponse.json(
      { error: VISITOR_COMMANDS_NEEDS_UPDATE_ERROR },
      { status: 409, headers: NO_STORE },
    );
  }
  // Same for LINE groups, from 0.296.0. An older computer never had them on.
  const groupsOn = platform === "line" && applied?.groups === true;
  if (groups === true && !groupsOn) {
    return NextResponse.json(
      { error: LINE_GROUPS_NEEDS_UPDATE_ERROR },
      { status: 409, headers: NO_STORE },
    );
  }

  // Mirror the new policy for the UI (merge over existing metadata).
  const { data: row } = await supabaseAdmin()
    .from("channel_connections")
    .select("status, external_app_id, metadata")
    .eq("tenant_id", tenant.tenantId)
    .eq("agent_slug", slug)
    .eq("platform", platform)
    .maybeSingle();
  await upsertConnection(tenant.tenantId, slug, platform, row?.status ?? "active", row?.external_app_id ?? null, {
    ...metadataRecord(row?.metadata),
    dmPolicy,
    visitorCommands: commandsOn,
    ...(platform === "line" ? { groups: groupsOn } : {}),
  });

  return NextResponse.json(
    { ok: true, dmPolicy, visitorCommands: commandsOn, ...(platform === "line" ? { groups: groupsOn } : {}) },
    { headers: NO_STORE },
  );
}

/** The Slack card's `channelMessages`, once the agent computer has reported it. */
function slackChannelMessages(metadata: unknown): { channelMessages?: boolean } {
  const value = metadataRecord(metadata).channelMessages;
  return typeof value === "boolean" ? { channelMessages: value } : {};
}

/**
 * The Slack card's switch: whether a mention in a channel brings the channel's
 * recent messages with it, and the agent may read further back. Saved on the
 * agent computer; the card shows what it answers.
 */
async function patchSlackChannelMessages(tenantId: string, slug: string, value: unknown): Promise<Response> {
  if (typeof value !== "boolean") {
    return NextResponse.json(
      { error: "channelMessages must be true or false" },
      { status: 400, headers: NO_STORE },
    );
  }
  let applied: { channelMessages?: unknown } | null = null;
  try {
    applied = await tenantRuntimeApi<{ channelMessages?: unknown }>(
      tenantId,
      "/admin/channels/slack/settings",
      {
        method: "POST",
        body: JSON.stringify({ agentSlug: slug, channelMessages: value }),
        // Active: the setting lives in the agent's config on the agent computer.
        passive: false,
      },
    );
  } catch (err) {
    // An agent computer older than 0.325.0 has no such route (a bare 404, not
    // the route's own "agent not found").
    if (err instanceof RuntimeHttpError && err.status === 404 && !/agent not found/.test(err.bodyText ?? "")) {
      return NextResponse.json(
        { error: SLACK_CHANNEL_MESSAGES_NEEDS_UPDATE_ERROR },
        { status: 409, headers: NO_STORE },
      );
    }
    const message =
      err instanceof RuntimeHttpError && err.bodyText
        ? extractError(err.bodyText)
        : err instanceof Error
          ? err.message
          : String(err);
    return NextResponse.json({ error: message }, { status: 502, headers: NO_STORE });
  }
  if (applied?.channelMessages !== value) {
    return NextResponse.json(
      { error: SLACK_CHANNEL_MESSAGES_NEEDS_UPDATE_ERROR },
      { status: 409, headers: NO_STORE },
    );
  }

  const { data: row } = await supabaseAdmin()
    .from("channel_connections")
    .select("status, external_app_id, metadata")
    .eq("tenant_id", tenantId)
    .eq("agent_slug", slug)
    .eq("platform", "slack")
    .maybeSingle();
  // No row means the agent was never connected here: nothing to mirror into.
  if (row) {
    await upsertConnection(tenantId, slug, "slack", row.status, row.external_app_id ?? null, {
      ...metadataRecord(row.metadata),
      channelMessages: value,
    });
  }
  return NextResponse.json({ ok: true, channelMessages: value }, { headers: NO_STORE });
}

/** DELETE → disconnect a platform (deletes the runtime install, disables mirror). */
export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  const { agentId } = await params;
  const slug = await resolveAgentSlug(tenant.tenantId, agentId);
  if (!slug) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  const forbidden = await forbiddenUnlessAgentEditable(tenant, slug, "disconnect channels");
  if (forbidden) return forbidden;

  const platform = new URL(request.url).searchParams.get("platform") ?? "";
  if (!SUPPORTED_PLATFORMS.has(platform)) {
    return NextResponse.json(
      { error: `unsupported channel platform: ${platform || "(none)"}` },
      { status: 400, headers: NO_STORE },
    );
  }

  // Slack has two generations of runtime state — the register flow's channel
  // flag and the legacy provider's install — and the mirror row doesn't record
  // which one an old connection used, so disconnect both. Each call is
  // idempotent and a no-op for the generation that isn't holding a connection.
  const runtimeCalls: Array<{ path: string; body: Record<string, string> }> =
    platform === "lark"
      ? [{ path: "/admin/channels/lark/disconnect", body: { agentSlug: slug } }]
      : platform === "line"
        ? [{ path: "/admin/channels/line/disconnect", body: { agentSlug: slug } }]
        : platform === "voice"
          ? [{ path: "/admin/channels/voice/disconnect", body: { agentSlug: slug } }]
        : platform === "teams"
          ? [{ path: "/admin/channels/teams/disconnect", body: { agentSlug: slug } }]
        : platform === "imessage"
          ? [{ path: "/admin/channels/imessage/disconnect", body: { agentSlug: slug } }]
        : platform === "email"
          ? [{ path: "/admin/channels/email/disconnect", body: { agentSlug: slug } }]
        : platform === "discord"
          ? [{ path: "/admin/channels/discord/disconnect", body: { agentSlug: slug } }]
        : platform === "wechat"
          ? [{ path: "/admin/channels/wechat/disconnect", body: { agentSlug: slug } }]
        : [
            { path: "/admin/channels/slack/disconnect", body: { agentSlug: slug } },
            // Older Cloud images key their install by agentId.
            ...(isLocalEdition() ? [] : [{ path: "/slack/disconnect", body: { agentId: slug } }]),
          ];

  for (const call of runtimeCalls) {
    try {
      await tenantRuntimeApi(tenant.tenantId, call.path, {
        method: "POST",
        body: JSON.stringify(call.body),
        passive: false,
      });
    } catch (err) {
      // The runtime is the source of truth for the install. If it's unreachable
      // we still disable the mirror so the UI reflects the user's intent; a later
      // GET reconcile corrects drift if the install actually survived.
      if (!(err instanceof RuntimeHttpError) || err.status !== 404) {
        const message =
          err instanceof RuntimeHttpError && err.bodyText
            ? extractError(err.bodyText)
            : err instanceof Error
              ? err.message
              : String(err);
        // Best-effort: record but don't fail the disconnect on a flaky runtime.
        console.warn(`channel disconnect runtime call failed for ${slug}/${platform}: ${message}`);
      }
    }
  }

  await supabaseAdmin()
    .from("channel_connections")
    .update({ status: "disabled" })
    .eq("tenant_id", tenant.tenantId)
    .eq("agent_slug", slug)
    .eq("platform", platform);

  // Lark, voice, Discord and WeChat force always-on on connect; release it once the last such
  // connection in the tenant is gone so the runtime can scale to zero again.
  let autoSleepRestored = false;
  if ((ALWAYS_ON_PLATFORMS as readonly string[]).includes(platform)) {
    autoSleepRestored = await restoreAutoSleepIfNoAlwaysOnChannel(tenant.tenantId);
  }

  return NextResponse.json({ ok: true, autoSleepRestored }, { headers: NO_STORE });
}

/** The runtime returns `{ error: "..." }` JSON on provider failures. */
function extractError(bodyText: string): string {
  try {
    const parsed = JSON.parse(bodyText) as { error?: unknown };
    if (typeof parsed.error === "string") return parsed.error;
  } catch {
    // not JSON
  }
  return bodyText.slice(0, 300);
}
