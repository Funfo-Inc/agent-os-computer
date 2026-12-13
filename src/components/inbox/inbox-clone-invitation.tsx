"use client";

import { ArrowRight, Check, CopyPlus, GitBranch, Loader2, Lock } from "lucide-react";
import * as React from "react";

import { AgentProfileFrame } from "@/components/agents/agent-profile-frame";
import { useAgentDetail } from "@/components/agents/use-agent-detail";
import { skillIdFromRef } from "@/components/agents/utils";
import { InboxNotificationRow } from "@/components/audit/inbox-notifications";
import { AgentDescription } from "@/components/chat/agent-description";
import { AgentAvatarWithOwner, useAgentOwner } from "@/components/chat/agent-owner-mark";
import { AgentProfileSkills } from "@/components/chat/agent-profile-skills";
import { AgentProfileTools } from "@/components/chat/agent-profile-tools";
import { formatCapabilityName } from "@/components/chat/chat-start-helpers";
import { useChatConversations } from "@/components/chat/context";
import { useCloneToMyTeam } from "@/components/chat/use-clone-to-my-team";
import { AgentIcon, ModelIcon } from "@/components/icons/emblems";
import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import type { AgentShareNotificationPayload } from "@/components/shell/types";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { displayAgentHandle } from "@/lib/agents/handle-display";
import { RETIRED_SKILL_IDS } from "@/lib/api/workspace-skills-index";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { cn } from "@/lib/utils";

import type { InboxItem } from "./inbox-items";

/** A plain left click, which the shell handles; anything else is the browser's. */
function shellLink(href: string) {
  return (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    updateShellUrl(href);
  };
}

/**
 * An invitation to clone, opened in the Inbox: the agent a teammate introduced
 * (who it is, what it says it does, the tools and skills a copy starts with,
 * its profile) and the button that adds the copy. It is the agent's chat page
 * without the chat: the person cannot talk to a private agent, only take a
 * copy of it.
 *
 * The notification row only names the agent, so everything else is read from
 * the roster and the agent's own row. A blueprint the owner shares is readable
 * by every member (`canReadAgentConfig`); sign-ins and files are never part of
 * it. With no roster entry there is nothing to show but the notification.
 */
