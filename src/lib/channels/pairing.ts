import { randomInt } from "node:crypto";

import { resolveMemberLabels } from "@/lib/drive/member-labels";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * DM pairing for publicly reachable channels, over the generic
 * `channel_user_links` / `channel_pairing_codes` tables (keyed by platform).
 *
 * A member mints a 6-digit code for THEMSELVES in the Channels tab and sends
 * it to the agent from the platform; the runtime's pairing gate
 * (apps/mastra-runtime channel-pairing.ts) claims it, which links that member
 * to the sender id for this (tenant, agent, platform). From then on the
 * sender's messages reach the agent under `paired` DM policy.
 *
 * LINE predates this and keeps its own line_* tables and routes.
 */
export type PairingPlatform = "imessage";

export const PAIRING_CODE_RE = /^\d{6}$/;
const CODE_TTL_MS = 10 * 60 * 1000;

type Scope = { tenantId: string; agentSlug: string; platform: PairingPlatform };

/** Mint a code for `userId` (10-minute TTL). */
export async function mintChannelPairingCode(
  scope: Scope & { userId: string },
): Promise<{ code: string; expiresAt: string }> {
  const admin = supabaseAdmin();
  const expiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString();
  // The partial unique index only spans UNCLAIMED codes, so colliding with a
  // live code for the same agent is the only conflict case — retry a few times.
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const { error } = await admin.from("channel_pairing_codes").insert({
      tenant_id: scope.tenantId,
      agent_slug: scope.agentSlug,
      platform: scope.platform,
      user_id: scope.userId,
      code,
      expires_at: expiresAt,
    });
    if (!error) return { code, expiresAt };
    if (error.code !== "23505") throw new Error(error.message);
  }
  throw new Error("could not mint a pairing code — try again");
}

/** The member's own link for this agent + platform (the Channels tab polls it). */
export async function channelMemberLink(scope: Scope & { userId: string }): Promise<{
  linked: boolean;
  externalUserId: string | null;
  linkedAt: string | null;
}> {
  const { data, error } = await supabaseAdmin()
    .from("channel_user_links")
    .select("external_user_id, created_at")
    .eq("tenant_id", scope.tenantId)
    .eq("agent_slug", scope.agentSlug)
    .eq("platform", scope.platform)
    .eq("user_id", scope.userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return {
    linked: Boolean(data),
    externalUserId: data?.external_user_id ?? null,
    linkedAt: data?.created_at ?? null,
  };
}

export async function unlinkChannelMember(scope: Scope & { userId: string }): Promise<void> {
  const { error } = await supabaseAdmin()
    .from("channel_user_links")
    .delete()
    .eq("tenant_id", scope.tenantId)
    .eq("agent_slug", scope.agentSlug)
    .eq("platform", scope.platform)
    .eq("user_id", scope.userId);
  if (error) throw new Error(error.message);
}

/** Runtime gate read: "is this sender paired with a member for this agent?" */
export async function lookupChannelLink(scope: Scope & { externalUserId: string }): Promise<{
  linked: boolean;
  userId: string | null;
  displayName: string | null;
}> {
  const admin = supabaseAdmin();
  const { data: link, error } = await admin
    .from("channel_user_links")
    .select("user_id")
    .eq("tenant_id", scope.tenantId)
    .eq("agent_slug", scope.agentSlug)
    .eq("platform", scope.platform)
    .eq("external_user_id", scope.externalUserId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!link) return { linked: false, userId: null, displayName: null };
  const labels = await resolveMemberLabels(admin, [link.user_id]);
  const label = labels[link.user_id];
  return { linked: true, userId: link.user_id, displayName: label?.name ?? label?.email ?? null };
}

/**
 * Claim a code sent from `externalUserId`. A valid, unexpired, unclaimed code
 * links its minting member to that sender. Invalid/expired/foreign codes all
 * answer the same `invalid_code` — never leak whether a code exists for
 * another agent.
 */
export async function claimChannelPairingCode(
  scope: Scope & { code: string; externalUserId: string; externalDisplayName: string | null },
): Promise<{ ok: true; displayName: string | null } | { ok: false; error: "invalid_code" }> {
  const admin = supabaseAdmin();
  const { data: pending, error: codeError } = await admin
    .from("channel_pairing_codes")
    .select("id, user_id")
    .eq("tenant_id", scope.tenantId)
    .eq("agent_slug", scope.agentSlug)
    .eq("platform", scope.platform)
    .eq("code", scope.code)
    .is("claimed_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (codeError) throw new Error(codeError.message);
  if (!pending) return { ok: false, error: "invalid_code" };

  // A sender or a member can each hold at most one link per (tenant, agent,
  // platform). Re-pairing takes over: clear any row that would collide on
  // either unique index, then insert fresh. Two eq-deletes rather than one
  // .or() — the PostgREST or-string would embed raw input.
  const base = () =>
    admin
      .from("channel_user_links")
      .delete()
      .eq("tenant_id", scope.tenantId)
      .eq("agent_slug", scope.agentSlug)
      .eq("platform", scope.platform);
  const clearBySender = await base().eq("external_user_id", scope.externalUserId);
  if (clearBySender.error) throw new Error(clearBySender.error.message);
  const clearByMember = await base().eq("user_id", pending.user_id);
  if (clearByMember.error) throw new Error(clearByMember.error.message);

  const { error: linkError } = await admin.from("channel_user_links").insert({
    tenant_id: scope.tenantId,
    agent_slug: scope.agentSlug,
    platform: scope.platform,
    user_id: pending.user_id,
    external_user_id: scope.externalUserId,
    external_display_name: scope.externalDisplayName,
  });
  if (linkError) throw new Error(linkError.message);

  // Best-effort: the link row is the source of truth; a failure here only
  // leaves a spent code that expires on its own.
  const { error: claimError } = await admin
    .from("channel_pairing_codes")
    .update({
      claimed_at: new Date().toISOString(),
      claimed_external_user_id: scope.externalUserId,
    })
    .eq("id", pending.id);
  if (claimError) {
    console.error(
      `[channel-pairing] tenant=${scope.tenantId} agent=${scope.agentSlug} platform=${scope.platform} link created but code stamp failed: ${claimError.message}`,
    );
  }

  const labels = await resolveMemberLabels(admin, [pending.user_id]);
  const label = labels[pending.user_id];
  return { ok: true, displayName: label?.name ?? label?.email ?? null };
}
