"use client";

import { Search, X } from "lucide-react";
import * as React from "react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import type { FeedMentionables } from "@/components/shell/types";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { agentMayJoinGroup } from "@/lib/feed/agent-groups";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { cn } from "@/lib/utils";

/**
 * Picking who belongs to a group — shared by the New-group dialog (the first
 * roster) and group settings (editing it afterwards).
 *
 * One list per kind. People are picked for a members-only group; agents are
 * picked for any group, one by one — adding a person never brings their agents
 * along. Public groups require public agents. A members-only group takes a
 * private agent from its owner; from anyone else the server first checks run
 * access for every member.
 *
 * This replaces a bare `<select>` over the whole directory. That was fine
 * against a roster of three and unusable against a real one: no way to search,
 * nothing to tell one entry from another, and a native dropdown that escapes
 * the dialog and covers the page. The list here is the composer's
 * `@`-autocomplete in another host — same avatars, same keyboard model.
 *
 * Rendered INLINE rather than in a popover: a floating layer inside a dialog
 * lands on the dialog's own stacking context, and a settings panel reads
 * better when the picker expands in place anyway.
 */

/** A `u:<userId>` / `a:<slug>` key — the shape both dialogs already speak. */
export type MemberCandidate = {
  key: string;
  kind: "user" | "agent";
  label: string;
  /** The person's email, when their name is what the row already shows. */
  hint: string | null;
  avatarUrl: string | null;
  agentSlug: string | null;
};

/**
 * Defensive bound only — the list scrolls and search narrows it, so a normal
 * workspace ships whole. Mirrors the composer's cap.
 */
const MAX_CANDIDATES = 50;

/** The workspace's people, minus whoever is already on the roster. */
export function feedMemberCandidates(
  mentionables: FeedMentionables,
  taken: ReadonlySet<string>,
): MemberCandidate[] {
  return mentionables.people
    .filter((person) => !taken.has(`u:${person.userId}`))
    .slice(0, MAX_CANDIDATES)
    .map(
      (person): MemberCandidate => ({
        key: `u:${person.userId}`,
        kind: "user",
        label: person.name ?? person.email ?? person.userId.slice(0, 8),
        hint: person.name ? person.email : null,
        avatarUrl: person.avatarUrl,
        agentSlug: null,
      }),
    );
}

/** Caller-runnable group candidates, minus the roster. Who may add which is checked on add. */
export function feedAgentCandidates(
  agents: NonNullable<FeedMentionables["groupAgents"]>,
  taken: ReadonlySet<string>,
  visibility: "public" | "members" = "members",
): MemberCandidate[] {
  return agents
    // A response predating the visibility metadata contained only public agents.
    // A local edition also lists the person's private agents: adding one to a
    // public group marks it shared with everyone, who is the same one person
    // (`shareAgentsInALocalEdition`).
    .filter((agent) => visibility !== "public" || !agent.runVisibility || agent.runVisibility === "public"
      || (isLocalEdition() && agent.runVisibility === "private"))
    .filter((agent) => !taken.has(`a:${agent.slug}`))
    .slice(0, MAX_CANDIDATES)
    .map(
      (agent): MemberCandidate => ({
        key: `a:${agent.slug}`,
        kind: "agent",
        label: agent.name || agent.slug,
        hint: agent.description,
        avatarUrl: null,
        agentSlug: agent.slug,
      }),
    );
}

/** A new group whose only human is its creator: enforce that audience up front. */
export function personalGroupAgentCandidates(
  mentionables: FeedMentionables,
  taken: ReadonlySet<string>,
): MemberCandidate[] {
  const callerUserId = mentionables.callerUserId;
  if (!callerUserId) return [];
  const agents = (mentionables.groupAgents ?? []).filter((agent) =>
    agentMayJoinGroup({
      visibility: "members",
      humanUserIds: [callerUserId],
      agent: {
        // The directory already excludes deleted agents. Older responses
        // without access metadata contain only public agents.
        status: "active",
        run_visibility: agent.runVisibility ?? "public",
        owner_user_id: agent.ownerUserId ?? null,
      },
      runUserIds: agent.runUserIds,
    }),
  );
  return feedAgentCandidates(agents, taken);
}