export function InboxCloneInvitation({
  item,
  agentSlug,
  payload,
  href,
}: {
  item: InboxItem;
  agentSlug: string;
  payload: AgentShareNotificationPayload;
  /** The agent's chat page in Agent HQ. */
  href: string;
}) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const { runtimeAgents, runtimeAgentsLoading } = useChatConversations();
  const row = React.useMemo(
    () => runtimeAgents.find((agent) => agent.slug === agentSlug) ?? null,
    [agentSlug, runtimeAgents],
  );
  const { agent: detail } = useAgentDetail(row ? agentSlug : null);
  const owner = useAgentOwner(agentSlug);
  const cloneSource = React.useMemo(
    () => (row ? { id: row.id, slug: row.slug } : null),
    [row],
  );
  const { myCopySlug, cloning, clone } = useCloneToMyTeam(cloneSource);

  const toolItems = React.useMemo(
    () => (detail?.tool_names ?? row?.tool_names ?? []).map((id) => ({ id, name: formatCapabilityName(id) })),
    [detail?.tool_names, row?.tool_names],
  );
  const skillItems = React.useMemo(
    () =>
      (detail?.skill_names ?? row?.skill_names ?? [])
        // A retired default skill stays on the agent's row after the skill is gone.
        .filter((id) => !RETIRED_SKILL_IDS.has(skillIdFromRef(id)))
        .map((id) => ({ id, name: formatCapabilityName(skillIdFromRef(id)) })),
    [detail?.skill_names, row?.skill_names],
  );

  // The agent is gone from the roster, or the roster could not be read: the
  // notification alone, as before.
  if (!row && !runtimeAgentsLoading) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-2xl px-4 py-8">
          <ul className="overflow-hidden rounded-lg border bg-card">
            <InboxNotificationRow item={item} />
          </ul>
        </div>
      </div>
    );
  }

  const agentName = row?.name?.trim() || payload.agentName || agentSlug;
  const actor = payload.actorName?.trim() || payload.actorEmail?.trim() || null;
  const description = (detail?.description ?? row?.description ?? "").trim() || null;
  const model = detail?.model ?? row?.model ?? null;
  const profileHtml = (detail?.profile_html ?? row?.profile_html ?? "").trim() || null;
  const isPrivate = (row?.run_visibility ?? "public") === "private";
  const isOwner = row?.is_owner === true;
  // What the clone API allows: any public agent, and a private one whose owner
  // lets members copy it.
  const canClone = Boolean(row) && !isOwner && (row?.cloneable === true || !isPrivate);
  const canChat = row?.can_run === true;
  const myCopyHref = myCopySlug
    ? `${buildModuleUrl(workspaceSlug ?? "", "chat", "Direct messages")}?agent=${encodeURIComponent(myCopySlug)}`
    : null;
  const hasDetails = toolItems.length > 0 || skillItems.length > 0 || Boolean(profileHtml);

  return (
    <div className="chat-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <section className="mx-auto flex w-full max-w-2xl flex-col items-center px-6 pt-10 pb-8 text-center sm:pt-14">
        <p className="inline-flex items-center gap-1.5 rounded-full border bg-background px-2.5 py-1 text-xs font-medium text-muted-foreground">
          <GitBranch aria-hidden="true" className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          {t("Invitation to clone")}
        </p>

        <AgentAvatarWithOwner slug={agentSlug} name={agentName} owner={owner} px={64} className="mt-6" />
        <div className="mt-5 flex max-w-full flex-wrap items-center justify-center gap-2">
          <h1 className="min-w-0 text-balance break-words text-2xl font-semibold tracking-tight [overflow-wrap:anywhere]">
            {agentName}
          </h1>
          {/* With one person, private from whom? A local edition leaves the mark out. */}
          {isPrivate && !isLocalEdition() ? (
            <span
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground"
              title={t("Private — only its owner can chat with this agent.")}
            >
              <Lock aria-hidden="true" className="size-3" />
              {t("Private")}
            </span>
          ) : null}
        </div>
        <p className="mt-2 max-w-xl text-balance text-sm leading-6 text-foreground/80">
          {actor
            ? t("{name} introduced this agent — clone it to add it to your team", { name: actor })
            : t("Introduced for cloning — the copy joins your team")}
        </p>

        {row ? (
          description ? <AgentDescription key={description} description={description} t={t} /> : null
        ) : (
          <div className="mt-4 w-full max-w-md space-y-2" aria-hidden="true">
            <Skeleton className="mx-auto h-4 w-full" />
            <Skeleton className="mx-auto h-4 w-2/3" />
          </div>
        )}

        <div className="mt-7 flex flex-wrap items-center justify-center gap-2">
          {myCopyHref ? (
            <>
              <span className="inline-flex h-9 items-center gap-1.5 rounded-md bg-emerald-500/10 px-3 text-sm font-medium text-emerald-700 dark:text-emerald-300">
                <Check aria-hidden="true" className="size-4" />
                {t("Cloned")}
              </span>
              <a href={myCopyHref} onClick={shellLink(myCopyHref)} className={cn(buttonVariants({ variant: "outline" }), "gap-1.5")}>
                {t("Open chat")}
                <ArrowRight aria-hidden="true" className="size-4" />
              </a>
            </>
          ) : canClone ? (
            <Button className="gap-1.5" disabled={cloning} onClick={() => void clone()}>
              {cloning ? <Loader2 className="size-4 animate-spin" /> : <CopyPlus className="size-4" />}
              {t("Clone to my team")}
            </Button>
          ) : null}
          {/* A private agent has no chat to open; its page in Agent HQ is the
              same invitation again, so the link is only for one you can talk to. */}
          {canChat && !myCopyHref ? (
            <a href={href} onClick={shellLink(href)} className={cn(buttonVariants({ variant: "outline" }), "gap-1.5")}>
              {t("Chat with {name}", { name: agentName })}
              <ArrowRight aria-hidden="true" className="size-4" />
            </a>
          ) : null}
        </div>
        {myCopyHref ? (
          <p className="mt-3 text-xs leading-5 text-muted-foreground">{t("You already added a copy of this agent.")}</p>
        ) : canClone ? (
          <p className="mt-3 text-xs leading-5 text-muted-foreground">
            {t("The copy joins your team — you'll connect your own accounts.")}
          </p>
        ) : null}
      </section>

      {row && (hasDetails || model) ? (
        <section aria-label={t("Agent details")} className="border-t px-6 py-6">
          <div className="mx-auto max-w-2xl space-y-6">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
              <span className="inline-flex min-w-0 items-center gap-1 font-mono [overflow-wrap:anywhere]">
                <AgentIcon className="size-3 shrink-0" />@{displayAgentHandle(agentSlug)}
              </span>
              {model ? (
                <span className="inline-flex min-w-0 items-center gap-1 [overflow-wrap:anywhere]">
                  <ModelIcon className="size-3 shrink-0" />
                  {model}
                </span>
              ) : null}
            </div>
            <AgentProfileTools key={agentSlug} items={toolItems} />
            <AgentProfileSkills items={skillItems} canReadDetails />
            {profileHtml ? (
              <AgentProfileFrame
                html={profileHtml}
                title={t("{name} profile", { name: agentName })}
                slug={agentSlug}
                name={agentName}
                fit="natural"
              />
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
