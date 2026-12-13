"use client";

import { ExternalLink, Loader2, MessageSquareOff, MessagesSquare, RefreshCw } from "lucide-react";
import * as React from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";

/**
 * Can an agent's Lark bot read the groups it's in?
 *
 * A bot made by scanning the QR can't ask for "Read all messages in group
 * chats", so in a group it only receives @-mentions until a Lark admin grants
 * that in the developer console. Reports and photos posted without an @ then
 * never reach the agent, with no sign of why (2026-10-11). The agent computer
 * answers with the bot's own credentials (`…/channels/lark/group-access`).
 *
 * Two views over one fetch: a small icon beside the bot's name (hover says
 * whether it can read group history; when it can't, it links to the console
 * page that pre-selects the permission), and on the Settings card a warning
 * box naming the groups, with the steps.
 */

/** What the agent computer reports for the agent's Lark bot. */
export type LarkGroupAccess = {
  groups: Array<{ chatId: string; name: string }>;
  groupsTruncated: boolean;
  /** null = nothing to check (no groups) or the check failed. */
  canReadGroupMessages: boolean | null;
  consoleUrl: string | null;
  grantUrl: string | null;
};

export function useLarkGroupAccess(agentId: string) {
  const apiFetch = useWorkspaceApi();
  const url = `/api/agents/${encodeURIComponent(agentId)}/channels/lark/group-access`;
  const [access, setAccess] = React.useState<LarkGroupAccess | null>(null);
  const [checking, setChecking] = React.useState(false);

  const load = React.useCallback(
    async (refresh: boolean, signal?: AbortSignal) => {
      try {
        const res = await apiFetch(refresh ? `${url}?refresh=1` : url, { cache: "no-store", signal });
        if (!res.ok) return;
        const body = (await res.json()) as { access?: LarkGroupAccess | null };
        setAccess(body.access ?? null);
      } catch {
        // Best-effort: the card works without it.
      }
    },
    [apiFetch, url],
  );

  React.useEffect(() => {
    const controller = new AbortController();
    void load(false, controller.signal);
    return () => controller.abort();
  }, [load]);

  const recheck = React.useCallback(() => {
    setChecking(true);
    void load(true).finally(() => setChecking(false));
  }, [load]);

  // Only a definite answer about at least one group is worth showing.
  const shown = access && access.groups.length > 0 && access.canReadGroupMessages !== null ? access : null;
  return { access: shown, checking, recheck };
}

function groupNames(access: LarkGroupAccess): string {
  return access.groups.map((group) => group.name || group.chatId).join(", ") + (access.groupsTruncated ? ", …" : "");
}

const ICON_TRIGGER = "inline-flex shrink-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The icon beside the bot's name; nothing when there's no answer. No group
 * names: the permission is per app, so one answer covers every group.
 */
export function LarkGroupAccessIcon({ access }: { access: LarkGroupAccess | null }) {
  const t = useT();
  if (!access) return null;

  if (access.canReadGroupMessages) {
    const label = t("Can read group message history");
    return (
      <Tooltip>
        <TooltipTrigger render={<span tabIndex={0} aria-label={label} className={`${ICON_TRIGGER} cursor-default`} />}>
          <MessagesSquare className="size-3.5 text-emerald-600 dark:text-emerald-400" />
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    );
  }

  const permissionUrl = access.grantUrl ?? access.consoleUrl;
  const label = t(
    "Can't read group message history. Only @-mentions reach the agent. Click to open the permission page.",
  );
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          permissionUrl ? (
            <a href={permissionUrl} target="_blank" rel="noreferrer" aria-label={label} className={ICON_TRIGGER} />
          ) : (
            <span tabIndex={0} aria-label={label} className={`${ICON_TRIGGER} cursor-default`} />
          )
        }
      >
        <MessageSquareOff className="size-3.5 text-amber-600 dark:text-amber-400" />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Just the icon, for cards without the warning box (the agent hub). */
export function LarkGroupAccessBadge({ agentId }: { agentId: string }) {
  const { access } = useLarkGroupAccess(agentId);
  return <LarkGroupAccessIcon access={access} />;
}

/** The Settings card's steps to fix it; nothing unless the bot can't read its groups. */
export function LarkGroupAccessWarning({
  access,
  checking,
  onRecheck,
}: {
  access: LarkGroupAccess | null;
  checking: boolean;
  onRecheck: () => void;
}) {
  const t = useT();
  if (!access || access.canReadGroupMessages !== false) return null;
  const permissionUrl = access.grantUrl ?? access.consoleUrl;
  return (
    <div role="alert" className="mt-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1.5">
      <p className="text-xs font-medium">{t("Can't read group messages")}</p>
      <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
        {t(
          "In {groups}, this bot only sees messages that @-mention it. Reports, photos and files posted there without an @-mention never reach the agent.",
          { groups: groupNames(access) },
        )}
      </p>
      <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
        {t(
          "A Lark admin can allow it: open the permission page, confirm “Read all messages in group chats” (im:message.group_msg), then create a version, publish it and approve it.",
        )}
      </p>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        {permissionUrl ? (
          <a
            href={permissionUrl}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: "outline", size: "xs" })}
          >
            <ExternalLink />
            {t("Open permission page")}
          </a>
        ) : null}
        <Button variant="ghost" size="xs" disabled={checking} onClick={onRecheck}>
          {checking ? <Loader2 className="animate-spin" /> : <RefreshCw />}
          {t("Check again")}
        </Button>
      </div>
    </div>
  );
}
