// Mirror channel-originated conversations into the control plane.
//
// Channel messages (Lark DMs/@mentions today) are handled entirely inside the
// runtime: the Chat SDK maps each platform thread to a Mastra memory thread
// (`AgentChannels.getOrCreateThread`, metadata `channel_platform` /
// `channel_externalThreadId`) and streams the agent there. Nothing ever
// touched Supabase, so these conversations were invisible in the web
// sidebar (which lists `chat_sessions` rows).
//
// This module closes that gap: the channel handlers are wrapped so that after
// each inbound message is handled we resolve the Mastra thread the same way
// core does (metadata lookup) and fire-and-forget a POST to the control
// plane's `/api/runtime/channel-threads`, which upserts a workspace-visible
// `chat_sessions` mirror row (id = the Mastra thread id, so hydration works
// unchanged). Mirror failures only cost sidebar visibility — they must never
// break message handling — so everything here logs and swallows.

import type { ChannelHandler, ChannelHandlers } from "@mastra/core/channels";
import type { MastraCompositeStore } from "@mastra/core/storage";

import { agentActivity } from "./agent-activity.js";
import type { ChannelAck } from "./channel-ack.js";
import { noteChannelMention, noteChannelMessageArrival } from "./channel-arrivals.js";
import { isSlackAnswerMessage } from "./slack-questions.js";
import { noteSenderWords } from "./sender-words.js";
import { rememberThreadLocale } from "./channel-error-copy.js";
import { loadEnv } from "./config.js";
import { findChannelThread, rehomeGroupThread } from "./group-memory.js";
import type { HydratableMessage } from "./lark-attachments.js";
import type {
  GroupMessageLike,
  GroupThreadLike,
  GroupThreadPreparer,
  PreparedGroupTurn,
} from "./lark-group-thread.js";
import { callAgentOsApi } from "./tool-http.js";

type TypingAdapter = {
  startTyping(threadId: string, status?: string): Promise<void>;
};

type MirrorDeps = {
  storage: MastraCompositeStore;
  agentSlug: string;
  platform: string;
  /**
   * When set, each inbound user message is marked as being worked on (Lark: an
   * `OnIt` reaction — it has no bot typing indicator in DMs). The controller
   * clears the marker when the agent's first message actually lands in the
   * chat, NOT when this handler returns: the handler only queues the run, so
   * clearing here would drop the marker seconds before the reply shows up.
   * See channel-ack.ts.
   */
  ack?: ChannelAck;
  /**
   * When set, `startTyping` fires once at inbound time (LINE's chat-loading
   * animation). Covers the gap before the first stream chunk — core already
   * re-fires the indicator every ~5s while the agent streams.
   */
  typing?: { adapter: Pick<TypingAdapter, "startTyping"> };
  /**
   * Inbound attachment hydration (lark-attachments.ts): downloads the
   * platform resources referenced in the message text and turns them into
   * real attachments / workspace files BEFORE the default pipeline builds
   * the agent prompt. Must never throw; awaited so the agent sees the
   * hydrated message.
   */
  hydrate?: (message: HydratableMessage) => Promise<void>;
  /**
   * One memory thread per Lark GROUP (lark-group-thread.ts): for a group
   * message this rewrites the thread core sees so its id is the group key,
   * prepends the group's messages since the agent's previous turn (with
   * their attachments) to the mention, and advances the group's marker once
   * that turn has been saved. DMs pass through untouched. Runs AFTER `hydrate`
   * so the mention's own attachments are already in place.
   */
  group?: GroupThreadPreparer;
  /**
   * The thread core should key a message's memory by, when it isn't the
   * platform thread itself — a DM's conversation proxy (one memory thread per
   * DM chat; core ≥1.72 keys by the per-message thread id). Null passes the
   * real thread through. Group turns use `group` instead.
   */
  conversation?: (thread: ConversationThread) => ConversationThread | null;
};

type ConversationThread = Parameters<ChannelHandler>[0];

