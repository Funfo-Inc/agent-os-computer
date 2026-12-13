// Inbound channel media as Drive objects.
//
// Files and images users send an agent through Lark/LINE used to get a
// durable copy under the row-less `channel-media/` R2 prefix — reachable only
// through the link pasted into message text, browsable nowhere. Registering
// the durable copy as a real `drive_objects` row gives it a home the Drive UI
// already knows how to show: `<member>/Channel media/<YYYY-MM-DD>/<file>`,
// mirroring the Chat uploads convention.
//
// Ownership rule (`resolveChannelMediaOwner`): a LINE sender paired to a
// member of the agent computer owns the copy, since it is their own file.
// Everything else (Lark, Slack, Teams, WeChat, email, open-policy LINE
// senders: none of them maps to a member) belongs to the agent's owner. The
// file was sent to their agent, and Drive shows a person only their own files
// and what is shared with them, so nobody else sees it. Only an agent with no
// owner (seeded or managed) or one whose owner has left the agent computer
// falls back to the agent computer's owner.
//
// Until 2026-12-03 every unpaired file went to the agent computer's owner,
// which put other members' customers' pictures in the owner's Drive. The
// files received before that were not moved: they stay with the agent
// computer's owner.

import { serverEnv } from "@/env";
import { resolveAttachmentProxyBaseUrl } from "@/lib/chat/attachments";
import { pickAvailableFilename, uploadDateFolderName } from "@/lib/drive/chat-uploads";
import { ensureFolderPath, safeFolderNameForUser } from "@/lib/drive/folders";
import { newDriveObjectLocation } from "@/lib/drive/keys";
import { validateFilename } from "@/lib/drive/objects";
import { signAttachmentProxyUrl } from "@/lib/r2/attachment-proxy";
import { channelMediaExtension } from "@/lib/r2/channel-media";
import { presignPut } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const CHANNEL_MEDIA_FOLDER_NAME = "Channel media";

/**
 * Chat channels whose inbound media gets a Drive copy. Slack and Teams joined
 * late — their SDK adapters resolved attachments on their own, so nothing in
 * the runtime ever held the bytes long enough to file them anywhere.
 */
export const INBOUND_CHANNELS = ["lark", "line", "slack", "teams", "imessage", "discord", "wechat", "email"] as const;

export type InboundChannel = (typeof INBOUND_CHANNELS)[number];

export function isInboundChannel(value: unknown): value is InboundChannel {
  return INBOUND_CHANNELS.includes(value as InboundChannel);
}

export type ChannelInboundInput = {
  tenantId: string;
  contentType: string;
  /** Sender-supplied name; sanitized here, replaced when unusable. */
  filename: string | null;
  agentSlug: string | null;
  channel: InboundChannel;
  /** LINE sender id — resolves to the paired member via line_user_links. */
  lineUserId: string | null;
};

export type ChannelInboundReservation = {
  objectId: string;
  uploadUrl: string;
  /** Member-authed serving path for the message-text note. */
  mediaPath: string;
  /** Member who owns the Drive row: the paired LINE sender, else the agent's owner. */
  ownerUserId: string;
  /**
   * Signed, cookie-free URL an LLM provider fetches the bytes from — the
   * web lane's `/api/attachments/<id>?…sig=` shape. Null when the proxy has
   * no secret or the app URL is not one a provider could reach (local dev);
   * the runtime then falls back to inlining a capped copy of the file.
   */
  modelUrl: string | null;
};

/**
 * How long `modelUrl` stays valid.
 *
 * Longer than the web lane's 60 days on purpose: a channel DM is ONE memory
 * thread for as long as the pairing lives, and its recent history is replayed
 * to the model on every turn. A picture whose URL has expired makes the
 * provider's download fail, and that fails the whole turn until the message
 * ages out of the history window. The signature only says who may ask; the
 * proxy route re-checks ownership, status and trash on every fetch, so a
 * long window revokes exactly as fast as a short one.
 */
export const CHANNEL_INBOUND_MODEL_URL_TTL_SECONDS = 365 * 24 * 60 * 60;

export function channelInboundModelUrl(
  claims: {
    objectId: string;
    ownerUserId: string;
    tenantId: string;
  },
  appUrl: string | null = serverEnv().appUrl,
): string | null {
  const base = resolveAttachmentProxyBaseUrl(appUrl);
  if (!base) return null;
  return (
    signAttachmentProxyUrl({
      appUrl: base,
      claims: {
        objectId: claims.objectId,
        userId: claims.ownerUserId,
        tenantId: claims.tenantId,
      },
      ttlSeconds: CHANNEL_INBOUND_MODEL_URL_TTL_SECONDS,
    })?.url ?? null
  );
}

