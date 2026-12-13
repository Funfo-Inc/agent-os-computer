"use client";

import { ArrowUpRight, ChevronRight, ExternalLink, Loader2, Plug, RefreshCw, ShieldAlert, Unplug } from "lucide-react";
import * as React from "react";

import { AgentEditorError } from "@/components/agents/agent-detail/editor-error";
import { LarkBotIdentity } from "@/components/agents/agent-detail/channels";
import {
  SlackBotIdentity,
  SlackReachChoice,
  SlackReachNotice,
  SlackSetupForm,
  SlackSocketSetupForm,
  type SlackReach,
} from "@/components/agents/agent-detail/slack-channel";
import {
  VoiceApiKeyNotice,
  VoiceConnectedPanel,
  VoiceConnectForm,
  VoiceSettingsPanel,
} from "@/components/agents/agent-detail/voice-channel";
import {
  channelPlatformById,
  useAgentChannels,
  type ChannelConnection,
  type ChannelPlatformDef,
} from "@/components/agents/agent-detail/use-agent-channels";
import { ChatComposerContext } from "@/components/chat/chat-composer-context";
import { useRuntimeAgents } from "@/components/chat/hooks";
import { QrCard } from "@/components/chat/qr-card";
import { isPlainObject } from "@/components/chat/stream-parsers";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import { Button } from "@/components/ui/button";
import { larkCanReconnect } from "@/lib/channels/lark-connection";
import { isLocalEdition } from "@/lib/local-edition";
import { channelChatUrl } from "@/lib/chat/channel-link";
import {
  channelBotLabel,
  composeChannelConnectedMessage,
} from "@/lib/connections/channel-connected-message";
import { useT } from "@/lib/i18n";

/**
 * In-chat setup card for the `request_channel` tool — the agent's way of
 * bringing "put me in Slack / Lark" or "give me a phone number" INTO the
 * conversation instead of sending the user to its Channels tab. It drives the
 * same connect flows as that tab (`useAgentChannels`, one shared cache), and
 * walks the user through each step: Lark = scan a QR with the Lark app; Slack
 * = paste an App Configuration token (saved on the agent, or — owners/admins
 * — as the agent computer default in Settings → Keychain), then approve the
 * install; phone = paste a Twilio Account SID, Auth Token and number, which
 * the agent computer verifies with Twilio on the spot. A connected phone card
 * keeps the phone settings (voice, model, transfer numbers) right there,
 * because the setup conversation usually goes on to them next.
 *
 * Two-turn pattern like `request_connection` (docs/plans/ask-user-tool.md
 * explains why never suspend/resume): the tool already ended the agent's
 * turn; the channel's live status is the source of truth. When this mount
 * watches the channel go from not-connected to active, it sends the agent a
 * plain confirmation turn (`composeChannelConnectedMessage`; the web bubble
 * renders it back as a chip) so the agent can tell the user how to reach it.
 * An already-connected card (including reloads of old threads) collapses to a
 * quiet one-liner and never re-sends.
 */

/** Platforms the card can complete — the rest stay on the Channels tab. */
const CARD_PLATFORMS = new Set(["slack", "lark", "voice"]);

/** Agents say "phone"; the channel's id on this plane is `voice`. */
const PLATFORM_ALIASES: Record<string, string> = { phone: "voice" };

/**
 * Confirmations already sent this page session, keyed by the active row
 * (agent + platform + updatedAt) — so two cards for the same request in one
 * thread, or a remount mid-flow, never send the agent two turns.
 */
const sentConfirmations = new Set<string>();

type ChannelRequestArgs = {
  platform: string;
  note: string | null;
};

function argsFromParameters(parameters: unknown): ChannelRequestArgs | null {
  if (!isPlainObject(parameters)) return null;
  const requested =
    typeof parameters.platform === "string" ? parameters.platform.trim().toLowerCase() : "";
  if (!requested) return null;
  const platform = PLATFORM_ALIASES[requested] ?? requested;
  return {
    platform,
    note:
      typeof parameters.note === "string" && parameters.note.trim()
        ? parameters.note.trim()
        : null,
  };
}

