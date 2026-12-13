import { NextResponse, type NextRequest } from "next/server";

import { AGENT_SLUG_RE, stampVerdict } from "@/lib/agents/ownership-stamp";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/runtime/agents/stamp-ownership
 *
 * Runtime-only callback: when a member's personal assistant runs `agent_create`,
 * the runtime tool calls this to record that the new agent belongs to the acting
 * member (`owner_user_id`) and is private to them.
 *
 * Auth: per-tenant gateway secret (same guard as `/api/runtime/drive/init`).
 *
 * Security: `ownerUserId` MUST be a real `tenant_members` row for `tenantId` — a
 * compromised runtime can't assign agents to arbitrary users.
 *
 * Write: the agent the assistant just created has NO Supabase mirror row yet
 * (`mirrorRuntimeAgents` runs on the next `/api/agents` read, not on create).
 * So we UPDATE the row when it exists, and INSERT a minimal row (name = slug
 * placeholder) when it doesn't — the next mirror fills the config columns and,
 * because the mirror never writes the ownership columns, leaves this ownership
 * intact. We deliberately do NOT blind-upsert with a name, which would clobber
 * an existing agent's real display name on conflict.
 *
 * Body: { tenantId, slug, ownerUserId, runVisibility? }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    slug?: unknown;
    ownerUserId?: unknown;
    runVisibility?: unknown;
  } | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid body" }, { status: 400, headers: NO_STORE });
  }

  const tenantId = stringValue(body.tenantId);
  const slug = stringValue(body.slug);
  const ownerUserId = stringValue(body.ownerUserId);
  const runVisibility = body.runVisibility === "public" ? "public" : "private";

  if (!tenantId) {
    return NextResponse.json({ error: "tenantId is required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!slug || !AGENT_SLUG_RE.test(slug)) {
    return NextResponse.json({ error: "slug is required" }, { status: 400, headers: NO_STORE });
  }
  if (!ownerUserId) {
    return NextResponse.json({ error: "ownerUserId is required" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();

  // The runtime is trusted to talk to its own tenant, but not to name an
  // arbitrary owner: the claimed owner must be a member of this workspace.
  const { data: member, error: memberError } = await admin
    .from("tenant_members")
    .select("user_id")
    .eq("tenant_id", tenantId)
    .eq("user_id", ownerUserId)
    .maybeSingle();
  if (memberError) {
    console.error("[/api/runtime/agents/stamp-ownership] member check", memberError);
    return NextResponse.json({ error: memberError.message }, { status: 500, headers: NO_STORE });
  }
  if (!member) {
    return NextResponse.json(
      { error: "ownerUserId is not a member of this agent computer" },
      { status: 400, headers: NO_STORE },
    );
  }

  const patch = {
    owner_user_id: ownerUserId,
    run_visibility: runVisibility,
    status: "active" as const,
  };

  // This route exists for one moment: right after `agent_create`, when the new
  // agent has no owner yet. It used to overwrite owner, visibility and status
  // on ANY existing row, which made it a way to take over another member's
  // private agent, publish it, or revive a deleted one, skipping what the
  // transfer route does first (removing saved sign-ins and key approvals) and
  // what `set-visibility` refuses (protected onboarding agents). Now a row is
  // stamped only when it has no owner, or was deleted and its slug is being
  // used again. One this person already owns is left as it is, and one that
  // has had no owner for a while (the shared agents every agent computer
  // starts with) cannot be claimed.
  const { data: existing, error: existingError } = await admin
    .from("agents")
    .select("id, owner_user_id, status, created_at")
    .eq("tenant_id", tenantId)
    .eq("slug", slug)
    .maybeSingle<{ id: string; owner_user_id: string | null; status: string | null; created_at: string | null }>();
  if (existingError) {
    console.error("[/api/runtime/agents/stamp-ownership] lookup", existingError);
    return NextResponse.json({ error: existingError.message }, { status: 500, headers: NO_STORE });
  }
  if (existing) {
    const verdict = stampVerdict(existing, ownerUserId);
    if (verdict === "refuse") {
      return NextResponse.json({ error: "this agent already has an owner" }, { status: 409, headers: NO_STORE });
    }
    if (verdict === "keep") {
      return NextResponse.json({ ok: true, created: false }, { headers: NO_STORE });
    }
    // The condition is repeated in the write, so a change between the read
    // and the write is not overwritten either.
    const guarded = admin.from("agents").update(patch).eq("id", existing.id).eq("tenant_id", tenantId);
    const { data: updated, error: updateError } = await (
      verdict === "unowned" ? guarded.is("owner_user_id", null) : guarded.eq("status", "deleted")
    ).select("id");
    if (updateError) {
      console.error("[/api/runtime/agents/stamp-ownership] update", updateError);
      return NextResponse.json({ error: updateError.message }, { status: 500, headers: NO_STORE });
    }
    if (!updated || updated.length === 0) {
      return NextResponse.json({ error: "this agent already has an owner" }, { status: 409, headers: NO_STORE });
    }
    return NextResponse.json({ ok: true, created: false }, { headers: NO_STORE });
  }

  const { error: insertError } = await admin
    .from("agents")
    .insert({ tenant_id: tenantId, slug, name: slug, instructions: "", ...patch });
  if (insertError) {
    // A concurrent mirror may have created the row between our update and insert
    // (unique violation on tenant_id,slug) — re-apply the ownership update.
    if (insertError.code === "23505") {
      // The mirror created the row between the lookup and the insert. It has
      // no owner yet; anything else is left alone.
      const { data: retried, error: retryError } = await admin
        .from("agents")
        .update(patch)
        .eq("tenant_id", tenantId)
        .eq("slug", slug)
        .is("owner_user_id", null)
        .select("id");
      if (retryError) {
        console.error("[/api/runtime/agents/stamp-ownership] retry update", retryError);
        return NextResponse.json({ error: retryError.message }, { status: 500, headers: NO_STORE });
      }
      if (!retried || retried.length === 0) {
        return NextResponse.json({ error: "this agent already has an owner" }, { status: 409, headers: NO_STORE });
      }
      return NextResponse.json({ ok: true, created: false }, { headers: NO_STORE });
    }
    console.error("[/api/runtime/agents/stamp-ownership] insert", insertError);
    return NextResponse.json({ error: insertError.message }, { status: 500, headers: NO_STORE });
  }

  return NextResponse.json({ ok: true, created: true }, { headers: NO_STORE });
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