/** Case-insensitive match over the name and its hint. */
export function matchesMemberQuery(candidate: MemberCandidate, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return (
    candidate.label.toLowerCase().includes(needle) ||
    (candidate.hint ?? "").toLowerCase().includes(needle)
  );
}

/**
 * The add-a-member control: a button that expands into a search box over the
 * candidates (people, or agents). Stays open after a pick so several members
 * can be added in a row — each one leaves the list as it joins the roster.
 */
export function MemberPicker({
  candidates,
  onPick,
  disabled,
  addLabel,
  searchLabel,
}: {
  candidates: MemberCandidate[];
  onPick: (candidate: MemberCandidate) => void;
  disabled?: boolean;
  /** Button text; "Add members" by default. Already translated. */
  addLabel?: string;
  /** Search box placeholder; "Search people" by default. Already translated. */
  searchLabel?: string;
}): React.ReactElement {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [highlight, setHighlight] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const listRef = React.useRef<HTMLUListElement | null>(null);

  const matches = React.useMemo(
    () => candidates.filter((candidate) => matchesMemberQuery(candidate, query)),
    [candidates, query],
  );

  // A narrowing query can strand the highlight past the end of the list.
  React.useEffect(() => setHighlight(0), [query]);

  React.useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // Arrow-key navigation has to keep the highlighted row on screen.
  React.useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${highlight}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [highlight]);

  const pick = (candidate: MemberCandidate | undefined) => {
    if (!candidate) return;
    onPick(candidate);
    setQuery("");
    inputRef.current?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      return;
    }
    if (matches.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlight((index) => (index + 1) % matches.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((index) => (index - 1 + matches.length) % matches.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      pick(matches[highlight] ?? matches[0]);
    }
  };

  if (!open) {
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled || candidates.length === 0}
        onClick={() => setOpen(true)}
        className="self-start"
      >
        {addLabel ?? t("Add members")}
      </Button>
    );
  }

  return (
    <div className="rounded-md border">
      <div className="flex items-center gap-2 border-b px-2.5 py-1.5">
        <Search className="size-3.5 shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={searchLabel ?? t("Search people")}
          aria-label={searchLabel ?? t("Search people")}
          className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
        <button
          type="button"
          onClick={() => setOpen(false)}
          title={t("Done")}
          aria-label={t("Done")}
          className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
      {matches.length === 0 ? (
        <p className="px-3 py-2 text-sm text-muted-foreground">{t("No matches.")}</p>
      ) : (
        <ul ref={listRef} className="max-h-56 overflow-y-auto py-1">
          {matches.map((candidate, index) => (
            <li key={candidate.key}>
              <button
                type="button"
                data-index={index}
                onClick={() => pick(candidate)}
                onMouseEnter={() => setHighlight(index)}
                className={cn(
                  "flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm",
                  index === highlight && "bg-accent text-accent-foreground",
                )}
              >
                <MemberAvatar candidate={candidate} />
                <span className="min-w-0 flex-1 truncate">{candidate.label}</span>
                {candidate.hint && (
                  <span className="min-w-0 max-w-[45%] truncate text-[11px] text-muted-foreground">
                    {candidate.hint}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The same 20px mark the composer's suggestion list uses — an agent gets its
 * generated art, a person their photo or initial. Exported because the roster
 * rows render the identical mark next to a member's name.
 */
export function MemberAvatar({
  candidate,
}: {
  candidate: Pick<MemberCandidate, "kind" | "label" | "avatarUrl" | "agentSlug">;
}): React.ReactElement {
  if (candidate.kind === "agent") {
    return (
      <span className="flex size-5 shrink-0 items-center justify-center overflow-hidden rounded border bg-muted/40">
        <AgentAvatar slug={candidate.agentSlug} name={candidate.label} />
      </span>
    );
  }
  // Round, not rounded-square. `Avatar` draws its border as a `rounded-full`
  // `after:` ring on the root, which a `rounded` override does NOT reshape —
  // so a squared box left the grey fallback poking out past the circular ring
  // as a shadow around it. Everything here stays circular so the two agree.
  return (
    <Avatar className="size-5 shrink-0">
      {candidate.avatarUrl ? (
        <AvatarImage src={candidate.avatarUrl} alt={candidate.label} />
      ) : null}
      <AvatarFallback className="text-[9px]">
        {candidate.label.slice(0, 1).toUpperCase()}
      </AvatarFallback>
    </Avatar>
  );
}
