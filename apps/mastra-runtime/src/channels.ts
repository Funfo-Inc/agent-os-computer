// Per-agent messaging-channel resolver.
//
// Mirrors `resolveToolsByName` (tools.ts): turns an agent's stored
// `channels` config into a Mastra `ChannelConfig` (the per-agent
// `new Agent({ channels })` mechanism — distinct from the Mastra-instance-level
// `ChannelProvider` used for Slack). Today this resolves the Lark/Feishu
// WebSocket adapter; Teams and other adapters slot in here the same way.
// (The public web chat widget is served by the serverless API lane in the
// control plane, NOT by a runtime channel adapter.)
//
// Credentials come LIVE from `process.env` (populated by the runtime secret
// store on boot and on patch — see secrets.ts `lark` namespace), NOT from a
// boot-time env snapshot: a tenant registers their Lark app AFTER the runtime
// boots, so `loadEnv()`'s snapshot would be stale. `reloadAgents()` runs after
// the secret patch, and `buildAgents` (→ here) reads the fresh `process.env`.
//
// Lark creds are PER-AGENT: every scan-to-create mints a distinct Lark app, so
// each agent stores its own `LARK_APP_ID__<slug>` / `LARK_APP_SECRET__<slug>`
// (a single global slot would let a second agent's registration overwrite the
// first's, making both bots answer the same DMs). The legacy un-suffixed
// `LARK_APP_ID` / `LARK_APP_SECRET` remain as a fallback so a tenant connected
// before this change keeps working without re-scanning.

import { randomUUID } from "node:crypto";
import { createDiscordAdapter } from "@chat-adapter/discord";
import { createSlackAdapter, type SlackAdapterConfig } from "@chat-adapter/slack";
import { createTeamsAdapter } from "@chat-adapter/teams";
import { createLarkAdapter } from "@larksuite/vercel-chat-adapter";
import type {
  AgentChannels,
  ChannelConfig,
  ChannelHandler,
  ChannelHandlers,
} from "@mastra/core/channels";
import type { MastraCompositeStore } from "@mastra/core/storage";

import { createAdapterAttachmentHydrator } from "./adapter-attachments.js";
import { AGENTOS_PLATFORM, createAgentOsAdapter, type AgentOsInbound } from "./agentos-adapter.js";
import { AGENTOS_INSTRUCTIONS_KEY, AGENTOS_TURN_KEY } from "./agentos-turns.js";
import { AGENTOS_TURN_ID_KEY } from "./turn-usage.js";
import type { AgentOsEdition } from "./edition.js";
import type { AgentChannelConfig } from "./agents.js";
import { createReactionAck } from "./channel-ack.js";
import { noteChannelMessageArrival } from "./channel-arrivals.js";
import { noteSenderWords } from "./sender-words.js";
import { formatChannelError, patchChannelErrorPosts, rememberThreadLocale, threadLocale } from "./channel-error-copy.js";
import { installChannelDispatch } from "./channel-dispatch.js";
import { channelMirrorHandlers } from "./channel-mirror.js";
import type { PromptLocale } from "./prompt-locale.js";
import { createSlackChannelContext, type FetchSlackChannelMessages } from "./slack-channel-context.js";
import { WorkspaceSlackSocketAdapter } from "./slack-socket-adapter.js";
import { patchSlackBlocks } from "./slack-question-form.js";
import { createSlackAnswerHandler, type SlackActionEvent } from "./slack-questions.js";
import { channelGroupResource } from "./group-memory.js";
import {
  clearDiscordConnectError,
  discordGatewayLogger,
  guardDiscordGateway,
} from "./discord-gateway.js";
import { DISCORD_API, discordSecretKeys } from "./discord-register.js";
import {
  clearWechatConnectError,
  createWechatAdapter,
  wechatSecretKeys,
  wechatStateFile,
} from "./wechat-adapter.js";
import { channelMemberLookup, withChannelMember } from "./channel-member.js";
import { createLarkAttachmentHydrator, type HydratableMessage } from "./lark-attachments.js";
import { describeLarkError, isPermanentLarkConnectFailure, larkConnectErrorMessage } from "./lark-connect-error.js";
import { larkSecretKeys } from "./lark-secret-keys.js";
import { stripFontTags } from "./lark-card.js";
import { runtimeRoot } from "./config.js";
import {
  conversationThreadProxy,
  createFileGroupMarkerStore,
  createLarkGroupThread,
  groupContextLimitsFromEnv,
  larkConversationThreadId,
  type HistoryPage,
} from "./lark-group-thread.js";
import { resolveLarkChatMemberNames } from "./lark-chat-members.js";
import { listLarkThreadMessages } from "./lark-thread-history.js";
import { resolveLarkSenderProfile } from "./lark-user-profile.js";
import { createEmailAdapter, emailSecretKeys } from "./email-adapter.js";
import { createImessageAdapter, imessageSecretKeys } from "./imessage-adapter.js";
import { withImessagePairingGate } from "./imessage-pairing.js";
import { createLineAdapter, holdLineRepliesPerTurn, isLineGroupChatId, lineSecretKeys } from "./line-adapter.js";
import { recordLineFollower } from "./line-followers.js";
import { createFileLineGroupLog, removeLineGroupLogs } from "./line-group-log.js";
import { createLineGroupThread } from "./line-group-thread.js";
import { forgetUnsentLineMessage } from "./line-unsend.js";
import { withLinePairingGate } from "./line-pairing.js";
import { activeLinePause, saveLineChatNote, unsentLineReplyNoter, withLineHandoverGate } from "./line-pause.js";
import { registerLineReplies } from "./line-steer.js";
import { createLineTurnFailures, type LineTurnFailures } from "./line-turn-failure.js";
import {
  outboundFileBuffer,
  outboundFileExtension,
  type OutboundFile,
} from "./outbound-files.js";
import { installLiveCards } from "./live-card.js";
import { installReplyButtons } from "./reply-buttons.js";

// Patch AgentChannels once at module load: inbound dispatch returns once the
// message is accepted, DMs steer the running turn, group mentions queue.
installChannelDispatch();
// …every channel turn's reply can carry link buttons (reply-buttons.ts)…
installReplyButtons();
// …and a Lark turn renders as one live card (live-card.ts).
installLiveCards();

type LarkAdapter = ReturnType<typeof createLarkAdapter>;

/**
 * Last Lark WS connect failure per agent slug, recorded by the crash guard
 * below. Cleared whenever the agent's channels are rebuilt (so a fixed config
 * self-heals on reload) and on a successful connect. Server route
 * `GET /admin/channels/lark/register` reports it as a synthetic `error`
 * registration, which the control plane's reconcile maps to the mirror's
 * `lastError`; `retrying` says the guard is still trying by itself.
 */
const larkConnectErrors = new Map<string, { message: string; retrying: boolean }>();

export function getLarkConnectError(agentSlug: string): string | null {
  return larkConnectErrors.get(agentSlug)?.message ?? null;
}

export function isLarkConnectRetrying(agentSlug: string): boolean {
  return larkConnectErrors.get(agentSlug)?.retrying === true;
}

/** Each agent's live guard, so one bot can be retried without touching the others. */
type SocketConnection = { reconnect: () => Promise<boolean>; isConnected: () => boolean };
const larkConnections = new Map<string, SocketConnection>();
const slackSocketConnections = new Map<string, SocketConnection>();
const slackSocketErrors = new Map<string, { message: string; retrying: boolean }>();

export function slackSocketStatus(agentSlug: string): { connected: boolean; error: string | null } {
  return {
    connected: slackSocketConnections.get(agentSlug)?.isConnected() === true,
    error: slackSocketErrors.get(agentSlug)?.message ?? null,
  };
}

/**
 * Try this agent's Lark connection again now, on the credentials it already has.
 * `null` when no Lark adapter is running for the agent. Exported for the
 * `POST /admin/channels/lark/reconnect` route.
 */
export async function reconnectLarkChannel(
  agentSlug: string,
): Promise<{ connected: boolean; error: string | null; retrying: boolean } | null> {
  const connection = larkConnections.get(agentSlug);
  if (!connection) return null;
  const connected = await connection.reconnect();
  return {
    connected,
    error: getLarkConnectError(agentSlug),
    retrying: isLarkConnectRetrying(agentSlug),
  };
}

