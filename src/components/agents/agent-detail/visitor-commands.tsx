"use client";

import { ChevronRight, TriangleAlert } from "lucide-react";
import * as React from "react";

import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { ChannelSettingSwitch } from "./channel-setting-switch";
import { SavedMark, useSavedMark } from "./saved-mark";

/**
 * On a LINE or iMessage line that anyone can write to: whether the agent may
 * run commands for those people. Off unless the owner says yes.
 *
 * Without it a visitor's turn has the agent's skills and listed tools only
 * (docs/channels/visitor-turns.md). With it the agent also gets a command
 * tool, in a sandbox holding the visitor's own folder and the agent's Lark bot
 * sign-in and nothing else of the agent. That is what a public support agent
 * needs to look an answer up with `lark-cli`, and it makes whatever the bot can
 * reach in Lark askable by anyone.
 *
 * It sits inside the "anyone" answer's card (`ChoiceCards`' `extra`), so it is
 * only there while the line is open to anyone, and reads as depending on that
 * answer. The agent computer switches it off when the line goes back to linked
 * members only.
 *
 * A switch, because it is on or off. The line under it says what it is for in
 * both states. The bot's Lark access warning stays visible while on; the
 * command environment and off-state behavior live in an expandable detail.
 *
 * A click saves. There is no Save button, so "Saved" appears beside the title
 * once the agent computer accepted it, and `onSaved` hands the value to the
 * caller for the cached listing.
 */
export function VisitorCommandsSetting({
  agentId,
  platform,
  value,
  onChange,
  onSaved,
  onError,
}: {
  agentId: string;
  platform: "line" | "imessage";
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
          body: JSON.stringify({ platform, dmPolicy: "open", visitorCommands: next }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `commands setting update failed ${res.status}`);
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
    [agentId, apiFetch, busy, clearSaved, onChange, onError, onSaved, platform, showSaved, value],
  );

  return (
    <div className="space-y-1.5">
      <div className="flex items-start justify-between gap-3">
        <p className="flex flex-wrap items-center gap-x-2 text-xs font-medium">
          <span id={titleId}>{t("Let it run commands")}</span>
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
        {t("For example, look up answers in Lark documents.")}
      </p>
      {value ? (
        <p className="flex items-start gap-1.5 pt-0.5 text-[11px] leading-4 text-amber-700 dark:text-amber-400">
          <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0" />
          <span>
            {t(
              "Anyone can ask for whatever the bot can see in Lark. Limit the bot's permissions in Lark.",
            )}
          </span>
        </p>
      ) : null}
      <details className="group pt-0.5 text-[11px] leading-4 text-muted-foreground">
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <ChevronRight aria-hidden className="size-3 transition-transform group-open:rotate-90" />
          {t("Command access details")}
        </summary>
        <div className="mt-2 space-y-1.5">
          <p>
            {t("Each person gets a separate sandbox with the bot's Lark sign-in, and none of this agent's other files or sign-ins.")}
          </p>
          <p>{t("When off, the agent answers using its skills and listed tools only.")}</p>
        </div>
      </details>
    </div>
  );
}
