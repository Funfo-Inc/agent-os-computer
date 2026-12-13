"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { isLocalEdition } from "@/lib/local-edition";
import { agentsKeys, settingsKeys } from "@/lib/query/keys";

import { withChannelSettings, type ChannelSettingsPatch } from "./channel-settings-patch";

/**
 * The connect/poll/disconnect logic behind an agent's messaging channels,
 * shared by the agent's Channels tab (`AgentChannels`) and the in-chat
 * channel card (`request_channel`). Both surfaces drive the same
 * `/api/agents/:id/channels` routes through this hook, so there is one copy
 * of the Slack OAuth + App-Config chain, the Lark scan-to-create QR, and the
 * LINE / Teams / phone credential pastes.
 *
 * The listing rides React Query (`agentsKeys.channels`), so the tab and every
 * card in a transcript share one cached read and a connect on either surface
 * shows on both. Completion lands on the agent computer, not here — after a
 * Slack consent window or a Lark QR the hook polls the reconciling GET until
 * the connection leaves `pending`.
 */

export type ChannelConnection = {
  platform: string;
  status: string;
  displayName: string | null;
  externalAppId: string | null;
  updatedAt: string | null;
  qrUrl?: string | null;
  /** Lark only: seconds the live QR stays valid (from when it was generated). */
  expireIn?: number | null;
  /** Provider failure detail, shown under the card when status is `error`. */
  lastError?: string | null;
  /** Lark only: the agent computer is still retrying this failure by itself. */
  retrying?: boolean;
  /** Lark/Slack: the connected bot app's avatar, as shown inside the platform. */
  avatarUrl?: string | null;
  /** Lark only: which brand the app lives on — "lark" | "feishu". */
  domain?: string | null;
  /** Lark/Slack: who connected it (the connecting member's email). */
  connectedBy?: string | null;
  /** Slack only: the workspace the app is installed in (displayName is the bot). */
  teamName?: string | null;
  /** LINE / iMessage: who may DM the agent — "paired" | "open". */
  dmPolicy?: string | null;
  /** LINE / iMessage, open to anyone: the agent may run commands for visitors. */
  visitorCommands?: boolean;
  /** LINE only: the agent answers @-mentions in LINE groups the account is in. */
  groups?: boolean;
  /**
   * Slack only: a mention in a channel brings the channel's recent messages
   * with it. Absent when the agent computer has no such setting yet.
   */
  channelMessages?: boolean;
  /** LINE/Teams: the webhook URL for manual console/portal setup. */
  webhookUrl?: string | null;
  /** iMessage only: "shared" (Photon's shared pool, a number per person) | "dedicated". */
  lineType?: string | null;
  /** Teams only: the bot app's Entra tenant id. */
  tenantId?: string | null;
  /** Teams only: "SingleTenant" | "MultiTenant". */
  appType?: string | null;
  /** Discord only: the bot's "add to server" link. */
  inviteUrl?: string | null;
  /** WeChat only: the scan wants the number WeChat shows on the phone. */
  needsCode?: boolean;
  /** WeChat only: the last number typed was wrong. */
  codeRejected?: boolean;
  /** WeChat only: scanned, waiting for the phone to confirm. */
  scanned?: boolean;
};

/** Status of THIS AGENT's Slack App-Config pair; `null` = agent computer asleep / unknown. */
export type SlackConfigStatus = {
  configured: boolean;
  updatedAt: string | null;
  source: "agent" | "workspace" | null;
  /** A workspace-default token exists (Settings → Keychain), set or not for this agent. */
  workspaceConfigured: boolean;
};

/**
 * Where a pasted Slack App Configuration token is saved: on this agent only
 * (the supported shape), or as the agent computer default in Settings →
 * Keychain that every agent without its own token falls back to (owners and
 * admins only). One or the other — Slack refresh tokens are single-use, so the
 * same paste can't seed both.
 */
export type SlackTokenScope = "agent" | "workspace";

