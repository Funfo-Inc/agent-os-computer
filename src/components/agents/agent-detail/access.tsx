"use client";

import {
  AlertTriangle,
  ChevronDown,
  Globe,
  Loader2,
  Lock,
  MessagesSquare,
  ShieldCheck,
  UserPlus,
} from "lucide-react";
import * as React from "react";
import toast from "react-hot-toast";

import { RemixIcon } from "@/components/icons/emblems";
import type { Agent } from "@/components/shell/types";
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import {
  agentAccessPeople,
  agentMemberPermission,
  hasImplicitAgentAccess,
} from "@/lib/agents/access-people";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useLocale, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type Visibility = "public" | "private" | "admins";

type WorkspaceMember = {
  userId: string;
  email: string | null;
  name: string | null;
  role: string;
  avatarUrl?: string | null;
};

/**
 * What a grant lets someone do. 'runner' — the default, and what "Add people…"
 * hands out — means they can chat with the agent. 'editor' additionally lets
 * them change its configuration, which is close to acting as the agent (it
 * uses ITS connected accounts, and its scheduled runs are unattended), so it
 * is a separate, deliberate choice rather than a side effect of sharing.
 */
type GrantRole = "runner" | "editor";

type AccessResponse = {
  run_visibility: Visibility;
  owner_user_id: string | null;
  cloneable: boolean;
  /** "Share chat history": since when the owner reads other people's chats. Null = off. */
  chat_history_shared_at?: string | null;
  member_user_ids: string[];
  member_grants?: Array<{ user_id: string; role: GrantRole }>;
  /** May change visibility / cloneable / the grant list: owner, or an admin on a workspace-shared agent. */
  can_manage: boolean;
  /** May hand the agent to another member: current agent owner only. */
  can_reassign?: boolean;
  access_locked_reason?: string | null;
};

type MembersResponse = {
  members: WorkspaceMember[];
  callerUserId: string;
};

function memberLabel(member: WorkspaceMember): string {
  return member.name || member.email || member.userId.slice(0, 8);
}

