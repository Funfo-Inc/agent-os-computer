"use client";

import { Bot, ExternalLink, Loader2, Plug, RefreshCw, Settings2, Unplug, X } from "lucide-react";
import * as React from "react";

import { isLocalEdition } from "@/lib/local-edition";
import { QrCard } from "@/components/chat/qr-card";
import { StatusDot, type StatusTone } from "@/components/integrations/integration-status";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import type { Agent } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { larkCanReconnect } from "@/lib/channels/lark-connection";
import { publicExposure } from "@/lib/channels/public-exposure";
import { useT } from "@/lib/i18n";
import { AgentEditorError } from "./editor-error";
import { LarkGroupAccessIcon, LarkGroupAccessWarning, useLarkGroupAccess } from "./lark-group-access";
import { DiscordConnectForm, DiscordConnectedPanel } from "./discord-channel";
import { EmailConnectForm, EmailConnectedPanel } from "./email-channel";
import { ImessageConnectForm, ImessageConnectedPanel } from "./imessage-channel";
import { WechatConnectedPanel, WechatVerifyCodeForm } from "./wechat-channel";
import { LineConnectForm, LineConnectedPanel } from "./line-channel";
import { TeamsConnectForm, TeamsConnectedPanel } from "./teams-channel";
import {
  VoiceApiKeyNotice,
  VoiceConnectForm,
  VoiceConnectedPanel,
  VoiceSettingsPanel,
} from "./voice-channel";
import { VoiceCallButton } from "@/components/voice/voice-call-dialog";
import {
  SlackBotIdentity,
  SlackConfigNote,
  SlackReachChoice,
  SlackReachNotice,
  SlackSetupForm,
  SlackSocketSetupForm,
  type SlackReach,
} from "./slack-channel";
import { SlackChannelMessagesSetting } from "./slack-channel-messages";
import { cn } from "@/lib/utils";
import {
  CHANNEL_PLATFORMS,
  channelWorksWithoutPublicAddress,
  useAgentChannels,
  type ChannelConnection,
  type CredentialPlatform,
} from "./use-agent-channels";

export type { ChannelConnection } from "./use-agent-channels";

/**
 * The developer-console page for a minted Lark Custom App — the "ground truth"
 * view of the app the agent is connected to. Brand matters: international apps
 * live on open.larksuite.com, China (Feishu) apps on open.feishu.cn; absent
 * domain means a legacy connection, which the adapter treats as Feishu.
 */
export function larkConsoleUrl(domain: string | null | undefined, appId: string): string {
  const base = domain === "lark" ? "https://open.larksuite.com" : "https://open.feishu.cn";
  return `${base}/app/${encodeURIComponent(appId)}`;
}

/**
 * Bot identity of a connected Lark channel app — avatar, name, app id, brand
 * and who connected it — so the user can tell WHICH Lark bot this agent is
 * (every agent's scan mints its own app). Shared with the chat agent hub's
 * channels card.
 */
