import { NextResponse } from "next/server";

import { ensureMemberAgents } from "@/lib/agents/member-agents";
import {
  NO_STORE_HEADERS,
  jsonError,
  requireTenantMember,
} from "@/lib/api/tenant-route-guard";
import { normalizeLocale } from "@/lib/i18n/locales";
import { ensureTenantRuntimeReady } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * POST /api/admin/tenants/[tenantId]/member-agents/backfill
 *
 * Ensure every member of the workspace has their private pair — Agent Manager
 * and Project Manager — so an existing workspace can adopt the per-member model
 * on demand. Owner/admin only, idempotent (the deterministic per-user slugs mean
 * re-running creates no dupes).
 *
 * Each pair is rendered in that member's own locale. The runtime is woken once
 * up front; per-member failures are collected and reported rather than aborting
 * the whole backfill (a transient runtime error on one member should not strand
 * the rest).
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;

  const admin = supabaseAdmin();
  const { data: members, error } = await admin
    .from("tenant_members")
    .select("user_id")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: true });
  if (error) {
    console.error(
      `[/api/admin/tenants/${tenantId}/member-agents/backfill] members`,
      error,
    );
    return jsonError(error.message, 500);
  }

  try {
    await ensureTenantRuntimeReady(tenantId, { wake: true });
  } catch (err) {
    return jsonError(
      `runtime is not reachable: ${err instanceof Error ? err.message : String(err)}`,
      503,
    );
  }

  const seeded: string[] = [];
  const failed: { userId: string; error: string }[] = [];
  for (const { user_id: userId } of members ?? []) {
    try {
      const { data } = await admin.auth.admin.getUserById(userId);
      const locale = normalizeLocale(data?.user?.user_metadata?.locale);
      await ensureMemberAgents(tenantId, userId, locale);
      seeded.push(userId);
    } catch (err) {
      failed.push({
        userId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return NextResponse.json(
    { members: members?.length ?? 0, seeded: seeded.length, failed },
    { status: failed.length > 0 ? 207 : 200, headers: NO_STORE_HEADERS },
  );
}
