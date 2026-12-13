"use client";

/**
 * The authorship line on Project content (docs/architecture/projects.md §4.4):
 * who made this Page / Table / asset, and when.
 *
 * The runtime records an *actor* — a person's email or an agent slug — because
 * that is what it can prove. Turning that into a face and a name is the
 * control plane's job, and the project roster is where those live, so this
 * module resolves against it and degrades in two steps: a known member renders
 * with their avatar and display name; an unknown actor renders as the readable
 * part of what we were told (the local part of an email, the slug itself);
 * content with no recorded actor renders no name at all rather than inventing
 * one. Same rule for the date — shown when known, omitted when not.
 */

import * as React from "react";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

import { useProjectMembers } from "./project-hooks";
import type { ContentAuthorship } from "./types";

export type ResolvedActor = {
  name: string;
  isAgent: boolean;
  agentSlug: string | null;
  avatarUrl: string | null;
};

/** Initials for a person with no avatar — the email's local part, split on the
 * usual separators, so `hana.sato@…` reads as "HS". */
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

/** The readable half of a raw actor string, for someone the roster doesn't
 * know: an email keeps its local part, anything else stands as it is. */
function fallbackName(actor: string): string {
  const local = actor.includes("@") ? actor.split("@")[0] : actor;
  return local?.trim() || actor;
}

/**
 * Resolve recorded actors against the project roster. One members fetch per
 * surface (already cached by the members query), reused for every row.
 */
export function useActorResolver(projectId: string): (
  actor: string | undefined,
  kind: "user" | "agent" | undefined,
) => ResolvedActor | null {
  const { members } = useProjectMembers(projectId);
  const byKey = React.useMemo(() => {
    const map = new Map<string, ResolvedActor>();
    for (const member of members) {
      const isAgent = member.member_kind === "agent";
      const resolved: ResolvedActor = {
        name: member.label ?? member.agent_slug ?? member.sublabel ?? "?",
        isAgent,
        agentSlug: member.agent_slug ?? null,
        avatarUrl: member.avatar_url ?? null,
      };
      // Agents are recorded by slug, people by email. A person's email is the
      // roster's `sublabel` — except for someone with no display name, where
      // the email IS the label, so match on that too (only when it looks like
      // an email, so a display name can never shadow an actor). Keys are
      // lowercased: an actor is an identity, not a string someone typed.
      const keys = isAgent
        ? [member.agent_slug, member.sublabel]
        : [member.sublabel, member.label?.includes("@") ? member.label : null];
      for (const key of keys) {
        if (key) map.set(key.toLowerCase(), resolved);
      }
    }
    return map;
  }, [members]);

  return React.useCallback(
    (actor, kind) => {
      if (!actor) return null;
      const known = byKey.get(actor.toLowerCase());
      if (known) return known;
      const isAgent = kind === "agent";
      return {
        name: fallbackName(actor),
        isAgent,
        agentSlug: isAgent ? actor : null,
        avatarUrl: null,
      };
    },
    [byKey],
  );
}

/** Avatar for a resolved actor — an agent's generated mark, or a person's
 * picture with initials behind it. */
export function ActorAvatar({
  actor,
  className,
}: {
  actor: ResolvedActor;
  className?: string;
}): React.ReactElement {
  if (actor.isAgent) {
    return (
      <span
        className={cn(
          "flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-full border bg-muted/40",
          className,
        )}
      >
        <AgentAvatar slug={actor.agentSlug} name={actor.name} />
      </span>
    );
  }
  return (
    <Avatar className={cn("size-5 shrink-0 rounded-full", className)}>
      {actor.avatarUrl ? <AvatarImage src={actor.avatarUrl} alt={actor.name} /> : null}
      <AvatarFallback className="rounded-full text-[9px]">{initials(actor.name)}</AvatarFallback>
    </Avatar>
  );
}

/** Full date and time, for the tooltip — the visible label is deliberately
 * fuzzy ("Today"), and precision belongs where it costs nothing. */
function exactTime(iso: string | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString();
}

/** Short absolute date (`Aug 4, 2026`) — creation is a fact about the past, so
 * it reads better as a date than as "3 days ago". Same-year dates drop the
 * year; today and yesterday say so. */
export function useDateLabel(): (iso: string | undefined) => string | null {
  const t = useT();
  return React.useCallback(
    (iso) => {
      if (!iso) return null;
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return null;
      const now = new Date();
      const days = Math.floor(
        (new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() -
          new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()) /
          86_400_000,
      );
      if (days === 0) return t("Today");
      if (days === 1) return t("Yesterday");
      return date.toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
      });
    },
    [t],
  );
}

/**
 * The byline under a card or at the end of a row: avatar, name, creation date.
 * Renders only what exists — no name for unattributed content, no date for a
 * runtime too old to send one — and nothing at all when neither is known, so an
 * older workspace simply sees the surface it saw before.
 *
 * The visible half is deliberately about *origin*; the tooltip carries the
 * exact times, including when the content last changed, so the card stays one
 * line without hiding the second fact.
 */
export function AuthorLine({
  content,
  resolve,
  dateLabel,
  updatedAt,
  meta,
  className,
}: {
  content: ContentAuthorship;
  resolve: ReturnType<typeof useActorResolver>;
  dateLabel: ReturnType<typeof useDateLabel>;
  /** When the content last changed, for the tooltip. */
  updatedAt?: string;
  /** Surface-specific fact to lead with (an asset's size), so a card spends one
   * line on metadata instead of two. */
  meta?: React.ReactNode;
  className?: string;
}): React.ReactElement | null {
  const t = useT();
  const actor = resolve(content.created_by, content.created_by_kind);
  const date = dateLabel(content.created_at);
  if (!actor && !date && !meta) return null;
  const createdExact = exactTime(content.created_at);
  const updatedExact = exactTime(updatedAt);
  const title = [
    actor
      ? t("Created by {name}", { name: actor.name })
      : t("Created outside the agent computer UI, so no author was recorded"),
    createdExact && t("Created {date}", { date: createdExact }),
    updatedExact && t("Updated {date}", { date: updatedExact }),
  ]
    .filter(Boolean)
    .join("\n");
  const dot = <span aria-hidden>·</span>;
  return (
    <span
      className={cn("flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground", className)}
      title={title}
    >
      {meta && <span className="shrink-0">{meta}</span>}
      {meta && (actor || date) && dot}
      {actor && <ActorAvatar actor={actor} />}
      {actor && <span className="truncate">{actor.name}</span>}
      {actor && date && dot}
      {date && <span className="shrink-0">{date}</span>}
    </span>
  );
}

/**
 * "Updated <date>" for a list row — freshness, next to the byline's origin.
 * Only in list views: a grid card is already a title, a byline and (for assets)
 * a size, and a second date there costs more than it tells. Silent when the
 * content has not changed since it was created, so the row doesn't say the same
 * thing twice, and when the runtime sent no timestamp at all.
 */
export function UpdatedLine({
  updatedAt,
  createdAt,
  dateLabel,
  className,
}: {
  updatedAt: string | undefined;
  createdAt: string | undefined;
  dateLabel: ReturnType<typeof useDateLabel>;
  className?: string;
}): React.ReactElement | null {
  const t = useT();
  const label = dateLabel(updatedAt);
  if (!label) return null;
  // Same day as creation → the byline already said it.
  if (createdAt && dateLabel(createdAt) === label) return null;
  return (
    <span
      className={cn("shrink-0 text-xs text-muted-foreground", className)}
      title={t("Updated {date}", { date: exactTime(updatedAt) ?? label })}
    >
      {t("Updated {date}", { date: label })}
    </span>
  );
}