/**
 * Waits between automatic reconnect attempts. The last one repeats until the
 * connection comes back: a Lark outage can outlast any fixed number of tries,
 * and nobody may be watching to press Reconnect.
 */
const SOCKET_CONNECT_RETRY_DELAYS_MS = [5_000, 15_000, 30_000, 60_000, 120_000, 300_000];

/**
 * ±20%, so bots that failed together don't all come back in the same instant.
 * Every bot on a computer connects at once at boot, and all computers share one
 * egress IP.
 */
function socketRetryDelayMs(delays: readonly number[], failures: number): number {
  const base = delays[Math.min(failures, delays.length - 1)]!;
  return Math.round(base * (0.8 + Math.random() * 0.4));
}

/**
 * Make a Lark connect failure survivable, and a Lark disconnect reliable.
 *
 * Connect: the adapter opens its WebSocket inside `initialize()` (it has no
 * `startGatewayListener`, so Mastra's reconnecting gateway loop never wraps
 * it), and Mastra calls `void agentChannels.initialize(mastra)` fire-and-forget
 * with no catch — so a connect rejection (e.g. Lark 1000040351 "Incorrect
 * domain name") used to escape as an unhandled rejection and Node killed the
 * process, crash-looping the container and 503ing the whole tenant. Catch it
 * here instead: the agent keeps running without the channel, and the failure
 * is surfaced via `getLarkConnectError`.
 *
 * Retry: nothing else retries, so one 503 at boot used to leave a bot offline
 * until the next reload (2026-11-03, 14 of 15 bots connected). Temporary failures
 * are retried here in the background; the first attempt still settles
 * `initialize()` so channel startup never waits on Lark. Calling the adapter's
 * `initialize()` again is safe: it builds a new SDK channel each time, and a
 * failed one leaves no socket behind (no identity = no WSClient, a handshake
 * timeout force-closes it, and `onError` only fires on a terminal failure).
 *
 * Disconnect: the SDK channel's `disconnect()` starts with
 * `if (!this.connected) return` and `connected` only flips after the
 * WebSocket handshake completes — so a `disconnect()` that lands while
 * `initialize()` is still in flight (a reload following another reload within
 * a second, e.g. an editor mutation racing a membership sync) is a silent
 * no-op: the handshake then completes and the socket lives on, orphaned, its
 * inbound handler still bound to the ousted AgentChannels. Lark load-balances
 * events across every live socket of the app, so the stale instance keeps
 * answering (with stale instructions) and every render posts once per
 * instance — the 4× duplicated replies seen on 2026-09-02. Make disconnect
 * wait for the in-flight initialize first, and stop any retry still waiting.
 * Exported for tests.
 */
export function guardLarkConnect(
  adapter: LarkAdapter,
  agentSlug: string,
  retryDelaysMs: readonly number[] = SOCKET_CONNECT_RETRY_DELAYS_MS,
): LarkAdapter {
  return guardSocketConnect(adapter, "lark", agentSlug, retryDelaysMs);
}

// Both adapters open their connection in initialize(). A failed handshake must
// stay on this channel, and a reload must retire even a still-opening socket.
function guardSocketConnect<T extends Pick<LarkAdapter, "initialize" | "disconnect">>(
  adapter: T,
  platform: "lark" | "slack",
  agentSlug: string,
  retryDelaysMs: readonly number[] = SOCKET_CONNECT_RETRY_DELAYS_MS,
): T {
  const connections = platform === "lark" ? larkConnections : slackSocketConnections;
  const errors = platform === "lark" ? larkConnectErrors : slackSocketErrors;
  type Chat = Parameters<LarkAdapter["initialize"]>[0];
  const initialize = adapter.initialize.bind(adapter);
  const disconnect = adapter.disconnect.bind(adapter);
  let inflight: Promise<void> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;
  let connected = false;
  let failures = 0;
  let lastChat: Chat | null = null;

  const cancelRetry = () => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
  };

  const attemptConnect = async (chat: Chat): Promise<void> => {
    cancelRetry();
    const attempt = (async () => {
      try {
        await initialize(chat);
        connected = true;
        failures = 0;
        // After a reload this adapter's slug belongs to its replacement.
        if (!closed) errors.delete(agentSlug);
      } catch (err) {
        connected = false;
        if (closed) return;
        const retrying = platform === "slack" || !isPermanentLarkConnectFailure(err);
        const message = platform === "lark" ? larkConnectErrorMessage(err)
          : "Slack could not open the connection. Check Socket Mode and the app-level token in your Slack app.";
        errors.set(agentSlug, { message, retrying });
        const delayMs = retrying ? socketRetryDelayMs(retryDelaysMs, failures) : null;
        failures += 1;
        console.error(
          `[channels] ${platform} connect failed for agent ${agentSlug}; ${
            delayMs === null ? "not retrying until reconnected" : `retrying in ${Math.round(delayMs / 1000)}s`
          }: ${platform === "lark" ? describeLarkError(err) : message}`,
        );
        if (delayMs !== null) {
          retryTimer = setTimeout(() => {
            retryTimer = null;
            void attemptConnect(chat);
          }, delayMs);
          retryTimer.unref?.();
        }
      }
    })();
    inflight = attempt;
    try {
      await attempt;
    } finally {
      if (inflight === attempt) inflight = null;
    }
  };

  const connection = {
    isConnected: () => connected,
    reconnect: async (): Promise<boolean> => {
      if (inflight) await inflight;
      if (connected || closed || !lastChat) return connected;
      failures = 0;
      await attemptConnect(lastChat);
      return connected;
    },
  };

  adapter.initialize = async (chat) => {
    if (closed) return;
    lastChat = chat;
    connections.set(agentSlug, connection);
    await attemptConnect(chat);
  };
  adapter.disconnect = async () => {
    closed = true;
    cancelRetry();
    if (connections.get(agentSlug) === connection) {
      connections.delete(agentSlug);
      if (platform === "slack") errors.delete(agentSlug);
    }
    // `attempt` never rejects (errors are caught above), so this only waits.
    if (inflight) await inflight;
    await disconnect();
  };
  return adapter;
}

/**
 * Disconnect every channel adapter attached to an AgentChannels instance.
 *
 * `AgentChannels.close()` never tears down the adapters' transports (since
 * core 1.75 it does nothing at all): the outgoing build's Lark WebSocket stayed connected
 * with its inbound handlers still bound to the ousted AgentChannels, and Lark
 * load-balances events across an app's live connections — so after a reload
 * some DMs kept landing on the stale instance, which reopened a thread
 * subscription on the same pubsub topic and every reply posted TWICE (each
 * copy quoting a different user message). Called on the outgoing agent's
 * channels in `reloadAgents`, right after `close()`. Fire-and-forget:
 * teardown must never block or fail the reload. `adapters` is public; the
 * access stays guarded so a future core rename degrades to the old leaky
 * behavior instead of breaking the reload. Exported for tests.
 */