function parsedResult(result?: string): { ok?: unknown; agent_slug?: unknown } | null {
  const text = result?.trim();
  if (!text || !text.startsWith("{")) return null;
  try {
    return JSON.parse(text) as { ok?: unknown; agent_slug?: unknown };
  } catch {
    return null;
  }
}

export function CopilotChannelRequestCard({
  parameters,
  result,
}: {
  parameters: unknown;
  result?: string;
}) {
  const t = useT();
  const args = React.useMemo(() => argsFromParameters(parameters), [parameters]);
  const parsed = React.useMemo(() => parsedResult(result), [result]);
  const agentSlug =
    parsed?.ok === true && typeof parsed.agent_slug === "string" && parsed.agent_slug
      ? parsed.agent_slug
      : null;
  const platform = React.useMemo(
    () => (args && CARD_PLATFORMS.has(args.platform) ? channelPlatformById(args.platform) : null),
    [args],
  );

  // Args still streaming/malformed, or the tool itself refused (no chat
  // surface, unknown platform) and told the agent so — nothing to render.
  if (!args || parsed?.ok === false) return null;
  const settled = typeof result === "string" && result.trim().length > 0;
  if (!platform) {
    // The tool vouched for a platform this (older?) app build can't connect
    // in chat — a slim honest note beats a dead card.
    if (!settled) return null;
    return (
      <QuietRow tone="warn">
        {t("Connect this agent to {platform} from its Channels tab.", { platform: args.platform })}
      </QuietRow>
    );
  }
  if (!agentSlug) {
    return settled ? null : <QuietRow tone="busy">{t("Preparing the card…")}</QuietRow>;
  }
  return <ChannelRequestBody platform={platform} agentSlug={agentSlug} note={args.note} />;
}

