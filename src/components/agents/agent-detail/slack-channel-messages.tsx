"use client";

import { ChevronRight } from "lucide-react";
import * as React from "react";

import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { ChannelSettingSwitch } from "./channel-setting-switch";
import { SavedMark, useSavedMark } from "./saved-mark";

/**
 * On a connected Slack bot: whether a mention in a channel brings that
 * channel's recent messages with it, and the agent may read further back.
 * On unless the owner says no.
 *
 * Slack sends the bot every message of a channel it is in; the agent used to
 * be given only the ones that mention it. On, it is also given the last 30
 * messages before a mention (a day back at most) and can read older ones, so
 * "the receipt I posted above" works. That is other people's messages reaching
 * the agent, so the card says so and offers the switch
 * (docs/integrations/channels.md#slack-channel-messages).
 *
 * A click saves, like the LINE switches: "Saved" appears beside the title once
 * the agent computer accepted it, and `onSaved` hands the value to the caller
 * for the cached listing.
 */
export function SlackChannelMessagesSetting({
  agentId,
  value,
  onSaved,
  onError,
}: {
  agentId: string;
  value: boolean;
  /** The agent computer accepted `next`. */
  onSaved: (next: boolean) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const titleId = React.useId();
  const [on, setOn] = React.useState(value);
  const [busy, setBusy] = React.useState(false);
  const { saved, show: showSaved, clear: clearSaved } = useSavedMark();

  // The listing is re-read while the dialog is open; follow it unless a save is out.
  React.useEffect(() => {
    if (!busy) setOn(value);
  }, [busy, value]);

  const save = React.useCallback(
    async (next: boolean) => {
      if (busy) return;
      setBusy(true);
      clearSaved();
      setOn(next);
      try {
        const res = await apiFetch(`/api/agents/${encodeURIComponent(agentId)}/channels`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ platform: "slack", channelMessages: next }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `channel messages update failed ${res.status}`);
        }
        onSaved(next);
        showSaved();
      } catch (err) {
        setOn(!next);
        onError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [agentId, apiFetch, busy, clearSaved, onError, onSaved, showSaved],
  );

  return (
    <div className="space-y-1.5">
      <div className="flex items-start justify-between gap-3">
        <p className="flex flex-wrap items-center gap-x-2 text-xs font-semibold">
          <span id={titleId}>{t("Read recent channel messages")}</span>
          <SavedMark shown={saved} />
        </p>
        <ChannelSettingSwitch checked={on} labelledBy={titleId} disabled={busy} onToggle={() => void save(!on)} />
      </div>
      <p className="text-[11px] leading-4 text-muted-foreground">
        {t(
          "When someone mentions the agent in a channel, it also gets that channel's last 30 messages from the past day, and can read further back.",
        )}
      </p>
      <details className="group pt-0.5 text-[11px] leading-4 text-muted-foreground">
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <ChevronRight aria-hidden className="size-3 transition-transform group-open:rotate-90" />
          {t("What it reads")}
        </summary>
        <div className="mt-2 space-y-1.5">
          <p>
            {t(
              "Only channels the bot has been added to, and only when someone mentions it there. Direct messages are not affected.",
            )}
          </p>
          <p>
            {t(
              "Pictures and files in those messages too: the five newest pictures come with the mention, the rest only when the agent opens them.",
            )}
          </p>
          <p>
            {t(
              "What it read is kept in that conversation's history on this agent computer, like the rest of the conversation.",
            )}
          </p>
          <p>{t("Off, it sees only the messages that mention it and the threads it is in.")}</p>
        </div>
      </details>
    </div>
  );
}