export type ChannelPlatformDef = {
  id: string;
  name: string;
  blurb: string;
  /** Official brand icon under /public/logo — unmodified, per vendor brand guidelines. */
  img: string;
  /**
   * OAuth (Slack) opens a consent window; QR (Lark, WeChat) shows a scan code inline;
   * form (LINE) collects pasted platform credentials inline.
   */
  flow: "oauth" | "qr" | "form";
  /** Extra note shown under the card (e.g. Lark's always-on cost implication). */
  note?: string;
};

export const CHANNEL_PLATFORMS: ChannelPlatformDef[] = [
  {
    id: "slack",
    name: "Slack",
    blurb: "Let this agent receive DMs and @mentions in Slack channels it's invited to.",
    img: "/logo/slack.jpg",
    flow: "oauth",
    note: "After installing, invite the agent to a channel (/invite @agent) — it replies to @mentions there, and to direct messages without an invite.",
  },
  {
    id: "lark",
    name: "Lark",
    blurb: "Let this agent receive DMs and @mentions in Lark / Feishu.",
    img: "/logo/lark.png",
    flow: "qr",
    note: isLocalEdition() ? "This agent answers while the app is running and this computer is awake." : "Lark listens over a live connection, so connecting keeps this agent computer always-on (it won't scale to zero). Scale-to-zero turns back on once no agent here needs a live connection.",
  },
  {
    id: "voice",
    name: "Phone",
    blurb: "Give this agent a phone number and let it answer calls, speaking and listening in real time.",
    img: "/logo/phone.svg",
    flow: "form",
    note: "A call can't wait for a cold start, so connecting keeps this agent computer always-on (it won't scale to zero). Scale-to-zero turns back on once no agent here needs a live connection.",
  },
  {
    id: "line",
    name: "LINE",
    blurb: "Let people chat 1-on-1 with this agent on LINE, and let it send LINE notifications.",
    img: "/logo/line.jpg",
    flow: "form",
    note: "After the agent computer has been idle, the first LINE message can take a little longer while the agent computer wakes up — keep webhook redelivery ON in the LINE console so it is retried automatically.",
  },
  {
    id: "imessage",
    name: "iMessage",
    blurb: "Let people text this agent 1-on-1 over iMessage, through your Photon project.",
    img: "/logo/imessage.svg",
    flow: "form",
    note: "After the agent computer has been idle, the first text takes a little longer while it wakes up. Photon retries a text for only a few minutes, so keep this agent computer always on if people text it at any hour.",
  },
  {
    id: "email",
    name: "Email",
    blurb: "Give this agent an email address anyone can write to, through your AgentMail account.",
    img: "/logo/agentmail.png",
    flow: "form",
    note: "While the agent computer is asleep, email waits: AgentMail retries for about a day and the agent answers once it wakes. Keep this agent computer always on for prompt replies.",
  },
  {
    id: "wechat",
    name: "WeChat",
    blurb: "Chat with this agent from your own WeChat, through WeChat's ClawBot.",
    img: "/logo/wechat.svg",
    flow: "qr",
    note: "Turn on ClawBot in WeChat first (Me → Settings → Plugins → ClawBot; it is still rolling out, so you may not see it yet). Scan with your own WeChat: the agent treats that chat as you, with your access to other agents, tasks and Projects. WeChat delivers messages over a live connection, so connecting keeps this agent computer always-on.",
  },
  {
    id: "discord",
    name: "Discord",
    blurb: "Let this agent answer @mentions in your Discord servers and direct messages.",
    img: "/logo/discord.svg",
    flow: "form",
    note: "Discord delivers messages over a live connection, so connecting keeps this agent computer always-on (it won't scale to zero). Scale-to-zero turns back on once no agent here needs a live connection.",
  },
  {
    id: "teams",
    name: "Microsoft Teams",
    blurb: "Let this agent receive DMs and @mentions in Teams channels and group chats.",
    img: "/logo/teams.png",
    flow: "form",
    note: "After the agent computer has been idle, the first Teams message can take a little longer while the agent computer wakes up.",
  },
];

