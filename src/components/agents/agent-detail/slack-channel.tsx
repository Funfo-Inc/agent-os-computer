"use client";

import { Bot, ExternalLink, Loader2 } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n";
import { buildAgentSlackManifest } from "../../../../apps/mastra-runtime/src/slack-manifest";
import type { ChannelConnection, SlackConfigStatus, SlackTokenScope } from "./use-agent-channels";

export type { SlackConfigStatus } from "./use-agent-channels";

export const SLACK_APPS_URL = "https://api.slack.com/apps";

/**
 * Slack setup for ONE agent — the App Configuration token that lets Agent OS
 * create and maintain this agent's Slack app.
 *
 * Why the paste exists at all: Slack only lets an app be created with an App
 * Configuration token, and the app is born inside the Slack workspace whose
 * token created it. So the token has to come from the customer's own Slack —
 * that is what makes each agent's bot live in their workspace instead of
 * somewhere they'd have to be invited from.
 *
 * Asked per agent, not once per workspace: the token can also rewrite and
 * delete apps, so sharing one across a workspace would let any agent's setup
 * reach every other agent's Slack app. Owners and admins can instead save the
 * paste as the agent computer default (Settings → Keychain,
 * `allowWorkspaceSave`) for operators who can't mint a token per agent — one
 * slot or the other, since Slack refresh tokens are single-use. A token on the
 * agent always takes precedence over the default.
 */
