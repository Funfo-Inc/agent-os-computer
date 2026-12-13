import { redirect } from "next/navigation";

import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";

import { InvitationPageHeader } from "./header";
import { AcceptInvitationView } from "./view";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * /invitations/[token]
 *
 * Landing page for invitation links. The proxy at `src/proxy.ts` already
 * redirects unauthenticated traffic to `/login?next=...`, so by the time
 * this page renders the user is signed in.
 *
 * We do the database read here as a server component instead of via the
 * client-side `/api/invitations/[token]` route so the initial paint can
 * already show the workspace name + invite metadata. The accept POST is
 * a client island below.
 */
export default async function AcceptInvitationPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) {
    // Defensive — proxy should have already done this. Keep `next`
    // pointing at the same URL so the magic-link round-trip lands back
    // on this page.
    redirect(`/login?next=${encodeURIComponent(`/invitations/${token}`)}`);
  }

  const admin = supabaseAdmin();
  const { data: invite } = await admin
    .from("tenant_invitations")
    .select(
      "id, email, role, status, expires_at, tenants:tenant_id (id, slug, name)",
    )
    .eq("token", token)
    .maybeSingle();

  const tenant = invite
    ? Array.isArray(invite.tenants)
      ? invite.tenants[0] ?? null
      : invite.tenants
    : null;

  const callerEmail = (user.email ?? "").toLowerCase();
  const inviteEmail = invite?.email.toLowerCase() ?? "";
  const emailMatches = invite ? callerEmail === inviteEmail : false;
  const expired = invite ? isInvitationExpired(invite.expires_at) : false;
  const valid = !!invite && invite.status === "pending" && !expired;
  const meta = user.user_metadata ?? {};
  const existingUsername =
    typeof meta.username === "string" && meta.username.trim()
      ? meta.username.trim()
      : null;

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-muted/30 px-4 py-12">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.18]"
        style={{
          backgroundImage:
            "radial-gradient(circle at 1px 1px, currentColor 1px, transparent 0)",
          backgroundSize: "16px 16px",
          color: "var(--muted-foreground)",
        }}
      />
      <div className="relative w-full max-w-md space-y-6">
        <div className="space-y-5 rounded-2xl border bg-background p-6 shadow-sm">
          <header className="flex flex-col items-center gap-3 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/agent-os-mark.svg"
              alt="Agent OS"
              className="h-14 w-14 [image-rendering:pixelated]"
            />
            <div className="space-y-1">
              <InvitationPageHeader
                valid={valid}
                tenantName={tenant?.name ?? tenant?.slug ?? null}
                role={invite?.role ?? null}
              />
            </div>
          </header>

          <AcceptInvitationView
            token={token}
            valid={valid}
            expired={expired}
            invite={
              invite
                ? {
                    email: invite.email,
                    role: invite.role as "admin" | "member",
                    status: invite.status as
                      | "pending"
                      | "accepted"
                      | "revoked"
                      | "expired",
                  }
                : null
            }
            tenant={tenant}
            callerEmail={user.email ?? null}
            emailMatches={emailMatches}
            needsUsername={!existingUsername}
            initialUsername={user.email?.split("@")[0] ?? ""}
          />
        </div>
        <p className="select-none text-center text-[11px] leading-none uppercase tracking-[0.22em] text-muted-foreground/60">
          Agent OS · 2026
        </p>
      </div>
    </main>
  );
}

function isInvitationExpired(expiresAt: string): boolean {
  return new Date(expiresAt).getTime() < Date.now();
}