/**
 * The chat apps a local edition can connect: the ones whose connection the
 * agent computer opens itself (Slack, Lark and Discord sockets, WeChat's poll).
 * Every other app delivers messages to a public address, and a computer at
 * home has none, so those wait for the link to Agent OS Cloud
 * (docs/integrations/channels.md says which transport each one uses).
 */
const LOCAL_EDITION_CHANNELS: ReadonlySet<string> = new Set(["slack", "lark", "discord", "wechat"]);

/** Whether this chat app can receive messages on a computer with no public address. */
export function channelWorksWithoutPublicAddress(platformId: string): boolean {
  return LOCAL_EDITION_CHANNELS.has(platformId);
}

export function channelPlatformById(id: string): ChannelPlatformDef | null {
  return CHANNEL_PLATFORMS.find((platform) => platform.id === id) ?? null;
}

/** Platforms connected by pasting credentials into an inline form. */
export type CredentialPlatform = "slack" | "line" | "imessage" | "email" | "discord" | "teams" | "voice";

/** What a connect attempt came to — the caller decides what the UI shows next. */
export type ChannelConnectOutcome =
  /** Started (OAuth window / QR) or finished; the hook is polling for completion. */
  | "started"
  /** Slack has no App-Config token for this agent yet: show the setup form. */
  | "slack-setup"
  | "failed";

type ChannelsListing = {
  channels: ChannelConnection[];
  /** The messaging endpoint a Teams bot registration must point at. */
  teamsWebhookUrl: string | null;
};

const POLL_INTERVAL_MS = 3_000;
/** ~3 min at 3s: long enough for a consent window or a phone scan. */
const POLL_MAX_TICKS = 60;

