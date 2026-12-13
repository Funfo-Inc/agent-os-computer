"use client";

import { SettingsPage, SettingsRefreshButton } from "@/components/settings/settings-page";

import * as React from "react";
import {
  Loader2,
  Mail,
  Trash2,
  UserMinus,
} from "lucide-react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useQueryClient } from "@tanstack/react-query";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useLocale, useT, type Locale } from "@/lib/i18n";
import { chatKeys, membersKeys } from "@/lib/query/keys";
import { cn } from "@/lib/utils";
import {
  parseInvitationEmails,
  sendWorkspaceInvitations,
  type InvitationSendResult,
} from "./workspace-invitations";

type Role = "owner" | "admin" | "member";
type InviteRole = "admin" | "member";

type Member = {
  userId: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
  role: Role;
  joinedAt: string;
};

type Invitation = {
  id: string;
  tenant_id: string;
  email: string;
  role: InviteRole;
  status: "pending" | "accepted" | "revoked" | "expired";
  expires_at: string;
  created_at: string;
  invited_by: string | null;
};

function relativeFromNow(iso: string, locale: Locale): string {
  const timestamp = new Date(iso).getTime();
  if (Number.isNaN(timestamp)) return iso;
  const diff = timestamp - Date.now();
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const units = [[86_400_000, "day"], [3_600_000, "hour"], [60_000, "minute"]] as const;
  for (const [duration, unit] of units) {
    if (Math.abs(diff) >= duration) return formatter.format(Math.trunc(diff / duration), unit);
  }
  return formatter.format(0, "second");
}

function roleBadgeTone(role: Role): string {
  if (role === "owner") return "border-amber-500/40 text-amber-700 dark:text-amber-300";
  if (role === "admin") return "border-sky-500/40 text-sky-700 dark:text-sky-300";
  return "border-muted-foreground/30 text-muted-foreground";
}