function ChannelRequestBody({
  platform,
  agentSlug,
  note,
}: {
  platform: ChannelPlatformDef;
  agentSlug: string;
  note: string | null;
}) {
  const t = useT();
  const sendUserMessage = React.useContext(ChatComposerContext);
  const { agents } = useRuntimeAgents();
  const { activeRole } = useActiveWorkspace();
  const channels = useAgentChannels(agentSlug);
  const socketSlack = platform.id === "slack" && isLocalEdition();
  const conn = channels.byPlatform.get(platform.id);
  const status = conn?.status;
  const connected = status === "active";
  const pending = status === "pending";
  const busy = channels.busyPlatform === platform.id;
  const platformError = channels.errorPlatform === platform.id ? channels.error : null;
  // `can_edit` is computed per caller by /api/agents; unknown (still loading)
  // reads as editable and the connect POST's 403 has the last word.
  const canEdit = agents.find((agent) => agent.slug === agentSlug)?.can_edit !== false;
  const canSaveWorkspaceSlack = activeRole === "owner" || activeRole === "admin";
  const [showSlackSetup, setShowSlackSetup] = React.useState(false);
  const [showVoiceForm, setShowVoiceForm] = React.useState(true);
  // Slack: who can reach the bot, chosen before Connect and written into the
  // app's Slack settings. Remembered for the confirmation turn, so the agent
  // tells people to /invite it rather than to DM it.
  const [slackReach, setSlackReach] = React.useState<SlackReach>("everyone");
  const connectedReachRef = React.useRef<SlackReach | null>(null);

  // The confirmation turn fires only when THIS mount watched the channel go
  // from not-connected to active — a reload of an already-connected card
  // stays silent.
  const sawNotConnectedRef = React.useRef(false);
  const [justConnected, setJustConnected] = React.useState(false);
  const [typeToContinue, setTypeToContinue] = React.useState(false);
  React.useEffect(() => {
    if (channels.loading) return;
    if (!connected) {
      sawNotConnectedRef.current = true;
      return;
    }
    if (!sawNotConnectedRef.current || !conn) return;
    setJustConnected(true);
    const key = `${agentSlug}:${platform.id}:${conn.updatedAt ?? ""}`;
    if (sentConfirmations.has(key)) return;
    sentConfirmations.add(key);
    const message = composeChannelConnectedMessage({
      platform: platform.id,
      brand: platform.name,
      bot: channelBotLabel(conn),
      channelsOnly: platform.id === "slack" && connectedReachRef.current === "channels",
    });
    if (sendUserMessage) {
      void sendUserMessage(message);
    } else {
      setTypeToContinue(true);
    }
  }, [agentSlug, channels.loading, conn, connected, platform.id, platform.name, sendUserMessage]);

  // A connection left pending (the user scrolled away mid-scan, or this card
  // remounted) keeps being watched, so finishing it still lands here.
  const { startPolling, polling } = channels;
  const resumedRef = React.useRef(false);
  React.useEffect(() => {
    if (!pending || polling || resumedRef.current) return;
    resumedRef.current = true;
    startPolling();
  }, [pending, polling, startPolling]);

  if (channels.loading) {
    return <QuietRow tone="busy">{t("Checking {platform}…", { platform: platform.name })}</QuietRow>;
  }

  if (connected && conn && !justConnected) {
    // Connected — before this card, or from another surface. One quiet line.
    return <ConnectedRow platform={platform} conn={conn} />;
  }

  const slackConnectOptions = () => {
    connectedReachRef.current = slackReach;
    return { directMessages: slackReach === "everyone" };
  };
  const startConnect = async () => {
    const outcome = await channels.connect(
      platform.id,
      platform.id === "slack" ? slackConnectOptions() : {},
    );
    if (outcome === "slack-setup") setShowSlackSetup(true);
  };
  const restart = async () => {
    await channels.disconnect(platform.id);
    await startConnect();
  };
  const qrExpired = channels.qrExpired(conn?.qrUrl);
  const showQr = platform.flow === "qr" && pending && Boolean(conn?.qrUrl) && !qrExpired;
  const needsSlackSetup =
    platform.id === "slack" &&
    !connected &&
    !pending &&
    (showSlackSetup || channels.slackConfig?.configured === false);

  return (
    <div
      data-tool-card="true"
      data-tool-name="request_channel"
      data-tool-status={connected ? "connected" : "pending"}
      className="my-2 max-w-md overflow-hidden rounded-xl border bg-card shadow-sm"
    >
      <div className="flex items-center gap-2.5 border-b bg-muted/40 px-3 py-2">
        <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-white p-1">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={platform.img} alt="" className="size-full object-contain" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-semibold">
            {platform.id === "voice"
              ? t("Give this agent a phone number")
              : t("Talk to this agent in {platform}", { platform: platform.name })}
          </div>
          <div className="mt-0.5 truncate text-[10.5px] text-muted-foreground">{t(platform.blurb)}</div>
        </div>
        <StatusPill status={platformError ? "error" : status} />
      </div>

      <div className="space-y-2.5 px-3 py-2.5">
        {note ? <p className="text-xs leading-5">{note}</p> : null}

        {connected && conn ? (
          <ConnectedPanel
            platform={platform}
            conn={conn}
            agentSlug={agentSlug}
            typeToContinue={typeToContinue}
            channelsOnly={connectedReachRef.current === "channels"}
          />
        ) : !canEdit ? (
          <p className="text-[11px] leading-4 text-muted-foreground">
            {t(
              "Only this agent's owner or editors can connect it to {platform}. Ask one of them to finish this here or on the agent's Channels tab.",
              { platform: platform.name },
            )}
          </p>
        ) : (
          <>
            <AgentEditorError error={platformError} />
            {status === "error" && conn?.lastError ? <AgentEditorError error={conn.lastError} /> : null}

            {platform.id === "voice" ? (
              <>
                <VoiceApiKeyNotice />
                {showVoiceForm ? (
                  <VoiceConnectForm
                    busy={busy}
                    onSubmit={(credentials) => void channels.connectWithCredentials("voice", { credentials })}
                    onCancel={() => setShowVoiceForm(false)}
                  />
                ) : (
                  <Button size="sm" disabled={busy} onClick={() => setShowVoiceForm(true)}>
                    <Plug className="size-3.5" />
                    {t("Connect a phone number")}
                  </Button>
                )}
              </>
            ) : socketSlack && pending ? (
              <>
                <QuietRow tone="busy">{t("Waiting for the Slack connection…")}</QuietRow>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void channels.disconnect("slack")}>
                  {t("Cancel")}
                </Button>
              </>
            ) : socketSlack ? (
              <>
                <SlackReachChoice value={slackReach} onChange={setSlackReach} disabled={busy} />
                <SlackSocketSetupForm
                  agentSlug={agentSlug} name={agents.find((agent) => agent.slug === agentSlug)?.name ?? agentSlug}
                  reach={slackReach} busy={busy}
                  onSubmit={(credentials) => {
                    connectedReachRef.current = slackReach;
                    void channels.connectWithCredentials("slack", { credentials });
                  }}
                />
                {status === "error" && conn?.externalAppId ? (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void channels.disconnect("slack")}>
                    {t("Disconnect")}
                  </Button>
                ) : null}
              </>
            ) : needsSlackSetup ? (
              <>
                <SlackReachChoice value={slackReach} onChange={setSlackReach} disabled={busy} />
                <SlackSetupForm
                  busy={busy}
                  allowWorkspaceSave={canSaveWorkspaceSlack}
                  onSubmit={(token, scope) => {
                    void channels.saveSlackConfig(token, scope, slackConnectOptions()).then((outcome) => {
                      if (outcome !== "save-failed") setShowSlackSetup(false);
                    });
                  }}
                  onCancel={() => setShowSlackSetup(false)}
                />
              </>
            ) : pending ? (
              platform.id === "lark" ? (
                <LarkPendingBody
                  qrUrl={showQr ? (conn?.qrUrl ?? null) : null}
                  expired={qrExpired}
                  timedOut={channels.pollTimedOut}
                  busy={busy}
                  onRestart={() => void restart()}
                  onCancel={() => void channels.disconnect(platform.id)}
                />
              ) : (
                <SlackPendingBody
                  authorizationUrl={channels.authorizationUrl}
                  timedOut={channels.pollTimedOut}
                  busy={busy}
                  onRestart={() => void restart()}
                  onCancel={() => void channels.disconnect(platform.id)}
                />
              )
            ) : platform.id === "lark" && conn && larkCanReconnect(conn) ? (
              <>
                <p className="text-[11px] leading-4 text-muted-foreground">
                  {t("Reconnect keeps this Lark bot. To replace it with a new one, disconnect first.")}
                </p>
                <Button size="sm" disabled={busy} onClick={() => void startConnect()}>
                  {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                  {t("Reconnect")}
                </Button>
              </>
            ) : (
              <>
                <SetupSteps platform={platform} slackReach={slackReach} />
                {platform.id === "slack" ? (
                  <SlackReachChoice value={slackReach} onChange={setSlackReach} disabled={busy} />
                ) : null}
                {platform.id === "slack" && channels.slackConfig?.source === "workspace" ? (
                  <p className="text-[11px] leading-4 text-muted-foreground">
                    {t("Uses this agent computer's Slack token from Settings → Keychain.")}
                  </p>
                ) : null}
                {platform.note && platform.id === "lark" ? (
                  <p className="text-[11px] leading-4 text-muted-foreground">{t(platform.note)}</p>
                ) : null}
                <Button size="sm" disabled={busy} onClick={() => void startConnect()}>
                  {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plug className="size-3.5" />}
                  {t("Connect {platform}", { platform: platform.name })}
                </Button>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** Before Connect: what is about to happen, step by step. */
function SetupSteps({ platform, slackReach }: { platform: ChannelPlatformDef; slackReach: SlackReach }) {
  const t = useT();
  const steps =
    platform.id === "lark"
      ? [
          t("Click Connect — a QR code appears in this card."),
          t("Scan it with the Lark (or Feishu) app on your phone and approve. That creates this agent's own bot in your Lark organization."),
          t("Then message the bot in Lark, or add it to a group chat and @mention it."),
        ]
      : [
          t("Click Connect — Slack opens in a new tab."),
          t("Approve installing this agent's bot in your Slack workspace, then come back here."),
          slackReach === "channels"
            ? t("Then /invite it to a channel and @mention it there.")
            : t("Then message the bot in Slack, or /invite it to a channel and @mention it."),
        ];
  return (
    <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-4 text-muted-foreground">
      {steps.map((step) => (
        <li key={step}>{step}</li>
      ))}
    </ol>
  );
}

function LarkPendingBody({
  qrUrl,
  expired,
  timedOut,
  busy,
  onRestart,
  onCancel,
}: {
  qrUrl: string | null;
  expired: boolean;
  timedOut: boolean;
  busy: boolean;
  onRestart: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  return (
    <div className="space-y-2">
      {qrUrl ? (
        <QrCard url={qrUrl} caption={t("Scan in Lark to connect this agent")} />
      ) : expired ? (
        <p className="text-xs leading-5 text-amber-600 dark:text-amber-500">
          {t("This QR code expired. Get a new one to try again.")}
        </p>
      ) : timedOut ? (
        <p className="text-xs leading-5 text-amber-600 dark:text-amber-500">
          {t("Still waiting — the scan may not have been completed. Get a new QR code to try again.")}
        </p>
      ) : (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          {t("Preparing QR code…")}
        </p>
      )}
      {qrUrl ? (
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t("Open the Lark app on your phone, scan the code and approve. This card turns green when the bot is ready.")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {expired || timedOut ? (
          <Button size="sm" disabled={busy} onClick={onRestart}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plug className="size-3.5" />}
            {t("New QR code")}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          <Unplug className="size-3.5" />
          {t("Cancel")}
        </Button>
      </div>
    </div>
  );
}

function SlackPendingBody({
  authorizationUrl,
  timedOut,
  busy,
  onRestart,
  onCancel,
}: {
  authorizationUrl: string | null;
  timedOut: boolean;
  busy: boolean;
  onRestart: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  return (
    <div className="space-y-2">
      {timedOut ? (
        <p className="text-xs leading-5 text-amber-600 dark:text-amber-500">
          {t("Still waiting — the install may not have been approved. Start over to try again.")}
        </p>
      ) : (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          {t("Waiting for you to approve the install in Slack…")}
        </p>
      )}
      {authorizationUrl && !timedOut ? (
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t("No Slack tab? Your browser may have blocked it — open it here.")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {authorizationUrl && !timedOut ? (
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<a href={authorizationUrl} target="_blank" rel="noopener noreferrer" />}
          >
            <ExternalLink className="size-3.5" />
            {t("Open Slack")}
          </Button>
        ) : (
          <Button size="sm" disabled={busy} onClick={onRestart}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plug className="size-3.5" />}
            {t("Start over")}
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          <Unplug className="size-3.5" />
          {t("Cancel")}
        </Button>
      </div>
    </div>
  );
}

/** Just connected through this card: who the bot is and how people reach it. */
function ConnectedPanel({
  platform,
  conn,
  agentSlug,
  typeToContinue,
  channelsOnly = false,
}: {
  platform: ChannelPlatformDef;
  conn: ChannelConnection;
  agentSlug: string;
  typeToContinue: boolean;
  /** Slack set up channels-only in this card: there is no DM to point at. */
  channelsOnly?: boolean;
}) {
  const t = useT();
  const chatUrl = channelChatUrl(conn);
  const bot = conn.displayName ?? t("the bot");
  if (platform.id === "voice") {
    // A number has no bot to open; what's left to do is right here — test it,
    // and set who calls may be transferred to.
    return (
      <div className="space-y-3">
        <VoiceConnectedPanel conn={conn} />
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t("Call the number to try it: this agent answers, and messages it takes reach your team.")}
        </p>
        <VoiceApiKeyNotice />
        <section className="space-y-2 border-t pt-3" aria-label={t("Voice settings")}>
          <h3 className="text-xs font-medium">{t("Voice settings")}</h3>
          <VoiceSettingsPanel agentId={agentSlug} />
        </section>
        {typeToContinue ? (
          <span className="text-[11px] text-muted-foreground">
            {t("Connected — send a message to continue.")}
          </span>
        ) : null}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {platform.id === "lark" ? <LarkBotIdentity conn={conn} /> : <SlackBotIdentity conn={conn} />}
      <p className="text-[11px] leading-4 text-muted-foreground">
        {platform.id === "lark"
          ? t(
              "In Lark, search for {bot} to message it directly, or add it to a group chat and @mention it there.",
              { bot },
            )
          : channelsOnly
            ? t("In Slack, type /invite @{bot} in a channel and @mention it there.", { bot })
            : t(
                "In Slack, find {bot} under Apps to message it directly, or type /invite @{bot} in a channel and @mention it there.",
                { bot },
              )}
      </p>
      {platform.id === "slack" ? <SlackReachNotice appId={conn.externalAppId} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        {chatUrl ? (
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<a href={chatUrl} target="_blank" rel="noopener noreferrer" />}
          >
            <ArrowUpRight className="size-3.5" />
            {t("Open in {platform}", { platform: platform.name })}
          </Button>
        ) : null}
        {typeToContinue ? (
          <span className="text-[11px] text-muted-foreground">
            {t("Connected — send a message to continue.")}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** Already connected when the card mounted — a quiet line, like a settled tool row. */
function ConnectedRow({ platform, conn }: { platform: ChannelPlatformDef; conn: ChannelConnection }) {
  const t = useT();
  const chatUrl = channelChatUrl(conn);
  const bot = channelBotLabel(conn);
  return (
    <div
      data-tool-card="true"
      data-tool-name="request_channel"
      data-tool-status="connected"
      className="agent-os-tool-row"
    >
      <div className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11.5px] leading-none">
        <ChevronRight className="size-3 shrink-0 text-muted-foreground/70" />
        <span className="size-2 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
        <span className="agent-os-tool-row-name shrink-0 font-medium text-foreground/80">
          {t("Connected")}
        </span>
        <span className="shrink-0 text-[10.5px] text-muted-foreground">{platform.name}</span>
        {bot ? <span className="min-w-0 truncate text-[10.5px] text-muted-foreground/80">{bot}</span> : null}
        {chatUrl ? (
          <a
            href={chatUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-auto inline-flex shrink-0 items-center gap-0.5 text-[10.5px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            {t("Open in {platform}", { platform: platform.name })}
            <ArrowUpRight className="size-3" />
          </a>
        ) : null}
      </div>
    </div>
  );
}

function StatusPill({ status }: { status: string | undefined }) {
  const t = useT();
  if (status === "active") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-400">
        <i className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
        {t("Connected")}
      </span>
    );
  }
  if (status === "error") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-amber-500/10 px-2 py-0.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-400">
        <i className="size-1.5 rounded-full bg-amber-500" aria-hidden="true" />
        {t("Connection error")}
      </span>
    );
  }
  return null;
}

function QuietRow({ tone, children }: { tone: "busy" | "warn"; children: React.ReactNode }) {
  return (
    <div
      data-tool-card="true"
      data-tool-name="request_channel"
      data-tool-status={tone === "warn" ? "err" : "pending"}
      className="agent-os-tool-row"
    >
      <div className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11.5px] leading-none">
        <ChevronRight className="size-3 shrink-0 text-muted-foreground/70" />
        {tone === "warn" ? (
          <ShieldAlert className="size-3 shrink-0 text-amber-600 dark:text-amber-400" />
        ) : (
          <Loader2 className="size-3 shrink-0 animate-spin text-muted-foreground" />
        )}
        <span className="min-w-0 truncate text-muted-foreground">{children}</span>
      </div>
    </div>
  );
}
