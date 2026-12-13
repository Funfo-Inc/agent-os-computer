import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE } from "@/lib/api/feed";
import {
  authorizeRuntimeFeedAgent,
  runtimeFeedError,
} from "@/lib/api/runtime-feed";
import { stringValue } from "@/lib/api/runtime-agent-auth";
import { feedChannelSlug, uniqueFeedChannelSlug } from "@/lib/feed/channels";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { FeedChannelRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * POST /api/runtime/feed/channel-create
 *
 * Runtime-only callback behind the `group_create` agent tool
 * (docs/plans/hq-channels.md, amendment §1/§3). Any human member may create a
 * group (`POST /api/feed/channels`); for agents, creation is governed —
 * **carrying the tool is the grant** — the same doctrine as
 * project-member delegation, enforced by attachment rather than by a role
 * check here. The gateway secret proves the call came from this tenant's
 * runtime; no acting human is required.
 *
 * The row lands with `created_by` null: `feed_channels` has no agent-author
 * column yet, so attribution to the creating agent lives in the tool's
 * transcript for now (a `created_by_agent` column is a candidate for the
 * phase-3 migration). Workspace owners/admins can always manage the channel.
 *
 * Body: { tenantId, agentSlug, name, purpose? }
 */

/**
 * Soft rate limit (the amendment asks for one): at most this many
 * agent-created channels per workspace per day. Counted via `created_by is
 * null` — the only rows this route (and no UI path) writes — until a real
 * agent-author column exists.
 */
const AGENT_CHANNELS_PER_TENANT_PER_DAY = 5;

export async function POST(request: NextRequest) {
  const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const authorized = await authorizeRuntimeFeedAgent(request, payload);
  if (!authorized.ok) return authorized.response;
  const { tenantId } = authorized.actor;

  const name = stringValue(payload?.name)?.slice(0, 60) ?? null;
  if (!name) return runtimeFeedError("name is required", 400);
  const purpose = stringValue(payload?.purpose)?.slice(0, 300) ?? null;

  const admin = supabaseAdmin();

  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count, error: countError } = await admin
    .from("feed_channels")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .is("created_by", null)
    .gte("created_at", dayAgo);
  if (!countError && count !== null && count >= AGENT_CHANNELS_PER_TENANT_PER_DAY) {
    return runtimeFeedError(
      `agents have already created ${count} groups in this agent computer today — post into an existing group instead, or ask a person on this agent computer to create one`,
      429,
    );
  }

  const slug = await uniqueFeedChannelSlug(admin, tenantId, feedChannelSlug(name));
  const { data, error } = await admin
    .from("feed_channels")
    .insert({
      tenant_id: tenantId,
      slug,
      name,
      purpose,
      created_by: null,
    })
    .select("*")
    .single();
  if (error || !data) {
    return runtimeFeedError(error?.message ?? "failed to create group", 500);
  }
  const channel = data as FeedChannelRow;

  return NextResponse.json(
    {
      channel: {
        id: channel.id,
        slug: channel.slug,
        name: channel.name,
        purpose: channel.purpose,
      },
    },
    { status: 201, headers: NO_STORE },
  );
}