// last_message_at is bumped per inbound message, throttled per thread so a
// busy channel doesn't turn every message into a control-plane write.
const MIRROR_THROTTLE_MS = 30_000;
const lastMirroredAt = new Map<string, number>();

/**
 * Channel handlers that acknowledge the inbound message with a reaction,
 * run the default pipeline, then mirror the thread to the control plane in
 * the background. Used as the `handlers` value of the per-agent
 * `ChannelConfig` (channels.ts).
 */
export function channelMirrorHandlers(deps: MirrorDeps): ChannelHandlers {
  const wrap =
    (): ChannelHandler =>
    async (thread, message, defaultHandler) => {
      // First thing, before hydration can spend seconds downloading files:
      // the prompt builder renders this as the message's `received_at`.
      noteChannelMessageArrival(deps.platform, message.id);
      // The prompt builder tells the model it was mentioned: the text may no
      // longer show it (channel-arrivals.ts).
      if (thread.isDM === false && message.isMention === true) {
        noteChannelMention(deps.platform, message.id);
      }
      // An adapter that can't tell a person from a bot says "unknown" (Lark,
      // for everyone but itself), and core's `if (actor.isBot)` renders that
      // as isBot="true" in the prompt, so the model read people as bots.
      if (message.author?.isBot === "unknown") message.author.isBot = false;
      // The language of what the runtime itself may post to this thread (the
      // notice when every model is busy): the person's words, read now, before
      // hydration and group context add English around them.
      rememberThreadLocale(deps.platform, thread.id, message.text);
      // The sender's own words, before hydration and group context add text
      // around them: what a public page link is checked against (sender-words.ts).
      noteSenderWords({ agentSlug: deps.agentSlug, platform: deps.platform, senderId: message.author?.userId, text: message.text });
      // A button press stands in for a message (slack-questions.ts): there is
      // nothing in the chat to put the reaction on.
      if (!isSlackAnswerMessage(message)) deps.ack?.begin(thread.id, message.id);
      if (deps.typing) {
        void deps.typing.adapter.startTyping(thread.id).catch(() => {
          // Purely cosmetic; the adapter already logs its own failures if any.
        });
      }
      // Hydrate platform attachments before the default pipeline reads
      // message.text/attachments. The hydrator is contractually non-throwing;
      // the catch is a backstop so attachment trouble never drops a message.
      if (deps.hydrate) {
        try {
          await deps.hydrate(message as unknown as HydratableMessage);
        } catch (err) {
          console.warn(
            `[channel-mirror] attachment hydration failed (${deps.platform} message ${message.id}):`,
            err instanceof Error ? err.message : err,
          );
        }
      }
      // Group keying + context, contractually non-throwing; the catch is the
      // same backstop as above so the mention always reaches the agent.
      let groupTurn: PreparedGroupTurn | null = null;
      if (deps.group) {
        try {
          groupTurn = await deps.group.prepare(
            thread as unknown as GroupThreadLike,
            message as unknown as GroupMessageLike,
          );
        } catch (err) {
          console.warn(
            `[channel-mirror] group thread preparation failed (${deps.platform} message ${message.id}):`,
            err instanceof Error ? err.message : err,
          );
        }
      }
      // What core keys memory by. The ack above stays on the REAL thread: its
      // marker is settled by conversation (chat id), which both ids share.
      const runThread = (groupTurn?.thread ?? deps.conversation?.(thread) ?? thread) as typeof thread;
      // Core posts to the thread it was handed, which in a group is keyed differently.
      if (runThread.id !== thread.id) rememberThreadLocale(deps.platform, runThread.id, message.text);
      // A group runs on the group's own memory, not its first sender's
      // (group-memory.ts). A thread from before that moves here, before core
      // looks it up for this message; a new one is named right at creation.
      if (thread.isDM === false) {
        try {
          const moved = await rehomeGroupThread({
            storage: deps.storage,
            agentSlug: deps.agentSlug,
            platform: deps.platform,
            externalThreadId: runThread.id,
            channelId: runThread.channelId,
          });
          // Tell the control plane now, not after the mirror throttle: it
          // opens this thread's transcript by the resource.
          if (moved.status === "moved") lastMirroredAt.delete(moved.threadId);
        } catch (err) {
          console.warn(
            `[channel-mirror] group memory move failed (${deps.platform} message ${message.id}):`,
            err instanceof Error ? err.message : err,
          );
        }
      }
      let dispatched = false;
      try {
        await defaultHandler(runThread, message);
        dispatched = true;
      } catch (err) {
        // The run never got queued, so nothing will ever post — drop the
        // marker now instead of waiting out the ack safety timer.
        deps.ack?.settle(thread.id, message.id);
        throw err;
      } finally {
        // Releases the group's turn lock either way; never blocks the platform
        // ack. The marker itself moves when the turn ends (lark-group-thread.ts).
        if (groupTurn) void groupTurn.finish(dispatched);
        // After the default handler the Mastra thread is guaranteed to
        // exist; mirror in the background, never blocking the platform ack.
        void mirrorChannelThread(deps, {
          // Same key core used: the id of the thread it was handed, which is
          // the conversation key for a Lark group or a proxied DM.
          externalThreadId: runThread.id,
          authorName: displayableAuthorName(message.author),
        });
      }
    };
  // Downloading attachments and reading the group's history can take a while
  // before the run exists. Count it as work, so a restart waits and doesn't drop
  // a message already taken (agent-activity.ts).
  const counted =
    (handler: ChannelHandler): ChannelHandler =>
    (...args) => {
      const handled = handler(...args);
      agentActivity().track(deps.agentSlug, Promise.resolve(handled));
      return handled;
    };
  return {
    onDirectMessage: counted(wrap()),
    onMention: counted(wrap()),
    onSubscribedMessage: counted(wrap()),
  };
}

