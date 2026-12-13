"use client";

import { ChevronRight } from "lucide-react";
import * as React from "react";

import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { ChannelSettingSwitch } from "./channel-setting-switch";
import { SavedMark, useSavedMark } from "./saved-mark";

/**
 * On a connected LINE account: whether the agent answers in the LINE groups the
 * account is in. Off unless the owner says yes.
 *
 * On, anyone in such a group can @-mention the agent and get an answer, whoever
 * the account lets chat 1-on-1, with the limited tools of a stranger's turn
 * (docs/channels/line-official-account.md). The agent computer keeps what the
 * group says between mentions, so the details say so, along with the LINE
 * console setting it also needs and what a busy group costs.
 *
 * A click saves, like the commands switch: "Saved" appears beside the title
 * once the agent computer accepted it, and `onSaved` hands the value to the
 * caller for the cached listing. The save resends the account's current "who
 * can chat" answer, which the route needs and doesn't change.
 */
export function LineGroupRepliesSetting({
  agentId,
  dmPolicy,
  value,
  onChange,
  onSaved,
  onError,
}: {
  agentId: string;
  dmPolicy: "paired" | "open";
  value: boolean;
  onChange: (next: boolean) => void;
  /** The agent computer accepted `next`. */
  onSaved: (next: boolean) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const titleId = React.useId();
  const [busy, setBusy] = React.useState(false);
  const { saved, show: showSaved, clear: clearSaved } = useSavedMark();

  const save = React.useCallback(
    async (next: boolean) => {
      if (next === value || busy) return;
      setBusy(true);
      clearSaved();
      onChange(next);
      try {
        const res = await apiFetch(`/api/agents/${encodeURIComponent(agentId)}/channels`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ platform: "line", dmPolicy, groups: next }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `group replies update failed ${res.status}`);
        }
        onSaved(next);
        showSaved();
      } catch (err) {
        onChange(!next);
        onError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [agentId, apiFetch, busy, clearSaved, dmPolicy, onChange, onError, onSaved, showSaved, value],
  );

  return (
    <div className="space-y-1.5">
      <div className="flex items-start justify-between gap-3">
        <p className="flex flex-wrap items-center gap-x-2 text-xs font-semibold">
          <span id={titleId}>{t("Answer in groups")}</span>
          <SavedMark shown={saved} />
        </p>
        <ChannelSettingSwitch
          checked={value}
          labelledBy={titleId}
          disabled={busy}
          onToggle={() => void save(!value)}
        />
      </div>
      <p className="text-[11px] leading-4 text-muted-foreground">
        {t("Anyone in a LINE group this account is in can @-mention the agent and get an answer.")}
      </p>
      <details className="group pt-0.5 text-[11px] leading-4 text-muted-foreground">
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <ChevronRight aria-hidden className="size-3 transition-transform group-open:rotate-90" />
          {t("Group reply details")}
        </summary>
        <div className="mt-2 space-y-1.5">
          <p>
            {t(
              "Also turn on Allow bot to join group chats in the channel's Messaging API settings in the LINE Developers Console.",
            )}
          </p>
          <p>
            {t(
              "To follow the conversation, the agent computer keeps what a group says until the agent next answers there: text only, for a day at most.",
            )}
          </p>
          <p>
            {t(
              "In a group the agent has the same limited tools as with people outside the team. It runs commands only when Let it run commands is on.",
            )}
          </p>
          <p>
            {t("Every message in such a group wakes the agent computer, even when nobody mentions the agent.")}
          </p>
        </div>
      </details>
    </div>
  );
}
