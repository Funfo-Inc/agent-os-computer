"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, ShieldX } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n";

type Tenant = { id: string; slug: string; name?: string | null } | null;

export function AcceptInvitationView({
  token,
  valid,
  expired,
  invite,
  tenant,
  callerEmail,
  emailMatches,
  needsUsername,
  initialUsername,
}: {
  token: string;
  valid: boolean;
  expired: boolean;
  invite: {
    email: string;
    role: "admin" | "member";
    status: "pending" | "accepted" | "revoked" | "expired";
  } | null;
  tenant: Tenant;
  callerEmail: string | null;
  emailMatches: boolean;
  needsUsername: boolean;
  initialUsername: string;
}) {
  const t = useT();
  const router = useRouter();
  const [accepting, setAccepting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [username, setUsername] = React.useState(initialUsername);

  if (!valid) {
    return (
      <div className="space-y-3 rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 text-sm">
        <div className="flex items-center gap-2 font-medium text-rose-700 dark:text-rose-300">
          <ShieldX className="size-4" />
          {expired
            ? t("This invitation has expired.")
            : invite?.status === "accepted"
              ? t("This invitation has already been accepted.")
              : invite?.status === "revoked"
                ? t("This invitation has been revoked.")
                : t("Invitation not found.")}
        </div>
        <p className="text-xs text-muted-foreground">
          {t("Ask the agent computer admin to send a new invite.")}
        </p>
        <Button
          size="sm"
          variant="outline"
          className="w-full"
          onClick={() => router.push(tenant?.slug ? `/${tenant.slug}` : "/app")}
        >
          {t("Go to app")}
        </Button>
      </div>
    );
  }

  if (!emailMatches) {
    return (
      <div className="space-y-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
        <div className="font-medium text-amber-700 dark:text-amber-300">
          {t("Email mismatch")}
        </div>
        <p className="text-xs text-muted-foreground">
          {t("This invitation is for")}{" "}
          <code className="font-mono">{invite!.email}</code>, but
          {" "}{t("you're signed in as")}{" "}
          <code className="font-mono">{callerEmail ?? "(no email)"}</code>.
          {" "}
          {t("Sign out and use the link from the invitation email, or ask the agent computer admin to resend it to your address.")}
        </p>
        <form action="/auth/sign-out" method="post">
          <Button type="submit" size="sm" variant="outline" className="w-full">
            {t("Sign out and try again")}
          </Button>
        </form>
      </div>
    );
  }

  const onAccept = async () => {
    const trimmedUsername = username.trim().replace(/\s+/g, " ");
    if (needsUsername && !trimmedUsername) {
      setError(t("Enter a username before accepting the invitation."));
      return;
    }

    setAccepting(true);
    setError(null);
    try {
      const r = await fetch(`/api/invitations/${token}/accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          needsUsername ? { username: trimmedUsername } : {},
        ),
      });
      const body = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
      // Surface the new membership to anything listening (workspace
      // switcher refresh, etc.) and route into the app.
      try {
        window.dispatchEvent(new Event("agent-os:workspaces-changed"));
      } catch {
        // Best-effort; ignore in environments without the event API.
      }
      router.push(tenant?.slug ? `/${tenant.slug}` : "/app");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setAccepting(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="rounded-lg border bg-muted/30 p-3 text-xs">
        <div className="text-muted-foreground">{t("Signed in as")}</div>
        <div className="font-mono">{callerEmail}</div>
      </div>
      {tenant ? (
        <div className="rounded-lg border bg-card p-3 text-xs">
          <div className="text-muted-foreground">{t("Agent computer")}</div>
          <div className="font-medium">{tenant.name ?? tenant.slug}</div>
          <div className="font-mono text-[11px] text-muted-foreground">
            {tenant.slug}
          </div>
        </div>
      ) : null}
      {needsUsername ? (
        <div className="space-y-1.5 rounded-lg border bg-card p-3">
          <label
            htmlFor="invitation-username"
            className="text-xs font-medium"
          >
            {t("Choose a username")}
          </label>
          <Input
            id="invitation-username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder={t("Your display name")}
            maxLength={48}
            disabled={accepting}
          />
          <p className="text-[11px] text-muted-foreground">
            {t("This name is shown to teammates after you join.")}
          </p>
        </div>
      ) : null}
      {error ? (
        <p className="text-[11px] text-rose-700 dark:text-rose-400">{error}</p>
      ) : null}
      <Button
        type="button"
        className="w-full gap-1.5"
        onClick={() => void onAccept()}
        disabled={accepting || (needsUsername && !username.trim())}
      >
        {accepting ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : (
          <CheckCircle2 className="size-3.5" />
        )}
        {t("Accept invitation")}
      </Button>
    </div>
  );
}