/**
 * A thread title only helps if it's a human-readable name. The Lark adapter
 * often can't resolve the sender's display name (scope-dependent) and falls
 * back to the raw open id (`ou_…`) for both fullName and userName — skip
 * those so the sidebar falls back to its own "<agent> thread" label instead
 * of an opaque id.
 */
function displayableAuthorName(author: { fullName?: string; userName?: string }): string | null {
  const name = author.fullName?.trim() || author.userName?.trim() || "";
  if (!name || /^(ou|on|od)_[a-z0-9]+$/i.test(name)) return null;
  return name;
}

async function mirrorChannelThread(
  deps: MirrorDeps,
  input: { externalThreadId: string; authorName: string | null },
): Promise<void> {
  try {
    const env = loadEnv();
    if (!env.agentOsApiUrl) return;

    const memoryStore = await deps.storage.getStore("memory");
    if (!memoryStore) return;
    // Resolve the Mastra thread the way core does: scoped to this agent (core
    // stamps `channel_ownerId` with the agent id), so two of our bots in one
    // group never mirror each other's thread; else an unclaimed legacy row.
    const thread = await findChannelThread(memoryStore, {
      platform: deps.platform,
      externalThreadId: input.externalThreadId,
      agentSlug: deps.agentSlug,
    });
    if (!thread) return;

    const now = Date.now();
    const last = lastMirroredAt.get(thread.id) ?? 0;
    if (now - last < MIRROR_THROTTLE_MS) return;
    lastMirroredAt.set(thread.id, now);

    const response = await callAgentOsApi(
      `${env.agentOsApiUrl}/api/runtime/channel-threads`,
      env.gatewaySecret,
      {
        tenantId: env.tenantId,
        agentSlug: deps.agentSlug,
        threadId: thread.id,
        platform: deps.platform,
        resourceId: thread.resourceId,
        ...(input.authorName ? { title: input.authorName } : {}),
      },
    );
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      console.error(
        `[channel-mirror] mirror failed for ${deps.platform} thread ${thread.id} (HTTP ${response.status}): ${text.slice(0, 200)}`,
      );
      // Let the next message retry instead of waiting out the throttle.
      lastMirroredAt.delete(thread.id);
    }
  } catch (err) {
    console.error(
      `[channel-mirror] mirror errored for agent ${deps.agentSlug} (${deps.platform}):`,
      err,
    );
  }
}
