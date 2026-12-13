"use client";

import * as React from "react";
import {
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Loader2,
  Mail,
  Search,
  Trash2,
  TriangleAlert,
  UserPlus,
} from "lucide-react";

import { isLocalEdition } from "@/lib/local-edition";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import { updateShellUrl } from "@/components/shell/navigation";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

import {
  groupAgentsByOwner,
  ownerLabel,
  type AgentGroup,
  type OwnerProfile,
} from "./agent-candidate-groups";
import {
  useAgentCandidates,
  useMemberMutations,
  usePeopleCandidates,
  useProjectMembers,
} from "./project-hooks";
import type { ProjectMember, ProjectRole } from "./types";

/**
 * A project's membership: who — people and agents alike — can reach it, and at
 * what level.
 *
 * Adding runs through one searchable picker rather than a permanent form per
 * section: pick a name, it joins at the section's default role, and the role is
 * adjusted afterwards on the row itself. That keeps the page a readable roster
 * instead of two dropdowns waiting to be filled in.
 */

const ROLE_ORDER: ProjectRole[] = ["viewer", "contributor", "owner"];

/** What each role actually grants, per `projectCapabilitiesForUser`. */
const ROLE_HINT: Record<ProjectRole, string> = {
  viewer: "Can read and search this project",
  contributor: "Can also create and edit content",
  owner: "Full access, including members and settings",
};

const DEFAULT_PERSON_ROLE: ProjectRole = "contributor";
const DEFAULT_AGENT_ROLE: ProjectRole = "viewer";

