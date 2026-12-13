/**
 * `slack_bot_post`: the agent writes into a Slack conversation as its OWN bot,
 * without a message to reply to.
 *
 * A Slack-connected agent could only answer: its bot posts when someone
 * mentions it or replies in a thread it is in. The `slack_*` tools
 * (tools/slack.ts) do post unprompted, but as the PERSON who connected their
 * Slack, under that person's name. So a reminder a day later ("this receipt is
 * still waiting for your confirmation") had no way to come from the bot the
 * submitter had been talking to.
 *
 * What it will and won't do:
 *
 * - **Only a conversation the bot is already in.** `thread` is the
 *   `thread_ref` a Slack turn's Channel context gives, and it must map to a
 *   memory thread of THIS agent (core writes that mapping when the bot first
 *   answers there). An agent cannot open a conversation with someone who never
 *   wrote to it, nor post into a channel it was only ever added to.
 * - **Not from a message someone sent in a chat app.** On such a turn the agent
 *   is answering that person, and whoever wrote it is not a member we know:
 *   they could otherwise have the bot write into another thread. Tasks and
 *   web-app turns have a member behind them.
 * - **One post per conversation every few minutes**, so a task that loops
 *   cannot flood a thread.
 *
 * The post is also saved in that conversation's memory as the agent's own
 * message: a group thread brings back only text from earlier turns
 * (docs/channels/lark-group-thread.md), and without it the agent would not
 * know, when the person answers, what it had written to them.
 *
 * Auto-attached to an agent whose Slack channel is live (agents.ts): the
 * connection is the grant, like `progress_update`. Never in `tool_names`.
 */
import { randomUUID } from "node:crypto";

import { createTool } from "@mastra/core/tools";
import type { MastraCompositeStore } from "@mastra/core/storage";
import { z } from "zod";

import { findChannelThread } from "../group-memory.js";
import { getLiveAgent } from "../live-agents.js";
import { channelTurnWithoutMember } from "../member-only-tools.js";
import { currentAgentSlug } from "./agent-admin.js";

export const SLACK_BOT_POST_TOOL_ID = "slack_bot_post";

/** A Slack thread id as the adapter encodes it: `slack:<channel>` or `slack:<channel>:<thread ts>`. */
const THREAD_REF = /^slack:[A-Z0-9]{2,}(?::[0-9]*(?:\.[0-9]+)?)?$/;

const MAX_TEXT_CHARS = 3_000;

/** The least time between two posts of this tool into one conversation. */
export const SLACK_BOT_POST_COOLDOWN_MS = 5 * 60_000;

const lastPostAt = new Map<string, number>();

/** Test hook. */
export function __clearSlackBotPosts(): void {
  lastPostAt.clear();
}

type PostingAgent = {
  getChannels?: () =>
    | { adapters?: Record<string, { postMessage?: (threadId: string, message: string) => Promise<unknown> } | undefined> }
    | undefined;
};

type MemoryStore = {
  listThreads(args: { filter: { metadata?: Record<string, unknown> }; perPage: number }): Promise<{
    threads: Array<{ id: string; resourceId: string; metadata?: Record<string, unknown> | null }>;
  }>;
  saveMessages(args: { messages: never }): Promise<unknown>;
};

export type SlackBotPostDeps = {
  storage: Pick<MastraCompositeStore, "getStore">;
  /** Defaults to the live agent's Slack adapter. */
  adapterFor?: (agentSlug: string) => { postMessage?: (threadId: string, message: string) => Promise<unknown> } | undefined;
  now?: () => number;
};

function liveSlackAdapter(agentSlug: string) {
  return (getLiveAgent(agentSlug) as PostingAgent | undefined)?.getChannels?.()?.adapters?.slack;
}

