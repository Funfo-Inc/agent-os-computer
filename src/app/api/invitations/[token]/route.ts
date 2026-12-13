import { NextResponse } from "next/server";

import {
  NO_STORE_HEADERS,
  jsonError,
} from "@/lib/api/tenant-route-guard";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * GET /api/invitations/[token]
 *
 * Preview an invitation. Used by the in-app `/invitations/[token]` page
 * to render "You've been invited to join <Workspace> as <role>" before
 * the user clicks Accept. Auth required so the page can warn when the
 * invitee email doesn't match the signed-in user.
 *
 * Returns 404 for unknown / expired / revoked / accepted tokens — we
 * don't distinguish causes externally to avoid leaking which emails
 * have pending invitations.
 */
export async function GET(
  _req: Request,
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
  const { data: invite, error } = await admin
    .from("tenant_invitations")
    .select(
      "id, tenant_id, email, role, status, expires_at, created_at, tenants:tenant_id (id, slug, name)",
    )
    .eq("token", token)
    .maybeSingle();
  if (error) {
    console.error(`[/api/invitations/${token} GET]`, error);
    return jsonError(error.message, 500);
  }
  if (!invite || invite.status !== "pending") {
    return jsonError("invitation not found or no longer valid", 404);
  }
  if (new Date(invite.expires_at).getTime() < Date.now()) {
    return jsonError("invitation has expired", 410);
  }

  const tenant = Array.isArray(invite.tenants) ? invite.tenants[0] : invite.tenants;
  const callerEmail = (user.email ?? "").toLowerCase();
  const inviteEmail = invite.email.toLowerCase();
  const emailMatches = callerEmail === inviteEmail;

  return NextResponse.json(
    {
      invitation: {
        id: invite.id,
        email: invite.email,
        role: invite.role,
        status: invite.status,
        expiresAt: invite.expires_at,
        createdAt: invite.created_at,
        tenant: tenant ?? null,
      },
      emailMatches,
      callerEmail: user.email ?? null,
    },
    { headers: NO_STORE_HEADERS },
  );
}
