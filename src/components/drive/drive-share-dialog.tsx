"use client";

import { Check, Loader2, Lock, Plus, Search, X } from "lucide-react";
import * as React from "react";

import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import type { DriveObjectRow } from "@/lib/supabase/types";
import { cn } from "@/lib/utils";

type Role = "owner" | "admin" | "member";

type WorkspaceMember = {
  userId: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
  role: Role;
};

type ShareRow = {
  userId: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
  sharedAt: string;
  sharedBy: string | null;
};

type SharesResponse = {
  shares: ShareRow[];
};

export function DriveShareDialog({
  object,
  open,
  onOpenChange,
}: {
  object: DriveObjectRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const { activeId } = useActiveWorkspace();

  const [members, setMembers] = React.useState<WorkspaceMember[] | null>(null);
  const [shares, setShares] = React.useState<ShareRow[] | null>(null);
  const [callerUserId, setCallerUserId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [pendingUserId, setPendingUserId] = React.useState<string | null>(null);
  const [filter, setFilter] = React.useState("");

  const refresh = React.useCallback(async () => {
    if (!open || !activeId || !object) return;
    setError(null);
    try {
      const [memRes, shareRes] = await Promise.all([
        apiFetch(`/api/admin/tenants/${activeId}/members`, { cache: "no-store" }),
        apiFetch(`/api/drive/objects/${encodeURIComponent(object.id)}/shares`, {
          cache: "no-store",
        }),
      ]);
      if (!memRes.ok) {
        const body = (await memRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${memRes.status}`);
      }
      const memBody = (await memRes.json()) as {
        members: WorkspaceMember[];
        callerUserId: string;
      };
      setMembers(memBody.members);
      setCallerUserId(memBody.callerUserId);

      if (!shareRes.ok) {
        const body = (await shareRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${shareRes.status}`);
      }
      const shareBody = (await shareRes.json()) as SharesResponse;
      setShares(shareBody.shares ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [activeId, apiFetch, object, open]);

  React.useEffect(() => {
    if (!open) return;
    setFilter("");
    setMembers(null);
    setShares(null);
    setCallerUserId(null);
    setPendingUserId(null);
    void refresh();
  }, [open, refresh]);

  const sharedUserIds = React.useMemo(
    () => new Set((shares ?? []).map((row) => row.userId)),
    [shares],
  );

  const owner = React.useMemo(() => {
    if (!members || !callerUserId) return null;
    return members.find((member) => member.userId === callerUserId) ?? null;
  }, [callerUserId, members]);

  const filteredMembers = React.useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return (members ?? []).filter((member) => {
      if (member.userId === callerUserId) return false;
      if (!needle) return true;
      const haystack = [member.email ?? "", member.name ?? ""]
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [callerUserId, filter, members]);

  const addShare = async (userId: string) => {
    if (!object) return;
    setPendingUserId(userId);
    setError(null);
    try {
      const res = await apiFetch(`/api/drive/objects/${encodeURIComponent(object.id)}/shares`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userIds: [userId] }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        shares?: ShareRow[];
        error?: string;
      };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      if (Array.isArray(body.shares)) setShares(body.shares);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPendingUserId(null);
    }
  };

  const removeShare = async (userId: string) => {
    if (!object) return;
    setPendingUserId(userId);
    setError(null);
    try {
      const res = await apiFetch(
        `/api/drive/objects/${encodeURIComponent(object.id)}/shares/${encodeURIComponent(userId)}`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      setShares((shares ?? []).filter((row) => row.userId !== userId));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPendingUserId(null);
    }
  };

  const sharedCount = shares?.length ?? 0;
  const statusLine =
    sharedCount === 0
      ? t("Only you can see this folder.")
      : sharedCount === 1
        ? t("Shared with 1 other member.")
        : t("Shared with {count} other members.", { count: sharedCount });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[78vh] max-w-md flex-col overflow-hidden p-0">
        <DialogHeader className="border-b px-4 py-3 pr-10">
          <DialogTitle>{t("Share folder")}</DialogTitle>
          <DialogDescription className="truncate">
            {object
              ? t("Members you add can view and watch {name}.", {
                  name: object.filename,
                })
              : t("Members you add can view this folder.")}
          </DialogDescription>
        </DialogHeader>

        <div className="shrink-0 border-b px-3 py-3">
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              placeholder={t("Search members")}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              className="h-8 pl-8 text-xs"
            />
          </div>
        </div>

        {error ? (
          <div className="mx-3 mt-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        ) : null}

        <ScrollArea className="min-h-0 flex-1">
          {members === null && !error ? (
            <MemberListSkeleton />
          ) : (
            <ul className="divide-y divide-border/60">
              {owner ? <OwnerRow member={owner} /> : null}
              {filteredMembers.length === 0 ? (
                <li className="px-3 py-8 text-center text-xs text-muted-foreground">
                  {members && members.length <= 1
                    ? t("Invite teammates to your agent computer to share folders.")
                    : t("No members match that search.")}
                </li>
              ) : (
                filteredMembers.map((member) => (
                  <MemberRow
                    key={member.userId}
                    member={member}
                    shared={sharedUserIds.has(member.userId)}
                    busy={pendingUserId === member.userId}
                    onAdd={() => void addShare(member.userId)}
                    onRemove={() => void removeShare(member.userId)}
                  />
                ))
              )}
            </ul>
          )}
        </ScrollArea>

        <div className="flex shrink-0 items-center gap-1.5 border-t px-3 py-2 text-[11px] text-muted-foreground">
          <Lock aria-hidden className="size-3" />
          <span className="truncate">{statusLine}</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function OwnerRow({ member }: { member: WorkspaceMember }) {
  const t = useT();
  return (
    <li className="flex items-center gap-2.5 bg-muted/20 px-3 py-2.5">
      <MemberAvatar
        name={member.name}
        email={member.email}
        avatarUrl={member.avatarUrl}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-xs font-medium">
            {member.name ?? member.email ?? member.userId}
          </span>
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
            {t("You")}
          </span>
        </div>
        <div className="truncate text-[11px] text-muted-foreground">
          {member.email ?? t("(no email on file)")}
        </div>
      </div>
      <Badge
        variant="outline"
        className="border-amber-500/40 bg-amber-500/5 text-[10px] uppercase tracking-wide text-amber-700 dark:text-amber-300"
      >
        {t("Owner")}
      </Badge>
    </li>
  );
}

function MemberRow({
  member,
  shared,
  busy,
  onAdd,
  onRemove,
}: {
  member: WorkspaceMember;
  shared: boolean;
  busy: boolean;
  onAdd: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  return (
    <li className="flex items-center gap-2.5 px-3 py-2.5 transition-colors hover:bg-muted/25">
      <MemberAvatar
        name={member.name}
        email={member.email}
        avatarUrl={member.avatarUrl}
      />
      <div className="min-w-0 flex-1">
        <div className="truncate text-xs font-medium">
          {member.name ?? member.email ?? member.userId}
        </div>
        <div className="truncate text-[11px] text-muted-foreground">
          {member.email ?? t("(no email on file)")}
        </div>
      </div>

      {shared ? (
        <div className="flex items-center gap-0.5">
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide",
              "border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
            )}
          >
            {busy ? (
              <Loader2 className="size-2.5 animate-spin" />
            ) : (
              <Check className="size-2.5" />
            )}
            {t("Shared")}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={busy}
            aria-label={t("Remove access")}
            title={t("Remove access")}
            onClick={onRemove}
            className="text-muted-foreground hover:text-destructive"
          >
            <X className="size-3" />
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={busy}
          onClick={onAdd}
          className="gap-1"
        >
          {busy ? (
            <Loader2 className="size-3 animate-spin" />
          ) : (
            <Plus className="size-3" />
          )}
          {t("Add")}
        </Button>
      )}
    </li>
  );
}

function MemberListSkeleton() {
  return (
    <ul className="divide-y divide-border/60">
      {[0, 1, 2].map((index) => (
        <li
          key={index}
          className="flex items-center gap-2.5 px-3 py-2.5"
          aria-hidden
        >
          <Skeleton className="size-6 rounded-full" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-2.5 w-32" />
          </div>
          <Skeleton className="h-6 w-12 rounded-md" />
        </li>
      ))}
    </ul>
  );
}

function MemberAvatar({
  name,
  email,
  avatarUrl,
}: {
  name: string | null;
  email: string | null;
  avatarUrl: string | null;
}) {
  return (
    <Avatar size="sm" className="shrink-0">
      {avatarUrl ? <AvatarImage src={avatarUrl} /> : null}
      <AvatarFallback>{initials(name, email)}</AvatarFallback>
    </Avatar>
  );
}

function initials(name: string | null, email: string | null): string {
  const src = name?.trim() || email?.trim() || "?";
  const parts = src.split(/[\s@.]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}
