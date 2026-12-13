"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowDownUp,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Lock,
  RefreshCw,
  Search,
  UserRound,
} from "lucide-react";
import * as React from "react";
import { displayAgentHandle } from "@/lib/agents/handle-display";
import { isLocalEdition } from "@/lib/local-edition";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import {
  useWorkspaceMembers,
  type WorkspaceMember,
} from "@/components/agents/canvas/use-workspace-members";
import { formatBytes } from "@/lib/files/format-size";
import { AgentFilesDialog } from "@/components/files/agent-files-dialog";
import { useFileRoster } from "@/components/files/use-file-roster";
import { WorkspacePage } from "@/components/shell/page-layout";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import type { AgentStorageSummary, FileAgent } from "@/lib/files/browser-types";
import { groupFileAgents } from "@/lib/files/owner-groups";
import { useLocale, useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function AuditWorkspacePage() {
  const t = useT();
  const { locale } = useLocale();
  const apiFetch = useWorkspaceApi();
  const slug = useWorkspaceSlug();
  const roster = useFileRoster();
  const { members, callerUserId } = useWorkspaceMembers();
  const [openAgent, setOpenAgent] = React.useState<string | null>(null);
  const storage = useQuery({
    queryKey: ["agent-files-storage", slug],
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<AgentStorageSummary> => {
      const response = await apiFetch("/api/workspace/storage", {
        signal,
        cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok)
        throw Object.assign(
          new Error(body.error ?? "Storage totals are unavailable."),
          { asleep: body.asleep },
        );
      return body;
    },
  });
  const refreshing = roster.isFetching || storage.isFetching;
  return (
    <WorkspacePage
      title="Files"
      subtitle={
        isLocalEdition()
          ? "Agent folders, with local storage usage"
          : "Agent folders by owner, with local storage usage"
      }
      action={
        <Button
          size="sm"
          variant="outline"
          disabled={refreshing}
          onClick={() => {
            void roster.refetch();
            void storage.refetch();
          }}
        >
          <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
          {t("Refresh")}
        </Button>
      }
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        {/* Nothing is private from the one person a local edition has. */}
        <p>
          {isLocalEdition()
            ? null
            : t(
                "Storage totals include private folders; opening files still requires access.",
              )}
        </p>
        <span>
          {storage.isPending
            ? t("Measuring local storage…")
            : storage.error
              ? t(
                  (storage.error as Error & { asleep?: boolean }).asleep
                    ? "Files appear once the agent computer is awake."
                    : "Storage totals are unavailable.",
                )
              : storage.data
                ? t("Measured {date}", {
                    date: new Date(storage.data.checkedAt).toLocaleString(
                      locale,
                      {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      },
                    ),
                  })
                : null}
        </span>
      </div>
      {storage.data?.partial && (
        <p className="mb-3 text-xs text-amber-700 dark:text-amber-400">
          {t("The storage scan was limited. Sizes shown are minimums.")}
        </p>
      )}
      {storage.data?.stale && (
        <p className="mb-3 text-xs text-muted-foreground">
          {t(
            "Showing the last measurement while the agent computer is asleep.",
          )}
        </p>
      )}
      {roster.isPending ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-16 rounded-xl" />
          ))}
        </div>
      ) : roster.error ? (
        <div className="rounded-lg border p-6 text-sm">
          <p>{t("Could not load agents.")}</p>
          <Button
            size="sm"
            variant="outline"
            className="mt-3"
            onClick={() => void roster.refetch()}
          >
            {t("Retry")}
          </Button>
        </div>
      ) : (
        <AuditFileGroups
          agents={roster.data ?? []}
          members={members}
          callerUserId={callerUserId}
          storage={storage.data}
          onOpenAgent={setOpenAgent}
        />
      )}
      {openAgent && (
        <AgentFilesDialog
          initialAgentSlug={openAgent}
          onClose={() => setOpenAgent(null)}
        />
      )}
    </WorkspacePage>
  );
}