function initials(name: string | null, email: string | null): string {
  const src = name?.trim() || email?.trim() || "?";
  const parts = src.split(/[\s@.]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

/**
 * Settings → Members. The roster sits beside the invitation tools when
 * the settings panel is wide enough, and comes first on smaller screens.
 * Most actions are admin+; non-owners can leave the agent computer themselves.
 */
export function WorkspaceMembersSettings() {
  const t = useT();
  const { locale } = useLocale();
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const workspaceSlug = useWorkspaceSlug();
  const {
    activeId,
    activeRole,
    loading: workspaceLoading,
    refresh: refreshSwitcher,
  } = useActiveWorkspace();

  const [members, setMembers] = React.useState<Member[] | null>(null);
  const [invites, setInvites] = React.useState<Invitation[] | null>(null);
  const [callerUserId, setCallerUserId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [opError, setOpError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  const [inviteEmail, setInviteEmail] = React.useState("");
  const [inviteRole, setInviteRole] = React.useState<InviteRole>("member");
  const [inviting, setInviting] = React.useState(false);
  const [inviteResults, setInviteResults] = React.useState<InvitationSendResult[]>([]);
  const [inviteValidationError, setInviteValidationError] = React.useState<string | null>(null);
  const parsedInvites = parseInvitationEmails(inviteEmail);
  const [memberRemovalTarget, setMemberRemovalTarget] = React.useState<{
    userId: string;
    isSelf: boolean;
    label: string;
  } | null>(null);
  const [removingMember, setRemovingMember] = React.useState(false);
  const [revokeTarget, setRevokeTarget] = React.useState<Invitation | null>(null);
  const [revoking, setRevoking] = React.useState(false);

  const isAdmin = activeRole === "owner" || activeRole === "admin";
  const isOwner = activeRole === "owner";

  const refresh = React.useCallback(async () => {
    if (!activeId) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    try {
      const reqs = [
        apiFetch(`/api/admin/tenants/${activeId}/members`, {
          cache: "no-store",
          signal: ctrl.signal,
        }),
      ];
      if (isAdmin) {
        reqs.push(
          apiFetch(`/api/admin/tenants/${activeId}/invitations`, {
            cache: "no-store",
            signal: ctrl.signal,
          }),
        );
      }
      const [memRes, inviteRes] = await Promise.all(reqs);
      if (!memRes.ok) {
        const body = (await memRes.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(body.error ?? `HTTP ${memRes.status}`);
      }
      const memBody = (await memRes.json()) as {
        members: Member[];
        callerUserId: string;
      };
      setMembers(memBody.members);
      setCallerUserId(memBody.callerUserId);

      if (inviteRes) {
        if (!inviteRes.ok) {
          const body = (await inviteRes.json().catch(() => ({}))) as {
            error?: string;
          };
          throw new Error(body.error ?? `HTTP ${inviteRes.status}`);
        }
        const invBody = (await inviteRes.json()) as {
          invitations: Invitation[];
        };
        setInvites(invBody.invitations);
      } else {
        setInvites([]);
      }
    } catch (err) {
      if ((err as { name?: string }).name === "AbortError") return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeId, apiFetch, isAdmin]);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const sendInvite = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeId || inviting) return;
    setOpError(null);
    setInviteValidationError(null);
    const { emails, invalidEmails } = parsedInvites;
    if (invalidEmails.length > 0) {
      setInviteValidationError(t("Check these email addresses: {emails}", { emails: invalidEmails.join(", ") }));
      return;
    }
    if (emails.length === 0) {
      setInviteValidationError(t("Enter a valid email address."));
      return;
    }
    setInviting(true);
    setInviteResults([]);
    try {
      const results = await sendWorkspaceInvitations(
        emails,
        (email) => apiFetch(`/api/admin/tenants/${activeId}/invitations`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, role: inviteRole }),
        }),
        (result) => setInviteResults((current) => [...current, result]),
      );
      await refresh();
      // Delivery failures already have a pending invitation. Leave only failed
      // requests in the form, so known successes aren't invited again on retry.
      setInviteEmail(results.filter((result) => result.status === "failed").map((result) => result.email).join("\n"));
    } finally {
      setInviting(false);
    }
  };

  const changeRole = async (userId: string, role: Role) => {
    if (!activeId) return;
    setOpError(null);
    try {
      const r = await apiFetch(
        `/api/admin/tenants/${activeId}/members/${userId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role }),
        },
      );
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${r.status}`);
      }
      await refresh();
      // The org chart reads the same roster through React Query — keep its
      // role labels in step with the change made here.
      void queryClient.invalidateQueries({ queryKey: membersKeys.all });
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
    }
  };

  const removeMember = async (userId: string, isSelf: boolean) => {
    if (!activeId) return;
    setRemovingMember(true);
    setOpError(null);
    try {
      const r = await apiFetch(
        `/api/admin/tenants/${activeId}/members/${userId}`,
        { method: "DELETE" },
      );
      const body = (await r.json().catch(() => ({}))) as {
        error?: string;
        agents?: { failed?: { slug: string; error: string }[] } | null;
      };
      if (!r.ok) {
        throw new Error(body.error ?? `HTTP ${r.status}`);
      }
      if (isSelf) {
        // Active workspace cookie was cleared server-side; reload to
        // pick up the new active workspace (or land on onboarding if
        // this was their only one).
        window.location.reload();
        return;
      }
      await refresh();
      await refreshSwitcher();
      // The org chart and agents pages read the roster + agent list through
      // React Query with a 30s freshness window; removal just hard-deleted the
      // member's private agents server-side, so mark both stale here or
      // navigating back within the window shows the ghosts until a hard
      // refresh.
      void queryClient.invalidateQueries({ queryKey: membersKeys.all });
      void queryClient.invalidateQueries({
        queryKey: chatKeys.runtimeAgents(workspaceSlug),
      });
      setMemberRemovalTarget(null);
      // Agent offboarding is best-effort server-side (the membership row is
      // already gone when it runs) — surface partial failures instead of
      // silently leaving orphaned agents in the fleet.
      const failedAgents = body.agents?.failed ?? [];
      if (failedAgents.length > 0) {
        setOpError(
          t(
            "Member removed, but some of their agents could not be cleaned up: {slugs}. Delete them from the Agents page.",
            { slugs: failedAgents.map((f) => f.slug).join(", ") },
          ),
        );
      }
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
    } finally {
      setRemovingMember(false);
    }
  };

  const revokeInvite = async (invitation: Invitation) => {
    if (!activeId) return;
    setRevoking(true);
    setOpError(null);
    try {
      const r = await apiFetch(
        `/api/admin/tenants/${activeId}/invitations/${invitation.id}`,
        { method: "DELETE" },
      );
      if (!r.ok) {
        const body = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${r.status}`);
      }
      await refresh();
      setRevokeTarget(null);
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
    } finally {
      setRevoking(false);
    }
  };

  return (
    <SettingsPage
      title={t("Members")}
      description={t("Invite teammates, manage roles, and revoke access.")}
      width={isAdmin ? "wide" : "content"}
      actions={<SettingsRefreshButton onClick={() => void refresh()} loading={loading} disabled={!activeId} />}
    >
      {error ? (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 text-sm">
          <span className="font-medium text-rose-700 dark:text-rose-300">
            {t("Failed to load:")}
          </span>{" "}
          <span className="text-muted-foreground">{error}</span>
        </div>
      ) : null}

      {opError ? (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
          <span className="font-medium text-amber-700 dark:text-amber-300">
            {opError}
          </span>
        </div>
      ) : null}

      {!activeId ? (
        workspaceLoading ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <div className="overflow-hidden rounded-xl border bg-card p-6 text-sm text-muted-foreground">
            {t("No active agent computer.")}
          </div>
        )
      ) : null}

      <div className={cn("grid items-start gap-6", isAdmin && "@4xl/agent:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]")}>
        {/* Members list */}
        <section className="@container/members min-w-0 overflow-hidden rounded-xl border bg-card">
          <header className="flex items-center gap-2 border-b bg-muted/20 px-4 py-3 text-sm font-medium">
            <h2>{t("Members")}</h2>
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-normal tabular-nums text-muted-foreground">
              {members ? members.length : ""}
            </span>
          </header>
          {members === null ? (
            <div className="p-4">
              <Skeleton className="h-32 w-full" />
            </div>
          ) : members.length === 0 ? (
            <div className="px-5 py-6 text-sm text-muted-foreground">
              {t("No members yet.")}
            </div>
          ) : (
            <ul className="divide-y">
              {members.map((m) => {
                const isSelf = m.userId === callerUserId;
                const canEditRole =
                  isAdmin &&
                  (m.role !== "owner" || isOwner) &&
                  !isSelf;
                const canRemove =
                  (isAdmin && m.role !== "owner") ||
                  (isOwner && m.role === "owner" && !isSelf) ||
                  (isSelf && m.role !== "owner");
                return (
                  <li
                    key={m.userId}
                    className="flex items-center gap-3 px-4 py-3 text-sm"
                  >
                    <Avatar className="size-9 shrink-0">
                      {m.avatarUrl ? <AvatarImage src={m.avatarUrl} /> : null}
                      <AvatarFallback>
                        {initials(m.name, m.email)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-medium">
                          {m.name ?? m.email ?? m.userId}
                        </span>
                        {isSelf ? (
                          <Badge
                            variant="outline"
                            className="border-muted-foreground/30 text-sm font-medium"
                          >
                            {t("You")}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {m.email ?? t("(no email on file)")}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {canEditRole ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <button
                                type="button"
                                className={cn(
                                  "rounded-md border px-2 py-1 text-xs hover:bg-muted",
                                  roleBadgeTone(m.role),
                                )}
                              >
                                {t(m.role)}
                              </button>
                            }
                          />
                          <DropdownMenuContent align="end" className="min-w-32">
                            {(isOwner ? (["owner", "admin", "member"] as Role[]) : (["admin", "member"] as Role[])).map(
                              (r) => (
                                <DropdownMenuItem
                                  key={r}
                                  onClick={() => void changeRole(m.userId, r)}
                                >
                                  {t(r)}
                                </DropdownMenuItem>
                              ),
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : (
                        <Badge
                          variant="outline"
                          className={cn("text-xs", roleBadgeTone(m.role))}
                        >
                          {t(m.role)}
                        </Badge>
                      )}
                      <span className="hidden text-xs leading-relaxed text-muted-foreground @xl/members:inline">
                        {t("Joined {time}", { time: relativeFromNow(m.joinedAt, locale) })}
                      </span>
                      {canRemove ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="size-7 p-0"
                          onClick={() =>
                            setMemberRemovalTarget({
                              userId: m.userId,
                              isSelf,
                              label: m.name ?? m.email ?? m.userId,
                            })
                          }
                          title={isSelf ? t("Leave agent computer") : t("Remove member")}
                        >
                          {isSelf ? (
                            <UserMinus className="size-3.5" />
                          ) : (
                            <Trash2 className="size-3.5" />
                          )}
                        </Button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {activeId && isAdmin ? (
          <div className="min-w-0 space-y-6">
            {/* Invite form */}
            <section className="min-w-0 overflow-hidden rounded-xl border bg-card">
              <header className="space-y-1 border-b bg-muted/20 px-4 py-3">
                <h2 className="text-sm font-medium">{t("Invite by email")}</h2>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t("Invitations are sent as magic links.")}
                </p>
              </header>
              <form onSubmit={sendInvite}>
                <div className="space-y-2.5 px-4 py-4">
                  <div className="flex items-center justify-between gap-3">
                    <label htmlFor="invite-email" className="text-sm font-medium">
                      {t("Email addresses")}
                    </label>
                    {parsedInvites.emails.length > 0 ? (
                      <span className="rounded-md bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground">
                        {parsedInvites.emails.length === 1
                          ? t("1 recipient")
                          : t("{count} recipients", { count: parsedInvites.emails.length })}
                      </span>
                    ) : null}
                  </div>
                  <textarea
                    id="invite-email"
                    rows={3}
                    value={inviteEmail}
                    onChange={(e) => {
                      setInviteEmail(e.target.value);
                      setInviteValidationError(null);
                    }}
                    placeholder="teammate@company.com, another@company.com"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    aria-describedby={inviteValidationError ? "invite-email-hint invite-email-error" : "invite-email-hint"}
                    aria-invalid={Boolean(inviteValidationError)}
                    disabled={inviting}
                    className="block min-h-24 w-full min-w-0 resize-y rounded-lg border border-input bg-background px-3 py-2.5 text-sm leading-6 outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground/60 focus-visible:border-primary/50 focus-visible:ring-2 focus-visible:ring-primary/15 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive/15 dark:bg-input/20"
                  />
                  <p id="invite-email-hint" className="text-xs leading-relaxed text-muted-foreground">
                    {t("Separate with commas or line breaks. Duplicates are removed.")}
                  </p>
                  {inviteValidationError ? (
                    <p id="invite-email-error" role="alert" className="break-words text-sm text-destructive">
                      {inviteValidationError}
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-col gap-3 border-t bg-muted/15 px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <p className="text-xs font-medium">{t("Role")}</p>
                      <p id="invite-role-hint" className="text-xs text-muted-foreground">
                        {t("Applies to everyone")}
                      </p>
                    </div>
                    <div
                      role="radiogroup"
                      aria-label={t("Invite role")}
                      aria-describedby="invite-role-hint"
                      className="flex shrink-0 gap-0.5 rounded-lg bg-muted/70 p-1"
                    >
                      {(["member", "admin"] as const).map((role) => (
                        <button
                          key={role}
                          type="button"
                          role="radio"
                          aria-checked={inviteRole === role}
                          disabled={inviting}
                          onClick={() => setInviteRole(role)}
                          className={cn(
                            "h-8 rounded-md px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
                            inviteRole === role
                              ? "bg-background font-medium text-foreground shadow-xs ring-1 ring-border/50"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {t(role === "member" ? "Member" : "Admin")}
                        </button>
                      ))}
                    </div>
                  </div>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={inviting || (parsedInvites.emails.length === 0 && parsedInvites.invalidEmails.length === 0)}
                    className="h-9 w-full gap-2 px-4"
                  >
                    {inviting ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Mail className="size-3.5" />
                    )}
                    {inviting
                      ? t("Sending {done}/{total}…", { done: inviteResults.length, total: parsedInvites.emails.length })
                      : parsedInvites.emails.length > 1
                        ? t("Send {count} invites", { count: parsedInvites.emails.length })
                        : t("Send invite")}
                  </Button>
                </div>
              </form>

              {inviteResults.length > 0 ? (
                <ul aria-live="polite" aria-label={t("Invitation results")} className="max-h-72 space-y-3 overflow-y-auto border-t bg-muted/30 px-4 py-3 text-xs">
                  {inviteResults.map((result) => (
                    <li key={result.email} className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant="outline"
                          className={result.status === "sent"
                            ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-300"
                            : "border-amber-500/40 text-amber-700 dark:text-amber-300"}
                        >
                          {t(result.status === "sent" ? "Email sent" : result.status === "email-failed" ? "Email could not be sent" : "Invitation failed")}
                        </Badge>
                        <span className="break-all font-mono text-muted-foreground">{result.email}</span>
                      </div>
                      {result.status === "email-failed" ? (
                        <p className="text-amber-700 dark:text-amber-300">
                          {t("Invitation created. Revoke the pending invitation before trying to send another email.")}
                        </p>
                      ) : null}
                      {result.error ? <p className="break-words text-amber-700 dark:text-amber-300">{t(result.error)}</p> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>

            {/* Pending invitations (admin only) */}
            <section className="min-w-0 overflow-hidden rounded-xl border bg-card">
              <header className="flex items-center gap-2 border-b bg-muted/20 px-4 py-3 text-sm font-medium">
                <h2>{t("Pending invitations")}</h2>
                <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-normal tabular-nums text-muted-foreground">
                  {invites ? invites.length : ""}
                </span>
              </header>
              {invites === null ? (
                <div className="p-4">
                  <Skeleton className="h-20 w-full" />
                </div>
              ) : invites.length === 0 ? (
                <div className="px-4 py-5 text-sm text-muted-foreground">
                  {t("No pending invitations.")}
                </div>
              ) : (
                <ul className="divide-y">
                  {invites.map((inv) => (
                    <li
                      key={inv.id}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 px-4 py-3 text-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="break-all font-medium">{inv.email}</div>
                        <div className="mt-1 text-xs leading-relaxed text-muted-foreground">
                          {t("Invited as {role} · sent {sent} · expires {expires}", {
                            role: t(inv.role),
                            sent: relativeFromNow(inv.created_at, locale),
                            expires: relativeFromNow(inv.expires_at, locale),
                          })}
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="-mr-2 h-7 shrink-0 gap-1.5 px-2 text-xs"
                        onClick={() => setRevokeTarget(inv)}
                      >
                        <Trash2 className="size-3.5" />
                        {t("Revoke")}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        ) : null}
      </div>

      <Dialog
        open={memberRemovalTarget !== null}
        onOpenChange={(open) => {
          if (!open && !removingMember) setMemberRemovalTarget(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {memberRemovalTarget?.isSelf
                ? t("Leave agent computer?")
                : t("Remove member?")}
            </DialogTitle>
            <DialogDescription>
              {memberRemovalTarget?.isSelf ? (
                <>
                  {t("You'll need a new invitation to rejoin this agent computer.")}{" "}
                  {t(
                    "Your private agents will be deleted and your public agents will be transferred to the agent computer owner, without your saved website sign-ins.",
                  )}
                </>
              ) : memberRemovalTarget ? (
                <>
                  {t("Remove")}{" "}
                  <span className="font-medium text-foreground">
                    {memberRemovalTarget.label}
                  </span>{" "}
                  {t("from this agent computer?")}{" "}
                  {t(
                    "Their private agents will be deleted and their public agents will be transferred to the agent computer owner, without their saved website sign-ins.",
                  )}
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={removingMember}
              onClick={() => setMemberRemovalTarget(null)}
            >
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={removingMember || !memberRemovalTarget}
              onClick={() =>
                memberRemovalTarget
                  ? void removeMember(
                      memberRemovalTarget.userId,
                      memberRemovalTarget.isSelf,
                    )
                  : undefined
              }
            >
              {removingMember ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <UserMinus className="size-3.5" />
              )}
              {memberRemovalTarget?.isSelf ? t("Leave agent computer") : t("Remove member")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={revokeTarget !== null}
        onOpenChange={(open) => {
          if (!open && !revoking) setRevokeTarget(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Revoke invitation?")}</DialogTitle>
            <DialogDescription>
              {revokeTarget ? (
                <>
                  {t("This will revoke the pending invitation for")}{" "}
                  <span className="font-mono text-foreground">
                    {revokeTarget.email}
                  </span>
                  . {t("They won't be able to use this invite link.")}
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={revoking}
              onClick={() => setRevokeTarget(null)}
            >
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={revoking || !revokeTarget}
              onClick={() =>
                revokeTarget ? void revokeInvite(revokeTarget) : undefined
              }
            >
              {revoking ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Trash2 className="size-3.5" />
              )}
              {t("Revoke invitation")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsPage>
  );
}