function memberInitials(member: WorkspaceMember): string {
  const src = member.name?.trim() || member.email?.trim() || "?";
  const parts = src.split(/[\s@.]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

/** Avatar + name (email secondary when both exist) — the shared row identity. */
function MemberIdentity({ member }: { member: WorkspaceMember }) {
  const showEmail = Boolean(member.name && member.email);
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2.5">
      <Avatar size="sm" className="shrink-0">
        {member.avatarUrl ? <AvatarImage src={member.avatarUrl} /> : null}
        <AvatarFallback>{memberInitials(member)}</AvatarFallback>
      </Avatar>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{memberLabel(member)}</span>
        {showEmail ? (
          <span className="block truncate text-[11px] text-muted-foreground">{member.email}</span>
        ) : null}
      </span>
    </span>
  );
}

export function AgentAccessSkeleton() {
  const t = useT();

  return (
    <div role="status" aria-label={t("Loading…")}>
      <div aria-hidden="true" className="@container/access w-full space-y-5 pb-2 [&_[data-slot=skeleton]]:motion-reduce:animate-none">
        <div className="space-y-2 border-b pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Skeleton className="h-6 w-24" />
            <Skeleton className="h-5 w-36 rounded-full" />
          </div>
          <Skeleton className="h-5 w-96 max-w-full" />
        </div>

        <div className="grid items-start gap-5 @[52rem]/access:grid-cols-[minmax(0,1fr)_18rem] @[52rem]/access:gap-6">
          <div className="min-w-0 space-y-5">
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Skeleton className="h-5 w-32" />
                <Skeleton className="h-6 w-28" />
              </div>
              <div className="space-y-2 py-1">
                <Skeleton className="h-3 w-3/4" />
                <Skeleton className="h-3 w-5/6" />
              </div>
            </div>

            <div className="space-y-2.5">
              <Skeleton className="h-5 w-40" />
              <div className="divide-y rounded-lg border">
                {[0, 1].map((row) => (
                  <div key={row} className="flex items-center gap-3 px-3 py-2.5">
                    <Skeleton className="size-6 shrink-0 rounded-full" />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <Skeleton className="h-4 w-24 max-w-full" />
                      <Skeleton className="h-3 w-44 max-w-full" />
                    </div>
                    <Skeleton className="h-4 w-12 shrink-0" />
                  </div>
                ))}
              </div>
              <Skeleton className="h-3 w-5/6" />
            </div>
          </div>

          <div className="grid min-w-0 gap-5 rounded-xl border bg-muted/20 p-4 @[36rem]/access:grid-cols-2 @[52rem]/access:grid-cols-1">
            <div className="min-w-0 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <Skeleton className="h-5 w-28" />
                <Skeleton className="h-4 w-12" />
              </div>
              <div className="space-y-2">
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-2/3" />
              </div>
            </div>
            <div className="min-w-0 space-y-3 border-t pt-4 @[36rem]/access:border-l @[36rem]/access:border-t-0 @[36rem]/access:pl-5 @[36rem]/access:pt-0 @[52rem]/access:border-l-0 @[52rem]/access:border-t @[52rem]/access:pl-0 @[52rem]/access:pt-4">
              <Skeleton className="h-5 w-20" />
              <div className="flex items-center gap-2.5">
                <Skeleton className="size-6 shrink-0 rounded-full" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-24 max-w-full" />
                  <Skeleton className="h-3 w-40 max-w-full" />
                </div>
              </div>
              <div className="space-y-2">
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-2/3" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AgentAccess({
  agent,
  needsConnectionAuth = false,
  onReviewConnection,
}: {
  agent: Pick<Agent, "id">;
  needsConnectionAuth?: boolean;
  onReviewConnection?: () => void;
}) {
  const t = useT();
  const { locale } = useLocale();
  const apiFetch = useWorkspaceApi();
  const visibilityInputName = React.useId();

  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [canManage, setCanManage] = React.useState(false);
  const [canReassign, setCanReassign] = React.useState(false);
  const [accessLocked, setAccessLocked] = React.useState(false);
  const [callerUserId, setCallerUserId] = React.useState<string | null>(null);
  const [ownerUserId, setOwnerUserId] = React.useState<string | null>(null);
  const [visibility, setVisibility] = React.useState<Visibility>("public");
  const [cloneable, setCloneable] = React.useState(false);
  // "Share chat history": since when the owner reads other people's chats with
  // this agent (null = off). Applies on click like a member grant, not through
  // the Save bar — turning it on is confirmed in a dialog first.
  const [historySharedAt, setHistorySharedAt] = React.useState<string | null>(null);
  const [historySaving, setHistorySaving] = React.useState(false);
  const [confirmShareHistory, setConfirmShareHistory] = React.useState(false);
  const [memberIds, setMemberIds] = React.useState<Set<string>>(new Set());
  // What each granted member may do. Parallel to `memberIds` (which stays the
  // membership truth); an id missing here reads as 'runner'.
  const [memberRoles, setMemberRoles] = React.useState<Map<string, GrantRole>>(new Map());
  const [members, setMembers] = React.useState<WorkspaceMember[]>([]);
  const [saving, setSaving] = React.useState(false);
  const [reassigning, setReassigning] = React.useState(false);
  // Member picked in the transfer menu, held until the confirm dialog resolves —
  // ownership transfer is one-way (the CALLER loses ownership), so it must not
  // fire straight off a <select> change.
  const [pendingOwner, setPendingOwner] = React.useState<WorkspaceMember | null>(null);
  // Member picked for removal, held until the remove-access dialog resolves —
  // revoking someone's access shouldn't fire off a single misclick.
  const [pendingRemoval, setPendingRemoval] = React.useState<WorkspaceMember | null>(null);

  // Snapshot of the last-saved state; Save stays disabled until the draft
  // differs, so the button doubles as the "you have unsaved changes" signal.
  const [savedSnapshot, setSavedSnapshot] = React.useState<{
    visibility: Visibility;
    cloneable: boolean;
    memberIds: Set<string>;
  } | null>(null);
  // Member grants apply immediately (see applyGrants) — only visibility and
  // cloneable ride the draft-then-Save flow, so they alone drive `dirty`.
  const dirty = React.useMemo(() => {
    if (!savedSnapshot) return false;
    if (savedSnapshot.visibility !== visibility) return true;
    if (savedSnapshot.cloneable !== cloneable) return true;
    return false;
  }, [savedSnapshot, visibility, cloneable]);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const [accessRes, membersRes] = await Promise.all([
          apiFetch(`/api/agents/${encodeURIComponent(agent.id)}/access`),
          apiFetch(`/api/agents/access/members`),
        ]);
        if (!accessRes.ok) throw new Error(`Could not load access (${accessRes.status})`);
        if (!membersRes.ok) throw new Error(`Could not load access (${membersRes.status})`);
        const access = (await accessRes.json()) as AccessResponse;
        const membersBody = (await membersRes.json()) as MembersResponse;
        if (cancelled) return;
        const vis = access.run_visibility === "private" || access.run_visibility === "admins" ? access.run_visibility : "public";
        setCanManage(access.can_manage);
        // Access management never implies the right to transfer ownership.
        setCanReassign(access.can_reassign === true);
        setAccessLocked(Boolean(access.access_locked_reason));
        setCallerUserId(membersBody.callerUserId || null);
        setOwnerUserId(access.owner_user_id);
        setVisibility(vis);
        setCloneable(access.cloneable);
        setHistorySharedAt(access.chat_history_shared_at ?? null);
        setMemberIds(new Set(access.member_user_ids));
        setMemberRoles(
          new Map((access.member_grants ?? []).map((grant) => [grant.user_id, grant.role])),
        );
        setSavedSnapshot({
          visibility: vis,
          cloneable: access.cloneable,
          memberIds: new Set(access.member_user_ids),
        });
        setMembers([...new Map(membersBody.members.map((member) => [member.userId, member])).values()]);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load access");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [agent.id, apiFetch]);

  // Member grants save on click, with optimistic updates and rollback.
  // The PATCH sends only `member_grants`, so an
  // unsaved visibility/cloneable draft is left alone. `pendingUserId` marks
  // the row whose change is in flight, so its spinner shows on the right row.
  const [memberSaving, setMemberSaving] = React.useState(false);
  const [pendingUserId, setPendingUserId] = React.useState<string | null>(null);
  const applyGrants = React.useCallback(
    async (next: Set<string>, nextRoles: Map<string, GrantRole>, changedUserId: string) => {
      if (!canManage || memberSaving || saving || reassigning) return;
      const previous = memberIds;
      const previousRoles = memberRoles;
      setMemberIds(next);
      setMemberRoles(nextRoles);
      setMemberSaving(true);
      setPendingUserId(changedUserId);
      try {
        const res = await apiFetch(`/api/agents/${encodeURIComponent(agent.id)}/access`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            member_grants: Array.from(next).map((userId) => ({
              user_id: userId,
              role: nextRoles.get(userId) ?? "runner",
            })),
          }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? "Could not save access");
        }
        setSavedSnapshot((snap) => (snap ? { ...snap, memberIds: new Set(next) } : snap));
        if (typeof window !== "undefined") {
          window.dispatchEvent(new Event("agent-os:agent-saved"));
        }
        toast.success(t("Access updated"));
      } catch (err) {
        setMemberIds(previous);
        setMemberRoles(previousRoles);
        toast.error(err instanceof Error ? err.message : t("Could not save access"));
      } finally {
        setMemberSaving(false);
        setPendingUserId(null);
      }
    },
    [agent.id, apiFetch, canManage, memberIds, memberRoles, memberSaving, reassigning, saving, t],
  );

  // New grants are always run-only. Handing someone the ability to rewrite the
  // agent is a second, explicit step on their row.
  const addMember = React.useCallback(
    (userId: string) => {
      if (memberIds.has(userId)) return;
      const next = new Set(memberIds);
      next.add(userId);
      const nextRoles = new Map(memberRoles);
      nextRoles.set(userId, "runner");
      void applyGrants(next, nextRoles, userId);
    },
    [applyGrants, memberIds, memberRoles],
  );

  const removeMember = React.useCallback(
    (userId: string) => {
      if (!memberIds.has(userId)) return;
      const next = new Set(memberIds);
      next.delete(userId);
      const nextRoles = new Map(memberRoles);
      nextRoles.delete(userId);
      void applyGrants(next, nextRoles, userId);
    },
    [applyGrants, memberIds, memberRoles],
  );

  const setMemberRole = React.useCallback(
    (userId: string, role: GrantRole) => {
      if (!memberIds.has(userId) || (memberRoles.get(userId) ?? "runner") === role) return;
      const nextRoles = new Map(memberRoles);
      nextRoles.set(userId, role);
      void applyGrants(new Set(memberIds), nextRoles, userId);
    },
    [applyGrants, memberIds, memberRoles],
  );

  const save = React.useCallback(async () => {
    if (!canManage || saving || memberSaving) return;
    setSaving(true);
    try {
      const res = await apiFetch(`/api/agents/${encodeURIComponent(agent.id)}/access`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(visibility !== savedSnapshot?.visibility ? { run_visibility: visibility } : {}),
          ...(cloneable !== savedSnapshot?.cloneable ? { cloneable } : {}),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "Could not save access");
      }
      setSavedSnapshot({ visibility, cloneable, memberIds: new Set(memberIds) });
      if (visibility === "private") {
        const nextOwnerId = ownerUserId ?? callerUserId;
        setOwnerUserId(nextOwnerId);
        setCanManage(Boolean(callerUserId && nextOwnerId === callerUserId));
        setCanReassign(Boolean(callerUserId && nextOwnerId === callerUserId));
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("agent-os:agent-saved"));
      }
      toast.success(t("Access updated"));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("Could not save access"));
    } finally {
      setSaving(false);
    }
  }, [agent.id, apiFetch, callerUserId, canManage, cloneable, memberIds, memberSaving, ownerUserId, savedSnapshot, saving, t, visibility]);

  // Owner only (the server refuses everyone else). Sends just this field, so
  // an unsaved visibility / remix draft is left alone.
  const setShareHistory = React.useCallback(
    async (next: boolean) => {
      if (callerUserId !== ownerUserId || historySaving || saving || memberSaving || reassigning) return;
      setHistorySaving(true);
      try {
        const res = await apiFetch(`/api/agents/${encodeURIComponent(agent.id)}/access`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ share_chat_history: next }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? "Could not change chat history sharing");
        }
        const saved = (await res.json().catch(() => null)) as { chat_history_shared_at?: string | null } | null;
        setHistorySharedAt(next ? (saved?.chat_history_shared_at ?? new Date().toISOString()) : null);
        if (typeof window !== "undefined") {
          window.dispatchEvent(new Event("agent-os:agent-saved"));
        }
        toast.success(next ? t("Chat history sharing is on") : t("Chat history sharing is off"));
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t("Could not change chat history sharing"));
      } finally {
        setHistorySaving(false);
        setConfirmShareHistory(false);
      }
    },
    [agent.id, apiFetch, callerUserId, historySaving, memberSaving, ownerUserId, reassigning, saving, t],
  );

  const reassignOwner = React.useCallback(
    async (newOwnerId: string) => {
      if (!canReassign || callerUserId !== ownerUserId || dirty || memberSaving || saving || reassigning || !newOwnerId || newOwnerId === ownerUserId) return;
      setReassigning(true);
      try {
        const res = await apiFetch(`/api/agents/${encodeURIComponent(agent.id)}/owner`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ownerUserId: newOwnerId }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? "Could not transfer ownership");
        }
        const previousOwner = ownerUserId;
        setOwnerUserId(newOwnerId);
        setCanManage(newOwnerId === callerUserId);
        setCanReassign(newOwnerId === callerUserId);
        // Reassignment makes the agent private to the new owner and retains the
        // previous owner as a collaborator — mirror that locally (and in the
        // saved snapshot: the server already applied it, nothing is "unsaved").
        const nextMemberIds = new Set(memberIds);
        const nextRoles = new Map(memberRoles);
        if (previousOwner && previousOwner !== newOwnerId) {
          nextMemberIds.add(previousOwner);
          // They could edit this agent a moment ago, as its owner; the server
          // retains that as an 'editor' grant rather than demoting them.
          nextRoles.set(previousOwner, "editor");
        }
        nextMemberIds.delete(newOwnerId); // the owner isn't a togglable grant
        nextRoles.delete(newOwnerId);
        setVisibility("private");
        // The hand-off switches "Share chat history" off (owner route).
        setHistorySharedAt(null);
        setMemberIds(nextMemberIds);
        setMemberRoles(nextRoles);
        setSavedSnapshot({
          visibility: "private",
          cloneable,
          memberIds: new Set(nextMemberIds),
        });
        if (typeof window !== "undefined") {
          window.dispatchEvent(new Event("agent-os:agent-saved"));
        }
        toast.success(t("Ownership transferred"));
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t("Could not transfer ownership"));
      } finally {
        setReassigning(false);
      }
    },
    [agent.id, apiFetch, callerUserId, canReassign, cloneable, dirty, memberIds, memberRoles, memberSaving, ownerUserId, reassigning, saving, t],
  );

  if (loading) {
    return <AgentAccessSkeleton />;
  }

  if (error) {
    return <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>;
  }

  const owner = members.find((member) => member.userId === ownerUserId) ?? null;
  const caller = members.find((member) => member.userId === callerUserId) ?? null;
  const callerIsOwner = Boolean(callerUserId) && callerUserId === ownerUserId;
  const savedVisibility = savedSnapshot?.visibility ?? visibility;
  const callerHasAccess = caller && (callerIsOwner || memberIds.has(caller.userId) || hasImplicitAgentAccess(caller, savedVisibility));
  const callerPermission = caller ? agentMemberPermission(caller, ownerUserId, memberRoles, savedVisibility) : null;
  const permissionLabel = (permission: "owner" | "editor" | "runner") =>
    permission === "owner" ? t("Owner") : permission === "editor" ? t("Can edit") : t("Can chat");
  const people = agentAccessPeople(members, ownerUserId, memberIds, visibility);
  const grantableMembers = members.filter((member) => member.userId !== ownerUserId);
  const addableMembers = grantableMembers.filter((member) => !memberIds.has(member.userId) && !hasImplicitAgentAccess(member, visibility));
  const busy = saving || memberSaving || reassigning || historySaving;
  const historyShared = historySharedAt !== null;
  const historySharedDate = historySharedAt
    ? new Date(historySharedAt).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    : "";
  const options: { value: Visibility; label: string; icon: typeof Globe }[] = [
    { value: "public", label: t("Everyone"), icon: Globe },
    { value: "private", label: t("Selected people"), icon: Lock },
    ...(savedVisibility === "admins" ? [{ value: "admins" as const, label: t("Agent computer admins"), icon: ShieldCheck }] : []),
  ];
  const selectedOption = options.find((option) => option.value === visibility)!;
  const VisibilityIcon = selectedOption.icon;

  return (
    <div className="@container/access w-full space-y-5 pb-2">
      <header className="space-y-2 border-b pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold tracking-tight">{t("Access")}</h2>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-muted-foreground">{t("Your permission")}</span>
            <Badge variant="secondary" className="px-2 py-0.5 font-medium">
              {callerHasAccess && callerPermission ? permissionLabel(callerPermission) : t("View only")}
            </Badge>
          </div>
        </div>
        <p className="text-sm leading-5 text-muted-foreground">
          {accessLocked
            ? { en: "This agent keeps your personal onboarding history private. Use a separate agent to share with other people.", ja: "このエージェントは、あなたの個人用ガイドの履歴を非公開に保ちます。他の人と共有する場合は、別のエージェントを使ってください。", "zh-CN": "这个智能体会保护你的个人入门记录。要与他人共享，请使用另一个智能体。" }[locale]
            : canManage ? t("Manage who can chat with, edit, or copy this agent.") : savedVisibility === "private" ? t("Access settings are managed by the agent owner.") : t("The owner and agent computer admins manage access settings.")}
        </p>
      </header>

      <div className="grid items-start gap-5 @[52rem]/access:grid-cols-[minmax(0,1fr)_18rem] @[52rem]/access:gap-6">
        <div className="min-w-0 space-y-5">
          <section aria-labelledby={`${visibilityInputName}-heading`} className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id={`${visibilityInputName}-heading`} className="text-sm font-semibold">{t("Who can use this agent")}</h3>
              {!canManage ? (
                <span className="inline-flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs font-medium">
                  <VisibilityIcon className="size-3.5 text-muted-foreground" />{selectedOption.label}
                </span>
              ) : null}
            </div>
            {canManage ? (
              <fieldset className="flex flex-wrap gap-2" aria-labelledby={`${visibilityInputName}-heading`}>
                {options.map((option) => {
                  const Icon = option.icon;
                  return (
                    <label key={option.value} className="min-w-0 flex-1 cursor-pointer">
                      <input
                        type="radio"
                        name={visibilityInputName}
                        value={option.value}
                        checked={visibility === option.value}
                        disabled={busy}
                        onChange={() => setVisibility(option.value)}
                        className="peer sr-only"
                      />
                      <span className={cn(
                        "flex min-h-10 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-disabled:opacity-50",
                        visibility === option.value ? "border-foreground/25 bg-muted font-medium text-foreground" : "border-border text-muted-foreground hover:bg-muted/40 hover:text-foreground",
                      )}>
                        <Icon className="size-4 shrink-0" />{option.label}
                      </span>
                    </label>
                  );
                })}
              </fieldset>
            ) : null}
            <p className="text-xs leading-5 text-muted-foreground">
              {visibility === "public" ? t("Everyone in this agent computer can chat with this agent.") : visibility === "admins" ? t("Agent computer admins, the owner, and selected people can chat with this agent.") : t("Only the owner and the people listed below can chat with this agent.")}
              <span className="block">{t("All agent computer members can view this agent's settings.")}</span>
            </p>
            {visibility === "public" && needsConnectionAuth ? (
              <div role="alert" className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{t("This agent has a connection that needs authorizing.")}</p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">{t("Before sharing it with the agent computer, authorize the connection. Anyone who can run this agent will use the connected account.")}</p>
                  {onReviewConnection ? <Button variant="outline" size="sm" className="mt-2" onClick={onReviewConnection}>{t("Review connection")}</Button> : null}
                </div>
              </div>
            ) : null}
          </section>

          <section aria-labelledby={`${visibilityInputName}-people`} className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-baseline gap-2">
                <h3 id={`${visibilityInputName}-people`} className="text-sm font-semibold">{t("People and permissions")}</h3>
                <span className="text-xs tabular-nums text-muted-foreground">{t("{count} people", { count: people.length })}</span>
              </div>
              {canManage && addableMembers.length > 0 ? (
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Button variant="outline" size="sm" className="gap-1.5" disabled={busy}><UserPlus className="size-3.5" />{t("Add people…")}</Button>} />
                  <DropdownMenuContent align="end" className="w-64">
                    {addableMembers.map((member) => <DropdownMenuItem key={member.userId} className="gap-2.5" onClick={() => addMember(member.userId)}><MemberIdentity member={member} /></DropdownMenuItem>)}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
            <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border">
              {people.map((member) => {
                const permission = agentMemberPermission(member, ownerUserId, memberRoles, visibility);
                const rowPending = pendingUserId === member.userId;
                const canChangeMember = canManage && permission !== "owner" && !hasImplicitAgentAccess(member, visibility);
                return (
                  <li key={member.userId} className="flex items-center gap-3 px-3 py-2.5">
                    <MemberIdentity member={member} />
                    {member.userId === callerUserId ? <span className="hidden text-xs text-muted-foreground sm:inline">{t("You")}</span> : null}
                    {rowPending ? <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" /> : null}
                    {canChangeMember ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className="shrink-0 gap-1 text-xs" disabled={busy} aria-label={t("Change permission for {name}", { name: memberLabel(member) })}>{permissionLabel(permission)}<ChevronDown className="size-3 text-muted-foreground" /></Button>} />
                        <DropdownMenuContent align="end" className="w-72">
                          <DropdownMenuItem className="flex-col items-start gap-0.5" onClick={() => setMemberRole(member.userId, "runner")}>
                            <span>{t("Can chat")}</span><span className="text-xs leading-5 text-muted-foreground">{t("Talk to this agent and see its replies.")}</span>
                          </DropdownMenuItem>
                          <DropdownMenuItem className="flex-col items-start gap-0.5" onClick={() => setMemberRole(member.userId, "editor")}>
                            <span>{t("Can edit")}</span><span className="text-xs leading-5 text-muted-foreground">{t("Also change instructions, tools, and model. The agent keeps using its connected accounts.")}</span>
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem variant="destructive" onClick={() => setPendingRemoval(member)}>{t("Remove access")}</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : <span className="shrink-0 px-2 text-xs font-medium text-muted-foreground">{permissionLabel(permission)}</span>}
                  </li>
                );
              })}
              {people.length === 0 ? <li className="px-4 py-4 text-sm text-muted-foreground">{t("No people with access.")}</li> : null}
            </ul>
            <p className="text-xs leading-5 text-muted-foreground">
              {visibility === "public" ? t("Everyone can chat. The owner, editors, and agent computer admins can also edit.") : canManage ? t("Changes to people and their permissions apply immediately.") : t("Can edit includes chatting and changing the agent's instructions, tools, and model.")}
            </p>
          </section>
        </div>

        <div className="grid min-w-0 gap-5 rounded-xl border bg-muted/20 p-4 @[36rem]/access:grid-cols-2 @[52rem]/access:grid-cols-1">
          <div className="min-w-0 space-y-4">
          <section aria-labelledby={`${visibilityInputName}-copying`} className="min-w-0 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id={`${visibilityInputName}-copying`} className="flex items-center gap-2 text-sm font-semibold"><RemixIcon className="size-4 shrink-0 text-muted-foreground" />{t("Allow remix")}</h3>
              {canManage && visibility !== "public" ? (
                <button type="button" role="switch" aria-checked={cloneable} aria-labelledby={`${visibilityInputName}-copying`} disabled={busy} onClick={() => setCloneable((current) => !current)} className={cn("mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50", cloneable ? "bg-primary" : "bg-muted-foreground/30")}>
                  <span className={cn("size-4 rounded-full bg-background shadow-sm transition-transform", cloneable ? "translate-x-4" : "translate-x-0")} />
                </button>
              ) : <span className="text-xs font-medium text-muted-foreground">{visibility === "public" || cloneable ? t("Remix allowed") : t("Remix not allowed")}</span>}
            </div>
            <p className="text-xs leading-5 text-muted-foreground">{t("Members can remix this agent into one of their own. Connected accounts aren't copied.")}</p>
            {visibility === "public" ? <p className="text-xs leading-5 text-muted-foreground">{t("Public agents can always be remixed.")}</p> : null}
          </section>

          {/* Share chat history. Shown to everyone who can open this tab, on or
              off: the owner reading other people's chats is an announced
              setting, never a quiet one. Only the owner gets the switch. */}
          {!accessLocked ? (
            <section aria-labelledby={`${visibilityInputName}-history`} className="min-w-0 space-y-2.5 border-t pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id={`${visibilityInputName}-history`} className="flex items-center gap-2 text-sm font-semibold"><MessagesSquare className="size-4 shrink-0 text-muted-foreground" />{t("Share chat history")}</h3>
                {callerIsOwner ? (
                  <button type="button" role="switch" aria-checked={historyShared} aria-labelledby={`${visibilityInputName}-history`} disabled={busy} onClick={() => { if (historyShared) void setShareHistory(false); else setConfirmShareHistory(true); }} className={cn("mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50", historyShared ? "bg-primary" : "bg-muted-foreground/30")}>
                    <span className={cn("size-4 rounded-full bg-background shadow-sm transition-transform", historyShared ? "translate-x-4" : "translate-x-0")} />
                  </button>
                ) : null}
              </div>
              <p className="text-xs leading-5 text-muted-foreground">
                {callerIsOwner
                  ? t("Read the chats other people have with this agent. Only chats they start after you turn this on are included, and each one shows them a notice.")
                  : historyShared
                    ? t("On since {date}. The owner can read chats other people start with this agent.", { date: historySharedDate })
                    : t("Off. The owner can't read other people's chats with this agent.")}
              </p>
              {callerIsOwner && historyShared ? (
                <p className="text-xs leading-5 text-muted-foreground">{t("On since {date}. Read these chats in Recents on the chat page or in Run history.", { date: historySharedDate })}</p>
              ) : null}
            </section>
          ) : null}
          </div>

          <section aria-labelledby={`${visibilityInputName}-ownership`} className="min-w-0 space-y-3 border-t pt-4 @[36rem]/access:border-l @[36rem]/access:border-t-0 @[36rem]/access:pl-5 @[36rem]/access:pt-0 @[52rem]/access:border-l-0 @[52rem]/access:border-t @[52rem]/access:pl-0 @[52rem]/access:pt-4">
            <h3 id={`${visibilityInputName}-ownership`} className="text-sm font-semibold">{t("Ownership")}</h3>
            <div className="min-w-0">{owner ? <MemberIdentity member={owner} /> : <span className="text-sm text-muted-foreground">{ownerUserId ? t("The owner") : t("No owner set")}</span>}</div>
            <p className="text-xs leading-5 text-muted-foreground">{t("Only the current owner can transfer this agent to someone else.")}</p>
            {canReassign && callerIsOwner && grantableMembers.length > 0 ? (
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="outline" size="sm" disabled={busy || dirty} title={dirty ? t("Save or discard your changes before transferring ownership.") : undefined}>{reassigning ? <Loader2 className="size-3.5 animate-spin" /> : null}{t("Transfer ownership…")}</Button>} />
                <DropdownMenuContent align="end" className="w-64">
                  {grantableMembers.map((member) => <DropdownMenuItem key={member.userId} onClick={() => setPendingOwner(member)}><MemberIdentity member={member} /></DropdownMenuItem>)}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </section>
        </div>
      </div>

      {canManage && dirty ? (
        <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-background/95 p-3 shadow-sm backdrop-blur-sm" role="status">
          <span className="text-xs font-medium">{t("Unsaved changes")}</span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => { if (savedSnapshot) { setVisibility(savedSnapshot.visibility); setCloneable(savedSnapshot.cloneable); } }}>{t("Cancel")}</Button>
            <Button size="sm" disabled={busy} onClick={() => void save()}>{saving ? <Loader2 className="size-3.5 animate-spin" /> : null}{t("Save changes")}</Button>
          </div>
        </div>
      ) : null}

      {/* Turning "Share chat history" on opens other people's future chats to
          the owner, so it is confirmed; turning it off is not. */}
      <Dialog open={confirmShareHistory && callerIsOwner} onOpenChange={(open) => { if (!open) setConfirmShareHistory(false); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Turn on Share chat history?")}</DialogTitle>
            <DialogDescription>
              {t("From now on you can read the chats other people start with this agent. Each of those chats tells them you can read it. Chats they already started stay private.")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" disabled={historySaving} onClick={() => setConfirmShareHistory(false)}>{t("Cancel")}</Button>
            <Button disabled={historySaving} onClick={() => void setShareHistory(true)}>{historySaving ? <Loader2 className="size-3.5 animate-spin" /> : null}{t("Turn on")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Transfer confirmation — a bare <select> change must not immediately
          hand the agent away. */}
      <Dialog
        open={pendingOwner !== null && canReassign && callerIsOwner}
        onOpenChange={(open) => {
          if (!open) setPendingOwner(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t("Transfer ownership to {name}?", {
                name: pendingOwner ? memberLabel(pendingOwner) : "",
              })}
            </DialogTitle>
            <DialogDescription>
              {t(
                "They become the owner. Only the new owner and selected people will be able to chat with this agent. You keep chat and edit access, but can no longer manage access or transfer ownership. Its saved website sign-ins are deleted, not handed over.",
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setPendingOwner(null)}>
              {t("Cancel")}
            </Button>
            <Button
              size="sm"
              disabled={reassigning}
              onClick={() => {
                const target = pendingOwner;
                setPendingOwner(null);
                if (target) void reassignOwner(target.userId);
              }}
            >
              {t("Transfer ownership")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm removals before applying the optimistic grant update. */}
      <Dialog
        open={pendingRemoval !== null}
        onOpenChange={(open) => {
          if (!open) setPendingRemoval(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t("Remove access for {name}?", {
                name: pendingRemoval ? memberLabel(pendingRemoval) : "",
              })}
            </DialogTitle>
            <DialogDescription>
              {t(
                "They will no longer be able to chat with this agent. You can add them back at any time.",
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setPendingRemoval(null)}>
              {t("Cancel")}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={memberSaving}
              onClick={() => {
                const target = pendingRemoval;
                setPendingRemoval(null);
                if (target) removeMember(target.userId);
              }}
            >
              {t("Remove access")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