/**
 * Reserve a pending Drive row for one piece of inbound channel media and mint
 * the presigned PUT for its bytes. The runtime uploads directly to R2 and
 * flips the row ready via the existing /api/runtime/drive/finalize.
 */
export async function reserveChannelInboundFile(
  input: ChannelInboundInput,
): Promise<ChannelInboundReservation> {
  const admin = supabaseAdmin();

  const { ownerUserId, agentId } = await resolveChannelMediaOwner(input);
  if (!ownerUserId) {
    throw new Error("no agent computer member to own inbound channel media");
  }

  const { data: ownerUser } = await admin.auth.admin.getUserById(ownerUserId);
  const ownerSegment = safeFolderNameForUser(
    ownerUser?.user?.email ?? "",
    `user-${ownerUserId.slice(0, 8)}`,
  );

  const leaf = await ensureFolderPath({
    tenantId: input.tenantId,
    ownerUserId,
    segments: [ownerSegment, CHANNEL_MEDIA_FOLDER_NAME, uploadDateFolderName()],
    origin: "channel_inbound",
  });

  const validated = validateFilename(input.filename ?? "");
  const candidate = validated.ok
    ? validated.value
    : `${input.channel}-media.${channelMediaExtension(input.contentType)}`;
  const filename = await pickAvailableFilename(input.tenantId, leaf.id, candidate);

  // The key is decided with the id, before the insert (keys.ts says why).
  const { id: objectId, key } = newDriveObjectLocation(input.tenantId);
  const insert = await admin
    .from("drive_objects")
    .insert({
      id: objectId,
      tenant_id: input.tenantId,
      parent_id: leaf.id,
      kind: "file",
      filename,
      mime_type: input.contentType,
      size_bytes: null,
      r2_bucket: serverEnv().r2Bucket,
      r2_key: key,
      owner_user_id: ownerUserId,
      owner_agent_id: agentId,
      origin: "channel_inbound",
      visibility: "tenant",
      status: "pending",
    })
    .select("id")
    .single<{ id: string }>();
  if (insert.error || !insert.data) {
    throw new Error(insert.error?.message ?? "failed to reserve drive row");
  }


  const uploadUrl = await presignPut(key, {
    contentType: input.contentType,
    expiresIn: 600,
  });

  return {
    objectId,
    uploadUrl,
    mediaPath: `/api/drive/objects/${objectId}/preview`,
    ownerUserId,
    modelUrl: channelInboundModelUrl({ objectId, ownerUserId, tenantId: input.tenantId }),
  };
}

/**
 * Who owns the Drive copy, and the agent it came to (by slug, so null when
 * the agent is gone). In order: the paired LINE sender, while still a member
 * (pairing survives a membership removal); the agent's owner, while still a
 * member; the agent computer's earliest owner, for an agent with no owner.
 */
export async function resolveChannelMediaOwner(input: {
  tenantId: string;
  agentSlug: string | null;
  channel: InboundChannel;
  lineUserId: string | null;
}): Promise<{ ownerUserId: string | null; agentId: string | null }> {
  const admin = supabaseAdmin();

  let agent: { id: string; owner_user_id: string | null } | null = null;
  if (input.agentSlug) {
    const { data } = await admin
      .from("agents")
      .select("id, owner_user_id")
      .eq("tenant_id", input.tenantId)
      .eq("slug", input.agentSlug)
      .maybeSingle<{ id: string; owner_user_id: string | null }>();
    agent = data ?? null;
  }
  const agentId = agent?.id ?? null;

  const isMember = async (userId: string) => {
    const { data } = await admin
      .from("tenant_members")
      .select("user_id")
      .eq("tenant_id", input.tenantId)
      .eq("user_id", userId)
      .maybeSingle<{ user_id: string }>();
    return Boolean(data);
  };

  if (input.channel === "line" && input.lineUserId && input.agentSlug) {
    const { data: link } = await admin
      .from("line_user_links")
      .select("user_id")
      .eq("tenant_id", input.tenantId)
      .eq("agent_slug", input.agentSlug)
      .eq("line_user_id", input.lineUserId)
      .maybeSingle<{ user_id: string }>();
    if (link?.user_id && (await isMember(link.user_id))) {
      return { ownerUserId: link.user_id, agentId };
    }
  }

  if (agent?.owner_user_id && (await isMember(agent.owner_user_id))) {
    return { ownerUserId: agent.owner_user_id, agentId };
  }

  const { data: owner } = await admin
    .from("tenant_members")
    .select("user_id")
    .eq("tenant_id", input.tenantId)
    .eq("role", "owner")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle<{ user_id: string }>();
  return { ownerUserId: owner?.user_id ?? null, agentId };
}