export function useAgentChannels(agentId: string, options: { enabled?: boolean } = {}) {
  const enabled = options.enabled ?? true;
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const base = `/api/agents/${encodeURIComponent(agentId)}/channels`;
  const listingKey = React.useMemo(
    () => agentsKeys.channels(workspaceSlug || undefined, agentId),
    [workspaceSlug, agentId],
  );
  const slackConfigKey = React.useMemo(
    () => agentsKeys.channelSlackConfig(workspaceSlug || undefined, agentId),
    [workspaceSlug, agentId],
  );

  const listing = useQuery({
    queryKey: listingKey,
    enabled: enabled && Boolean(agentId),
    queryFn: async ({ signal }): Promise<ChannelsListing> => {
      const res = await apiFetch(base, { cache: "no-store", signal });
      if (!res.ok) throw new Error(`channels fetch ${res.status}`);
      const body = (await res.json()) as {
        channels?: ChannelConnection[];
        teamsWebhookUrl?: string | null;
      };
      return {
        channels: Array.isArray(body.channels) ? body.channels : [],
        teamsWebhookUrl: typeof body.teamsWebhookUrl === "string" ? body.teamsWebhookUrl : null,
      };
    },
  });

  // THIS AGENT's Slack App-Config status. `null` means "unknown" — the agent
  // computer was asleep or too old to answer — in which case Connect stays
  // enabled and lets the runtime say so, rather than prompting setup that may
  // be done. Failures are non-fatal for the same reason.
  const slackConfigQuery = useQuery({
    queryKey: slackConfigKey,
    enabled: enabled && Boolean(agentId) && !isLocalEdition(),
    queryFn: async ({ signal }): Promise<SlackConfigStatus | null> => {
      try {
        const res = await apiFetch(`${base}/slack-config`, { cache: "no-store", signal });
        if (!res.ok) return null;
        const body = (await res.json()) as { config?: SlackConfigStatus | null };
        return body.config ?? null;
      } catch (err) {
        if ((err as { name?: string }).name === "AbortError") throw err;
        return null;
      }
    },
  });

  const setSlackConfig = React.useCallback(
    (config: SlackConfigStatus | null) => {
      queryClient.setQueryData(slackConfigKey, config);
    },
    [queryClient, slackConfigKey],
  );

  const connections = React.useMemo(() => listing.data?.channels ?? [], [listing.data]);
  const byPlatform = React.useMemo(() => {
    const map = new Map<string, ChannelConnection>();
    for (const conn of connections) map.set(conn.platform, conn);
    return map;
  }, [connections]);

  // Platform failures mark that platform's card, including when a request
  // finishes after its dialog closed. Listing failures stay at page level.
  const [actionError, setActionError] = React.useState<{
    platform: string;
    message: string;
  } | null>(null);
  const [busyPlatform, setBusyPlatform] = React.useState<string | null>(null);
  // Set when a connect's poll loop gives up while still pending (abandoned
  // OAuth window / un-scanned QR), so the card can stop looking busy.
  const [pollTimedOut, setPollTimedOut] = React.useState(false);
  // The last Slack consent URL — browsers may block the window a connect
  // opens after an await, so the UI keeps a link to open it by hand.
  const [authorizationUrl, setAuthorizationUrl] = React.useState<string | null>(null);

  const failPlatform = React.useCallback((platform: string, err: unknown) => {
    setActionError({ platform, message: err instanceof Error ? err.message : String(err) });
  }, []);
  /** Clear before a new attempt so a stale message never reads as the result. */
  const clearError = React.useCallback(() => setActionError(null), []);

  const refresh = React.useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: listingKey, exact: true });
    // The LINE connection card (the `line` lane: composer chip, Connections
    // tab, in-chat card) reads the same row, so a connect or disconnect here
    // must flip it too. Prefix match: the cached key ends with the tenant id.
    await queryClient.invalidateQueries({
      queryKey: settingsKeys.runtime(`connections:line:${agentId}`),
    });
  }, [queryClient, listingKey, agentId]);

  /**
   * Write a setting the agent computer just accepted into the cached listing.
   * A connected card reads its starting values from that listing every time
   * its dialog opens, so a save that skipped this showed the old choice again.
   */
  const applySavedSettings = React.useCallback(
    (platform: string, patch: ChannelSettingsPatch) => {
      queryClient.setQueryData<ChannelsListing>(listingKey, (current) =>
        withChannelSettings(current, platform, patch),
      );
    },
    [queryClient, listingKey],
  );

  // --- Completion polling ---------------------------------------------------
  const pollRef = React.useRef<number | null>(null);
  const stopPolling = React.useCallback(() => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);
  const [polling, setPolling] = React.useState(false);
  // When the current poll started — only a listing read that lands AFTER it
  // may end the poll early (the pre-connect snapshot has no pending row yet).
  const [pollStartedAt, setPollStartedAt] = React.useState(0);
  const startPolling = React.useCallback(() => {
    stopPolling();
    setPollTimedOut(false);
    setPolling(true);
    setPollStartedAt(Date.now());
    let ticks = 0;
    pollRef.current = window.setInterval(() => {
      ticks += 1;
      void refresh();
      if (ticks >= POLL_MAX_TICKS) {
        stopPolling();
        setPolling(false);
        setPollTimedOut(true);
      }
    }, POLL_INTERVAL_MS);
  }, [refresh, stopPolling]);
  React.useEffect(() => stopPolling, [stopPolling]);
  // Nothing left to wait for once no connection is pending — stop early
  // instead of re-reading for the full three minutes.
  const anyPending = connections.some((conn) => conn.status === "pending");
  const listingUpdatedAt = listing.dataUpdatedAt;
  React.useEffect(() => {
    if (!polling || anyPending || listingUpdatedAt <= pollStartedAt) return;
    stopPolling();
    setPolling(false);
  }, [anyPending, listingUpdatedAt, pollStartedAt, polling, stopPolling]);

  // --- QR lifetime ------------------------------------------------------------
  // qrUrl → absolute expiry (ms). Stamped once, the first time a QR is seen,
  // so its remaining lifetime doesn't reset on every poll.
  const qrExpiryRef = React.useRef<Map<string, number>>(new Map());
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    for (const conn of connections) {
      if (conn.qrUrl && conn.expireIn && !qrExpiryRef.current.has(conn.qrUrl)) {
        qrExpiryRef.current.set(conn.qrUrl, Date.now() + conn.expireIn * 1_000);
      }
    }
  }, [connections]);
  // Tick once a second only while a QR is on screen, so its expiry lands
  // between the 3s polls.
  const hasPendingQr = connections.some(
    (conn) => conn.status === "pending" && Boolean(conn.qrUrl),
  );
  React.useEffect(() => {
    if (!hasPendingQr) return;
    const id = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, [hasPendingQr]);
  const qrExpired = React.useCallback(
    (qrUrl: string | null | undefined): boolean => {
      if (!qrUrl) return false;
      const expiresAt = qrExpiryRef.current.get(qrUrl);
      return expiresAt !== undefined && now > expiresAt;
    },
    [now],
  );

  // --- Actions ----------------------------------------------------------------
  const connect = React.useCallback(
    async (
      platformId: string,
      options: {
        /**
         * Slack: can people DM the bot? Written into the app's Slack settings.
         * Omitted, a reconnect keeps what the app has in Slack now.
         */
        directMessages?: boolean;
      } = {},
    ): Promise<ChannelConnectOutcome> => {
      const platform = channelPlatformById(platformId);
      if (!platform) return "failed";
      setBusyPlatform(platform.id);
      clearError();
      try {
        const res = await apiFetch(base, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            platform: platform.id,
            returnUrl: window.location.href,
            ...(platform.id === "slack" && typeof options.directMessages === "boolean"
              ? { directMessages: options.directMessages }
              : {}),
          }),
        });
        const body = (await res.json().catch(() => null)) as
          | { authorizationUrl?: string; error?: string; code?: string }
          | null;
        if (!res.ok) {
          // No Slack App-Config token for this agent yet. That's a setup step,
          // not a failure — the caller opens the form instead of reporting an
          // error the user can't act on.
          if (body?.code === "slack_not_configured") {
            setSlackConfig({
              configured: false,
              updatedAt: null,
              source: null,
              workspaceConfigured: false,
            });
            return "slack-setup";
          }
          throw new Error(body?.error ?? `connect failed ${res.status}`);
        }
        // Slack returns an OAuth URL to open; Lark surfaces a QR via the polled
        // GET (no window). Both then poll until the connection goes active.
        if (platform.flow === "oauth" && body?.authorizationUrl) {
          setAuthorizationUrl(body.authorizationUrl);
          window.open(body.authorizationUrl, "_blank", "noopener,noreferrer");
        }
        startPolling();
        await refresh();
        return "started";
      } catch (err) {
        failPlatform(platform.id, err);
        return "failed";
      } finally {
        setBusyPlatform(null);
      }
    },
    [apiFetch, base, clearError, failPlatform, refresh, setSlackConfig, startPolling],
  );

  /**
   * LINE / iMessage / Discord / Teams / phone inline credential forms. Registration is synchronous
   * — the agent computer validated the credentials with the platform, so a
   * successful POST means the channel is live and there is nothing to poll.
   */
  const connectWithCredentials = React.useCallback(
    async (platform: CredentialPlatform, payload: Record<string, unknown>) => {
      setBusyPlatform(platform);
      clearError();
      try {
        const res = await apiFetch(base, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ platform, ...payload }),
        });
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        if (!res.ok) throw new Error(body?.error ?? `connect failed ${res.status}`);
        if (platform === "slack") startPolling();
        await refresh();
        return true;
      } catch (err) {
        failPlatform(platform, err);
        return false;
      } finally {
        setBusyPlatform(null);
      }
    },
    [apiFetch, base, clearError, failPlatform, refresh, startPolling],
  );

  /**
   * Save a Slack App Configuration refresh token, then — when this agent still
   * needs an app — flow straight into the OAuth connect so the user doesn't
   * press Connect a second time. Saving verifies the token with Slack, so a
   * success means the connect can actually mint the app. `"save-failed"` =
   * the token itself was rejected (keep the form open); anything else means
   * it was saved, followed by the chained connect's outcome.
   */
  const saveSlackConfig = React.useCallback(
    async (
      refreshToken: string,
      scope: SlackTokenScope = "agent",
      connectOptions: { directMessages?: boolean } = {},
    ): Promise<ChannelConnectOutcome | "save-failed"> => {
      setBusyPlatform("slack");
      clearError();
      try {
        // The agent computer default lives behind its own owner/admin route
        // (Settings → Keychain); the per-agent slot behind this agent's.
        const res = await apiFetch(
          scope === "workspace" ? "/api/channels/slack-config" : `${base}/slack-config`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ refreshToken }),
          },
        );
        const body = (await res.json().catch(() => null)) as
          | { config?: Partial<SlackConfigStatus>; error?: string }
          | null;
        if (!res.ok) throw new Error(body?.error ?? `Slack setup failed ${res.status}`);
        // The workspace route answers with the workspace slot's status, not
        // this agent's — restate it as what this agent now rides on.
        setSlackConfig(
          scope === "workspace"
            ? {
                configured: true,
                updatedAt: body?.config?.updatedAt ?? null,
                source: "workspace",
                workspaceConfigured: true,
              }
            : {
                configured: true,
                updatedAt: null,
                source: "agent",
                workspaceConfigured: false,
                ...body?.config,
              },
        );
      } catch (err) {
        failPlatform("slack", err);
        return "save-failed";
      } finally {
        setBusyPlatform(null);
      }
      // Only chain into OAuth when this agent still needs an app. Replacing the
      // token on an already-connected agent is housekeeping (the next re-connect
      // updates the same app) — minting it a second Slack app would be wrong.
      const slack = byPlatform.get("slack");
      if (slack?.status === "active" || slack?.status === "pending") return "started";
      return connect("slack", connectOptions);
    },
    [apiFetch, base, byPlatform, clearError, connect, failPlatform, setSlackConfig],
  );

  const removeSlackConfig = React.useCallback(async () => {
    setBusyPlatform("slack");
    clearError();
    try {
      const res = await apiFetch(`${base}/slack-config`, { method: "DELETE" });
      const body = (await res.json().catch(() => null)) as
        | { config?: SlackConfigStatus; error?: string }
        | null;
      if (!res.ok) throw new Error(body?.error ?? `Slack setup removal failed ${res.status}`);
      setSlackConfig(
        body?.config ?? {
          configured: false,
          updatedAt: null,
          source: null,
          workspaceConfigured: false,
        },
      );
    } catch (err) {
      failPlatform("slack", err);
    } finally {
      setBusyPlatform(null);
    }
  }, [apiFetch, base, clearError, failPlatform, setSlackConfig]);

  const disconnect = React.useCallback(
    async (platform: string) => {
      setBusyPlatform(platform);
      clearError();
      setPollTimedOut(false);
      try {
        const res = await apiFetch(`${base}?platform=${encodeURIComponent(platform)}`, {
          method: "DELETE",
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `disconnect failed ${res.status}`);
        }
        stopPolling();
        setPolling(false);
        if (platform === "slack") setAuthorizationUrl(null);
        await refresh();
      } catch (err) {
        failPlatform(platform, err);
      } finally {
        setBusyPlatform(null);
      }
    },
    [apiFetch, base, clearError, failPlatform, refresh, stopPolling],
  );

  const listingError =
    listing.error instanceof Error ? listing.error.message : listing.error ? String(listing.error) : null;

  return {
    connections,
    byPlatform,
    teamsWebhookUrl: listing.data?.teamsWebhookUrl ?? null,
    /** True until the first listing read settles. */
    loading: listing.isPending,
    /** A failure: a platform action's (with `errorPlatform`) or the listing's. */
    error: actionError?.message ?? listingError,
    /** Which platform `error` belongs to; null for a listing failure. */
    errorPlatform: actionError?.platform ?? null,
    busyPlatform,
    slackConfig: slackConfigQuery.data ?? null,
    pollTimedOut,
    /** Polling for a connect's completion right now. */
    polling,
    authorizationUrl,
    qrExpired,
    refresh,
    applySavedSettings,
    startPolling,
    failPlatform,
    clearError,
    connect,
    connectWithCredentials,
    saveSlackConfig,
    removeSlackConfig,
    disconnect,
  };
}