/** Also rendered with sample data by the development preview. */
export function AuditFileGroups({
  agents,
  members,
  callerUserId,
  storage,
  onOpenAgent,
}: {
  agents: FileAgent[];
  members: WorkspaceMember[];
  callerUserId: string | null;
  storage?: AgentStorageSummary;
  onOpenAgent: (slug: string) => void;
}) {
  const t = useT();
  const [search, setSearch] = React.useState("");
  const [largest, setLargest] = React.useState(false);
  const [expansion, setExpansion] = React.useState(
    new Map<string | null, boolean>(),
  );
  const byId = new Map(members.map((m) => [m.userId, m]));
  const sizes = new Map(storage?.agents.map((a) => [a.slug, a.bytes]));
  const ownerLabel = (id: string | null) =>
    !id
      ? t("No owner")
      : byId.get(id)?.name || byId.get(id)?.email || t("Former member");
  const formatSize = (bytes: number | null | undefined) =>
    bytes == null
      ? "—"
      : `${storage?.partial ? "≥ " : ""}${formatBytes(bytes)}`;
  const query = search.trim().toLocaleLowerCase();
  const groups = groupFileAgents(
    agents.filter(
      (a) =>
        !query ||
        `${a.name} ${a.slug} ${ownerLabel(a.ownerUserId)}`
          .toLocaleLowerCase()
          .includes(query),
    ),
    storage,
  ).sort((a, b) =>
    largest
      ? (b.bytes ?? -1) - (a.bytes ?? -1)
      : Number(b.ownerUserId === callerUserId) -
          Number(a.ownerUserId === callerUserId) ||
        ownerLabel(a.ownerUserId).localeCompare(ownerLabel(b.ownerUserId)),
  );
  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        <div className="relative max-w-sm flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setExpansion(new Map());
            }}
            className="h-9 pl-9 text-sm"
            placeholder={t(isLocalEdition() ? "Find an agent" : "Find an owner or agent")}
            aria-label={t(isLocalEdition() ? "Find an agent" : "Find an owner or agent")}
          />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="outline"
                size="lg"
                aria-label={t("Sort agents")}
              />
            }
            className="gap-1.5 text-sm"
          >
            <ArrowDownUp className="size-4 text-muted-foreground" />
            <span className="max-w-36 truncate">
              {t(largest ? "Largest first" : isLocalEdition() ? "Name (A–Z)" : "By owner")}
            </span>
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuRadioGroup
              value={largest ? "size" : "owner"}
              onValueChange={(next) => setLargest(next === "size")}
            >
              <DropdownMenuRadioItem value="owner" closeOnClick>
                {t(isLocalEdition() ? "Name (A–Z)" : "By owner")}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="size" closeOnClick>
                {t("Largest first")}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {!groups.length && (
        <p className="py-12 text-center text-sm text-muted-foreground">
          {t("No agents")}
        </p>
      )}
      <div className="overflow-hidden rounded-xl border bg-card">
        {groups.map((group) => {
          const member = group.ownerUserId ? byId.get(group.ownerUserId) : null;
          const open =
            expansion.get(group.ownerUserId) ??
            (query.length > 0 || group.ownerUserId === callerUserId);
          const name = ownerLabel(group.ownerUserId);
          const list = [...group.agents].sort((a, b) =>
            largest
              ? (sizes.get(b.slug) ?? -1) - (sizes.get(a.slug) ?? -1) ||
                a.name.localeCompare(b.name)
              : Number(b.canRun) - Number(a.canRun) ||
                a.name.localeCompare(b.name),
          );
          return (
            <section
              key={group.ownerUserId ?? "unassigned"}
              className="border-b last:border-b-0"
            >
              <button
                type="button"
                aria-expanded={open}
                onClick={() =>
                  setExpansion((previous) => {
                    const next = new Map(previous);
                    next.set(group.ownerUserId, !open);
                    return next;
                  })
                }
                className="flex w-full items-center gap-2.5 px-3 py-4 text-left hover:bg-muted/40 sm:px-4"
              >
                {open ? (
                  <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                ) : (
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                )}
                <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-muted-foreground">
                  {member?.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={member.avatarUrl}
                      alt=""
                      className="size-full object-cover"
                    />
                  ) : (
                    <UserRound className="size-4" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {name}
                    {group.ownerUserId === callerUserId && (
                      <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                        {t("You")}
                      </span>
                    )}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {t("{count} agents", { count: group.agents.length })}
                  </span>
                </span>
                <span className="text-right">
                  <span className="block text-sm tabular-nums">
                    {formatSize(group.bytes)}
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    {t("Local storage")}
                  </span>
                </span>
              </button>
              {open && (
                <div className="px-3 pb-3 sm:pl-14 sm:pr-4">
                  <div className="grid grid-cols-[minmax(0,1fr)_70px_84px] gap-2 border-b px-2 py-2 text-[10px] text-muted-foreground sm:grid-cols-[minmax(0,1fr)_100px_100px]">
                    <span>{t("Agent")}</span>
                    {/* Whose an agent is: one answer on one person's computer, so the column stays empty. */}
                    <span className="text-right">{isLocalEdition() ? null : t("Access")}</span>
                    <span className="text-right">{t("Local storage")}</span>
                  </div>
                  {list.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      disabled={!a.canRun}
                      onClick={() => onOpenAgent(a.slug)}
                      title={
                        a.canRun
                          ? t("Open files")
                          : t(
                              "Only the owner and people this agent is shared with can open its files.",
                            )
                      }
                      className="group grid w-full grid-cols-[minmax(0,1fr)_70px_84px] items-center gap-2 rounded-md px-2 py-3 text-left enabled:hover:bg-muted/50 sm:grid-cols-[minmax(0,1fr)_100px_100px]"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span className="size-6 shrink-0">
                          <AgentAvatar slug={a.slug} name={a.name} px={24} />
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-medium">
                            {a.name}
                          </span>
                          <span
                            className="block truncate text-[10px] text-muted-foreground"
                            title={a.slug}
                          >
                            {displayAgentHandle(a.slug)}
                          </span>
                        </span>
                        {a.canRun && (
                          <FolderOpen className="ml-auto hidden size-3.5 shrink-0 text-muted-foreground group-hover:block group-focus-visible:block" />
                        )}
                      </span>
                      <span className="flex items-center justify-end gap-1 text-[10px] text-muted-foreground">
                        {!a.canRun && <Lock className="size-3 shrink-0" />}
                        {isLocalEdition()
                          ? null
                          : t(
                              !a.canRun
                                ? "Private"
                                : a.ownerUserId === callerUserId
                                  ? "Yours"
                                  : "Shared",
                            )}
                      </span>
                      <span className="text-right text-xs tabular-nums text-muted-foreground">
                        {formatSize(sizes.get(a.slug))}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
      <p className="mt-3 text-[11px] text-muted-foreground">
        {t(
          "Totals cover each agent’s files and support data. Cloud storage is separate.",
        )}
      </p>
    </div>
  );
}
