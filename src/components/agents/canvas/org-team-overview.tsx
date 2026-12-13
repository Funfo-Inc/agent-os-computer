import { ChevronRight, UserRound } from "lucide-react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { AgentBusyDot } from "@/components/agents/agent-busy-dot";
import { MemberPresenceDot } from "@/components/presence/member-presence-dot";
import type { Agent } from "@/components/shell/types";
import { useT } from "@/lib/i18n";
import { memberPresenceStatus, type MemberPresenceStatus, type MemberPresenceView } from "@/lib/presence/snapshot";
import { cn } from "@/lib/utils";

import { orgBranchPath, type OrgAgentInput, type OrgMemberInput } from "./org-tree-layout";
import type { AgentActiveRunStatus } from "./use-agent-active-runs";

/**
 * What a borrowed agent looks like, on a card or as a small tile: a blue tint
 * and a dashed edge. A person's own agents sit on the plain card surface.
 */
export const BORROWED_SURFACE =
  "border-dashed border-sky-500/45 bg-linear-to-r from-sky-500/[0.07] to-sky-500/[0.07] dark:border-sky-400/40 dark:from-sky-400/[0.12] dark:to-sky-400/[0.12]";

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[1]![0]!).toUpperCase();
}

export function MemberIdentity({ member, presence, expandable = false, you = false }: {
  member: OrgMemberInput<Agent>;
  presence: MemberPresenceStatus | null;
  expandable?: boolean;
  /** Marks the signed-in person's own team. */
  you?: boolean;
}) {
  const t = useT();
  const owned = member.agents.filter((a) => !a.shared).length;
  const shared = member.agents.length - owned;
  const ownedLabel = shared && owned
    ? t("{count} owned", { count: owned })
    : !shared ? (owned === 1 ? t("1 agent") : t("{count} agents", { count: owned })) : null;

  return (
    <span className="flex h-full w-full items-center gap-3 pl-3 pr-4">
      <span className="relative size-10 shrink-0">
        <span className="flex size-full items-center justify-center overflow-hidden rounded-full bg-muted text-xs font-semibold text-muted-foreground ring-1 ring-border">
          {member.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={member.avatarUrl} alt="" className="size-full object-cover" />
          ) : member.userId === null ? <UserRound className="size-4" /> : initials(member.name)}
        </span>
        {member.userId !== null && <MemberPresenceDot status={presence} />}
      </span>
      <span className="min-w-0 flex-1 text-left">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-sm font-semibold leading-5" title={member.name}>{member.name}</span>
          {you && (
            <span className="shrink-0 rounded-full bg-foreground/[0.07] px-1.5 text-[10px] font-medium leading-4 text-muted-foreground">
              {t("You")}
            </span>
          )}
        </span>
        <span className="block truncate text-xs leading-4 text-muted-foreground">
          {ownedLabel}
          {ownedLabel && shared > 0 ? " · " : null}
          {/* The same blue as the borrowed cards it counts. */}
          {shared > 0 && <span className="text-sky-700 dark:text-sky-300">{t("{count} shared", { count: shared })}</span>}
        </span>
      </span>
      {expandable && (
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground/60 transition group-hover:translate-x-0.5 group-hover:text-foreground" />
      )}
    </span>
  );
}

/** Most small tiles under a person, counts included. */
const MAX_LEAVES = 5;
/** Most of those the shared agents take while the person has agents of their own. */
const MAX_SHARED_LEAVES = 2;
const LEAF = 44;
const LEAF_GAP = 10;
/** Between a person's own agents and the ones shared with them. */
const GROUP_GAP = 26;
/** Height of the lines from a person down to their agents. */
const BRANCH_H = 30;
const BRANCH_BAR_Y = 13;

/** The small tiles of one kind of agent under a person, and where they start. */
type LeafGroup = {
  shared: boolean;
  shown: OrgAgentInput<Agent>[];
  /** Agents left out of `shown`, drawn as one count tile. */
  more: number;
  left: number;
  width: number;
};

/**
 * A person's own agents, then apart from them the ones shared with them: the
 * chart's two branches. Each kind keeps at least a tile, and a kind with more
 * agents than tiles ends in a count.
 */
function leafGroups(agents: readonly OrgAgentInput<Agent>[]): LeafGroup[] {
  const own = agents.filter((a) => !a.shared);
  const shared = agents.filter((a) => a.shared);
  const ownSlots = Math.min(own.length, MAX_LEAVES - Math.min(shared.length, MAX_SHARED_LEAVES));
  const sharedSlots = Math.min(shared.length, MAX_LEAVES - ownSlots);
  const groups: LeafGroup[] = [];
  let x = 0;
  for (const [cards, slots, isShared] of [[own, ownSlots, false], [shared, sharedSlots, true]] as const) {
    if (cards.length === 0) continue;
    const shown = cards.length > slots ? cards.slice(0, slots - 1) : [...cards];
    const more = cards.length - shown.length;
    const leaves = shown.length + (more > 0 ? 1 : 0);
    const width = leaves * LEAF + (leaves - 1) * LEAF_GAP;
    if (groups.length > 0) x += GROUP_GAP;
    groups.push({ shared: isShared, shown, more, left: x, width });
    x += width;
  }
  return groups;
}

