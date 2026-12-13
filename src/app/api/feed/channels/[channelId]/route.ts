import { NextResponse, type NextRequest } from "next/server";

import { isLocalEdition } from "@/lib/local-edition";
import { canManageChannel, NO_STORE, resolveFeedAccess } from "@/lib/api/feed";
import { groupAgentSlugs, scheduleAgentGroupSync } from "@/lib/api/group-membership";
import { canManageFeedChannel, resolveFeedChannelView } from "@/lib/feed/access";
import {
  feedChannelSlug,
  uniqueFeedChannelSlug,
} from "@/lib/feed/channels";
import { markFeedGroupNotificationsSubjectDeleted } from "@/lib/inbox/notify";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { FeedChannelRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ channelId: string }> };

/**
 * Rename a channel / set its purpose, or archive it. Managing a channel is
 * its creator, a workspace owner/admin, or — on a members channel — one of
 * its managers; archiving is the reversible retreat — messages are
 * collaboration history, so they're hidden with the channel rather than
 * destroyed (`?archived=1` on the list route brings it back), and DELETE
 * below is the irreversible one. The default channel can't be archived:
 * "everyone in #public" is the feature. Visibility is create-time only and
 * not patchable here — an audience decision made once is a promise to the
 * people who posted under it.
 */
export async function PATCH(request: NextRequest, { params }: Params) {
  const { channelId } = await params;
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  const resolvedView = await resolveFeedChannelView(admin, resolved.access, channelId);
  if (!resolvedView.ok) return resolvedView.response;
  const { channel } = resolvedView.view;
  if (!canManageFeedChannel(resolved.access, resolvedView.view)) {
    return NextResponse.json(
      { error: "only the group's creator, a group admin, or an agent computer admin can change it" },
      { status: 403, headers: NO_STORE },
    );
  }

  const patch: {
    name?: string;
    slug?: string;
    purpose?: string | null;
    archived_at?: string | null;
  } = {};

  const name = text(body.name, 60);
  if (name && name !== channel.name) {
    patch.name = name;
    // The handle follows the name, but only while it's still the auto-derived
    // one — a channel someone linked to by `#slug` keeps its address otherwise.
    const derived = feedChannelSlug(channel.name);
    if (channel.slug === derived) {
      patch.slug = await uniqueFeedChannelSlug(
        admin,
        resolved.access.tenantId,
        feedChannelSlug(name, channelId),
      );
    }
  }
  if ("purpose" in body) patch.purpose = text(body.purpose, 300);
  if (typeof body.archived === "boolean") {
    // A local edition has no default group of its own making, so one left
    // over from an earlier version is archived like any other.
    if (body.archived && channel.is_default && !isLocalEdition()) {
      return NextResponse.json(
        { error: "the default group can't be archived" },
        { status: 400, headers: NO_STORE },
      );
    }
    patch.archived_at = body.archived ? new Date().toISOString() : null;
  }
  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ channel }, { headers: NO_STORE });
  }

  const { data, error } = await admin
    .from("feed_channels")
    .update(patch)
    .eq("tenant_id", resolved.access.tenantId)
    .eq("id", channelId)
    .select("*")
    .maybeSingle();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  if (!data) {
    return NextResponse.json({ error: "group not found" }, { status: 404, headers: NO_STORE });
  }
  // An archived group hands its agents nothing; restoring hands it back.
  if ("archived_at" in patch) {
    scheduleAgentGroupSync(
      resolved.access.tenantId,
      await groupAgentSlugs(resolved.access.tenantId, channelId),
    );
  }
  return NextResponse.json({ channel: data as FeedChannelRow }, { headers: NO_STORE });
}

/**
 * Delete a channel for good — it and every message, membership row and unread
 * marker in it (all four cascade from `feed_channels`). Archiving is still
 * there for "hide this, keep the history"; this is the one that ends it.
 *
 * Narrower than everything else on this route: the channel's **creator or a
 * workspace owner/admin**, not a channel manager. A manager was handed the
 * roster and the name, not the authority to destroy other people's history —
 * archiving is the destructive-enough act they get. The default channel is
 * never deletable, for the same reason it's never archivable.
 */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const { channelId } = await params;
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;

  const admin = supabaseAdmin();
  const resolvedView = await resolveFeedChannelView(admin, resolved.access, channelId);
  if (!resolvedView.ok) return resolvedView.response;
  const { channel } = resolvedView.view;
  if (channel.onboarding_owner_user_id) {
    return NextResponse.json({ error: "Archive your personal onboarding group to keep its history and private resource links." }, { status: 409, headers: NO_STORE });
  }
  if (!canManageChannel(resolved.access, channel)) {
    return NextResponse.json(
      { error: "only the group's creator or an agent computer admin can delete it" },
      { status: 403, headers: NO_STORE },
    );
  }
  if (channel.is_default) {
    return NextResponse.json(
      { error: "the default group can't be deleted" },
      { status: 400, headers: NO_STORE },
    );
  }

  // Collected before the delete: the membership rows cascade away with it.
  const memberAgents = await groupAgentSlugs(resolved.access.tenantId, channelId).catch(
    () => [] as string[],
  );
  const { error } = await admin
    .from("feed_channels")
    .delete()
    .eq("tenant_id", resolved.access.tenantId)
    .eq("id", channelId);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  scheduleAgentGroupSync(resolved.access.tenantId, memberAgents);

  // The messages are gone, so every inbox row pointing into this group has
  // lost its subject. Stamped rather than deleted (#648): those emails already
  // went out, and an inbox with no record of them is the worse failure.
  // Best-effort, after the fact — the delete the caller asked for has already
  // succeeded.
  await markFeedGroupNotificationsSubjectDeleted(admin, {
    tenantId: resolved.access.tenantId,
    channelId,
  });

  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, max) : null;
}