export function SlackSetupForm({
  busy,
  allowWorkspaceSave = false,
  onSubmit,
  onCancel,
}: {
  busy: boolean;
  /** Offer saving the token as the agent computer default (owners/admins only). */
  allowWorkspaceSave?: boolean;
  onSubmit: (refreshToken: string, scope: SlackTokenScope) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [refreshToken, setRefreshToken] = React.useState("");
  const [scope, setScope] = React.useState<SlackTokenScope>("agent");
  const canSubmit = refreshToken.trim().length > 0;
  const savingToKeychain = allowWorkspaceSave && scope === "workspace";

  return (
    <div className="space-y-3 rounded-md border bg-muted/30 p-3">
      <p className="text-[11px] font-medium">
        {savingToKeychain
          ? t("First, give Agent OS a Slack token.")
          : t("First, give this agent its own Slack token.")}
      </p>
      <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-4 text-muted-foreground">
        <li>
          {t("Open")}{" "}
          <a
            href={SLACK_APPS_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
          >
            api.slack.com/apps
            <ExternalLink className="size-3" />
          </a>{" "}
          {t("and sign in to the Slack workspace your agents should live in.")}
        </li>
        <li>
          {t(
            'Scroll to "Your App Configuration Tokens", choose that Slack workspace, and click Generate.',
          )}
        </li>
        <li>
          {t(
            "Paste the Refresh Token below (it starts with xoxe-1-). Agent OS uses it to create this agent's Slack app in your Slack workspace, and keeps it refreshed from then on.",
          )}
        </li>
      </ol>
      <Input
        type="password"
        autoComplete="off"
        placeholder={t("Refresh Token (xoxe-1-…)")}
        value={refreshToken}
        onChange={(event) => setRefreshToken(event.target.value)}
      />
      <p className="text-[11px] leading-4 text-muted-foreground">
        {t(
          "Slack refresh tokens can only be used once. If this is rejected, generate a fresh pair in Slack and paste the new Refresh Token.",
        )}
      </p>
      {allowWorkspaceSave ? (
        <div className="space-y-1">
          <p className="text-[11px] font-medium">{t("Save this token for")}</p>
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={scope === "agent" ? "default" : "outline"}
              aria-pressed={scope === "agent"}
              onClick={() => setScope("agent")}
            >
              {t("This agent only")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={scope === "workspace" ? "default" : "outline"}
              aria-pressed={scope === "workspace"}
              onClick={() => setScope("workspace")}
            >
              {t("Every agent (Keychain)")}
            </Button>
          </div>
          <p className="text-[11px] leading-4 text-muted-foreground">
            {savingToKeychain
              ? t(
                  "Saved in Settings → Keychain as this agent computer's Slack token. Agents without their own token use it, so you won't paste one again — but any of their Slack setups can change the others' Slack apps.",
                )
              : t(
                  "Each agent gets its own token, so setting up one agent never touches another agent's Slack app. Generate a separate one for each agent you connect.",
                )}
          </p>
        </div>
      ) : (
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t(
            "Each agent gets its own token, so setting up one agent never touches another agent's Slack app. Generate a separate one for each agent you connect.",
          )}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={!canSubmit || busy}
          onClick={() => onSubmit(refreshToken.trim(), allowWorkspaceSave ? scope : "agent")}
        >
          {busy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
          {t("Save and connect")}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          {t("Cancel")}
        </Button>
      </div>
    </div>
  );
}

/** The Slack app-settings page for a minted app — the "ground truth" view. */
export function slackAppConsoleUrl(appId: string): string {
  return `${SLACK_APPS_URL}/${encodeURIComponent(appId)}`;
}

/** The app's App Home settings, where its Messages tab (DMs) is switched. */
export function slackAppHomeUrl(appId: string): string {
  return `${slackAppConsoleUrl(appId)}/app-home`;
}

/**
 * Who can reach the bot in Slack. Not an Agent OS permission list: Slack
 * decides, through its own membership — with DMs on, every member of the
 * workspace can message the bot; either way, anyone in a channel it has been
 * added to can @mention it. The only switch is the app's Messages tab, written
 * into the app's Slack settings when it is created.
 */
export type SlackReach = "everyone" | "channels";

export function SlackSocketSetupForm({
  agentSlug, name, reach, busy, onSubmit, onCancel,
}: {
  agentSlug: string;
  name: string;
  reach: SlackReach;
  busy: boolean;
  onSubmit: (credentials: { appToken: string; botToken: string }) => void;
  onCancel?: () => void;
}) {
  const t = useT();
  const [appToken, setAppToken] = React.useState("");
  const [botToken, setBotToken] = React.useState("");
  const createApp = new URL(SLACK_APPS_URL);
  createApp.searchParams.set("new_app", "1");
  createApp.searchParams.set("manifest_json", JSON.stringify(buildAgentSlackManifest({
    name, agentSlug, socketMode: true, directMessages: reach === "everyone", agentView: reach === "everyone",
  })));
  return (
    <div className="space-y-3 rounded-md border bg-muted/30 p-3">
      <ol className="list-decimal space-y-1 pl-4 text-xs leading-5">
        <li>
          <a className="underline" href={createApp.toString()} target="_blank" rel="noreferrer">
            {t("Create this agent’s Slack app")}
          </a>
          {" · "}{t("Select your workspace and create the app with the supplied settings.")}
        </li>
        <li>{t("Under Basic Information → App-Level Tokens, generate a token with connections:write.")}</li>
        <li>{t("Under OAuth & Permissions, install the app to your workspace and copy its Bot User OAuth Token.")}</li>
      </ol>
      <label className="block space-y-1 text-xs">
        <span>{t("App-level token")}</span>
        <Input type="password" placeholder="xapp-…" autoComplete="off" spellCheck={false} value={appToken} onChange={(e) => setAppToken(e.target.value)} />
      </label>
      <label className="block space-y-1 text-xs">
        <span>{t("Bot token")}</span>
        <Input type="password" placeholder="xoxb-…" autoComplete="off" spellCheck={false} value={botToken} onChange={(e) => setBotToken(e.target.value)} />
      </label>
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || !appToken.trim() || !botToken.trim()} onClick={() => onSubmit({ appToken: appToken.trim(), botToken: botToken.trim() })}>
          {busy ? <Loader2 className="size-3 animate-spin" /> : null}
          {t("Connect Slack")}
        </Button>
        {onCancel ? <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>{t("Cancel")}</Button> : null}
      </div>
    </div>
  );
}

/**
 * The setup card's "who can reach it" choice plus what it means. Shown before
 * Connect, so nobody learns afterwards that the whole workspace can DM the
 * agent — and use the accounts it is signed in to.
 */
export function SlackReachChoice({
  value,
  onChange,
  disabled = false,
}: {
  value: SlackReach;
  onChange: (value: SlackReach) => void;
  disabled?: boolean;
}) {
  const t = useT();
  return (
    <div className="space-y-1.5">
      <p className="text-[11px] font-medium">{t("Who can reach it in Slack")}</p>
      <div className="flex flex-wrap gap-1.5">
        <Button
          type="button"
          size="sm"
          variant={value === "everyone" ? "default" : "outline"}
          aria-pressed={value === "everyone"}
          disabled={disabled}
          onClick={() => onChange("everyone")}
        >
          {t("Anyone in the workspace")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={value === "channels" ? "default" : "outline"}
          aria-pressed={value === "channels"}
          disabled={disabled}
          onClick={() => onChange("channels")}
        >
          {t("Only channels I add it to")}
        </Button>
      </div>
      <p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-2 py-1.5 text-[11px] leading-4 text-amber-800 dark:text-amber-300">
        {value === "everyone"
          ? t(
              "Anyone in your Slack workspace can message it directly, and anyone in a channel you add it to can @mention it. Everyone it answers works through its connections — the accounts it is signed in to.",
            )
          : t(
              "No one can message it directly. People reach it only in channels you add it to, and everyone in those channels can @mention it. Everyone it answers works through its connections — the accounts it is signed in to.",
            )}
      </p>
    </div>
  );
}

/**
 * Once connected: who can reach it is a Slack setting now, so say where it
 * lives instead of mirroring a value that can change in Slack.
 */
export function SlackReachNotice({ appId }: { appId: string | null | undefined }) {
  const t = useT();
  return (
    <p className="text-[11px] leading-4 text-muted-foreground">
      {t(
        "Who can reach it is managed in Slack: everyone in the workspace can message it directly unless its Messages tab is turned off, and anyone in a channel it is in can @mention it. Everyone it answers works through its connections.",
      )}{" "}
      {appId ? (
        <a
          href={slackAppHomeUrl(appId)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
        >
          {t("Change it in Slack")}
          <ExternalLink className="size-3" />
        </a>
      ) : null}
    </p>
  );
}

/**
 * Bot identity of a connected Slack app — avatar, name, app id, the workspace
 * it's installed in and who connected it. Every agent's connect mints its OWN
 * Slack app, so "which bot is this agent?" needs answering the moment a
 * workspace has more than one. Mirrors LarkBotIdentity.
 */
export function SlackBotIdentity({ conn }: { conn: ChannelConnection }) {
  const t = useT();
  if (!conn.displayName && !conn.externalAppId && !conn.teamName) return null;
  return (
    <div className="mt-1.5 flex items-start gap-2 rounded-md bg-muted/50 px-2 py-1.5">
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
            : t("Connected Slack app")}
        </p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
          {conn.externalAppId ? <span className="font-mono">{conn.externalAppId}</span> : null}
          {conn.teamName ? <span className="rounded bg-muted px-1">{conn.teamName}</span> : null}
          {conn.externalAppId ? (
            <a
              href={slackAppConsoleUrl(conn.externalAppId)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
            >
              {t("App settings")}
              <ExternalLink className="size-3" />
            </a>
          ) : null}
        </p>
        {conn.connectedBy ? (
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
            {t("Connected by {name}", { name: conn.connectedBy })}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Footnote under the Slack card once this agent has a token — it belongs to the
 * agent, so it stays visible whether or not the connect itself has completed.
 *
 * `workspace` means this agent has no token of its own and is riding the
 * workspace default (Settings → Keychain). That works, but it is the shared-blast-
 * radius path, so the note names it rather than reading as "set up" — and
 * Remove is hidden there, since the thing to remove lives in settings and
 * removing it would cut off every other agent relying on it.
 */
export function SlackConfigNote({
  config,
  busy,
  onReplace,
  onRemove,
}: {
  config: SlackConfigStatus;
  busy: boolean;
  onReplace: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  if (!config.configured) return null;
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
      <span>
        {config.source === "workspace"
          ? t(
              "Using the agent computer Slack token, shared with other agents that have none of their own. Give this agent its own to keep its app out of their reach.",
            )
          : t("This agent's Slack token is set up — it only mints this agent's app.")}
      </span>
      <button
        type="button"
        disabled={busy}
        onClick={onReplace}
        className="underline underline-offset-2 hover:text-foreground disabled:opacity-50"
      >
        {config.source === "workspace" ? t("Use its own token") : t("Replace token")}
      </button>
      {config.source === "agent" ? (
        <button
          type="button"
          disabled={busy}
          onClick={onRemove}
          className="underline underline-offset-2 hover:text-foreground disabled:opacity-50"
        >
          {t("Remove")}
        </button>
      ) : null}
    </p>
  );
}
