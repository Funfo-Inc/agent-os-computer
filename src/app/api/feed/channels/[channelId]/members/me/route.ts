import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE, resolveFeedAccess } from "@/lib/api/feed";
import { groupAgentSlugs, scheduleAgentGroupSync } from "@/lib/api/group-membership";
import { isMembersChannel, resolveFeedChannelView } from "@/lib/feed/access";
import { feedChannelUserManagerIds, wouldStrandFeedChannel } from "@/lib/feed/members";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ channelId: string }> };

/**
 * Leave a members channel — the one membership change that isn't a manager's
 * to make. Being in the audience is what lets you read the channel at all, so
 * walking out is self-service: no manage check, just your own row.
 *
 * Public channels have no membership to leave — the workspace is the audience
 * — and the last user-kind manager can't walk out either, which is what keeps
 * a channel from ending up with nobody who can manage it. `resolveFeedChannelView`
 * covers the rest: a channel you aren't in reads as one that doesn't exist.
 */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const { channelId } = await params;
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;

  const admin = supabaseAdmin();
  const resolvedView = await resolveFeedChannelView(admin, resolved.access, channelId);
  if (!resolvedView.ok) return resolvedView.response;
  if (resolvedView.view.channel.onboarding_owner_user_id) {
    return NextResponse.json({ error: "Your personal onboarding group keeps its original members. You can archive it instead." }, { status: 409, headers: NO_STORE });
  }
  if (!isMembersChannel(resolvedView.view.channel)) {
    return NextResponse.json(
      { error: "public groups have no member list — the agent computer is the audience" },
      { status: 400, headers: NO_STORE },
    );
  }

  const managers = await feedChannelUserManagerIds(admin, resolved.access.tenantId, channelId);
  if (wouldStrandFeedChannel(managers, [resolved.access.userId])) {
    return NextResponse.json(
      { error: "you're this group's only admin — promote someone else before leaving" },
      { status: 400, headers: NO_STORE },
    );
  }

  const { error } = await admin
    .from("feed_channel_members")
    .delete()
    .eq("tenant_id", resolved.access.tenantId)
    .eq("channel_id", channelId)
    .eq("member_kind", "user")
    .eq("user_id", resolved.access.userId);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }

  // Agents stay: each one was added to the group on its own. Re-evaluate
  // eligibility for the remaining audience; an agent working for you here
  // stops reaching the group the moment you
  // leave (`feed/agent-groups.ts` checks the person behind every call).
  scheduleAgentGroupSync(resolved.access.tenantId, await groupAgentSlugs(resolved.access.tenantId, channelId));
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