export function createSlackBotPostTool(deps: SlackBotPostDeps) {
  const now = deps.now ?? Date.now;
  const adapterFor = deps.adapterFor ?? liveSlackAdapter;
  return createTool({
    id: SLACK_BOT_POST_TOOL_ID,
    description:
      "Post a message as YOUR OWN Slack bot into a Slack conversation you are already part of, without waiting for someone to write first: a reminder, a follow-up, a result that is ready. `thread` is the `thread_ref` from the Channel context of a Slack turn in that conversation, so keep it (in your notes or a file) while the work is open. Works from a task or a web-app chat; while you are answering a Slack message, just reply. It cannot start a conversation with someone who never wrote to you. A reply in that thread reaches you as a normal Slack message.",
    inputSchema: z.object({
      thread: z
        .string()
        .min(1)
        .max(200)
        .describe("The `thread_ref` of the Slack conversation, exactly as a Slack turn's Channel context gave it (for example `slack:C0123ABCD:1700000000.000100`)."),
      text: z
        .string()
        .min(1)
        .max(MAX_TEXT_CHARS)
        .describe("What to post, in the reader's language. Short: one message, no headings or tables."),
    }),
    outputSchema: z.object({
      ok: z.boolean(),
      note: z.string(),
    }),
    execute: async (input, context) => {
      const requestContext = (context as { requestContext?: { get?: (key: string) => unknown } } | undefined)?.requestContext;
      if (channelTurnWithoutMember(requestContext)) {
        return {
          ok: false,
          note: "You are answering a message in a chat app, so reply in this conversation instead. `slack_bot_post` is for tasks and web-app chats.",
        };
      }
      const agentSlug = currentAgentSlug(context);
      if (!agentSlug) return { ok: false, note: "This tool could not tell which agent is calling it." };

      const thread = input.thread.trim();
      if (!THREAD_REF.test(thread)) {
        return {
          ok: false,
          note: "That is not a Slack `thread_ref`. Use the one a Slack turn's Channel context gave you, unchanged.",
        };
      }
      const text = input.text.trim();
      if (!text) return { ok: false, note: "Nothing to post: the text is empty." };

      const adapter = adapterFor(agentSlug);
      if (typeof adapter?.postMessage !== "function") {
        return { ok: false, note: "Slack is not connected to you right now, so nothing was posted." };
      }

      const memoryStore = (await deps.storage.getStore("memory")) as unknown as MemoryStore | undefined;
      const known = memoryStore
        ? await findChannelThread(memoryStore, { platform: "slack", externalThreadId: thread, agentSlug })
        : null;
      if (!memoryStore || !known) {
        return {
          ok: false,
          note: "You have not been part of that Slack conversation, so you can't post there. You can post only where someone has already written to you.",
        };
      }

      const key = `${agentSlug}:${thread}`;
      const at = now();
      const last = lastPostAt.get(key);
      if (last !== undefined && at - last < SLACK_BOT_POST_COOLDOWN_MS) {
        const wait = Math.ceil((SLACK_BOT_POST_COOLDOWN_MS - (at - last)) / 60_000);
        return {
          ok: false,
          note: `You posted in that conversation a moment ago. Wait about ${wait} minute${wait === 1 ? "" : "s"} before posting there again, and put everything in one message.`,
        };
      }
      if (lastPostAt.size > 512) {
        for (const [k, t] of lastPostAt) if (at - t > SLACK_BOT_POST_COOLDOWN_MS) lastPostAt.delete(k);
      }
      lastPostAt.set(key, at);

      try {
        await adapter.postMessage(thread, text);
      } catch (err) {
        lastPostAt.delete(key);
        return {
          ok: false,
          note: `Slack did not take the message (${err instanceof Error ? err.message : String(err)}). Nothing was posted.`,
        };
      }

      // What the agent reads next time someone writes in that thread.
      try {
        await memoryStore.saveMessages({
          messages: [
            {
              id: randomUUID(),
              role: "assistant",
              threadId: known.id,
              resourceId: known.resourceId,
              createdAt: new Date(at),
              type: "text",
              content: { format: 2, parts: [{ type: "text", text }], content: text },
            },
          ] as never,
        });
      } catch (err) {
        console.warn(
          `[slack-bot-post] ${agentSlug}: posted, but could not save it in the conversation:`,
          err instanceof Error ? err.message : err,
        );
      }
      return {
        ok: true,
        note: "Posted as your Slack bot. A reply in that thread reaches you as a normal Slack message.",
      };
    },
  });
}