/**
 * Everyone on the agent computer, each with a small tree of their agents: the
 * chart's own picture of a person, at a size where the whole team fits a
 * page. Selecting a person opens their team at reading size.
 */
export function OrgTeamOverview({ members, callerUserId, presence, activeRunsBySlug, onSelect }: {
  members: OrgMemberInput<Agent>[];
  callerUserId?: string | null;
  presence?: MemberPresenceView;
  activeRunsBySlug?: Record<string, AgentActiveRunStatus>;
  onSelect: (id: string | null, trigger: HTMLButtonElement) => void;
}) {
  const t = useT();
  const own = members.find((m) => callerUserId && m.userId === callerUserId);
  const ordered = own ? [own, ...members.filter((m) => m !== own)] : members;
  return (
    <div
      // Under the dock at the bottom of the pane.
      className="mx-auto grid w-full max-w-[1616px] items-start justify-center gap-x-4 gap-y-6 px-4 pt-16 pb-28"
      style={{ gridTemplateColumns: "repeat(auto-fill, minmax(0, 304px))" }}
    >
      {ordered.map((member) => {
        const groups = leafGroups(member.agents);
        const last = groups.at(-1);
        const width = last ? last.left + last.width : 0;
        return (
          <button
            key={member.userId ?? "unassigned"}
            type="button"
            data-org-person
            // The halo shows what a click opens: the person and their agents.
            className="group flex w-full cursor-pointer flex-col items-center rounded-[28px] p-3 pb-4 transition-colors hover:bg-card/70 focus-visible:bg-card/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onClick={(e) => onSelect(member.userId, e.currentTarget)}
          >
            <span className="flex h-16 w-full items-center rounded-full border bg-card text-card-foreground shadow-sm transition group-hover:border-foreground/25 group-hover:shadow-md">
              <MemberIdentity
                member={member}
                presence={presence ? memberPresenceStatus(presence, member.userId) : null}
                you={member === own}
                expandable
              />
            </span>
            {groups.length > 0 && (
              <span className="flex flex-col items-center" aria-hidden="true">
                {/* The same lines as the chart: the person's own agents on a
                    solid branch, the ones shared with them on a dashed branch
                    of their own, with the corners rounded. */}
                <svg width={width} height={BRANCH_H} className="overflow-visible text-foreground/25" fill="none"
                  stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
                  {groups.map((group) => {
                    const stem = group.left + group.width / 2;
                    const leaves = group.shown.length + (group.more > 0 ? 1 : 0);
                    return (
                      <g key={group.shared ? "shared" : "own"} strokeDasharray={group.shared ? "3 4" : undefined}>
                        {Array.from({ length: leaves }, (_, index) => {
                          const x = group.left + index * (LEAF + LEAF_GAP) + LEAF / 2;
                          return (
                            <path
                              key={index}
                              d={orgBranchPath(
                                x === stem
                                  ? [{ x, y: 0 }, { x, y: BRANCH_H }]
                                  : [{ x: stem, y: 0 }, { x: stem, y: BRANCH_BAR_Y }, { x, y: BRANCH_BAR_Y }, { x, y: BRANCH_H }],
                                7,
                              )}
                            />
                          );
                        })}
                      </g>
                    );
                  })}
                </svg>
                <span className="flex" style={{ gap: GROUP_GAP }}>
                  {groups.map((group) => (
                    <span key={group.shared ? "shared" : "own"} className="flex" style={{ gap: LEAF_GAP }}>
                      {group.shown.map((card) => (
                        <span
                          key={card.id}
                          title={card.name}
                          className={cn("relative grid place-items-center rounded-xl border bg-card", group.shared && BORROWED_SURFACE)}
                          style={{ width: LEAF, height: LEAF }}
                        >
                          <span className="relative size-7">
                            <AgentAvatar slug={card.id} name={card.name} templateId={card.agent.templateId} px={28} />
                            <AgentBusyDot status={activeRunsBySlug?.[card.agent.id]} size="sm" />
                          </span>
                        </span>
                      ))}
                      {group.more > 0 && (
                        <span
                          className={cn(
                            "grid place-items-center rounded-xl text-xs font-medium tabular-nums",
                            group.shared
                              ? cn("border bg-card text-sky-700 dark:text-sky-300", BORROWED_SURFACE)
                              : "bg-foreground/[0.06] text-muted-foreground",
                          )}
                          style={{ width: LEAF, height: LEAF }}
                        >
                          +{group.more}
                        </span>
                      )}
                    </span>
                  ))}
                </span>
              </span>
            )}
          </button>
        );
      })}
      {!members.length && <p className="text-center text-sm text-muted-foreground">{t("No agents yet.")}</p>}
    </div>
  );
}
