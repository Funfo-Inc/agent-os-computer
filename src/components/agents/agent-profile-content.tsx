"use client";

import * as React from "react";
import toast from "react-hot-toast";

import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { useAgentConnectAsk } from "@/components/agents/agent-connect-ask";
import {
  useKnownAgent,
  useProfileConnections,
  type ProfileConnectionRow,
} from "@/components/agents/use-agent-profile-connections";
import { ConnectionMark } from "@/components/chat/connection-chips";
import { Button } from "@/components/ui/button";
import {
  PROFILE_CONNECTION_LABEL,
  profileConnectOffered,
  profileConnectionDot,
  profileDescription,
} from "@/lib/connections/agent-profile-connections";
import { buildConnectionRequestPrompt } from "@/lib/connections/connection-request-prompt";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * What an agent's profile card shows (`agent-profile-card.tsx` opens it):
 * the agent's picture, name and description, then each account it works with
 * and who it is connected as (`use-agent-profile-connections.ts`).
 *
 * An account that is not connected has a Connect button where the
 * conversation can act on it (`agent-connect-ask.tsx`). The button connects
 * nothing here: it posts the request into the conversation, and the agent
 * answers with its connect card, the same way as when someone types it.
 */

function ConnectionRow({
  row,
  onConnect,
  busy,
}: {
  row: ProfileConnectionRow;
  /** Present when this row offers Connect. */
  onConnect: (() => void) | null;
  busy: boolean;
}) {
  const t = useT();
  const dot = profileConnectionDot(row.state);
  return (
    <li className="flex items-start gap-2.5 py-1.5" data-connection-state={row.state}>
      <ConnectionMark mark={row.mark} name={row.name} className="mt-0.5 size-5" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-xs font-medium text-foreground">{row.name}</div>
        <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
          {dot ? (
            <span
              className={cn("size-1.5 shrink-0 rounded-full", dot === "connected" ? "bg-emerald-500" : "bg-orange-500")}
              aria-hidden="true"
            />
          ) : null}
          <span className="truncate">{row.account ?? t(PROFILE_CONNECTION_LABEL[row.state])}</span>
        </div>
      </div>
      {onConnect ? (
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="mt-0.5 shrink-0"
          disabled={busy}
          onClick={onConnect}
          aria-label={t("Connect {brand}", { brand: row.name })}
          data-profile-connect={row.key}
        >
          {t("Connect")}
        </Button>
      ) : null}
    </li>
  );
}

export default function AgentProfileContent({
  agentSlug,
  name,
  description,
  onAsked,
}: {
  agentSlug: string;
  name: string;
  description: string | null;
  /** The request went into the conversation: the card has nothing more to show. */
  onAsked?: () => void;
}) {
  const t = useT();
  const agent = useKnownAgent(agentSlug);
  const { rows } = useProfileConnections(agent, agentSlug);
  const ask = useAgentConnectAsk(agentSlug);
  // One request at a time: a second press would post a second message.
  const [asking, setAsking] = React.useState(false);
  const about = profileDescription(agent?.description, description);
  const shownName = agent?.name?.trim() || name;

  const connect = (row: ProfileConnectionRow) => {
    const lane = row.lane;
    if (!ask || !lane || asking) return;
    setAsking(true);
    ask(buildConnectionRequestPrompt(t, lane))
      .then(() => onAsked?.())
      .catch(() => toast.error(t("Message could not be sent")))
      .finally(() => setAsking(false));
  };

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2.5">
        <span className="flex size-10 shrink-0 items-center justify-center">
          <AgentAvatar slug={agentSlug} name={shownName} templateId={agent?.template_id} px={40} tight />
        </span>
        <div className="min-w-0 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{shownName}</div>
      </div>
      {about ? (
        <p className="line-clamp-5 whitespace-pre-line text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
          {about}
        </p>
      ) : null}
      {rows.length > 0 ? (
        <div className="border-t border-border/60 pt-2">
          <div className="pb-0.5 text-[11px] font-medium text-muted-foreground">{t("Connections")}</div>
          <ul>
            {rows.map((row) => (
              <ConnectionRow
                key={row.key}
                row={row}
                busy={asking}
                onConnect={
                  profileConnectOffered({
                    state: row.state,
                    asksWithCard: row.lane !== null,
                    canManage: row.canManage,
                    canAsk: ask !== null,
                  })
                    ? () => connect(row)
                    : null
                }
              />
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
