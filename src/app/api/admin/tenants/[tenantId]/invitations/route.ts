import { randomBytes } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import {
  NO_STORE_HEADERS,
  jsonError,
  requireTenantMember,
} from "@/lib/api/tenant-route-guard";
import { workspaceInvitationEmail } from "@/lib/email/invitation-email";
import { sendTransactionalEmail } from "@/lib/email/resend";
import { DEFAULT_LOCALE, normalizeLocale } from "@/lib/i18n/locales";
import { supabaseAdmin } from "@/lib/supabase/server";
import { sharesPersonalFolder } from "@/lib/api/workspace-file-paths";
import { resolveMemberLabels } from "@/lib/drive/member-labels";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type InviteRole = "admin" | "member";

function isInviteRole(value: unknown): value is InviteRole {
  return value === "admin" || value === "member";
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function inviteToken(): string {
  // 32-byte url-safe token. base64url is fine for the link param; we
  // store the same string in the table to avoid hashing complexity for
  // a 7-day TTL artifact that is also rate-limited by RLS.
  return randomBytes(32).toString("base64url");
}

function appOrigin(request: NextRequest): string {
  const env = serverEnv();
  if (env.appUrl) return env.appUrl.replace(/\/+$/, "");
  // Fall back to the inbound request origin so local dev works without
  // explicit APP_URL config.
  return request.nextUrl.origin;
}

function notificationUrl(origin: string): string {
  return new URL("/inbox/notifications", origin).toString();
}

/**
 * GET /api/admin/tenants/[tenantId]/invitations
 *
 * Lists invitations for the workspace. Admin+ only. By default returns
 * `pending` rows; pass `?status=accepted|revoked|expired|all` to widen.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;

  const statusFilter = request.nextUrl.searchParams.get("status") ?? "pending";
  const admin = supabaseAdmin();

  // The typed schema's `eq("status", ...)` narrows to the union; widen to
  // `string` so a runtime-supplied query param doesn't fight the
  // TenantInvitationStatus enum.
  const baseQuery = admin
    .from("tenant_invitations")
    .select(
      "id, tenant_id, email, role, status, expires_at, created_at, accepted_at, invited_by",
    )
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false });

  const { data, error } =
    statusFilter === "all"
      ? await baseQuery
      : await baseQuery.eq(
          "status",
          statusFilter as "pending" | "accepted" | "revoked" | "expired",
        );
  if (error) {
    console.error(
      `[/api/admin/tenants/${tenantId}/invitations GET]`,
      error,
    );
    return jsonError(error.message, 500);
  }

  return NextResponse.json(
    { invitations: data ?? [] },
    { headers: NO_STORE_HEADERS },
  );
}

/**
 * POST /api/admin/tenants/[tenantId]/invitations
 *
 * Body: `{ email: string, role: "admin" | "member" }`
 *
 * Inserts a `pending` invitation row. Brand-new invitees get a confirmed
 * Supabase Auth row so the invite-only OTP flow can send sign-in codes
 * immediately. Invitees receive an app-owned Resend transactional email and
 * see the invite in `/inbox/notifications`. Idempotency: a duplicate active
 * invite for the same
 * (tenant, email) returns 409 — admins should revoke the old one first.
 *
 * Returns the row + email delivery status. Accepting the workspace remains an
 * explicit in-app action backed by `tenant_invitations`.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;

  let payload: { email?: unknown; role?: unknown };
  try {
    payload = await request.json();
  } catch {
    return jsonError("invalid JSON body", 400);
  }

  const email =
    typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  if (!EMAIL_PATTERN.test(email)) {
    return jsonError("invalid email", 400);
  }
  const role: InviteRole = isInviteRole(payload.role) ? payload.role : "member";

  const admin = supabaseAdmin();

  const { data: tenant, error: tenantError } = await admin
    .from("tenants")
    .select("slug, name")
    .eq("id", tenantId)
    .maybeSingle();
  if (tenantError) {
    return jsonError(tenantError.message, 500);
  }
  if (!tenant) {
    return jsonError("tenant not found", 404);
  }
  const workspaceName = tenant.name ?? tenant.slug;

  const { data: inviter } = await admin.auth.admin.getUserById(guard.userId);
  const inviteLocale = normalizeLocale(
    inviter.user?.user_metadata?.locale ?? DEFAULT_LOCALE,
  );

  // Reject if the invitee is already a member of this workspace.
  // We need the auth user id for this — try to look it up via the admin
  // listUsers filter; if the user doesn't exist yet, it isn't a duplicate.
  const { data: usersList } = await admin.auth.admin.listUsers({ perPage: 200 });
  const existingUser = usersList?.users.find(
    (u) => (u.email ?? "").toLowerCase() === email,
  );
  if (existingUser) {
    const { data: existingMember } = await admin
      .from("tenant_members")
      .select("user_id")
      .eq("tenant_id", tenantId)
      .eq("user_id", existingUser.id)
      .maybeSingle();
    if (existingMember) {
      return jsonError("That user is already a member of this agent computer.", 409);
    }
  }

  // Two addresses that differ only in punctuation get one personal folder
  // inside every agent (`sharesPersonalFolder`). Refuse the second one here,
  // before it becomes a member who shares someone's files.
  const [{ data: memberRows }, { data: embedRows }, { data: pendingRows }] = await Promise.all([
    admin.from("tenant_members").select("user_id").eq("tenant_id", tenantId),
    admin.from("embed_chain_members").select("user_id, email").eq("tenant_id", tenantId),
    admin.from("tenant_invitations").select("email").eq("tenant_id", tenantId).eq("status", "pending"),
  ]);
  const embedEmails = new Map((embedRows ?? []).map((row) => [row.user_id as string, row.email as string]));
  const otherMemberIds = (memberRows ?? []).map((row) => row.user_id as string).filter((id) => !embedEmails.has(id));
  const labels = await resolveMemberLabels(admin, otherMemberIds);
  const takenAddresses = [
    ...embedEmails.values(),
    ...Object.values(labels).map((label) => label.email),
    ...(pendingRows ?? []).map((row) => row.email as string),
  ].filter((value): value is string => typeof value === "string" && value.length > 0);
  if (takenAddresses.some((taken) => sharesPersonalFolder(taken, email))) {
    return jsonError(
      "That address is too close to an existing member's: the two would share one personal folder. Use a different address.",
      409,
    );
  }

  const token = inviteToken();
  const insert = await admin
    .from("tenant_invitations")
    .insert({
      tenant_id: tenantId,
      email,
      role,
      token,
      invited_by: guard.userId,
    })
    .select(
      "id, tenant_id, email, role, status, expires_at, created_at, token, invited_by",
    )
    .single();

  if (insert.error || !insert.data) {
    if (insert.error?.code === "23505") {
      return jsonError(
        "There is already a pending invitation for that email. Revoke it before sending a new one.",
        409,
      );
    }
    console.error(
      `[/api/admin/tenants/${tenantId}/invitations POST] insert`,
      insert.error,
    );
    return jsonError(insert.error?.message ?? "invite insert failed", 500);
  }

  const invitation = insert.data;
  const origin = appOrigin(request);
  const acceptUrl = `${origin}/invitations/${invitation.token}`;
  const existingUserNotificationsUrl = notificationUrl(origin);
  const inviteeMetadata = {
    invited_to_tenant: tenantId,
    invited_role: role,
    invite_locale: inviteLocale,
    workspace_name: workspaceName,
  };

  // The invitation row is the durable notification source. Email delivery only
  // nudges the invitee to sign in and review the notification in-app.
  let emailSent = false;
  let emailError: string | null = null;
  const actionLink: string | null = null;

  try {
    let authReady = true;

    if (!existingUser) {
      // Confirm the email up front. The user still proves inbox ownership when
      // they request the OTP from `/login`, but they no longer need to click a
      // separate Supabase confirmation link first.
      const { error: createError } = await admin.auth.admin.createUser({
        email,
        email_confirm: true,
        user_metadata: inviteeMetadata,
      });
      if (createError) {
        emailError = createError.message;
        authReady = false;
      }
    } else if (!existingUser.email_confirmed_at) {
      const { error: confirmError } = await admin.auth.admin.updateUserById(
        existingUser.id,
        { email_confirm: true },
      );
      if (confirmError) {
        emailError = confirmError.message;
        authReady = false;
      }
    }

    if (authReady) {
      const emailBody = workspaceInvitationEmail({
        workspaceName,
        role,
        notificationsUrl: existingUserNotificationsUrl,
        appUrl: origin,
      });
      await sendTransactionalEmail({
        to: email,
        subject: emailBody.subject,
        html: emailBody.html,
        text: emailBody.text,
      });
      emailSent = true;
    }
  } catch (err) {
    emailError = err instanceof Error ? err.message : String(err);
  }

  // Strip the token from the public response — only the email recipient
  // (or an admin who copies `acceptUrl`) should see it.
  const { token: _token, ...safe } = invitation;
  void _token;

  return NextResponse.json(
    {
      invitation: safe,
      acceptUrl,
      emailSent,
      emailError,
      actionLink,
    },
    { status: 201, headers: NO_STORE_HEADERS },
  );
}