function initials(label: string): string {
  return (
    label
      .replace(/@.*/, "")
      .split(/[\s._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "?"
  );
}

/** Avatar + name + secondary line, shared by the roster and the picker so a
 * candidate looks the same before and after joining. */
function Identity({
  isAgent,
  name,
  sublabel,
  avatarUrl,
  agentSlug,
}: {
  isAgent: boolean;
  name: string;
  sublabel: string | null;
  avatarUrl: string | null;
  agentSlug: string | null;
}): React.ReactElement {
  return (
    <>
      {isAgent ? (
        <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted/40">
          <AgentAvatar slug={agentSlug} name={name} />
        </span>
      ) : (
        <Avatar className="size-8 shrink-0 rounded-lg">
          {avatarUrl ? <AvatarImage src={avatarUrl} alt={name} /> : null}
          <AvatarFallback className="rounded-lg text-[11px]">{initials(name)}</AvatarFallback>
        </Avatar>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-1 text-left">
        <span className="truncate text-sm leading-tight font-medium">{name}</span>
        {sublabel && (
          <span className="truncate text-xs leading-tight text-muted-foreground">{sublabel}</span>
        )}
      </span>
    </>
  );
}

/** The role control on a member row: current role, what each option grants, and
 * removal — one menu instead of a bare select plus a naked X. */
function RoleMenu({
  value,
  isAgent,
  locked,
  onChange,
  onRemove,
}: {
  value: ProjectRole;
  isAgent: boolean;
  /** The last owner: demoting or removing them would leave the project
   * manageable by nobody — membership is the only grant (§5). */
  locked: boolean;
  onChange: (role: ProjectRole) => void;
  onRemove: () => void;
}): React.ReactElement {
  const t = useT();
  // Owner isn't offered to agents — but an agent that created the Project
  // already holds it (`project_manage` seeds its caller as owner), so never drop
  // the role a member actually has: a trigger showing a role that isn't in the
  // list is a trigger reporting the wrong permission level.
  const options = ROLE_ORDER.filter(
    (role) => !isAgent || role !== "owner" || value === "owner",
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className="h-7 shrink-0 gap-1.5 border-border/70 px-2.5 text-xs font-normal text-muted-foreground"
          >
            {t(value)}
            <ChevronDown className="size-3.5" aria-hidden />
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-72">
        {options.map((role) => (
          <DropdownMenuItem
            key={role}
            disabled={locked && role !== value}
            onClick={() => {
              if (role !== value) onChange(role);
            }}
            className="items-start gap-2 py-1.5"
          >
            <Check
              className={cn("mt-0.5 size-4 shrink-0", role === value ? "opacity-100" : "opacity-0")}
              aria-hidden
            />
            <span className="flex min-w-0 flex-col">
              <span>{t(role)}</span>
              <span className="text-xs text-muted-foreground">{t(ROLE_HINT[role])}</span>
            </span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" disabled={locked} onClick={onRemove}>
          <Trash2 className="size-4" aria-hidden />
          {t("Remove from project")}
        </DropdownMenuItem>
        {locked && (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            {t("A project keeps at least one owner.")}
          </p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function MemberRow({
  member,
  canManage,
  lastOwner,
  onRole,
  onRemove,
}: {
  member: ProjectMember;
  canManage: boolean;
  lastOwner: boolean;
  onRole: (role: ProjectRole) => void;
  onRemove: () => void;
}): React.ReactElement {
  const t = useT();
  const isAgent = member.member_kind === "agent";
  const name = member.label ?? member.agent_slug ?? member.user_id ?? "?";
  // An agent's second line says whose it is. The slug hash it used to show
  // is the only thing telling one member's Project Manager from another's,
  // and nobody reads hashes.
  // In a local edition every agent is the one person's, so the line says nothing.
  const sublabel = isAgent
    ? isLocalEdition()
      ? null
      : member.shared
        ? t("Shared agent")
        : member.owner
          ? t("{name}'s agent", { name: ownerLabel(member.owner) })
          : (member.sublabel ?? null)
    : (member.sublabel ?? null);
  return (
    <div className="flex items-center gap-3 rounded-lg px-3 py-3 transition-colors hover:bg-muted/40">
      <Identity
        isAgent={isAgent}
        name={name}
        sublabel={sublabel}
        avatarUrl={member.avatar_url ?? null}
        agentSlug={member.agent_slug}
      />
      {member.missing && (
        <span className="flex shrink-0 items-center gap-1 text-xs text-amber-600 dark:text-amber-500">
          <TriangleAlert className="size-3.5" aria-hidden />
          {t("Deleted agent")}
        </span>
      )}
      {canManage ? (
        <RoleMenu
          value={member.role}
          isAgent={isAgent}
          locked={lastOwner}
          onChange={onRole}
          onRemove={onRemove}
        />
      ) : (
        <Badge variant="outline" className="shrink-0">
          {t(member.role)}
        </Badge>
      )}
    </div>
  );
}

type Candidate = {
  key: string;
  isAgent: boolean;
  name: string;
  sublabel: string | null;
  avatarUrl: string | null;
  agentSlug: string | null;
  /** The id the add mutation takes: a user id, or an agent slug. */
  value: string;
  /** Agents: whose it is, for grouping (`agent-candidate-groups.ts`). People: null/false. */
  ownerUserId: string | null;
  shared: boolean;
  isOwner: boolean;
  /** What the search matches beyond the two visible lines: slug, owner name. */
  searchText: string;
};

/** The header of an owner's agent group: their face and name, so a row that
 * just says "Agent Manager" reads as *their* Agent Manager. */
function OwnerGroupLabel({ owner }: { owner: OwnerProfile }): React.ReactElement {
  const t = useT();
  const label = ownerLabel(owner);
  return (
    <span className="flex items-center gap-1.5">
      <Avatar className="size-4 rounded-sm">
        {owner.avatarUrl ? <AvatarImage src={owner.avatarUrl} alt={label} /> : null}
        <AvatarFallback className="rounded-sm text-[8px]">{initials(label)}</AvatarFallback>
      </Avatar>
      {t("{name}'s agents", { name: label })}
    </span>
  );
}

/**
 * The "Add members" control for one project: a button that opens the picker.
 * Used in project Settings, on Overview, and on the cards in All projects.
 *
 * The picker loads its lists when it opens, so a page of cards asks for none
 * of them until someone opens one.
 */
export function AddProjectMembers({
  projectId,
  trigger,
  side = "bottom",
  align = "end",
}: {
  projectId: string;
  /** Stands in for the "Add members" button. */
  trigger?: React.ReactElement;
  side?: "top" | "bottom";
  align?: "start" | "end";
}): React.ReactElement {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          trigger ?? (
            <Button size="sm" variant="outline" className="h-8 gap-1.5 px-2.5 text-xs">
              <UserPlus className="size-3.5" aria-hidden />
              {t(isLocalEdition() ? "Add agents" : "Add members")}
            </Button>
          )
        }
      />
      <PopoverContent side={side} align={align} className="flex max-h-(--available-height) w-80 max-w-[calc(100vw-2rem)] flex-col overflow-y-auto p-0">
        <AddMembersPicker projectId={projectId} onLeave={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

/** Search-and-pick for both kinds of member. Stays open after a pick so several
 * people can be added in a row; each pick disappears from the list as the
 * roster refetches.
 *
 * Agents are listed by whose they are — the caller's own first, then the
 * workspace's, then each colleague's under that colleague's name — because a
 * seeded roster hands every member an identically named Agent Manager and
 * Project Manager, and a flat list of those is unreadable.
 *
 * Someone who isn't on the agent computer yet can't be picked. Its admins get
 * a row at the bottom that goes to Settings → Members, where they invite by
 * email. */
function AddMembersPicker({
  projectId,
  onLeave,
}: {
  projectId: string;
  /** Close the picker: the person is going to another page. */
  onLeave: () => void;
}): React.ReactElement {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const { activeRole } = useActiveWorkspace();
  // A local edition has one person, so there is nobody to invite.
  const canInvite =
    !isLocalEdition() && Boolean(workspaceSlug) && (activeRole === "owner" || activeRole === "admin");
  const { members, loading: membersLoading } = useProjectMembers(projectId);
  const { addMember } = useMemberMutations(projectId);
  const peopleCandidates = usePeopleCandidates(true);
  const agentCandidates = useAgentCandidates(true);
  const loading = membersLoading || peopleCandidates.loading || agentCandidates.loading;
  const [query, setQuery] = React.useState("");
  const [pendingKey, setPendingKey] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  // Every workspace member, not just the ones still addable: an agent's owner
  // is usually already on the project.
  const owners = React.useMemo(
    () =>
      new Map<string, OwnerProfile>(
        peopleCandidates.people.map((person) => [
          person.userId,
          {
            userId: person.userId,
            name: person.name,
            email: person.email,
            avatarUrl: person.avatarUrl,
          },
        ]),
      ),
    [peopleCandidates.people],
  );
  const memberUserIds = new Set(members.filter((m) => m.member_kind === "user").map((m) => m.user_id));
  const memberAgentSlugs = new Set(members.filter((m) => m.member_kind === "agent").map((m) => m.agent_slug));
  const candidates: Candidate[] = [
    ...peopleCandidates.people
      .filter((person) => !memberUserIds.has(person.userId))
      .map((person) => ({
        key: `user:${person.userId}`,
        isAgent: false,
        name: person.name || person.email || person.userId,
        sublabel: person.name ? person.email : null,
        avatarUrl: person.avatarUrl,
        agentSlug: null,
        value: person.userId,
        ownerUserId: null,
        shared: false,
        isOwner: false,
        searchText: "",
      })),
    ...agentCandidates.agents
      .filter((agent) => !memberAgentSlugs.has(agent.slug))
      .map((agent) => {
        const owner = agent.ownerUserId ? owners.get(agent.ownerUserId) : undefined;
        return {
          key: `agent:${agent.slug}`,
          isAgent: true,
          name: agent.name || agent.slug,
          // Whose it is lives in the group header; the line under the name
          // says what it is for. The slug hash it used to show told nobody
          // anything, but stays searchable.
          sublabel: agent.description ?? agent.slug,
          avatarUrl: null,
          agentSlug: agent.slug,
          value: agent.slug,
          ownerUserId: agent.ownerUserId,
          shared: agent.shared,
          isOwner: agent.isOwner,
          searchText: [agent.slug, owner ? ownerLabel(owner) : null].filter(Boolean).join(" "),
        };
      }),
  ];
  const onAdd = (candidate: Candidate) =>
    candidate.isAgent
      ? addMember({ memberKind: "agent", agentSlug: candidate.value, role: DEFAULT_AGENT_ROLE })
      : addMember({ memberKind: "user", userId: candidate.value, role: DEFAULT_PERSON_ROLE });

  const needle = query.trim().toLowerCase();
  const matches = needle
    ? candidates.filter((candidate) =>
        [candidate.name, candidate.sublabel, candidate.searchText].some((field) =>
          field?.toLowerCase().includes(needle),
        ),
      )
    : candidates;
  const people = matches.filter((candidate) => !candidate.isAgent);
  const agentGroups = groupAgentsByOwner(
    matches.filter((candidate) => candidate.isAgent),
    owners,
  );

  const agentGroupLabel = (agentGroup: AgentGroup<Candidate>): React.ReactNode => {
    switch (agentGroup.kind) {
      case "own":
        return t("Your agents");
      case "workspace":
        return t("Shared agents");
      case "owner":
        return agentGroup.owner ? <OwnerGroupLabel owner={agentGroup.owner} /> : t("Other agents");
      case "other":
        return t("Other agents");
    }
  };

  const pick = async (items: Candidate[], key: string) => {
    if (pendingKey !== null) return;
    setError(null);
    setPendingKey(key);
    try {
      // Keep the selection from this click while each successful addition
      // refreshes the roster. Stop on failure so the remaining users can retry.
      for (const candidate of items) await onAdd(candidate);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Failed to add member."));
    } finally {
      setPendingKey(null);
    }
  };

  const group = (
    key: string,
    label: React.ReactNode,
    items: Candidate[],
    action?: React.ReactNode,
  ) =>
    items.length > 0 && (
      <div key={key} className="pb-1">
        <p className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">{label}</p>
        {action}
        {items.map((candidate) => (
          <button
            key={candidate.key}
            type="button"
            disabled={pendingKey !== null}
            onClick={() => void pick([candidate], candidate.key)}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent hover:text-accent-foreground disabled:opacity-60"
          >
            <Identity
              isAgent={candidate.isAgent}
              name={candidate.name}
              sublabel={candidate.sublabel}
              avatarUrl={candidate.avatarUrl}
              agentSlug={candidate.agentSlug}
            />
            {pendingKey === candidate.key && (
              <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden />
            )}
          </button>
        ))}
      </div>
    );

  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b px-2.5 py-2">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <Input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t(isLocalEdition() ? "Search agents" : "Search people and agents…")}
          className="h-7 border-0 px-0 focus-visible:border-0 focus-visible:ring-0"
        />
      </div>
      {/* Tall enough that the owner groups aren't all below the fold: a
          workspace of five members lists ten identically named agents
          under five headers, and a 288px box showed three rows of them. */}
      <div className="min-h-0 max-h-[min(28rem,60vh)] overflow-y-auto p-1">
        {loading ? (
          <div className="flex items-center gap-2 px-2 py-3 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {t("Loading…")}
          </div>
        ) : matches.length === 0 ? (
          <p className="px-2 py-3 text-sm text-muted-foreground">
            {candidates.length === 0
              ? t(isLocalEdition() ? "No agents are available to add." : "No people or agents are available to add.")
              : t("No matches.")}
          </p>
        ) : (
          <>
            {group("people", t("People"), people, (
              <button
                type="button"
                disabled={pendingKey !== null}
                onClick={() => void pick(people, "all-users")}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm font-medium hover:bg-accent hover:text-accent-foreground disabled:opacity-60"
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted/40">
                  {pendingKey === "all-users" ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <CheckCheck className="size-4" aria-hidden />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  {pendingKey === "all-users"
                    ? t("Adding…")
                    : needle
                      ? t("Select matching users")
                      : t("Select all users")}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {people.length}
                </span>
              </button>
            ))}
            {agentGroups.map((agentGroup) =>
              group(agentGroup.key, agentGroupLabel(agentGroup), agentGroup.agents),
            )}
          </>
        )}
      </div>
      {error && <p role="alert" className="border-t px-2.5 py-2 text-xs text-destructive">{error}</p>}
      {canInvite && (
        <button
          type="button"
          onClick={() => {
            onLeave();
            updateShellUrl(`/${workspaceSlug}/settings/members`);
          }}
          className="flex w-full shrink-0 items-center gap-2 rounded-b-lg border-t px-3 py-2 text-left hover:bg-accent hover:text-accent-foreground"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted/40">
            <Mail className="size-4" aria-hidden />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-sm leading-tight font-medium">{t("Invite someone new")}</span>
            <span className="text-xs leading-snug text-muted-foreground">
              {t("By email, in Settings → Members. Add them here once they join.")}
            </span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      )}
    </>
  );
}

export function ProjectMembersView({
  projectId,
  canManage,
}: {
  projectId: string;
  canManage: boolean;
}): React.ReactElement {
  const t = useT();
  const { members, loading } = useProjectMembers(projectId);
  const { addMember, removeMember } = useMemberMutations(projectId);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => {
    if (window.location.hash === "#members") {
      headingRef.current?.focus({ preventScroll: true });
      headingRef.current?.scrollIntoView({ block: "start" });
    }
  }, [projectId]);

  const people = members.filter((m) => m.member_kind === "user");
  const agents = members.filter((m) => m.member_kind === "agent");
  // Only a human owner confers manage rights (`projectCapabilitiesForUser`
  // reads user rows), so an agent owner doesn't keep the project reachable.
  const owners = people.filter((m) => m.role === "owner");

  const changeRole = (member: ProjectMember, role: ProjectRole) => {
    void addMember(
      member.member_kind === "user"
        ? { memberKind: "user", userId: member.user_id ?? undefined, role }
        : { memberKind: "agent", agentSlug: member.agent_slug ?? undefined, role },
    );
  };
  const remove = (member: ProjectMember) => {
    void removeMember(
      member.member_kind === "user"
        ? { memberKind: "user", userId: member.user_id ?? undefined }
        : { memberKind: "agent", agentSlug: member.agent_slug ?? undefined },
    );
  };

  // People and agents share a roster, with quiet labels for each group.
  const group = (
    title: string,
    rows: ProjectMember[],
    empty: string,
  ): React.ReactElement => (
    <div className="min-w-0 py-2">
      {/* No title when the section's own heading already says it (a local edition lists agents only). */}
      {title ? (
        <h3 className="px-3 pt-1 pb-0.5 text-xs font-medium text-muted-foreground">
          {title}
          {rows.length > 0 && <span className="ml-1.5 tabular-nums">{rows.length}</span>}
        </h3>
      ) : null}
      {rows.length === 0 ? (
        <p className="px-3 py-3 text-xs leading-relaxed text-muted-foreground">{empty}</p>
      ) : (
        rows.map((member) => (
          <MemberRow
            key={member.id}
            member={member}
            canManage={canManage}
            lastOwner={
              member.member_kind === "user" && member.role === "owner" && owners.length === 1
            }
            onRole={(role) => changeRole(member, role)}
            onRemove={() => remove(member)}
          />
        ))
      )}
    </div>
  );

  const localEdition = isLocalEdition();
  const shownCount = localEdition ? agents.length : members.length;

  return (
    <section className="@container overflow-hidden rounded-xl border bg-card">
      <header className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-2 @xl/agent:px-6">
        <h2 id="members" ref={headingRef} tabIndex={-1} className="flex scroll-mt-5 items-center gap-2 text-sm font-semibold">
          {/* A local edition has one person, always the owner: the list is the project's agents. */}
          {t(localEdition ? "Agents" : "Members")}
          {!loading && shownCount > 0 && (
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">{shownCount}</span>
          )}
        </h2>
        {canManage && !loading && <AddProjectMembers projectId={projectId} />}
      </header>
      {loading ? (
        <div className="flex flex-col gap-2 p-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : (
        <div className="mx-2 divide-y px-0.5 pb-2 @xl/agent:mx-3">
          {localEdition ? null : group(t("People"), people, t("No people yet."))}
          {group(
            localEdition ? "" : t("Agents"),
            agents,
            t("No agents yet. Add an agent to let it search and read this project."),
          )}
        </div>
      )}
    </section>
  );
}