export function disconnectChannelAdapters(channels: AgentChannels, agentSlug: string): void {
  const adapters = (channels as unknown as { adapters?: Record<string, unknown> }).adapters;
  if (!adapters || typeof adapters !== "object") return;
  for (const [platform, adapter] of Object.entries(adapters)) {
    const disconnect = (adapter as { disconnect?: () => Promise<void> } | null)?.disconnect;
    if (typeof disconnect !== "function") continue;
    void Promise.resolve()
      .then(() => disconnect.call(adapter))
      .catch((err: unknown) => {
        console.warn(
          `[channels] adapter_disconnect_failed slug=${agentSlug} platform=${platform} reason=${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      });
  }
}

/**
 * Best-effort markdown for a chat-SDK card element (`{type:"card", children}`).
 * Renders title/subtitle, text children (bold style honored), links, fields and
 * sections; action buttons are skipped — approval cards render as inert text
 * and the run stays suspended until approved from the web app (same contract
 * as LINE; see patchLarkCardMarkdown for why Lark keeps it). Exported for tests.
 */
export function cardToLarkMarkdown(card: Record<string, unknown>): string {
  const lines: string[] = [];
  if (typeof card.title === "string" && card.title) lines.push(`**${card.title}**`);
  if (typeof card.subtitle === "string" && card.subtitle) lines.push(card.subtitle);
  const visit = (child: unknown): void => {
    if (!child || typeof child !== "object") return;
    const el = child as Record<string, unknown>;
    switch (el.type) {
      case "text":
        if (typeof el.content === "string" && el.content) {
          lines.push(el.style === "bold" ? `**${el.content}**` : el.content);
        }
        return;
      case "link":
        if (typeof el.url === "string") {
          lines.push(typeof el.label === "string" && el.label ? `[${el.label}](${el.url})` : el.url);
        }
        return;
      case "field":
        if (typeof el.label === "string" && el.value != null) {
          lines.push(`${el.label}: ${String(el.value)}`);
        }
        return;
      case "fields":
      case "section":
        if (Array.isArray(el.children)) for (const c of el.children) visit(c);
        return;
      default:
        return;
    }
  };
  if (Array.isArray(card.children)) for (const child of card.children) visit(child);
  return lines.join("\n");
}

/** Card elements whose click calls back into the agent (or carries input). */
const INTERACTIVE_CARD_ELEMENTS = new Set([
  "button",
  "select",
  "radio_select",
  "external_select",
  "text_input",
  "date_input",
  "number_input",
]);

/**
 * A card whose only controls are link buttons: at least one `link-button`
 * and nothing that calls back into the agent. Opening a URL can't approve,
 * deny or answer anything, so such a card is as safe in a group as a link in
 * text (reply-buttons.ts builds exactly these). Exported for tests.
 */
export function isLinkOnlyCard(card: unknown): boolean {
  let links = 0;
  let interactive = false;
  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object" || interactive) return;
    const el = node as Record<string, unknown>;
    if (el.type === "link-button") links += 1;
    else if (typeof el.type === "string" && INTERACTIVE_CARD_ELEMENTS.has(el.type)) interactive = true;
    if (Array.isArray(el.children)) for (const child of el.children) visit(child);
  };
  visit(card);
  return links > 0 && !interactive;
}

/**
 * Keep Lark cards as plain text — approval prompts above all — except
 * link-only cards.
 *
 * Since 0.3.0 the adapter renders chat-SDK cards (bare `{type:"card"}`
 * elements and `{card, fallbackText}` wrappers alike) as interactive Lark
 * cards, and button clicks come back through `chat.processAction`. For an
 * approval prompt that would let anyone in the chat — every member of a group
 * — approve a gated tool from Lark, where today approval only happens in the
 * web app. So the instance's `renderCardMessage` is swapped for one that
 * yields no card: `postMessage` then sends the fallback as markdown and
 * `editMessage` edits it as text, both paths the adapter already has.
 *
 * Two exceptions. A message carrying native Lark card JSON as `larkCard`
 * (lark-card.ts: the live card and reply buttons) is sent as that JSON, so
 * patching the card in place works and buttons get full-width rows. And a
 * chat-SDK card whose only controls are link buttons goes to the adapter's
 * own renderer, which draws each as a Lark `open_url` button. Nothing about
 * either can be approved.
 *
 * The fallback is the wrapper's own `fallbackText` when it has one, else our
 * markdown rendering. Before 0.3.0 the adapter left bare elements (tool
 * progress, approval prompts) as `""` — an empty bubble, then a SECOND one
 * when the empty edit threw and `editOrPost` re-posted — which is why the
 * markdown rendering exists. Exported for tests.
 */
export function patchLarkCardMarkdown(adapter: LarkAdapter): LarkAdapter {
  const target = adapter as unknown as {
    renderCardMessage?: (message: unknown) => Promise<{ card: object | null; fallbackText: string }>;
  };
  if (typeof target.renderCardMessage !== "function") {
    console.error(
      "[channels] LarkAdapter.renderCardMessage not found; skipping card patch (approval cards may render as buttons)",
    );
    return adapter;
  }
  const renderNative = target.renderCardMessage.bind(adapter);
  target.renderCardMessage = async (message: unknown) => {
    const m = (message && typeof message === "object" ? message : {}) as Record<string, unknown>;
    // Native Lark card JSON built by lark-card.ts (reply cards, the live
    // card): sent as is. Only our code builds these, and only with open_url
    // buttons.
    if (m.larkCard && typeof m.larkCard === "object") {
      return { card: m.larkCard as object, fallbackText: typeof m.fallbackText === "string" ? m.fallbackText : "" };
    }
    const wrapped = m.card && typeof m.card === "object" ? (m.card as Record<string, unknown>) : null;
    if (isLinkOnlyCard(wrapped ?? m)) return renderNative(message);
    const fallbackText = wrapped && typeof m.fallbackText === "string" ? m.fallbackText.trim() : "";
    return { card: null, fallbackText: fallbackText || cardToLarkMarkdown(wrapped ?? m) };
  };
  return adapter;
}

/**
 * Drop `<font>` color tags from Lark's plain-text posts and edits. Agents may
 * color words on Lark because the reply is a card (live-card.ts), but a reply
 * that goes out as a plain post instead — too big for a card, a card Lark
 * refused, `LARK_LIVE_CARD=off`, a scheduled run — would show the tag as
 * literal text. Every plain post and edit renders through the adapter's
 * `messageToMarkdown`, so that is the one place to strip it. Exported for
 * tests.
 */
export function patchLarkPlainFontTags(adapter: LarkAdapter): LarkAdapter {
  const target = adapter as unknown as { messageToMarkdown?: (message: unknown) => unknown };
  if (typeof target.messageToMarkdown !== "function") {
    console.error(
      "[channels] LarkAdapter.messageToMarkdown not found; color tags may show as text in plain Lark posts",
    );
    return adapter;
  }
  const toMarkdown = target.messageToMarkdown.bind(adapter);
  target.messageToMarkdown = (message: unknown) => {
    const text = toMarkdown(message);
    return typeof text === "string" ? stripFontTags(text) : text;
  };
  return adapter;
}

/**
 * The slice of the adapter's `LarkChannel` (`@larksuite/channel`) the
 * outbound-file patch drives. Typed structurally: the adapter keeps `channel`
 * private, so it is reached through a cast either way.
 */
type LarkOutboundChannel = {
  send: (
    to: string,
    input:
      | { image: { source: Buffer } }
      | { file: { source: Buffer; fileName: string } },
    opts?: { replyTo?: string },
  ) => Promise<{ messageId: string }>;
};

type LarkPostResult = { id: string; threadId: string; raw: unknown };

/**
 * File extensions Lark accepts as an `image` message. Anything else — SVG most
 * notably, which arrives as `image/svg+xml` and would be rejected — goes out as
 * a regular file so the artifact still reaches the user.
 */
const LARK_IMAGE_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "gif",
  "bmp",
  "webp",
  "ico",
  "tif",
  "tiff",
]);

/**
 * Thread ids the Lark adapter mints are `lark:{chatId}:{rootId}`. Decoded here
 * rather than reused from the adapter because its `decodeThreadId` is
 * module-private. Returns null on any other shape so the caller can fall back
 * to the adapter's own validation error.
 */
function decodeLarkThreadId(threadId: string): { chatId: string; rootId: string } | null {
  const parts = threadId.split(":");
  if (parts.length !== 3 || parts[0] !== "lark" || !parts[1]) return null;
  return { chatId: parts[1], rootId: parts[2] ?? "" };
}

/**
 * Give Lark the outbound file lane Slack already has.
 *
 * When an agent produces an image, Mastra's channel pipeline emits a `file`
 * stream chunk and posts it as `{markdown:" ", files:[…]}`. The Slack adapter
 * uploads those via `files.uploadV2`; the Lark adapter flattens every outgoing
 * message to markdown and drops `files` entirely, so the image never reached
 * the chat — the reply was an empty bubble from the `" "` placeholder. The
 * underlying SDK channel does support media (`send(to, {image|file})` handles
 * the `im/v1` upload itself), the adapter just never routes to it. Patch the
 * instance: send each file through that lane, then let the original
 * `postMessage` handle the text — but only when there IS text, so a files-only
 * post stops emitting the blank bubble. Exported for tests.
 */
export function patchLarkOutboundFiles(adapter: LarkAdapter): LarkAdapter {
  const target = adapter as unknown as {
    channel?: LarkOutboundChannel | null;
    messageToMarkdown?: (message: unknown) => string;
    postMessage: (threadId: string, message: unknown) => Promise<LarkPostResult>;
  };
  const original = target.postMessage.bind(adapter);
  target.postMessage = async (threadId, message) => {
    const candidate = message && typeof message === "object" ? (message as { files?: unknown }).files : null;
    const files: OutboundFile[] = Array.isArray(candidate) ? candidate : [];
    const ids = decodeLarkThreadId(threadId);
    const channel = target.channel;
    // No files, an unrecognized thread id, or an adapter that hasn't connected
    // yet: nothing to add, and the original reports those failures better.
    if (files.length === 0 || !ids || !channel) return original(threadId, message);

    const opts = ids.rootId ? { replyTo: ids.rootId } : undefined;
    let lastSent: { messageId: string } | null = null;
    let failures = 0;
    for (const file of files) {
      const filename = typeof file.filename === "string" && file.filename ? file.filename : "attachment";
      try {
        const source = await outboundFileBuffer(file.data);
        if (!source) {
          failures += 1;
          console.error(`[channels] lark outbound file ${filename} has no binary payload; skipping`);
          continue;
        }
        lastSent = await channel.send(
          ids.chatId,
          LARK_IMAGE_EXTENSIONS.has(outboundFileExtension(file))
            ? { image: { source } }
            : { file: { source, fileName: filename } },
          opts,
        );
      } catch (err) {
        // One bad file must not swallow the rest of the turn's output.
        failures += 1;
        console.error(`[channels] lark outbound file ${filename} failed to send: ${describeLarkError(err)}`);
      }
    }

    const markdown = target.messageToMarkdown?.call(adapter, message)?.trim() ?? "";
    if (markdown) return original(threadId, message);
    if (lastSent) return { id: lastSent.messageId, threadId, raw: lastSent };
    throw new Error(`lark outbound post carried ${failures} file(s), none could be sent`);
  };
  return adapter;
}

/**
 * Env var names holding an agent's minted Lark app credentials. The suffix is
 * the agent slug upper-cased with every non-alphanumeric run collapsed to `_`
 * (so it satisfies the env-key grammar in secrets.ts). Slugs are kebab-case, so
 * the theoretical `a-b` vs `a_b` collision doesn't arise in practice.
 */
/**
 * Secret-store key names holding an agent's Slack credentials. Only a subset is
 * env-mirrored — the OAuth client pair and the App-Configuration pair stay
 * store-only, see secrets.ts. Written by the register flow (slack-register.ts)
 * and slack-config.ts; same suffix grammar as the Lark keys below.
 *
 * ALL of them are per agent, App-Config pair included: that pair is the
 * credential that CREATES and can DELETE Slack apps, so one shared copy would
 * let any agent's connect flow reach every other agent's app — and, being a
 * single-use rotating chain, would also have the agents burn each other's
 * refresh token.
 */
export function slackSecretKeys(agentSlug: string): {
  appId: string;
  appToken: string;
  clientId: string;
  clientSecret: string;
  signingSecret: string;
  botToken: string;
  botUserId: string;
  teamId: string;
  teamName: string;
  configToken: string;
  configRefreshToken: string;
} {
  const suffix = agentSlug.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  return {
    appToken: `SLACK_APP_TOKEN__${suffix}`,
    appId: `SLACK_APP_ID__${suffix}`,
    clientId: `SLACK_CLIENT_ID__${suffix}`,
    clientSecret: `SLACK_CLIENT_SECRET__${suffix}`,
    signingSecret: `SLACK_SIGNING_SECRET__${suffix}`,
    botToken: `SLACK_BOT_TOKEN__${suffix}`,
    botUserId: `SLACK_BOT_USER_ID__${suffix}`,
    teamId: `SLACK_TEAM_ID__${suffix}`,
    teamName: `SLACK_TEAM_NAME__${suffix}`,
    configToken: `SLACK_APP_CONFIG_TOKEN__${suffix}`,
    configRefreshToken: `SLACK_APP_CONFIG_REFRESH_TOKEN__${suffix}`,
  };
}

/** The one thing Slack says while a turn runs, after the app's name (`<App name> is working…`). */
const SLACK_WORKING_STATUS: Record<PromptLocale, readonly [string, string]> = {
  en: ["is working…", "is still working…"],
  ja: ["が作業中です…", "が引き続き作業中です…"],
  "zh-CN": ["正在处理…", "仍在处理…"],
};

/**
 * Slack's status line while a turn runs: that the agent is working, and
 * nothing about how. Core's default names every tool it calls
 * (`is calling gws_pull_token…`), which reads as noise to the person waiting
 * and shows the agent's internals to a whole channel.
 *
 * Core sends a status only when its text changes, so the two phrasings
 * alternate at each step: the status is renewed through a long turn, in case
 * Slack drops one that is never renewed. Exported for tests.
 */
export function slackTypingStatus(
  chunk: { type: string },
  ctx: { threadId: string; currentStatus?: string },
): string | undefined {
  const [working, stillWorking] = SLACK_WORKING_STATUS[threadLocale("slack", ctx.threadId)];
  switch (chunk.type) {
    case "start":
      return working;
    case "tool-call":
    case "tool-call-approval":
      return ctx.currentStatus === working ? stillWorking : working;
    case "reasoning-delta":
    case "text-delta":
      // Keep whichever is showing; set one if a turn got here without any.
      return ctx.currentStatus ? undefined : working;
    default:
      return undefined;
  }
}

/**
 * Per-agent Microsoft Teams bot credentials (BYO bot: the operator registers
 * their own Entra app + Azure Bot and pastes the values — teams-register.ts).
 * `appId` doubles as the Azure Bot id and the Teams app manifest's `botId`;
 * `appType` is "SingleTenant" | "MultiTenant" (stored so the resolver rebuilds
 * the adapter identically after a restart).
 */
export function teamsSecretKeys(agentSlug: string): {
  appId: string;
  appPassword: string;
  tenantId: string;
  appType: string;
} {
  const suffix = agentSlug.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  return {
    appId: `TEAMS_APP_ID__${suffix}`,
    appPassword: `TEAMS_APP_PASSWORD__${suffix}`,
    tenantId: `TEAMS_APP_TENANT_ID__${suffix}`,
    appType: `TEAMS_APP_TYPE__${suffix}`,
  };
}

/** Same rationale as SLACK_HIDDEN_TOOLS — see that comment. */
const TEAMS_HIDDEN_TOOLS = new Set(["updateWorkingMemory"]);

/**
 * Teams' per-tool progress message — same policy as `formatSlackToolCall`
 * (name and status only; shared surfaces must not see argument/result
 * previews), but Teams renders standard markdown, so bold is `**…**` rather
 * than Slack's mrkdwn `*…*`. Exported for tests.
 */
export function formatTeamsToolCall(info: {
  toolName: string;
  args: Record<string, unknown>;
  result: unknown;
  isError?: boolean;
}): string | null {
  if (TEAMS_HIDDEN_TOOLS.has(info.toolName)) return null;
  return `**${info.toolName}** · ${info.isError ? "✗" : "✓"}`;
}

export { larkSecretKeys };

/**
 * Build the per-agent `ChannelConfig` for an agent, or `undefined` if it has no
 * active channels (the caller then skips `setChannels`).
 *
 * Lark is WebSocket-only (`gateway: true` opens the long connection), which is
 * why a Lark-connected workspace must run always-on — a WS listener can't
 * survive scale-to-zero. The control plane enforces that before connecting.
 */
/**
 * Combine per-platform handlers into one ChannelHandlers that dispatches on
 * `thread.adapter.name`. Needed because `ChannelConfig.handlers` is a single
 * set shared by every adapter — an agent with Lark AND LINE must route each
 * inbound message to its platform's wrapper (different ack mechanism, LINE's
 * pairing gate). A platform with no entry falls through to the default
 * pipeline.
 */
export function combineChannelHandlers(
  byPlatform: Record<string, ChannelHandlers>,
): ChannelHandlers {
  const dispatch =
    (key: "onDirectMessage" | "onMention" | "onSubscribedMessage"): ChannelHandler =>
    async (thread, message, defaultHandler, ctx) => {
      const platform = (thread as { adapter?: { name?: string } }).adapter?.name ?? "";
      const handler = byPlatform[platform]?.[key];
      if (handler === false) return;
      if (handler) return handler(thread, message, defaultHandler, ctx);
      return defaultHandler(thread, message);
    };
  return {
    onDirectMessage: dispatch("onDirectMessage"),
    onMention: dispatch("onMention"),
    onSubscribedMessage: dispatch("onSubscribedMessage"),
    // Button presses. A platform with no entry keeps core's own handling
    // (the tool-approval buttons).
    onAction: async (event, defaultHandler, ctx) => {
      const platform = (event as { adapter?: { name?: string } }).adapter?.name ?? "";
      const handler = byPlatform[platform]?.onAction;
      if (handler === false) return;
      if (handler) return handler(event, defaultHandler, ctx);
      return defaultHandler();
    },
  };
}

/**
 * Agent OS conversations (agentos-adapter.ts): stamp the run with what the
 * control plane decided — the acting user and surface ids, the per-turn
 * instructions, and the turn binding — before core builds the run. No mirror
 * into the sidebar (a members-only group or a private project must not leak
 * through a workspace-wide thread list) and no ack (the live card is the
 * indicator).
 */
export function agentosHandlers(agentSlug?: string): ChannelHandlers {
  // Files sent with a message from another app (0.307.0): shown to the model
  // when they are pictures or PDFs, and saved in the agent's folder. That app
  // keeps the files, so no copy goes to Drive.
  const hydrate = agentSlug
    ? createAdapterAttachmentHydrator({ agentSlug, platform: AGENTOS_PLATFORM, durableCopy: false })
    : null;
  const handle: ChannelHandler = async (thread, message, defaultHandler, ctx) => {
    noteChannelMessageArrival(AGENTOS_PLATFORM, message.id);
    if (agentSlug) noteSenderWords({ agentSlug, platform: AGENTOS_PLATFORM, senderId: message.author?.userId, text: message.text });
    const inbound = (message as { raw?: unknown }).raw as Partial<AgentOsInbound> | undefined;
    const requestContext = ctx?.requestContext;
    if (inbound?.delivery && requestContext) {
      for (const [key, value] of Object.entries(inbound.delivery.requestContext)) requestContext.set(key, value);
      // The reader's language, for anything the runtime writes into the reply
      // itself: the lane fallback's note (agents.ts `laneLocaleOptions`) and
      // the error post when every model is busy (channel-error-copy.ts).
      if (inbound.delivery.turn.locale) {
        requestContext.set("locale", inbound.delivery.turn.locale);
        rememberThreadLocale(AGENTOS_PLATFORM, thread.id, null, inbound.delivery.turn.locale);
      }
      requestContext.set(AGENTOS_INSTRUCTIONS_KEY, inbound.delivery.instructions);
      requestContext.set(AGENTOS_TURN_KEY, inbound.binding);
      // The id alone, as a string: spans snapshot the request context, and
      // the turn's token count finds its turn by it (turn-usage.ts).
      if (inbound.binding) requestContext.set(AGENTOS_TURN_ID_KEY, inbound.binding.turnId);
    }
    if (hydrate && message.attachments.length > 0) {
      // Never fails the turn: a file that cannot be taken is named in the
      // message, and the agent answers without it.
      await hydrate(message as unknown as HydratableMessage).catch((err) => {
        console.warn("[agentos] attachment hydration failed:", err instanceof Error ? err.message : err);
      });
    }
    await defaultHandler(thread, message);
  };
  return { onDirectMessage: handle, onMention: handle, onSubscribedMessage: handle };
}

export function resolveChannelsForAgent(
  channels: AgentChannelConfig | undefined,
  agentName: string,
  agentSlug: string,
  storage: MastraCompositeStore,
  edition: AgentOsEdition = "cloud",
): ChannelConfig | undefined {
  const adapters: ChannelConfig["adapters"] = {};
  const handlersByPlatform: Record<string, ChannelHandlers> = {};

  // Rebuild resets the recorded connect failure: if the config was fixed (or
  // the channel disabled) the stale error must not keep reporting; if the
  // connect still fails, the guarded initialize re-records it right after.
  larkConnectErrors.delete(agentSlug);

  const keys = larkSecretKeys(agentSlug);
  // Per-agent creds first; fall back to the legacy global slot for tenants that
  // connected Lark before creds were namespaced per agent.
  const appId = process.env[keys.appId] || process.env.LARK_APP_ID;
  const appSecret = process.env[keys.appSecret] || process.env.LARK_APP_SECRET;
  if (channels?.lark?.enabled && appId && appSecret) {
    // Scan-to-create mints the app on whichever brand the scanning user's
    // tenant lives on (`user_info.tenant_brand`, persisted as
    // LARK_DOMAIN__<SLUG> by lark-register). A Lark-international app
    // connecting to open.feishu.cn fails with 1000040351 "Incorrect domain
    // name". Absent / legacy creds keep the Feishu default. Always passed
    // explicitly: left unset, the adapter would read a global LARK_DOMAIN env
    // var instead of the agent's own.
    const larkBrand = process.env[keys.domain];
    // patchChannelErrorPosts sits OUTSIDE the files patch so the rewrite sees
    // the error string before any file handling; both patch postMessage and
    // compose (each wraps the previous).
    const larkAdapter = guardLarkConnect(
      patchChannelErrorPosts(
        patchLarkOutboundFiles(
          patchLarkPlainFontTags(
            patchLarkCardMarkdown(
              createLarkAdapter({
                appId,
                appSecret,
                userName: process.env.LARK_BOT_USERNAME || agentName,
                domain: larkBrand === "lark" ? "lark" : "feishu",
              }),
            ),
          ),
        ),
        "lark",
      ),
      agentSlug,
    );
    adapters.lark = {
      adapter: larkAdapter,
      // Persistent WebSocket listener — required to receive Lark DMs/@mentions.
      gateway: true,
      // No per-tool progress messages in the chat: the OnIt reaction already
      // signals "working", and the sidebar mirror carries the full detail.
      // Approval prompts are unaffected (separate chunk type) and render as
      // inert text via the card patch above. Cards stay ON — cards:false makes
      // core auto-approve suspended tools (autoResumeSuspendedTools).
      formatToolCall: () => null,
      // Friendly copy instead of raw provider errors (channel-error-copy.ts);
      // covers the handler/approval paths — stream errors bypass this hook and
      // are handled by the patchChannelErrorPosts wrap above.
      formatError: formatChannelError,
    };
    // Wrap the default handlers so each handled inbound message gets a
    // "working on it" reaction while the agent works (Lark has no bot typing
    // indicator in DMs) and also mirrors the conversation into the control
    // plane's chat_sessions (sidebar visibility). The wrapper always runs the
    // default pipeline; ack + mirror are fire-and-forget (see
    // channel-mirror.ts). The reaction is cleared by the ack controller when
    // the agent's first message actually lands in the chat — NOT when the
    // handler returns, which is only when the run was queued (channel-ack.ts).
    // Download inbound image/file resources with the channel app's own
    // tenant token (key NAMES passed; values read live per message so
    // re-scans/secret patches apply): images/PDFs become multimodal
    // attachments, other files land in the agent workspace. Shared with the
    // group-context path below, which hydrates earlier group messages the
    // same way, keyed by their own message ids.
    const larkHydrator = createLarkAttachmentHydrator({ agentSlug, envKeys: keys });
    handlersByPlatform.lark = channelMirrorHandlers({
      storage,
      agentSlug,
      platform: "lark",
      ack: createReactionAck(larkAdapter, { emoji: "OnIt", platform: "lark" }),
      hydrate: larkHydrator,
      // One memory thread per Lark group, fed the group's messages since the
      // agent's previous turn (lark-group-thread.ts). History comes from the
      // adapter's own chat-history reader, so items arrive already
      // normalized (image/file placeholders, mentions, sender ids).
      group: createLarkGroupThread({
        agentSlug,
        // On the volume, not on the memory thread: core rewrites thread
        // metadata at the end of every run and clobbered the marker there.
        markers: createFileGroupMarkerStore(runtimeRoot()),
        fetchHistory: (threadId, options) =>
          larkAdapter.fetchMessages(threadId, options) as unknown as Promise<HistoryPage>,
        // Replies posted "in thread" live in a separate Lark container the
        // chat listing never shows (lark-thread-history.ts).
        fetchThreadHistory: (chatId, larkThreadId, options) =>
          listLarkThreadMessages(larkAdapter, chatId, larkThreadId, options),
        hydrate: larkHydrator,
        // Names: the group's member list (chat scopes the app already has),
        // then the directory (contact scopes it usually lacks), then a short id.
        resolveMemberNames: (chatId) => resolveLarkChatMemberNames({ agentSlug, chatId }),
        resolveSenderName: (openId) =>
          resolveLarkSenderProfile({ agentSlug, openId }).then((profile) => profile?.name ?? null),
        // Read live, same resolution order as the adapter creds above.
        app: () => ({
          appId: process.env[keys.appId] || process.env.LARK_APP_ID || null,
          brand: process.env[keys.domain],
        }),
        limits: groupContextLimitsFromEnv(process.env),
      }),
      // A DM is one conversation, keyed like a group (`lark:{chatId}:`).
      conversation: (thread) =>
        thread.isDM ? conversationThreadProxy(thread, larkConversationThreadId(thread.channelId)) : null,
    });
  }

  const lineKeys = lineSecretKeys(agentSlug);
  const lineSecret = process.env[lineKeys.channelSecret];
  const lineToken = process.env[lineKeys.accessToken];
  const lineGroups = channels?.line?.enabled === true && channels.line.groups === true;
  // What groups said since the agent last answered (line-group-log.ts). Kept
  // only while group replies are on: switched off, disconnected or never on,
  // whatever is left goes. By the setting, not the creds, so a boot that
  // hasn't loaded the creds yet doesn't throw a group's log away.
  const lineGroupLog = lineGroups ? createFileLineGroupLog({ rootDir: runtimeRoot(), agentSlug }) : null;
  if (!lineGroups) {
    void removeLineGroupLogs(runtimeRoot(), agentSlug).catch((err) => {
      console.warn(`[line] agent ${agentSlug}: old group logs not deleted:`, err instanceof Error ? err.message : err);
    });
  }
  if (channels?.line?.enabled && lineSecret && lineToken) {
    // On an account anyone can write to, a failed turn sends the customer
    // nothing: it runs once more, then leaves a note in the chat
    // (line-turn-failure.ts). Set below, once the adapter it needs exists.
    let lineFailures: LineTurnFailures | null = null;
    const linePublicDm = channels.line.dmPolicy === "open";
    const lineAdapter = patchChannelErrorPosts(
      createLineAdapter({
        agentSlug,
        envKeys: lineKeys,
        userName: agentName,
        // Keeps `line_followers` / `line_push` supplied with an audience: every
        // follow, message and unfollow this bot sees lands in the roster.
        recordFollower: recordLineFollower,
        // An unsent message leaves the agent's files, Drive and memory.
        forgetUnsent: (input) => forgetUnsentLineMessage({ storage, agentSlug, ...input }),
        // @-mentions in LINE groups, when the owner switched them on.
        groups: lineGroups,
        ...(lineGroupLog ? { groupLog: lineGroupLog } : {}),
        // A customer handed to staff (`line_pause`): the agent still reads
        // them, but a turn that starts with staff sends nothing (line-pause.ts).
        handedToStaff: (lineUserId) => activeLinePause(runtimeRoot(), agentSlug, lineUserId) !== null,
        onUnsent: unsentLineReplyNoter({ storage, agentSlug }),
      }),
      "line",
      { intercept: (threadId, rawError) => lineFailures?.intercept(threadId, rawError) ?? false },
    );
    const failures = createLineTurnFailures({
      agentSlug,
      adapter: lineAdapter,
      // Every group is public whatever the 1-on-1 setting (visitor-turn.ts).
      isPublicChat: (chatId) => linePublicDm || isLineGroupChatId(chatId),
      saveNote: (threadId, text) => saveLineChatNote({ storage, agentSlug, externalThreadId: threadId, text }),
    });
    lineFailures = failures;
    // One reply, not two, when a customer writes again quickly (line-steer.ts).
    registerLineReplies(agentSlug, lineAdapter);
    adapters.line = {
      adapter: lineAdapter,
      // Webhook transport: LINE POSTs to the runtime's public URL (server.ts
      // mounts the route) — no persistent listener, so scale-to-zero stays
      // available. Cards stay ON deliberately: approval cards render as inert
      // text and the run SUSPENDS until approved from the web app. cards:false
      // would silently auto-approve gated tools (core's
      // autoResumeSuspendedTools) — LINE must never do that.
      gateway: false,
      // Same as Lark: tool progress stays out of the chat (the chat-loading
      // animation signals "working"); approval prompts are a separate chunk
      // type and still post as inert text.
      formatToolCall: () => null,
      // Same as Lark: friendly copy instead of raw provider errors.
      formatError: formatChannelError,
    };
    // Same mirror wrapper as Lark, but the ack is the native chat-loading
    // animation (LINE bots have no reactions API), and the whole pipeline sits
    // behind the pairing gate: a public OA is friendable by anyone, so with
    // `paired` policy strangers get a pairing prompt instead of agent replies.
    handlersByPlatform.line = withLinePairingGate(
      // A customer handed to staff (`line_pause`): the message still reaches
      // the agent, and the adapter is told this turn starts quiet. 1-on-1 only.
      withLineHandoverGate(
        // Each turn is watched, so one that fails is run again (line-turn-failure.ts).
        failures.wrap(
          // Everything a turn says goes out as one free reply when it ends,
          // instead of a reply plus counted pushes (line-adapter.ts holdReplies).
          holdLineRepliesPerTurn(
            channelMirrorHandlers({
              storage,
              agentSlug,
              platform: "line",
              typing: { adapter: lineAdapter },
              // Same contract as Lark: inbound media downloaded once, original
              // bytes saved to line-inbound/<msgId>/, workspace path noted in the
              // message text (see hydrateInboundAttachments).
              hydrate: (message) => lineAdapter.hydrateInboundAttachments(message),
              // A group mention gets what the group said since the agent's
              // previous turn there, from the group's log (line-group-thread.ts).
              ...(lineGroupLog
                ? {
                    group: createLineGroupThread({
                      agentSlug,
                      log: lineGroupLog,
                      resolveName: (chatId, userId) => lineAdapter.memberName(chatId, userId),
                    }),
                  }
                : {}),
            }),
            lineAdapter,
          ),
        ),
        { agentSlug, root: runtimeRoot(), adapter: lineAdapter },
      ),
      { agentSlug, dmPolicy: channels.line.dmPolicy ?? "paired" },
    );
  }

  const imessageKeys = imessageSecretKeys(agentSlug);
  if (
    channels?.imessage?.enabled &&
    process.env[imessageKeys.projectId] &&
    process.env[imessageKeys.projectSecret] &&
    process.env[imessageKeys.webhookSecret]
  ) {
    const imessageAdapter = createImessageAdapter({
      agentSlug,
      envKeys: {
        projectId: imessageKeys.projectId,
        projectSecret: imessageKeys.projectSecret,
        webhookSecret: imessageKeys.webhookSecret,
      },
      userName: agentName,
    });
    patchChannelErrorPosts(imessageAdapter, "imessage");
    adapters.imessage = {
      adapter: imessageAdapter,
      // Webhook transport: Photon POSTs to the runtime's public URL (server.ts
      // mounts the route) — no persistent listener, so scale-to-zero stays
      // available. Cards stay ON deliberately (LINE reasoning): approval
      // cards render as inert text and the run SUSPENDS until approved from
      // the web app; cards:false would auto-approve gated tools.
      gateway: false,
      // A text thread on someone's phone: no tool trail, the typing bubble
      // signals "working".
      formatToolCall: () => null,
      formatError: formatChannelError,
    };
    // Inbound media arrives as metadata only; the adapter fetches the bytes
    // through Photon, then the shared hydrator caps the inline copy and saves
    // the original (Slack/Teams shape).
    const sharedHydrator = createAdapterAttachmentHydrator({ agentSlug, platform: "imessage" });
    // LINE's shape: typing bubble as the ack, and the whole pipeline behind
    // the pairing gate. On a shared Photon pool only registered people reach
    // the line at all; `paired` additionally limits replies to linked members.
    handlersByPlatform.imessage = withImessagePairingGate(
      channelMirrorHandlers({
        storage,
        agentSlug,
        platform: "imessage",
        typing: { adapter: imessageAdapter },
        hydrate: async (message) => {
          await imessageAdapter.hydrateInboundAttachments(message);
          await sharedHydrator(message);
        },
      }),
      { agentSlug, dmPolicy: channels.imessage.dmPolicy ?? "paired" },
    );
  }

  const emailKeys = emailSecretKeys(agentSlug);
  if (
    channels?.email?.enabled &&
    process.env[emailKeys.apiKey] &&
    process.env[emailKeys.inboxId] &&
    process.env[emailKeys.webhookSecret]
  ) {
    const emailAdapter = createEmailAdapter({ agentSlug, envKeys: emailKeys, userName: agentName });
    patchChannelErrorPosts(emailAdapter, "email");
    adapters.email = {
      adapter: emailAdapter,
      // Webhook transport, like LINE: scale-to-zero stays available, and
      // AgentMail retries for about a day. Cards stay ON (never cards:false):
      // approval cards render as inert text and the run suspends.
      gateway: false,
      formatToolCall: () => null,
      formatError: formatChannelError,
    };
    // No pairing gate: an email address is public, and connecting one says so.
    handlersByPlatform.email = channelMirrorHandlers({
      storage,
      agentSlug,
      platform: "email",
      hydrate: createAdapterAttachmentHydrator({ agentSlug, platform: "email" }),
    });
  }

  const slackKeys = slackSecretKeys(agentSlug);
  const slackBotToken = process.env[slackKeys.botToken];
  const appToken = process.env[slackKeys.appToken];
  const teamId = process.env[slackKeys.teamId];
  const socket = edition === "local" && appToken && teamId ? { appToken, teamId } : null;
  const signingSecret = edition === "cloud" ? process.env[slackKeys.signingSecret] : undefined;
  // The question buttons feed a message back into this adapter in-process.
  // The socket adapter authenticates forwarded events with a per-instance secret.
  const answerAuth = socket ? { socketForwardingSecret: randomUUID() } : signingSecret ? { signingSecret } : null;
  if (channels?.slack?.enabled && slackBotToken && answerAuth) {
    const slackOptions: SlackAdapterConfig = {
      // The register flow mints agent_view apps only (Slack no longer accepts
      // assistant_view for new apps) — the adapter must speak the same
      // experience: app_home_opened as the DM-open signal, per-conversation
      // DM threading, folded active-view context.
      agentView: true,
      // Key NAME fixed at construction, value read live per API call so a
      // re-install applies without an agent rebuild (LINE precedent).
      botToken: socket ? slackBotToken : () => process.env[slackKeys.botToken] ?? "",
      ...(socket ? { appToken: socket.appToken } : { mode: "webhook" }),
      ...answerAuth,
      // Webhook mode gets a forwarding secret too, though nothing forwards to
      // it: left unset, the adapter falls back to
      // `process.env.SLACK_SOCKET_FORWARDING_SECRET`, and a request carrying
      // that value skips the Slack signature check on the public webhook. A
      // random value nobody holds closes that door whatever the environment
      // says (the name is also reserved in secrets.ts).
      ...(socket ? {} : { socketForwardingSecret: randomUUID() }),
      ...(process.env[slackKeys.botUserId]
        ? { botUserId: process.env[slackKeys.botUserId] }
        : {}),
      userName: agentName,
      // The WebClient's default retry policy waits out 429s for up to ~30
      // minutes per call, which would stall a whole turn's streamed edits —
      // bound it and time out individual attempts instead.
      webClientOptions: {
        retryConfig: { retries: 3, minTimeout: 1_000, maxTimeout: 15_000 },
        timeout: 15_000,
      },
    };
    const slackAdapter = socket
      ? new WorkspaceSlackSocketAdapter(socket.teamId, slackOptions)
      : createSlackAdapter(slackOptions);
    // In-place patch (returns the same instance), so the reaction ack below
    // wires to the patched postMessage.
    patchChannelErrorPosts(slackAdapter, "slack");
    // `ask_user` with facts and pickers posts Slack's own blocks
    // (slack-question-form.ts). Before the reaction ack below wraps
    // `postMessage`, so that post clears the 👀 like any other.
    patchSlackBlocks(slackAdapter);
    adapters.slack = {
      adapter: socket ? guardSocketConnect(slackAdapter, "slack", agentSlug) : slackAdapter,
      // Socket Mode connects in initialize(). In Cloud, Slack POSTs to the runtime's public URL (server.ts
      // mounts the route) — no persistent listener, so scale-to-zero stays
      // available. Cards stay ON (approval prompts must suspend, not
      // auto-approve — same reasoning as LINE).
      gateway: false,
      // No step trail, like Lark and LINE. Slack used to get a line per tool
      // call (`*gws_pull_token* · ✓`): raw tool ids in a customer's channel,
      // one message each. What shows that the agent is on it is the 👀
      // reaction below and, in an agent thread, the status line.
      formatToolCall: () => null,
      typingStatus: slackTypingStatus,
      // Same as Lark: friendly copy instead of raw provider errors.
      formatError: formatChannelError,
      // Core adds a `render_card` tool to Slack turns: the agent can answer
      // with a native card (fields, a table, charts, images, link buttons)
      // built from a json-render spec (`@json-render/chat`, core's optional
      // peer, loaded on the first card). A spec Slack would reject or degrade
      // comes back to the agent as issues; nothing is posted. Experimental
      // upstream (@mastra/core 1.83+) and Slack only: core ignores the flag
      // on every other adapter. docs/integrations/channels.md#slack-cards.
      generativeUI: true,
    };
    // Same mirror wrapper as Lark/LINE so Slack threads show up in the
    // sidebar; the ack is a reaction (Slack's native "seen it" affordance —
    // the adapter's typing indicator only works inside agent threads, not
    // channel mentions, so the reaction covers both).
    // A press on an `ask_user` button (slack-questions.ts) comes back as that
    // person's next message. Any other button is core's (tool approvals).
    // The Slack adapter resolves attachments itself, so this doesn't
    // download anything the SDK wouldn't — it bounds what core inlines
    // (an uncapped copy makes the whole message fail to persist) and lands
    // the original in the workspace, which `url_private` alone never did.
    const slackHydrator = createAdapterAttachmentHydrator({ agentSlug, platform: "slack" });
    const handleSlackAnswer = createSlackAnswerHandler({
      ...answerAuth,
      locale: (threadId) => threadLocale("slack", threadId),
    });
    handlersByPlatform.slack = {
      onAction: async (event, defaultHandler) => {
        if (!(await handleSlackAnswer(event as unknown as SlackActionEvent))) await defaultHandler();
      },
      ...channelMirrorHandlers({
        storage,
        agentSlug,
        platform: "slack",
        ack: createReactionAck(slackAdapter, { emoji: "eyes", platform: "slack" }),
        hydrate: slackHydrator,
        // A mention at the top level of a channel gets the channel's recent
        // messages above it (slack-channel-context.ts), unless the owner
        // switched reading the channel off. Read when the mention arrives.
        ...(channels.slack.channelMessages !== false
          ? {
              group: createSlackChannelContext({
                agentSlug,
                fetchChannelMessages: ((channelId, options) =>
                  slackAdapter.fetchChannelMessages(channelId, options)) as FetchSlackChannelMessages,
                hydrate: slackHydrator,
              }),
            }
          : {}),
        // A DM is one conversation, keyed by its channel (`slack:D…`) — the key
        // DMs already had, and a valid Slack thread id (posts top-level).
        conversation: (thread) => (thread.isDM ? conversationThreadProxy(thread, thread.channelId) : null),
      }),
    };
  }

  const teamsKeys = teamsSecretKeys(agentSlug);
  const teamsAppId = process.env[teamsKeys.appId];
  const teamsAppPassword = process.env[teamsKeys.appPassword];
  if (channels?.teams?.enabled && teamsAppId && teamsAppPassword) {
    // Defense in depth: this env var makes @microsoft/teams.apps skip
    // connector-JWT validation entirely, on a PUBLIC webhook path. Nothing in
    // this runtime sets it, but the catalog secret namespace can mirror
    // arbitrary env-style names into process.env — make sure it can never
    // reach the adapter.
    delete process.env.DANGEROUSLY_ALLOW_UNAUTHENTICATED_REQUESTS;
    const teamsAdapter = createTeamsAdapter({
      appId: teamsAppId,
      appPassword: teamsAppPassword,
      // Unset appType already behaves like SingleTenant (the tenant id is
      // forwarded) — be explicit so the stored value is the whole story.
      appType:
        process.env[teamsKeys.appType] === "MultiTenant" ? "MultiTenant" : "SingleTenant",
      ...(process.env[teamsKeys.tenantId]
        ? { appTenantId: process.env[teamsKeys.tenantId] }
        : {}),
      userName: agentName,
    });
    // Same in-place patch as Slack.
    patchChannelErrorPosts(teamsAdapter, "teams");
    adapters.teams = {
      adapter: teamsAdapter,
      // Webhook transport: Bot Framework POSTs signed activities to the
      // runtime's public URL (server.ts mounts the route; the adapter 401s
      // any request without a valid connector JWT) — no persistent listener,
      // so scale-to-zero stays available. Cards stay ON deliberately:
      // cards:false would silently auto-approve gated tools (core's
      // autoResumeSuspendedTools) — same hard rule as Lark/LINE.
      gateway: false,
      // Teams group chats and channels are shared surfaces like Slack — keep
      // the terse name-and-status trail (see formatTeamsToolCall).
      formatToolCall: formatTeamsToolCall,
      // Same as Lark: friendly copy instead of raw provider errors.
      formatError: formatChannelError,
    };
    handlersByPlatform.teams = channelMirrorHandlers({
      storage,
      agentSlug,
      platform: "teams",
      // Native typing indicator as the "working on it" ack (LINE precedent).
      // The adapter DOES expose addReaction, but whether bot-authored
      // reactions actually land through the connector API is unproven — swap
      // to createReactionAck(teamsAdapter, { emoji: "eyes", platform:
      // "teams" }) if the E2E probe shows they do.
      typing: { adapter: teamsAdapter },
      // Same contract as Slack: cap the inlined copy so an inbound photo
      // can't sink the message, and keep the original on disk and in Drive.
      hydrate: createAdapterAttachmentHydrator({ agentSlug, platform: "teams" }),
    });
  }

  // Same self-heal contract as Lark's connect error: a rebuild starts clean,
  // and the guarded listener re-records a failure that persists.
  clearDiscordConnectError(agentSlug);
  const discordKeys = discordSecretKeys(agentSlug);
  const discordAppId = process.env[discordKeys.applicationId];
  const discordPublicKey = process.env[discordKeys.publicKey];
  if (
    channels?.discord?.enabled &&
    process.env[discordKeys.botToken] &&
    discordAppId &&
    discordPublicKey
  ) {
    const discordAdapter = guardDiscordGateway(
      createDiscordAdapter({
        // Every option explicit: the adapter falls back to bare DISCORD_* env
        // vars for anything left unset, and one process hosts many agents.
        // Key NAME fixed, value read live per Gateway login (LINE precedent).
        botToken: async () => process.env[discordKeys.botToken] ?? "",
        applicationId: discordAppId,
        // Only verifies HTTP interactions, which this runtime doesn't take —
        // the app has no Interactions Endpoint URL, so Discord routes button
        // clicks over the Gateway too. Required by the constructor regardless.
        publicKey: discordPublicKey,
        apiUrl: DISCORD_API,
        mentionRoleIds: [],
        respondToChannelIds: [],
        respondToGlobalMentions: false,
        userName: agentName,
        logger: discordGatewayLogger(agentSlug),
      }),
      { agentSlug },
    );
    // In-place patch (returns the same instance), so the reaction ack below
    // wires to the patched postMessage.
    patchChannelErrorPosts(discordAdapter, "discord");
    adapters.discord = {
      adapter: discordAdapter,
      // Persistent Gateway WebSocket — the only way Discord delivers ordinary
      // messages. Like Lark, that rules out scale-to-zero; the control plane
      // pins the workspace always-on before connecting.
      gateway: true,
      // Servers are shared surfaces like Slack/Teams: a terse name-and-status
      // trail, standard markdown bold. Cards stay ON (hard rule): approval
      // prompts must suspend, never auto-approve.
      formatToolCall: formatTeamsToolCall,
      formatError: formatChannelError,
    };
    handlersByPlatform.discord = channelMirrorHandlers({
      storage,
      agentSlug,
      platform: "discord",
      // Discord's native "seen it" affordance, cleared when the reply lands
      // (Slack's ack). Typing would need refreshing every ~10 seconds.
      ack: createReactionAck(discordAdapter, { emoji: "eyes", platform: "discord" }),
      // The adapter hands over CDN-URL attachments (Slack shape): cap the
      // inline copy, keep the original on disk and in Drive.
      hydrate: createAdapterAttachmentHydrator({ agentSlug, platform: "discord" }),
    });
  }

  // Same self-heal contract as Discord: a rebuild starts clean, and a live
  // poll re-records a failure that persists.
  clearWechatConnectError(agentSlug);
  const wechatKeys = wechatSecretKeys(agentSlug);
  if (channels?.wechat?.enabled && process.env[wechatKeys.botToken] && process.env[wechatKeys.ownerId]) {
    const wechatAdapter = patchChannelErrorPosts(
      createWechatAdapter({
        agentSlug,
        envKeys: {
          botToken: wechatKeys.botToken,
          ownerId: wechatKeys.ownerId,
          baseUrl: wechatKeys.baseUrl,
        },
        userName: agentName,
        stateFile: wechatStateFile(runtimeRoot(), agentSlug),
      }),
      "wechat",
    );
    adapters.wechat = {
      adapter: wechatAdapter,
      // iLink delivers by long-poll only: core runs the adapter's listener in
      // its reconnect loop, and the control plane pins the workspace
      // always-on. The adapter's own disconnect() parks that loop on reload.
      gateway: true,
      // A personal chat on a phone: no tool trail; the typing indicator says
      // "working". Cards stay ON (hard rule): approvals suspend, never
      // auto-approve.
      formatToolCall: () => null,
      formatError: formatChannelError,
    };
    // One WeChat reaches one person, so each turn acts as the member who
    // connected it (channel-member.ts): the member-only tools stay offered.
    handlersByPlatform.wechat = withChannelMember(
      channelMirrorHandlers({
        storage,
        agentSlug,
        platform: "wechat",
        typing: { adapter: wechatAdapter },
        // Media is decrypted from WeChat's CDN; images get their real type
        // sniffed before the shared hydrator caps and saves them.
        hydrate: (message) => wechatAdapter.hydrateInboundAttachments(message),
      }),
      channelMemberLookup(agentSlug, "wechat"),
    );
  }

  // Every agent can be @-mentioned in an Agent OS group or discussion, so
  // every agent carries the `agentos` adapter: a delivery must never meet a
  // missing adapter because a membership sync is still on its way. It has no
  // connection to keep, so it costs nothing until a turn arrives.
  const externalPlatforms = Object.keys(adapters).length;
  adapters[AGENTOS_PLATFORM] = {
    adapter: patchChannelErrorPosts(createAgentOsAdapter({ agentSlug, userName: agentName, storage }), AGENTOS_PLATFORM),
    gateway: false,
    // The live card shows the steps; nothing posts per tool. Cards stay on.
    formatToolCall: () => null,
    formatError: formatChannelError,
  };
  handlersByPlatform[AGENTOS_PLATFORM] = agentosHandlers(agentSlug);
  return {
    adapters,
    handlers: combineChannelHandlers(handlersByPlatform),
    // Core (1.81+) saves an inbound file it can't show the model under
    // `channel-attachments/` at the agent's root, where every person's turn
    // can read it. Inbound files are saved by our own hydrators instead
    // (adapter-attachments.ts, lark-attachments.ts, …), so core keeps none.
    maxAttachmentStorageBytes: 0,
    // A new memory thread for an Agent OS conversation lives under the
    // conversation's resource (memory-resources.ts in the control plane),
    // the same one its old-engine thread used. A chat-platform group's lives
    // under the group's (group-memory.ts), not under whoever spoke first;
    // a DM keeps core's default, the sender.
    resolveResourceId: ({ platform, thread, message, defaultResourceId }) => {
      if (platform !== AGENTOS_PLATFORM) {
        return thread.isDM === false && thread.channelId
          ? channelGroupResource(platform, thread.channelId)
          : defaultResourceId;
      }
      const resource = ((message as { raw?: unknown }).raw as Partial<AgentOsInbound> | undefined)?.delivery?.memory
        ?.resource;
      return typeof resource === "string" && resource ? resource : defaultResourceId;
    },
    // Core's generic reaction tools act on a platform message. An agent whose
    // only channel is Agent OS has nothing for them to act on.
    ...(externalPlatforms === 0 ? { tools: false } : {}),
  };
}

/** Whether a channel config connects the agent to a platform beyond Agent OS's own conversations. */
export function hasExternalChannel(config: ChannelConfig | undefined): boolean {
  return Object.keys(config?.adapters ?? {}).some((platform) => platform !== AGENTOS_PLATFORM);
}
