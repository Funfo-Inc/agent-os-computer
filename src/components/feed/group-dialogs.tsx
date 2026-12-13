"use client";

import { Bell, Bot, Check, ChevronDown, Globe, Hash, Info, Lock, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { GroupChatIcon } from "@/components/icons/emblems";
import { feedKeys } from "@/lib/query/keys";
import {
  feedAgentCandidates,
  feedMemberCandidates,
  MemberAvatar,
  MemberPicker,
  personalGroupAgentCandidates,
  type MemberCandidate,
} from "@/components/feed/member-picker";
import type { FeedChannel, FeedChannelMember } from "@/components/shell/types";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { cn } from "@/lib/utils";

import {
  FeedAgentSharingError,
  type AgentNeedingGroupSharing,
  useCreateFeedChannel,
  useDeleteFeedChannel,
  useFeedChannelMembers,
  useFeedMentionables,
  useLeaveFeedChannel,
  useUpdateFeedChannel,
} from "./feed-hooks";
import { GroupAgentSharingNotice, useGroupSharingCopy } from "./group-agent-sharing";

/**
 * The people of a members-only group, inside group settings: manager | member
 * roles. Everyone in the group sees the list; changing it needs a group
 * manager or a workspace owner/admin (the server enforces this — `canManage`
 * only drives the affordances). Agents are not listed here: they join on
 * their own, never as someone's entourage (see `ChannelAgentsSection`).
 */
function ChannelMembersSection({
  channel,
}: {
  channel: FeedChannel;
}): React.ReactElement {
  const t = useT();
  const sharingCopy = useGroupSharingCopy();
  const { members, canManage, loading, addMembers, removeMember, mutating } =
    useFeedChannelMembers(channel.id, true);
  // Candidates come from the workspace-wide directory — the roster a manager
  // picks new members from, not the channel-scoped one.
  const { mentionables } = useFeedMentionables(null);
  const [error, setError] = React.useState<string | null>(null);
  const [sharing, setSharing] = React.useState<{ candidate: MemberCandidate; agents: AgentNeedingGroupSharing[] } | null>(null);
  const canEditRoster = canManage && !channel.onboarding_owner_user_id;

  const people = members.filter((member) => member.kind === "user");
  const memberKeys = React.useMemo(
    () =>
      new Set(
        members
          .filter((member) => member.kind === "user")
          .map((member) => `u:${member.user_id}`),
      ),
    [members],
  );
  const candidates = React.useMemo(
    () => feedMemberCandidates(mentionables, memberKeys),
    [mentionables, memberKeys],
  );

  const run = (work: Promise<void>) => {
    setError(null);
    work.catch((err) =>
      setError(
        err instanceof Error ? err.message : t("Failed to update members."),
      ),
    );
  };

  const addCandidate = async (candidate: MemberCandidate) => {
    setError(null);
    try {
      await addMembers({ role: "member", userIds: [candidate.key.slice(2)] });
      setSharing(null);
    } catch (err) {
      if (err instanceof FeedAgentSharingError) setSharing({ candidate, agents: err.agentsNeedingSharing });
      else setError(err instanceof Error ? err.message : t("Failed to update members."));
    }
  };

  // The roster payload carries names, not photos — so a member who has one
  // rendered as their initial while the same person showed their face in the
  // picker right below. The directory is already loaded here; borrow from it.
  const avatarByUserId = React.useMemo(
    () =>
      new Map(
        mentionables.people.map((person) => [person.userId, person.avatarUrl]),
      ),
    [mentionables],
  );

  // A group must keep one user-kind admin, so the last one can be neither
  // demoted nor removed. The server refuses both — offering the buttons anyway
  // just turned a rule into an error message after the click.
  const lastAdminUserId = (() => {
    const admins = people.filter(
      (member) => member.role === "manager" && member.user_id,
    );
    return admins.length === 1 ? (admins[0]?.user_id ?? null) : null;
  })();

  const setRole = (member: FeedChannelMember, role: "manager" | "member") =>
    run(addMembers({ role, userIds: member.user_id ? [member.user_id] : [] }));

  return (
    <section className="flex flex-col gap-3 rounded-xl border p-4" aria-label={t("Members")}>
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium">{t("Members")}</h3>
        {!loading && <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">{people.length}</span>}
      </div>
      {loading ? (
        <p className="text-xs text-muted-foreground">{t("Loading…")}</p>
      ) : (
        <ul className="flex max-h-40 flex-col overflow-y-auto">
          {people.map((member) => {
            const label =
              member.name ?? member.user_id?.slice(0, 8) ?? "";
            // Neither demotable nor removable: the group would be left with
            // nobody who can manage it.
            const isLastAdmin =
              !!member.user_id && member.user_id === lastAdminUserId;
            return (
              <li
                key={`u:${member.user_id}`}
                className="flex items-center gap-2 py-1 text-sm"
              >
                <MemberAvatar
                  candidate={{
                    kind: "user",
                    label,
                    avatarUrl: member.user_id
                      ? (avatarByUserId.get(member.user_id) ?? null)
                      : null,
                    agentSlug: null,
                  }}
                />
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {/* The role is a control, not a caption. It used to render as
                  a label plus a "make member" verb sitting side by side,
                  which read as two adjacent labels — nothing said which was
                  the current state and which was the button. Two options fit
                  a native select honestly; twenty-five did not. */}
                {canEditRoster ? (
                  // The native chevron draws itself at the far edge of the
                  // control with no padding reserved for it, so it floated
                  // away from the label. `appearance-none` plus our own
                  // chevron puts it where the eye expects it: right after the
                  // word, inside the border.
                  <span className="relative shrink-0">
                    <select
                      value={member.role}
                      disabled={mutating || isLastAdmin}
                      aria-label={t("Role")}
                      title={
                        isLastAdmin
                          ? t(
                              "A group keeps at least one group admin — make someone else one first.",
                            )
                          : undefined
                      }
                      onChange={(event) =>
                        setRole(
                          member,
                          event.target.value === "manager"
                            ? "manager"
                            : "member",
                        )
                      }
                      className="h-7 w-full appearance-none rounded-md border bg-background py-0 pl-2 pr-6 text-xs"
                    >
                      <option value="manager">{t("Group admin")}</option>
                      <option value="member">{t("Member")}</option>
                    </select>
                    <ChevronDown
                      aria-hidden
                      className="pointer-events-none absolute right-1.5 top-1/2 size-3 -translate-y-1/2 text-muted-foreground"
                    />
                  </span>
                ) : (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {member.role === "manager"
                      ? t("Group admin")
                      : t("Member")}
                  </span>
                )}
                {canEditRoster && !isLastAdmin && (
                  <button
                    type="button"
                    disabled={mutating}
                    title={t("Remove")}
                    aria-label={t("Remove")}
                    className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    onClick={() => run(removeMember(member))}
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {canEditRoster && !sharing && (
        <MemberPicker
          candidates={candidates}
          onPick={(candidate) => void addCandidate(candidate)}
          disabled={mutating}
        />
      )}
      {!!channel.onboarding_owner_user_id && <p className="text-xs leading-relaxed text-muted-foreground">{sharingCopy.fixed}</p>}
      {sharing && <GroupAgentSharingNotice agents={sharing.agents} people={mentionables.people} busy={mutating} onRetry={() => void addCandidate(sharing.candidate)} onCancel={() => setSharing(null)} onRemove={async (agent) => {
        const member = members.find((member) => member.kind === "agent" && member.agent_slug === agent.slug);
        if (member) await removeMember(member);
      }} />}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </section>
  );
}

/**
 * The agents in a group — any group, public or members-only. Groups start
 * people-only: each agent is added here by hand. A members-only group takes a
 * private agent from its owner as it is, and from anyone else once every
 * human has run access; public groups need public agents.
 * Being here is what lets an agent be `@`-mentioned by everyone in the group
 * and read and post in it — the agent computer attaches the group tools on
 * the add.
 */
function ChannelAgentsSection({
  channel,
}: {
  channel: FeedChannel;
}): React.ReactElement {
  const t = useT();
  const sharingCopy = useGroupSharingCopy();
  const { members, canManage, loading, addMembers, removeMember, mutating } =
    useFeedChannelMembers(channel.id, true);
  const { mentionables, loading: directoryLoading } = useFeedMentionables(null);
  const [error, setError] = React.useState<string | null>(null);
  const [sharing, setSharing] = React.useState<{ candidate: MemberCandidate; agents: AgentNeedingGroupSharing[] } | null>(null);
  const canEditRoster = canManage && !channel.onboarding_owner_user_id;

  const agents = members.filter((member) => member.kind === "agent");
  const candidates = React.useMemo(
    () =>
      feedAgentCandidates(
        mentionables.groupAgents ?? [],
        new Set(
          members
            .filter((member) => member.kind === "agent")
            .map((member) => `a:${member.agent_slug}`),
        ),
        channel.visibility,
      ).map((candidate) => {
        const agent = mentionables.groupAgents?.find((agent) => agent.slug === candidate.agentSlug);
        // Who an agent is shared with means nothing to one person: a local
        // edition lists the agent with its description only.
        if (!agent?.runVisibility || isLocalEdition()) return candidate;
        const audience = agent.runVisibility === "public" ? t("Everyone") : t("Selected people");
        return { ...candidate, hint: candidate.hint ? `${audience} · ${candidate.hint}` : audience };
      }),
    [mentionables, members, channel.visibility, t],
  );

  const run = (work: Promise<void>) => {
    setError(null);
    work.catch((err) =>
      setError(
        err instanceof Error ? err.message : t("Failed to update members."),
      ),
    );
  };

  const addCandidate = async (candidate: MemberCandidate) => {
    setError(null);
    try {
      await addMembers({ role: "member", agentSlugs: [candidate.key.slice(2)] });
      setSharing(null);
    } catch (err) {
      if (err instanceof FeedAgentSharingError) setSharing({ candidate, agents: err.agentsNeedingSharing });
      else setError(err instanceof Error ? err.message : t("Failed to update members."));
    }
  };

  return (
    <section className="flex flex-col gap-3 rounded-xl border p-4" aria-label={t("Agents")}>
      <div>
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-medium">{t("Agents")}</h3>
          {!loading && <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">{agents.length}</span>}
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {t("Added agents can read, post, and be @mentioned in this group.")}
        </p>
      </div>
      {loading ? (
        <p className="text-xs text-muted-foreground">{t("Loading…")}</p>
      ) : agents.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {t("No agents added yet.")}
        </p>
      ) : (
        <ul className="flex max-h-40 flex-col overflow-y-auto">
          {agents.map((member) => {
            const label = member.name ?? member.agent_slug ?? "";
            return (
              <li
                key={`a:${member.agent_slug}`}
                className="flex items-center gap-2 py-1 text-sm"
              >
                <MemberAvatar
                  candidate={{
                    kind: "agent",
                    label,
                    avatarUrl: null,
                    agentSlug: member.agent_slug,
                  }}
                />
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {canEditRoster && (
                  <button
                    type="button"
                    disabled={mutating}
                    title={t("Remove")}
                    aria-label={t("Remove")}
                    className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    onClick={() => run(removeMember(member))}
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {/* The note explains which agents a group accepts by how they are
          shared. A local edition accepts them all, so it has no note. */}
      {!channel.onboarding_owner_user_id && !isLocalEdition() && <div className="flex items-start gap-2.5 rounded-lg bg-muted/50 p-3">
        {channel.visibility === "public" ? <Globe aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> : <Lock aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
        <div className="min-w-0 text-xs leading-relaxed">
          <p className="font-medium">{channel.visibility === "public" ? sharingCopy.public : sharingCopy.private}</p>
          <p className="mt-1 text-muted-foreground">
            {channel.visibility === "public" ? sharingCopy.publicBody : sharingCopy.privateBody}
          </p>
        </div>
      </div>}
      {canEditRoster && !sharing && (
        <>
          <MemberPicker
            candidates={candidates}
            onPick={(candidate) => void addCandidate(candidate)}
            disabled={mutating || loading || directoryLoading}
            addLabel={t("Add agents")}
            searchLabel={t("Search agents")}
          />
          {!loading && !directoryLoading && candidates.length === 0 && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {sharingCopy.empty}
            </p>
          )}
        </>
      )}
      {sharing && <GroupAgentSharingNotice agents={sharing.agents} people={mentionables.people} busy={mutating} onRetry={() => void addCandidate(sharing.candidate)} onCancel={() => setSharing(null)} />}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </section>
  );
}

export function NewChannelDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (channelId: string) => void;
}): React.ReactElement {
  const t = useT();
  const { createChannel, creating } = useCreateFeedChannel();
  const [name, setName] = React.useState("");
  const [purpose, setPurpose] = React.useState("");
  // A local edition has one person, so "everyone" and "selected members"
  // have nobody in them: a group there is always that person and the agents
  // they pick, and the choice is not shown.
  const localEdition = isLocalEdition();
  const startAudience = localEdition ? "agents" : "public";
  const [audience, setAudience] = React.useState<"public" | "members" | "agents">(
    startAudience,
  );
  // Keep each draft roster when switching options, but submit only the
  // selected option's roster. Choosing people never adds their agents.
  const [picks, setPicks] = React.useState<string[]>([]);
  const [agentPicks, setAgentPicks] = React.useState<string[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const visibilityId = React.useId();

  React.useEffect(() => {
    if (open) {
      setName("");
      setPurpose("");
      setAudience(startAudience);
      setPicks([]);
      setAgentPicks([]);
      setError(null);
    }
  }, [open, startAudience]);

  const submit = async () => {
    if (creating || !name.trim() || (audience === "agents" && agentPicks.length === 0)) return;
    setError(null);
    try {
      const channel = await createChannel({
        name: name.trim(),
        purpose: purpose.trim() || null,
        visibility: audience === "public" ? "public" : "members",
        userIds: audience === "members" ? picks.map((key) => key.slice(2)) : [],
        agentSlugs: audience === "agents" ? agentPicks.map((key) => key.slice(2)) : [],
      });
      onOpenChange(false);
      onCreated(channel.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("Failed to create group."),
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[520px]">
        <DialogHeader className="gap-1.5 px-6 pt-6 pb-0 pr-12">
          <DialogTitle className="text-xl font-semibold">{t("New group")}</DialogTitle>
          <DialogDescription className="text-sm leading-relaxed">
            {t(localEdition ? "Bring your agents together around a topic." : "Bring people and agents together around a topic.")}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-5 px-6 py-6">
          <label className="flex flex-col gap-2 text-sm">
            <span className="font-medium">
              {t("Group name")}
            </span>
            <span className="relative">
              <Hash aria-hidden className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={name}
                autoFocus
                disabled={creating}
                maxLength={60}
                className="h-10 pl-9"
                placeholder={t(localEdition ? "e.g. research" : "e.g. announcements")}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                    event.preventDefault();
                    void submit();
                  }
                }}
              />
            </span>
          </label>
          <label className="flex flex-col gap-2 text-sm">
            <span className="flex items-baseline gap-2">
              <span className="font-medium">{t("Description")}</span>
              <span className="text-xs text-muted-foreground">{t("Optional")}</span>
            </span>
            <textarea
              value={purpose}
              disabled={creating}
              rows={2}
              maxLength={300}
              placeholder={t("What will you discuss here?")}
              className="min-h-20 w-full resize-y rounded-lg border border-input bg-transparent px-3 py-2.5 text-sm leading-relaxed outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50"
              onChange={(event) => setPurpose(event.target.value)}
            />
          </label>
          {localEdition ? null : <fieldset disabled={creating} className="min-w-0 space-y-2.5 text-sm">
            <legend className="mb-2.5 font-medium">
              {t("Who can see this group?")}
            </legend>
            {([
              { value: "public", Icon: GroupChatIcon, label: "Everyone", description: "Everyone in this agent computer can read and post here." },
              { value: "members", Icon: Lock, label: "Members only", description: "Only selected members can read and post." },
              { value: "agents", Icon: Bot, label: "You and selected agents", description: "A members-only group with you and the agents you choose." },
            ] as const).map(({ value, Icon, label, description }) => (
              <label key={value} className="relative block cursor-pointer">
                <input
                  type="radio"
                  className="peer sr-only"
                  name={visibilityId}
                  value={value}
                  checked={audience === value}
                  aria-labelledby={`${visibilityId}-${value}-label`}
                  aria-describedby={`${visibilityId}-${value}-description`}
                  onChange={() => setAudience(value)}
                />
                <span className={cn(
                  "flex items-start gap-3 rounded-xl border p-3.5 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
                  audience === value ? "border-foreground/40 bg-muted/50" : "border-border hover:bg-muted/30",
                )}>
                  <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-background text-muted-foreground"><Icon className="size-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span id={`${visibilityId}-${value}-label`} className="block font-medium">{t(label)}</span>
                    <span id={`${visibilityId}-${value}-description`} className="mt-1 block text-xs leading-relaxed text-muted-foreground">{t(description)}</span>
                  </span>
                  <span aria-hidden className={cn("mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border", audience === value ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background")}>
                    {audience === value && <Check className="size-3" strokeWidth={3} />}
                  </span>
                </span>
              </label>
            ))}
            <p className="flex items-start gap-2 pt-1 text-xs leading-relaxed text-muted-foreground">
              <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              {t("The access setting can't be changed after creation.")}
            </p>
          </fieldset>}
          {audience !== "public" && (
            <NewChannelMembers
              key={audience}
              kind={audience === "agents" ? "agent" : "user"}
              picks={audience === "agents" ? agentPicks : picks}
              onChange={audience === "agents" ? setAgentPicks : setPicks}
              disabled={creating}
            />
          )}
          {error && <p role="alert" className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter className="bg-muted/20 px-6 py-4">
          <Button variant="ghost" disabled={creating} onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button
            disabled={creating || !name.trim() || (audience === "agents" && agentPicks.length === 0)}
            onClick={() => void submit()}
          >
            {creating ? t("Creating…") : t("Create group")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The audience a members channel starts with, picked while creating it — the
 * same directory and roles as the settings roster, minus the round-trip. The
 * creator is pinned as its manager (the create route seeds that row), so the
 * picker only names who joins alongside them, always as plain members;
 * promoting anyone is channel settings' job.
 */
function NewChannelMembers({
  kind,
  picks,
  onChange,
  disabled,
}: {
  kind: "user" | "agent";
  picks: string[];
  onChange: (picks: string[]) => void;
  disabled?: boolean;
}): React.ReactElement {
  const t = useT();
  // Workspace-wide directory — the same cache entry the feed already warmed
  // for the composer, so opening the picker costs no fetch.
  const { mentionables, loading } = useFeedMentionables(null);
  const candidateList = kind === "agent" ? personalGroupAgentCandidates : feedMemberCandidates;

  // Every candidate, keyed — the picks list renders each chosen member with
  // the same name and mark the picker showed, without re-deriving them.
  const byKey = React.useMemo(
    () =>
      new Map(
        candidateList(mentionables, new Set<string>()).map(
          (candidate) => [candidate.key, candidate],
        ),
      ),
    [candidateList, mentionables],
  );
  const candidates = React.useMemo(() => {
    // The creator is already the manager: never offer them as a member.
    const taken = new Set(picks);
    if (mentionables.callerUserId) taken.add(`u:${mentionables.callerUserId}`);
    return candidateList(mentionables, taken);
  }, [candidateList, mentionables, picks]);

  return (
    <fieldset disabled={disabled} aria-label={t("Members")} className="flex min-w-0 flex-col gap-3 rounded-xl border bg-muted/20 p-4">
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium">{t("Members")}</span>
        <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">{picks.length + 1}</span>
      </div>
      <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto">
        <li className="flex items-center gap-2 py-1 text-sm">
          <MemberAvatar
            candidate={{
              kind: "user",
              label: t("You"),
              // Your own face, same as everyone else's in the list below.
              avatarUrl:
                mentionables.people.find(
                  (person) => person.userId === mentionables.callerUserId,
                )?.avatarUrl ?? null,
              agentSlug: null,
            }}
          />
          <span className="min-w-0 flex-1 truncate">{t("You")}</span>
          {/* One person has nobody to be the admin of. */}
          {isLocalEdition() ? null : (
            <span className="shrink-0 text-xs text-muted-foreground">
              {t("Group admin")}
            </span>
          )}
        </li>
        {picks.map((key) => {
          const candidate = byKey.get(key);
          const label = candidate?.label ?? key.slice(2);
          return (
            <li key={key} className="flex items-center gap-2 py-1 text-sm">
              <MemberAvatar
                candidate={{
                  kind,
                  label,
                  avatarUrl: candidate?.avatarUrl ?? null,
                  agentSlug: candidate?.agentSlug ?? (kind === "agent" ? key.slice(2) : null),
                }}
              />
              <span className="min-w-0 flex-1 truncate">{label}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {t("Member")}
              </span>
              <button
                type="button"
                disabled={disabled}
                title={t("Remove")}
                aria-label={t("Remove")}
                className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => onChange(picks.filter((pick) => pick !== key))}
              >
                <X className="size-3.5" />
              </button>
            </li>
          );
        })}
      </ul>
      {kind === "agent" && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {loading
            ? t("Loading…")
            : picks.length === 0
              ? candidates.length === 0 ? t("No agents are available to add.") : t("Choose at least one agent.")
              : t("Added agents can read, post, and be @mentioned in this group.")}
        </p>
      )}
      <MemberPicker
        candidates={candidates}
        disabled={disabled || loading}
        addLabel={kind === "agent" ? t("Add agents") : undefined}
        searchLabel={kind === "agent" ? t("Search agents") : undefined}
        onPick={(candidate) => onChange([...picks, candidate.key])}
      />
    </fieldset>
  );
}

export function ChannelSettingsDialog({
  channel,
  open,
  onOpenChange,
  onGone,
}: {
  channel: FeedChannel;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The channel just stopped being one this reader has — archived, deleted, or left. */
  onGone: () => void;
}): React.ReactElement {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const { mentionables } = useFeedMentionables(
    channel.visibility === "members" ? channel.id : null,
  );
  const [preferenceSaving, setPreferenceSaving] = React.useState(false);
  const { updateChannel, updating } = useUpdateFeedChannel();
  const { deleteChannel, deleting } = useDeleteFeedChannel();
  const [name, setName] = React.useState(channel.name);
  const [purpose, setPurpose] = React.useState(channel.purpose ?? "");
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const setNotificationMode = async (mode: string) => {
    setPreferenceSaving(true);
    setError(null);
    try {
      const response = await apiFetch(
        `/api/feed/channels/${channel.id}/preferences`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode }),
        },
      );
      if (!response.ok)
        throw new Error(t("Could not save notification preference."));
      await queryClient.invalidateQueries({ queryKey: feedKeys.all });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t("Could not save notification preference."),
      );
    } finally {
      setPreferenceSaving(false);
    }
  };

  React.useEffect(() => {
    if (open) {
      setName(channel.name);
      setPurpose(channel.purpose ?? "");
      setConfirmingDelete(false);
      setError(null);
    }
  }, [open, channel.id, channel.name, channel.purpose]);

  // Archived, deleted, or left: the dialog has nothing left to edit, and the
  // pane behind it is looking at a channel this reader no longer has.
  const gone = () => {
    onOpenChange(false);
    onGone();
  };

  const remove = async () => {
    setError(null);
    try {
      await deleteChannel(channel.id);
      setConfirmingDelete(false);
      gone();
    } catch (err) {
      setConfirmingDelete(false);
      setError(
        err instanceof Error ? err.message : t("Failed to delete group."),
      );
    }
  };

  const run = async (
    patch: Parameters<typeof updateChannel>[0],
    close = true,
  ) => {
    setError(null);
    try {
      await updateChannel(patch);
      if (close) onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("Failed to update group."),
      );
      throw err;
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-[560px] flex-col overflow-hidden">
          <DialogHeader className="shrink-0 border-b px-6 py-5 pr-12">
            <DialogTitle className="text-xl font-semibold">{t("Group settings")}</DialogTitle>
            <DialogDescription className="flex items-center gap-1.5 pt-1">
              {channel.visibility === "members"
                ? <Lock aria-hidden className="size-3.5 shrink-0" />
                : <GroupChatIcon aria-hidden className="size-3.5 shrink-0" />}
              <span className="truncate">#{channel.name}</span>
              {/* Who a group is for is a question with one answer on one person's computer. */}
              {isLocalEdition() ? null : (
                <>
                  <span aria-hidden>·</span>
                  <span className="shrink-0">{t(channel.visibility === "members" ? "Members only" : "Everyone")}</span>
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-6 py-5">
            <label className="flex flex-col gap-2 text-sm">
              <span className="font-medium">
                {t("Group name")}
              </span>
              <Input
                value={name}
                disabled={!channel.can_manage || updating}
                maxLength={60}
                className="h-10"
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="flex flex-col gap-2 text-sm">
              <span className="flex items-baseline gap-2">
                <span className="font-medium">{t("Description")}</span>
                <span className="text-xs text-muted-foreground">{t("Optional")}</span>
              </span>
              <textarea
                value={purpose}
                disabled={!channel.can_manage || updating}
                rows={2}
                maxLength={300}
                placeholder={t("What will you discuss here?")}
                className="min-h-20 w-full resize-y rounded-lg border border-input bg-transparent px-3 py-2.5 text-sm leading-relaxed outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50"
                onChange={(event) => setPurpose(event.target.value)}
              />
            </label>
            {channel.visibility === "members" && (
              <ChannelMembersSection channel={channel} />
            )}
            {channel.visibility === "public" && !isLocalEdition() && (
              <section className="rounded-xl border p-4" aria-label={t("Members")}>
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-medium">{t("Members")}</h3>
                  <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">{mentionables.people.length}</span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {t("Everyone in this agent computer")}
                </p>
                <ul className="mt-3 grid max-h-36 gap-x-4 gap-y-1 overflow-y-auto sm:grid-cols-2">
                  {mentionables.people.map((person) => (
                    <li
                      key={person.userId}
                      className="flex min-w-0 items-center gap-2 py-1 text-sm"
                    >
                      <MemberAvatar
                        candidate={{
                          kind: "user",
                          label: person.name ?? person.email ?? t("Member"),
                          avatarUrl: person.avatarUrl,
                          agentSlug: null,
                        }}
                      />
                      <span className="truncate">{person.name ?? person.email ?? t("Member")}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <ChannelAgentsSection channel={channel} />
            <label className="flex flex-col gap-2 text-sm">
              <span className="flex items-center gap-2 font-medium">
                <Bell aria-hidden className="size-4 text-muted-foreground" />
                {t("Notifications")}
              </span>
              <span className="relative">
                <select
                  className="h-10 w-full appearance-none rounded-lg border border-input bg-background py-2 pl-3 pr-10 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50"
                  value={channel.notification_mode ?? "mentions"}
                  disabled={preferenceSaving}
                  onChange={(event) =>
                    void setNotificationMode(event.target.value)
                  }
                >
                  <option value="all">{t("All messages")}</option>
                  <option value="mentions">
                    {t("Mentions and participating threads")}
                  </option>
                  <option value="mute">{t("Mute this group")}</option>
                </select>
                <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              </span>
              <span className="text-xs leading-relaxed text-muted-foreground">
                {t(isLocalEdition() ? "Saved automatically." : "Applies only to you. Saved automatically.")}
              </span>
            </label>
            {channel.visibility === "members" && !channel.onboarding_owner_user_id && !isLocalEdition() && (
              <ChannelLeaveSection channel={channel} onLeft={gone} />
            )}
            {(!channel.is_default || isLocalEdition()) && channel.can_manage && (
              <div className="mt-1 flex flex-col gap-2 rounded-lg border border-dashed p-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs text-muted-foreground">
                    {t(
                      "Archiving hides this group and its messages. You can restore it later.",
                    )}
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={updating || deleting}
                    onClick={() =>
                      run({
                        channelId: channel.id,
                        archived: !channel.archived_at,
                      })
                        .then(onGone)
                        .catch(() => undefined)
                    }
                  >
                    {t(channel.archived_at ? "Restore" : "Archive")}
                  </Button>
                </div>
                {/* Deleting is the creator's (or a workspace admin's) call alone —
                    a channel manager gets archiving and no further. */}
                {channel.can_delete && !channel.onboarding_owner_user_id && (
                  <div className="flex items-center justify-between gap-3 border-t pt-2">
                    <p className="text-xs text-muted-foreground">
                      {t(
                        "Deleting removes this group and every message in it, for everyone.",
                      )}
                    </p>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={updating || deleting}
                      onClick={() => setConfirmingDelete(true)}
                    >
                      {t("Delete")}
                    </Button>
                  </div>
                )}
              </div>
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </div>
          <DialogFooter className="shrink-0 bg-muted/20 px-6 py-4">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              {t("Cancel")}
            </Button>
            {channel.can_manage && (
              <Button
                disabled={updating || deleting || !name.trim()}
                onClick={() =>
                  void run({
                    channelId: channel.id,
                    name: name.trim(),
                    purpose: purpose.trim() || null,
                  }).catch(() => undefined)
                }
              >
                {updating ? t("Saving…") : t("Save")}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* A sibling of the settings dialog, not a child: deleting is irreversible
          and destroys history the whole channel wrote, so it gets its own
          confirmation rather than a button that fires on the first click. */}
      <Dialog open={confirmingDelete} onOpenChange={setConfirmingDelete}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t("Delete #{slug}?", { slug: channel.name })}
            </DialogTitle>
            <DialogDescription>
              {t(
                "This permanently deletes the group and every message in it, for everyone in it. This can't be undone — archive it instead to hide it and keep the history.",
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setConfirmingDelete(false)}
            >
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={() => void remove()}
            >
              {deleting ? t("Deleting…") : t("Delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * Leaving a members channel — the reader's own exit, next to the roster
 * rather than in the danger zone: it takes nothing away from anyone else.
 *
 * The last user-kind manager can't leave (the server refuses, and so does
 * this button): a channel with no manager is one nobody but its creator or a
 * workspace admin could ever fix.
 */
function ChannelLeaveSection({
  channel,
  onLeft,
}: {
  channel: FeedChannel;
  onLeft: () => void;
}): React.ReactElement {
  const t = useT();
  const { leaveChannel, leaving } = useLeaveFeedChannel();
  // Same query key the roster above already loaded — no second fetch.
  const { members } = useFeedChannelMembers(channel.id, true);
  const { mentionables } = useFeedMentionables(null);
  const [confirming, setConfirming] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const onlyManager = React.useMemo(() => {
    const managers = members.filter(
      (member) => member.kind === "user" && member.role === "manager",
    );
    return (
      managers.length === 1 &&
      !!mentionables.callerUserId &&
      managers[0]?.user_id === mentionables.callerUserId
    );
  }, [members, mentionables.callerUserId]);

  const leave = async () => {
    setError(null);
    try {
      await leaveChannel(channel.id);
      setConfirming(false);
      onLeft();
    } catch (err) {
      setConfirming(false);
      setError(
        err instanceof Error ? err.message : t("Failed to leave group."),
      );
    }
  };

  return (
    <>
      <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
        <p className="text-xs text-muted-foreground">
          {onlyManager
            ? t(
                "You're this group's only admin — make someone else an admin before you leave.",
              )
            : t(
                "Leaving removes you from this group. You won't see it again unless an admin adds you back.",
              )}
        </p>
        <Button
          size="sm"
          variant="outline"
          disabled={leaving || onlyManager}
          onClick={() => setConfirming(true)}
        >
          {t("Leave")}
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t("Leave #{slug}?", { slug: channel.name })}
            </DialogTitle>
            <DialogDescription>
              {t(
                "You'll stop seeing this group and its messages. An admin can add you back later.",
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setConfirming(false)}
            >
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={leaving}
              onClick={() => void leave()}
            >
              {leaving ? t("Leaving…") : t("Leave")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
