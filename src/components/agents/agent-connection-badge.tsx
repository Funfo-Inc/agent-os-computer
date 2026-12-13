"use client";

import { useKnownAgent, useProfileConnections } from "@/components/agents/use-agent-profile-connections";
import { ConnectionMark } from "@/components/chat/connection-chips";
import { profileBadge } from "@/lib/connections/agent-profile-connections";
import { cn } from "@/lib/utils";

/**
 * The badge on an agent's picture in a conversation: the logo of the account
 * it works with (Google, Lark, …) on the picture's corner, with an orange dot
 * when that account is not connected or needs attention. The agent's profile
 * card, which opens over the same picture, lists every account and who each
 * is connected as (agent-profile-card.tsx). It is drawn like the logo on a
 * pre-built agent's picture on the Talent page (`ServiceLogoBadge`).
 *
 * A picture is drawn with every message, so an answer here counts as current
 * for five minutes instead of the app's 30 seconds: returning to the window
 * must not re-read every agent in the conversation. The connect card in the
 * conversation and the profile card share the cache, so connecting an account
 * or opening the card still updates the badge at once.
 */
const BADGE_READ = { staleTime: 5 * 60_000 };

export default function AgentConnectionBadge({ agentSlug }: { agentSlug: string }) {
  const agent = useKnownAgent(agentSlug);
  const { rows, serversPending } = useProfileConnections(agent, agentSlug, BADGE_READ);
  const badge = serversPending ? null : profileBadge(rows);
  const row = badge ? rows.find((candidate) => candidate.key === badge.key) : null;
  if (!badge || !row) return null;
  return (
    <span
      aria-hidden="true"
      data-agent-connection-badge={badge.tone}
      data-connection={row.key}
      className={cn(
        "pointer-events-none absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-[5px] shadow-sm ring-2 ring-background",
        // A white plate keeps brand colours legible on both themes.
        row.mark.kind === "logo" ? "bg-white" : "bg-background",
      )}
    >
      <ConnectionMark
        mark={row.mark}
        name={row.name}
        className={cn(
          "size-[11px] rounded-none",
          row.mark.kind === "logo" && "bg-transparent!",
          badge.tone === "unknown" && "opacity-50 grayscale",
        )}
      />
      {badge.tone === "needs" ? (
        // On the plate's corner, clear of the logo: at this size a dot over
        // the mark hides the part that makes a Google "G" recognizable.
        <span className="absolute -right-1 -top-1 size-2 rounded-full bg-orange-500 ring-[1.5px] ring-background" />
      ) : null}
    </span>
  );
}