export function LarkBotIdentity({ conn, badge }: { conn: ChannelConnection; badge?: React.ReactNode }) {
  const t = useT();
  if (!conn.displayName && !conn.externalAppId) return null;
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
        <div className="flex min-w-0 items-center gap-1.5">
          <p className="truncate text-xs font-medium">
            {conn.displayName
              ? t("Connected as {name}", { name: conn.displayName })
              : t("Connected Lark app")}
          </p>
          {badge}
        </div>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
          {conn.externalAppId ? <span className="font-mono">{conn.externalAppId}</span> : null}
          {conn.domain ? (
            <span className="rounded bg-muted px-1">
              {conn.domain === "lark" ? "Lark" : "Feishu"}
            </span>
          ) : null}
          {conn.externalAppId ? (
            <a
              href={larkConsoleUrl(conn.domain, conn.externalAppId)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
            >
              {t("Developer console")}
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
 * A connected Lark bot on the Settings card: its identity, an icon saying
 * whether it can read its groups, and — only when it can't — the steps to let
 * it. One fetch serves both.
 */
function LarkConnectedDetails({ conn, agentId }: { conn: ChannelConnection; agentId: string }) {
  const { access, checking, recheck } = useLarkGroupAccess(agentId);
  return (
    <>
      <LarkBotIdentity conn={conn} badge={<LarkGroupAccessIcon access={access} />} />
      <LarkGroupAccessWarning access={access} checking={checking} onRecheck={recheck} />
    </>
  );
}

// Shared with the chat agent hub's channels card so both surfaces describe a
// connection's status with the same tone + label.
export function channelStatusView(
  status: string | undefined,
): { tone: StatusTone; label: string } {
  switch (status) {
    case "active":
      return { tone: "success", label: "Connected" };
    case "pending":
      return { tone: "info", label: "Awaiting authorization" };
    case "error":
      return { tone: "warning", label: "Connection error" };
    case "disabled":
      return { tone: "muted", label: "Disconnected" };
    default:
      return { tone: "muted", label: "Not connected" };
  }
}

// Mirrors the channel card's layout so the tab doesn't flash "Not connected"
// (the default status for an absent connection) before the first fetch resolves.
function ChannelCardSkeleton() {
  return (
    <div className="flex min-h-48 flex-col gap-4 rounded-xl border p-5">
      <div className="flex items-center gap-3">
        <Skeleton className="size-10 shrink-0 rounded-md" />
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-3 w-24" />
        </div>
      </div>
      <Skeleton className="h-3 w-full" />
      <Skeleton className="mt-auto ml-auto h-8 w-24 rounded-md" />
    </div>
  );
}

export function AgentChannels({ agent }: { agent: Agent }) {
  const t = useT();
  const headingId = React.useId();
  // What a stranger reaches on this agent, said wherever a channel opens it to them.
  const exposure = React.useMemo(
    () =>
      publicExposure({
        slug: agent.id,
        toolNames: agent.toolNames,
        templateId: agent.templateId,
        mcpClientIds: agent.mcpClientIds,
      }),
    [agent.id, agent.mcpClientIds, agent.templateId, agent.toolNames],
  );
  const { activeRole } = useActiveWorkspace();
  const {
    byPlatform,
    teamsWebhookUrl,
    loading,
    error,
    errorPlatform,
    busyPlatform,
    slackConfig,
    pollTimedOut,
    qrExpired,
    startPolling,
    failPlatform,
    applySavedSettings,
    connect: connectPlatform,
    connectWithCredentials,
    saveSlackConfig: saveSlackToken,
    removeSlackConfig,
    disconnect,
  } = useAgentChannels(agent.id);

  const [dialogPlatform, setDialogPlatform] = React.useState<string | null>(null);
  // Which platform is showing its credential form inside the dialog.
  const [formPlatform, setFormPlatform] = React.useState<string | null>(null);
  // Only owners/admins may set the agent computer's default Slack token
  // (Settings → Keychain), so only they are offered to save a paste there.
  const canSaveWorkspaceSlack = activeRole === "owner" || activeRole === "admin";
  // Slack: who can reach the bot, chosen before Connect and written into the
  // app's Slack settings (its Messages tab). After that it is Slack's setting.
  const [slackReach, setSlackReach] = React.useState<SlackReach>("everyone");

  const connect = React.useCallback(
    async (platformId: string) => {
      const outcome = await connectPlatform(
        platformId,
        platformId === "slack" ? { directMessages: slackReach === "everyone" } : {},
      );
      // No Slack App-Config token for this agent yet: open the setup form.
      if (outcome === "slack-setup") setFormPlatform("slack");
    },
    [connectPlatform, slackReach],
  );

  // Close the credential form once accepted. The channel status then shows
  // whether the connection is live or still opening.
  const connectForm = React.useCallback(
    async (platform: CredentialPlatform, payload: Record<string, unknown>) => {
      if (await connectWithCredentials(platform, payload)) setFormPlatform(null);
    },
    [connectWithCredentials],
  );

  // Saving verifies the pasted token with Slack, then flows straight into the
  // OAuth connect so the user doesn't press Connect a second time.
  const saveSlackConfig = React.useCallback(
    async (refreshToken: string, scope: "agent" | "workspace") => {
      const outcome = await saveSlackToken(refreshToken, scope, {
        directMessages: slackReach === "everyone",
      });
      if (outcome !== "save-failed") setFormPlatform(null);
    },
    [saveSlackToken, slackReach],
  );

  const localEdition = isLocalEdition();
  // The apps that work here come first; the rest say what they wait for.
  const platforms = localEdition
    ? [...CHANNEL_PLATFORMS].sort(
        (a, b) =>
          Number(channelWorksWithoutPublicAddress(b.id)) - Number(channelWorksWithoutPublicAddress(a.id)),
      )
    : CHANNEL_PLATFORMS;

  return (
    <section aria-labelledby={headingId} className="@container/channels w-full min-w-0 px-1 py-2 @xl/agent:px-3">
      <header className="pb-5">
        <h2 id={headingId} className="text-base font-semibold">{t("Channels")}</h2>
        <p className="mt-1 max-w-3xl text-xs leading-5 text-muted-foreground">
          {t(
            isLocalEdition()
              ? "Connect this agent to a messaging app so you can talk to it there. The connection runs on this computer, so the agent answers while the app is open. Apps that deliver messages to a public address need Agent OS Cloud, because this computer has no such address."
              : "Connect this agent to a messaging platform so people can talk to it where they already work. Agent OS provisions and hosts the connection for you.",
          )}
        </p>
      </header>

      <AgentEditorError error={errorPlatform === null ? error : null} />

      <div className="grid grid-cols-1 gap-4 @2xl/channels:grid-cols-2 @5xl/channels:grid-cols-3 @7xl/channels:grid-cols-4">
        {loading && CHANNEL_PLATFORMS.map((platform) => <ChannelCardSkeleton key={platform.id} />)}
        {!loading && platforms.map((platform) => {
          const conn = byPlatform.get(platform.id);
          // A local edition has no public address for this app to deliver to.
          const needsCloud = localEdition && !channelWorksWithoutPublicAddress(platform.id);
          const platformError = errorPlatform === platform.id ? error : null;
          const view = channelStatusView(platformError ? "error" : conn?.status);
          const connected = conn?.status === "active";
          const messageAccount = connected && (platform.id === "line" || platform.id === "imessage");
          const pending = conn?.status === "pending";
          // The bot still exists, so the way back must not create another one.
          const reconnectable = platform.id === "lark" && conn !== undefined && larkCanReconnect(conn);
          const busy = busyPlatform === platform.id;
          // QR expiry and polling continue when the dialog closes. Reopening a
          // pending connection resumes its current authorization state.
          const expired = qrExpired(conn?.qrUrl);
          // WeChat swaps the QR for a confirm-on-phone note once scanned, and
          // for the number field when WeChat asks for one.
          const showQr =
            platform.flow === "qr" &&
            pending &&
            Boolean(conn?.qrUrl) &&
            !expired &&
            !conn?.needsCode &&
            !conn?.scanned;
          const showTimeout = pending && pollTimedOut && !showQr;
          const socketSlack = localEdition && platform.id === "slack";
          const needsSlackSetup = platform.id === "slack" && slackConfig?.configured === false;
          const needsForm = platform.flow === "form" || needsSlackSetup || socketSlack;
          const showForm = formPlatform === platform.id;

          return (
            <Dialog
              key={platform.id}
              open={dialogPlatform === platform.id}
              onOpenChange={(open) => {
                setDialogPlatform(open ? platform.id : null);
                if (!open) setFormPlatform(null);
              }}
            >
              <section aria-label={t(platform.name)} className="flex min-h-48 flex-col rounded-xl border bg-card p-5">
                <div className="flex items-center gap-3">
                  <div className="size-10 shrink-0 overflow-hidden rounded-lg bg-white p-1">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={platform.img} alt="" className="size-full object-contain" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold">{t(platform.name)}</h3>
                    <StatusDot tone={view.tone} label={t(view.label)} />
                  </div>
                </div>
                <p className="mt-3 text-xs leading-5 text-muted-foreground">{t(platform.blurb)}</p>
                {needsCloud && !connected && !pending ? (
                  <p className="mt-auto pt-4 text-[11px] leading-4 text-muted-foreground">
                    {t("Needs Agent OS Cloud")}
                  </p>
                ) : null}
                {connected && conn?.displayName ? (
                  <p className="mt-2 truncate text-[11px] text-muted-foreground" title={conn.displayName}>
                    {t("Connected as {name}", { name: conn.displayName })}
                  </p>
                ) : null}
                <div className={cn("mt-auto flex flex-wrap items-center gap-2 pt-4", needsCloud && !connected && !pending && "hidden")}>
                  {platform.id === "voice" && !connected && !pending ? (
                    <DialogTrigger
                      render={<Button size="sm" variant="ghost" />}
                      onClick={() => setFormPlatform(null)}
                    >
                      <Settings2 className="size-3.5" />
                      {t("Voice settings")}
                    </DialogTrigger>
                  ) : null}
                  <DialogTrigger
                    render={<Button size="sm" variant={connected || pending ? "outline" : "default"} className="ml-auto" disabled={busy} />}
                    onClick={() => setFormPlatform(!connected && !pending && needsForm ? platform.id : null)}
                  >
                    {busy ? <Loader2 className="size-3.5 animate-spin" /> : connected ? <Settings2 className="size-3.5" /> : pending ? null : reconnectable ? <RefreshCw className="size-3.5" /> : <Plug className="size-3.5" />}
                    {t(connected ? "Manage" : pending ? "Continue" : reconnectable ? "Reconnect" : "Connect")}
                  </DialogTrigger>
                </div>
              </section>

              <DialogContent showCloseButton={false} className="flex max-w-[520px] flex-col overflow-hidden">
                <DialogHeader className="relative z-10 shrink-0 gap-4 border-b bg-popover p-5">
                  <div className="flex items-center gap-3">
                    {messageAccount ? (
                      <Avatar size="lg">
                        {conn?.avatarUrl ? <AvatarImage src={conn.avatarUrl} alt="" /> : null}
                        <AvatarFallback className="rounded-lg bg-white p-1">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={platform.img} alt="" className="size-full object-contain" />
                        </AvatarFallback>
                      </Avatar>
                    ) : <div className="size-10 shrink-0 overflow-hidden rounded-lg bg-white p-1">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={platform.img} alt="" className="size-full object-contain" />
                    </div>}
                    <div className="min-w-0 flex-1">
                      {messageAccount && conn ? (
                        <>
                          <p className="mb-0.5 text-[11px] text-muted-foreground">
                            {platform.id === "line" ? t("LINE Official Account") : t(platform.name)}
                          </p>
                          <DialogTitle className="break-words text-sm">
                            {platform.id === "line"
                              ? conn.displayName || t("Connected LINE account")
                              : conn.lineType === "dedicated" && conn.externalAppId
                                ? conn.externalAppId
                                : t("Photon shared pool")}
                          </DialogTitle>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                            <StatusDot tone={view.tone} label={t(view.label)} />
                            {platform.id === "line" && conn.externalAppId ? (
                              <span className="break-all text-[11px] text-muted-foreground">{conn.externalAppId}</span>
                            ) : null}
                          </div>
                        </>
                      ) : (
                        <>
                          <DialogTitle>{t(platform.name)}</DialogTitle>
                          <StatusDot tone={view.tone} label={t(view.label)} />
                        </>
                      )}
                    </div>
                    <DialogClose render={<Button size="icon-sm" variant="ghost" />}>
                      <X className="size-4" />
                      <span className="sr-only">{t("Close")}</span>
                    </DialogClose>
                  </div>
                  <DialogDescription className={messageAccount ? "sr-only" : "text-xs leading-5"}>
                    {t(platform.blurb)}
                  </DialogDescription>
                </DialogHeader>
                <div className="min-h-0 space-y-5 overflow-y-auto overscroll-contain p-5">
                  {platform.note && !messageAccount ? <p className="text-xs leading-5 text-muted-foreground">{t(platform.note)}</p> : null}
                  <AgentEditorError error={platformError} />
                  {conn?.status === "error" && conn.lastError ? <AgentEditorError error={conn.lastError} /> : null}
                  {conn?.status === "error" && conn.retrying ? (
                    <p className="text-xs leading-5 text-muted-foreground">
                      {t("Lark isn't responding right now. This agent computer keeps trying to reconnect by itself. Messages sent on Lark until then won't reach this agent.")}
                    </p>
                  ) : null}

                  {platform.id === "voice" ? <VoiceApiKeyNotice /> : null}
                  {platform.id === "lark" && connected && conn ? (
                    <LarkConnectedDetails conn={conn} agentId={agent.id} />
                  ) : platform.id === "slack" && connected && conn ? (
                    <>
                      <SlackBotIdentity conn={conn} />
                      <SlackReachNotice appId={conn.externalAppId} />
                      {typeof conn.channelMessages === "boolean" ? (
                        <SlackChannelMessagesSetting
                          agentId={agent.id}
                          value={conn.channelMessages}
                          onSaved={(next) => applySavedSettings("slack", { channelMessages: next })}
                          onError={(message) => failPlatform("slack", new Error(message))}
                        />
                      ) : null}
                    </>
                  ) : platform.id === "voice" && connected && conn ? (
                    <VoiceConnectedPanel conn={conn} />
                  ) : null}
                  {platform.id === "slack" && !socketSlack && slackConfig ? (
                    <SlackConfigNote
                      config={slackConfig}
                      busy={busy}
                      onReplace={() => setFormPlatform("slack")}
                      onRemove={() => void removeSlackConfig()}
                    />
                  ) : null}

                  {platform.id === "slack" && !connected && !pending ? (
                    <SlackReachChoice value={slackReach} onChange={setSlackReach} disabled={busy} />
                  ) : null}

                  {reconnectable ? (
                    <div className="space-y-3">
                      <p className="text-xs leading-5 text-muted-foreground">
                        {t("Reconnect keeps this Lark bot. To replace it with a new one, disconnect first.")}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" disabled={busy} onClick={() => void connect(platform.id)}>
                          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                          {t("Reconnect")}
                        </Button>
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => void disconnect(platform.id)}>
                          <Unplug className="size-3.5" />
                          {t("Disconnect")}
                        </Button>
                      </div>
                    </div>
                  ) : messageAccount ? null : connected || pending ? (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void disconnect(platform.id)}>
                      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Unplug className="size-3.5" />}
                      {pending ? t("Cancel") : t("Disconnect")}
                    </Button>
                  ) : !showForm ? (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => needsForm ? setFormPlatform(platform.id) : void connect(platform.id)}
                    >
                      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plug className="size-3.5" />}
                      {t("Connect")}
                    </Button>
                  ) : null}

                  {socketSlack && conn?.status === "error" && conn.externalAppId ? (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void disconnect("slack")}>
                      <Unplug className="size-3.5" />
                      {t("Disconnect")}
                    </Button>
                  ) : null}
                  {socketSlack && showForm ? (
                    <SlackSocketSetupForm
                      agentSlug={agent.id} name={agent.name} reach={slackReach} busy={busy}
                      onSubmit={(credentials) => void connectForm("slack", { credentials })}
                      onCancel={() => setFormPlatform(null)}
                    />
                  ) : platform.id === "slack" && showForm ? (
                    <SlackSetupForm busy={busy} allowWorkspaceSave={canSaveWorkspaceSlack} onSubmit={(token, scope) => void saveSlackConfig(token, scope)} onCancel={() => setFormPlatform(null)} />
                  ) : null}
                  {platform.flow === "form" && !connected && showForm ? (
                    platform.id === "voice" ? (
                      <VoiceConnectForm busy={busy} onSubmit={(credentials) => void connectForm("voice", { credentials })} onCancel={() => setFormPlatform(null)} />
                    ) : platform.id === "discord" ? (
                      <DiscordConnectForm busy={busy} onSubmit={(credentials) => void connectForm("discord", { credentials })} onCancel={() => setFormPlatform(null)} />
                    ) : platform.id === "imessage" ? (
                      <ImessageConnectForm busy={busy} exposure={exposure} onSubmit={(credentials, policy) => void connectForm("imessage", { credentials, dmPolicy: policy })} onCancel={() => setFormPlatform(null)} />
                    ) : platform.id === "email" ? (
                      <EmailConnectForm busy={busy} exposure={exposure} onSubmit={(credentials) => void connectForm("email", { credentials })} onCancel={() => setFormPlatform(null)} />
                    ) : platform.id === "teams" ? (
                      <TeamsConnectForm busy={busy} agentName={agent.name} webhookUrl={teamsWebhookUrl} onSubmit={(credentials) => void connectForm("teams", { credentials })} onCancel={() => setFormPlatform(null)} />
                    ) : (
                      <LineConnectForm busy={busy} exposure={exposure} onSubmit={(credentials, policy) => void connectForm("line", { credentials, dmPolicy: policy })} onCancel={() => setFormPlatform(null)} />
                    )
                  ) : null}

                  {showQr && conn?.qrUrl ? (
                    <QrCard url={conn.qrUrl} caption={platform.id === "wechat" ? t("Scan with WeChat to connect this agent") : t("Scan in Lark to connect this agent")} />
                  ) : pending && platform.id === "wechat" && conn?.needsCode ? (
                    <WechatVerifyCodeForm agentId={agent.id} rejected={conn.codeRejected === true} onSubmitted={startPolling} onError={(message) => failPlatform("wechat", new Error(message))} />
                  ) : pending && platform.id === "wechat" && conn?.scanned ? (
                    <p className="text-xs text-muted-foreground">{t("Scanned. Confirm on your phone to finish connecting.")}</p>
                  ) : pending && platform.flow === "qr" && expired ? (
                    <p className="text-xs leading-5 text-amber-600 dark:text-amber-500">{t("This QR code expired. Cancel and connect again to get a new one.")}</p>
                  ) : pending && socketSlack ? (
                    <p className="text-xs text-muted-foreground">{t("Waiting for the Slack connection…")}</p>
                  ) : showTimeout ? (
                    <p className="text-xs leading-5 text-amber-600 dark:text-amber-500">{t("Still waiting — the authorization may not have been completed. Cancel and try connecting again.")}</p>
                  ) : pending && platform.flow === "qr" ? (
                    <p className="text-xs text-muted-foreground">{t("Preparing QR code…")}</p>
                  ) : null}

                  {platform.id === "line" && connected && conn ? (
                    <LineConnectedPanel
                      agentId={agent.id}
                      conn={conn}
                      exposure={exposure}
                      onSaved={(patch) => applySavedSettings("line", patch)}
                      onError={(message) => failPlatform("line", new Error(message))}
                    />
                  ) : null}
                  {platform.id === "discord" && connected && conn ? <DiscordConnectedPanel conn={conn} /> : null}
                  {platform.id === "wechat" && connected && conn ? <WechatConnectedPanel conn={conn} /> : null}
                  {platform.id === "imessage" && connected && conn ? (
                    <ImessageConnectedPanel
                      agentId={agent.id}
                      conn={conn}
                      exposure={exposure}
                      onSaved={(patch) => applySavedSettings("imessage", patch)}
                      onError={(message) => failPlatform("imessage", new Error(message))}
                    />
                  ) : null}
                  {platform.id === "email" && connected && conn ? <EmailConnectedPanel conn={conn} exposure={exposure} /> : null}
                  {platform.id === "teams" && connected && conn ? (
                    <TeamsConnectedPanel agentId={agent.id} conn={conn} onError={(message) => failPlatform("teams", new Error(message))} />
                  ) : null}
                  {platform.id === "voice" ? (
                    <section className="space-y-4 border-t pt-5" aria-label={t("Voice settings")}>
                      <h3 className="text-sm font-medium">{t("Voice settings")}</h3>
                      <VoiceSettingsPanel agentId={agent.id} />
                      <VoiceCallButton agentId={agent.id} agentName={agent.name} variant="outline" />
                    </section>
                  ) : null}
                </div>
                {messageAccount ? (
                  <div className="shrink-0 border-t px-5 py-2">
                    <Button size="sm" variant="ghost" className="text-muted-foreground" disabled={busy} onClick={() => void disconnect(platform.id)}>
                      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Unplug className="size-3.5" />}
                      {t("Disconnect")}
                    </Button>
                  </div>
                ) : null}
              </DialogContent>
            </Dialog>
          );
        })}
      </div>

      {!agent.runtimeLive ? (
        <p className="mt-4 text-[11px] text-muted-foreground">
          {t("This agent isn't running on the agent computer right now; connecting will start it.")}
        </p>
      ) : null}
    </section>
  );
}
