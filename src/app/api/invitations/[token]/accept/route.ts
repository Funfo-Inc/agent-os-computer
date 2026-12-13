import { NextResponse } from "next/server";

import { ensureMemberAgents } from "@/lib/agents/member-agents";
import { ensureSeededSpecialists } from "@/lib/specialists/provision";
import {
  NO_STORE_HEADERS,
  jsonError,
} from "@/lib/api/tenant-route-guard";
import {
  rememberActiveWorkspaceForUser,
  setActiveWorkspaceCookie,
} from "@/lib/api/current-tenant";
import { normalizeLocale } from "@/lib/i18n/locales";
import { recordMemberOnboardingIntent } from "@/lib/onboarding/entry";
import { ensureTenantRuntimeReady } from "@/lib/runtime/client";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const USERNAME_MAX = 48;

type AcceptPayload = {
  username?: unknown;
};

/**
 * POST /api/invitations/[token]/accept
 *
 * Authenticated invitee accepts a pending invitation:
 *   1. Token must exist, be `pending`, and not be expired.
 *   2. Caller's email must case-insensitively match the invite email
 *      (defends against forwarded links).
 *   3. Insert tenant_members + flip the invite to `accepted` in the
 *      same admin transaction-like sequence; idempotent on retry —
 *      duplicate-key on tenant_members is treated as success.
 *   4. Promote the new workspace to active so the next page load lands
 *      on it.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  if (!token) return jsonError("missing token", 400);

  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) {
    return jsonError("unauthenticated", 401);
  }

  const admin = supabaseAdmin();

  const { data: invite, error: fetchError } = await admin
    .from("tenant_invitations")
    .select(
      "id, tenant_id, email, role, status, expires_at, tenants:tenant_id (id, slug, name)",
    )
    .eq("token", token)
    .maybeSingle();
  if (fetchError) {
    console.error(`[/api/invitations/${token}/accept POST]`, fetchError);
    return jsonError(fetchError.message, 500);
  }
  if (!invite || invite.status !== "pending") {
    return jsonError("invitation not found or no longer valid", 404);
  }
  if (new Date(invite.expires_at).getTime() < Date.now()) {
    // Best-effort flip to `expired` so it stops appearing in pending
    // lists. Not fatal if the update races.
    await admin
      .from("tenant_invitations")
      .update({ status: "expired" })
      .eq("id", invite.id);
    return jsonError("invitation has expired", 410);
  }

  const callerEmail = (user.email ?? "").toLowerCase();
  if (callerEmail !== invite.email.toLowerCase()) {
    return jsonError(
      "email mismatch: this invitation is for a different address",
      403,
    );
  }

  const meta = user.user_metadata ?? {};
  const existingUsername =
    typeof meta.username === "string" && meta.username.trim()
      ? meta.username.trim()
      : null;
  let usernameToSet: string | null = null;

  if (!existingUsername) {
    const payload = (await req.json().catch(() => null)) as AcceptPayload | null;
    const usernameResult = normalizeUsername(payload?.username);
    if (!usernameResult.ok) return jsonError(usernameResult.error, 400);
    usernameToSet = usernameResult.value;

    const { error: profileError } = await sb.auth.updateUser({
      data: {
        username: usernameToSet,
        full_name: usernameToSet,
        name: usernameToSet,
      },
    });
    if (profileError) {
      return jsonError(profileError.message, 502);
    }
  }

  const insertMember = await admin
    .from("tenant_members")
    .insert({
      tenant_id: invite.tenant_id,
      user_id: user.id,
      role: invite.role,
    });
  if (insertMember.error && insertMember.error.code !== "23505") {
    console.error(
      `[/api/invitations/${token}/accept POST] insert member`,
      insertMember.error,
    );
    return jsonError(insertMember.error.message, 500);
  }
  // 23505 (unique violation) means the user was already a member —
  // treat as success.

  try {
    await recordMemberOnboardingIntent({ tenantId: invite.tenant_id, userId: user.id,
      locale: normalizeLocale(user.user_metadata?.locale) });
  } catch (error) {
    console.warn("[onboarding] could not record member welcome", error);
  }

  const { error: updateError } = await admin
    .from("tenant_invitations")
    .update({
      status: "accepted",
      accepted_at: new Date().toISOString(),
      accepted_by: user.id,
    })
    .eq("id", invite.id)
    .eq("status", "pending");
  if (updateError) {
    console.error(
      `[/api/invitations/${token}/accept POST] update invitation`,
      updateError,
    );
    // Non-fatal: membership is the source of truth. Continue.
  }

  // Seed the joiner's private agents (Agent Manager + Project Manager) in their
  // own locale. Best-effort: an invite-accept is an explicit action, so a cold
  // start to wake the runtime is acceptable, but a wake/seed failure must never
  // block the join — the deterministic per-user slugs let the member-agent
  // backfill finish it later.
  try {
    await ensureTenantRuntimeReady(invite.tenant_id, { wake: true });
    await ensureMemberAgents(
      invite.tenant_id,
      user.id,
      normalizeLocale(user.user_metadata?.locale),
    );
  } catch (err) {
    console.warn(
      `[/api/invitations/${token}/accept POST] seed member agents`,
      err,
    );
  }

  // Also best-effort, and separate so it can't cost the managers above. Browser
  // Ben is one click away in the Talent pool if this fails.
  try {
    await ensureSeededSpecialists(
      invite.tenant_id,
      user.id,
      normalizeLocale(user.user_metadata?.locale),
    );
  } catch (err) {
    console.warn(
      `[/api/invitations/${token}/accept POST] seed specialists`,
      err,
    );
  }

  try {
    await setActiveWorkspaceCookie(invite.tenant_id);
    await rememberActiveWorkspaceForUser(
      user.id,
      invite.tenant_id,
      user.user_metadata,
    );
  } catch (err) {
    console.warn(
      `[/api/invitations/${token}/accept POST] set active cookie`,
      err,
    );
  }

  const tenant = Array.isArray(invite.tenants) ? invite.tenants[0] : invite.tenants;

  return NextResponse.json(
    {
      ok: true,
      tenantId: invite.tenant_id,
      role: invite.role,
      tenant: tenant ?? null,
    },
    { headers: NO_STORE_HEADERS },
  );
}

function normalizeUsername(value: unknown):
  | { ok: true; value: string }
  | { ok: false; error: string } {
  if (typeof value !== "string") {
    return { ok: false, error: "Enter a username before accepting the invitation." };
  }
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (!trimmed) return { ok: false, error: "Username can't be empty." };
  if (trimmed.length > USERNAME_MAX) {
    return { ok: false, error: `Username must be ${USERNAME_MAX} characters or fewer.` };
  }
  return { ok: true, value: trimmed };
}
