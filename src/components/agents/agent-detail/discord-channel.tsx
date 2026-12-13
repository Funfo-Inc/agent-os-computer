"use client";

import { Bot, ExternalLink, Loader2, UserPlus } from "lucide-react";
import * as React from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n";
import type { ChannelConnection } from "./use-agent-channels";

export type DiscordCredentials = { botToken: string };

/**
 * Inline connect form for Discord — BYO bot, like Teams. Discord has no
 * app-mint API, so the operator creates an application in the Developer
 * Portal and pastes its bot token; the agent computer reads everything else
 * from the token. The two portal switches the checklist calls out are the
 * ones the connect refuses without (Message Content Intent on, Public Bot
 * off), so naming them up front saves a failed attempt.
 */
export function DiscordConnectForm({
  busy,
  onSubmit,
  onCancel,
}: {
  busy: boolean;
  onSubmit: (credentials: DiscordCredentials) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [botToken, setBotToken] = React.useState("");

  return (
    <div className="space-y-3 rounded-md border bg-muted/30 p-3">
      <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-4 text-muted-foreground">
        <li>
          {t("Create an application in the Discord Developer Portal (discord.com/developers/applications).")}
        </li>
        <li>
          {t(
            "In its Bot tab: turn ON \"Message Content Intent\", turn OFF \"Public Bot\", then reset and copy the bot token.",
          )}
        </li>
        <li>{t("Paste the token below. After connecting, add the bot to your server from this card.")}</li>
      </ol>
      <Input
        type="password"
        autoComplete="off"
        placeholder={t("Bot token")}
        value={botToken}
        onChange={(event) => setBotToken(event.target.value)}
      />
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={botToken.trim().length === 0 || busy}
          onClick={() => onSubmit({ botToken: botToken.trim() })}
        >
          {busy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
          {t("Connect Discord")}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          {t("Cancel")}
        </Button>
      </div>
    </div>
  );
}

/**
 * Connected-state panel: which bot this agent is, and the one step left —
 * adding it to a server (Discord's own consent screen, with exactly the
 * permissions the agent uses).
 */
export function DiscordConnectedPanel({ conn }: { conn: ChannelConnection }) {
  const t = useT();
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 rounded-md bg-muted/50 px-2 py-1.5">
        {conn.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={conn.avatarUrl} alt="" className="mt-0.5 size-6 shrink-0 rounded-full" />
        ) : (
          <div className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted">
            <Bot className="size-3.5 text-muted-foreground" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-medium">
            {conn.displayName
              ? t("Connected as {name}", { name: conn.displayName })
              : t("Connected Discord bot")}
          </p>
          {conn.externalAppId ? (
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              <span className="font-mono">{conn.externalAppId}</span>
            </p>
          ) : null}
          {conn.connectedBy ? (
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
              {t("Connected by {name}", { name: conn.connectedBy })}
            </p>
          ) : null}
        </div>
      </div>

      {conn.inviteUrl ? (
        <div className="space-y-1">
          <a
            href={conn.inviteUrl}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ size: "sm", variant: "outline" })}
          >
            <UserPlus className="mr-1 size-3.5" />
            {t("Add to a Discord server")}
            <ExternalLink className="ml-1 size-3" />
          </a>
          <p className="text-[11px] leading-4 text-muted-foreground">
            {t(
              "In a server, the agent answers when someone @mentions it and replies in a thread. Anyone who shares a server with the bot can also message it directly.",
            )}
          </p>
        </div>
      ) : null}
    </div>
  );
}
