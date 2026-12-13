import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 15;

const NO_STORE = { "Cache-Control": "no-store" } as const;

type FollowerEvent = "follow" | "unfollow" | "message";

const EVENTS: ReadonlySet<string> = new Set<FollowerEvent>(["follow", "unfollow", "message"]);

/**
 * POST /api/runtime/line/followers/record
 *
 * Observation sink for the LINE follower roster (`line_followers`). The
 * runtime calls this from the webhook path — off the ack path, best effort —
 * whenever a LINE user reveals themselves to an agent's Official Account:
 *
 *   * `follow`   — they added the OA. Reachable, never messaged.
 *   * `message`  — they sent something. Refreshes `last_seen_at` and the
 *                  display name, and un-blocks a row if they had removed the
 *                  OA and come back.
 *   * `unfollow` — they removed or blocked the OA. Marked `blocked` rather
 *                  than deleted so a later follow restores the same row.
 *
 * Recording happens BEFORE the DM pairing gate on purpose: under the `paired`
 * DM policy a stranger gets no agent reply, but adding the Official Account is
 * still consent to receive messages FROM it, and the operator may well want to
 * reach exactly those people (see docs — the store-manager case).
 *
 * Auth: bearer + X-Mastra-Auth = the runtime gateway secret.
 *
 * Body: { tenantId, agentSlug, lineUserId, displayName?, event }
 * Response: { recorded: true }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    agentSlug?: unknown;
    lineUserId?: unknown;
    displayName?: unknown;
    event?: unknown;
  } | null;

  const tenantId = stringValue(body?.tenantId);
  const agentSlug = stringValue(body?.agentSlug);
  const lineUserId = stringValue(body?.lineUserId);
  const displayName = stringValue(body?.displayName);
  const event = stringValue(body?.event);

  if (!tenantId || !agentSlug || !lineUserId) {
    return NextResponse.json(
      { error: "tenantId, agentSlug and lineUserId are required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!event || !EVENTS.has(event)) {
    return NextResponse.json(
      { error: "event must be one of follow, unfollow, message" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const now = new Date().toISOString();
  const status = event === "unfollow" ? "blocked" : "active";
  const patch: {
    status: string;
    updated_at: string;
    last_seen_at?: string;
    display_name?: string;
  } = { status, updated_at: now };
  // A `follow` carries no message, so it must not claim a last-seen contact.
  if (event === "message") patch.last_seen_at = now;
  // Never clobber a known name with null: an unfollow event has no profile
  // lookup behind it, and a restricted profile resolves to nothing.
  if (displayName) patch.display_name = displayName;

  const admin = supabaseAdmin();

  // Update-then-insert rather than upsert: `followed_at` records when we FIRST
  // met this follower, and a whole-row upsert would reset it on every message.
  const { data: updated, error: updateError } = await admin
    .from("line_followers")
    .update(patch)
    .eq("tenant_id", tenantId)
    .eq("agent_slug", agentSlug)
    .eq("line_user_id", lineUserId)
    .select("id");
  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 500, headers: NO_STORE });
  }
  if ((updated ?? []).length > 0) {
    return NextResponse.json({ recorded: true }, { headers: NO_STORE });
  }

  const { error: insertError } = await admin.from("line_followers").insert({
    tenant_id: tenantId,
    agent_slug: agentSlug,
    line_user_id: lineUserId,
    display_name: displayName,
    status,
    followed_at: now,
    last_seen_at: event === "message" ? now : null,
    updated_at: now,
  });
  if (insertError) {
    // 23505 = the unique index fired because a concurrent event for the same
    // follower inserted first. That row is as good as ours; nothing to redo.
    if ((insertError as { code?: string }).code === "23505") {
      return NextResponse.json({ recorded: true }, { headers: NO_STORE });
    }
    return NextResponse.json({ error: insertError.message }, { status: 500, headers: NO_STORE });
  }

  return NextResponse.json({ recorded: true }, { headers: NO_STORE });
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
