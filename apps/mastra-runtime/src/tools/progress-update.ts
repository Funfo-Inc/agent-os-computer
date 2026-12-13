/** Explicit wait notices: one channel/Task message, or a replaceable status
 * on a durable background run. Delivery targets always come from context. */

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { progressRunId, writeRunProgress } from "../background-run-progress.js";
import { loadEnv } from "../config.js";
import { getLiveAgent } from "../live-agents.js";
import { noteLiveCard } from "../live-card.js";
import { callAgentOsApi } from "../tool-http.js";
import { currentAgentSlug } from "./agent-admin.js";

export const PROGRESS_UPDATE_TOOL_ID = "progress_update";

/**
 * Injected for agents that attach the tool via `tool_names` (channel-enabled
 * agents get it auto-attached and are steered by the channel preamble
 * instead — see CHANNEL_PROGRESS_LINES in agents.ts).
 */
export const PROGRESS_UPDATE_SYSTEM_PROMPT = [
  "You have `progress_update`. Before work that will keep the person waiting, call it with one short sentence explaining what you are starting. Skip it for quick requests. On a background run it updates one compact status; update it again only for a meaningful milestone during longer work, at least 30 seconds apart. Messaging channels and Task comments receive at most one heads-up. Never expose private reasoning or tool traces, invent progress or promise an exact finish time. Keep working after the notice; the final reply must contain the complete result.",
].join("\n");

/**
 * Runs that already sent their one heads-up, keyed per turn (channel) or per
 * run (Task). Values are insert timestamps so stale keys can be swept; the
 * map caps outbound channel/Task notifications within this process. Durable
 * run status has its own persisted rate limit.
 */
const sentHeadsUp = new Map<string, number>();
const SENT_TTL_MS = 6 * 60 * 60 * 1000;
const SENT_SWEEP_AT = 512;

function alreadySent(key: string): boolean {
  if (sentHeadsUp.size >= SENT_SWEEP_AT) {
    const cutoff = Date.now() - SENT_TTL_MS;
    for (const [k, at] of sentHeadsUp) {
      if (at < cutoff) sentHeadsUp.delete(k);
    }
  }
  if (sentHeadsUp.has(key)) return true;
  sentHeadsUp.set(key, Date.now());
  return false;
}

/** Test hook: forget every recorded heads-up. */
export function __clearProgressUpdateState(): void {
  sentHeadsUp.clear();
}

const ALREADY_SENT_NOTE =
  "You already sent the heads-up for this run — keep working and put everything that matters in your final reply.";

type RequestContextReader = { requestContext?: { get?: (key: string) => unknown } };

function contextString(context: unknown, key: string): string | null {
  const raw = (context as RequestContextReader)?.requestContext?.get?.(key);
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * The `channel` request-context entry, read directly rather than through
 * `readChannelFromRequestContext`: that reader serves the prompt block and
 * deliberately drops `threadId`/`messageId`, which are exactly the fields
 * delivery needs (the same two the core channel tools resolve adapters from).
 */
function channelTarget(
  context: unknown,
): { platform: string; threadId: string; messageId: string | null } | null {
  const raw = (context as RequestContextReader)?.requestContext?.get?.("channel");
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const platform = typeof record.platform === "string" ? record.platform.trim() : "";
  const threadId = typeof record.threadId === "string" ? record.threadId.trim() : "";
  if (!platform || !threadId) return null;
  const messageId = typeof record.messageId === "string" ? record.messageId.trim() : "";
  return { platform, threadId, messageId: messageId || null };
}

/** The narrow slice of a live agent this tool touches. */
type ChannelPostingAgent = {
  getChannels?: () => {
    adapters?: Record<string, { postMessage?: (threadId: string, message: string) => Promise<unknown> } | undefined>;
  } | undefined;
};

export const progressUpdateTool = createTool({
  id: PROGRESS_UPDATE_TOOL_ID,
  description:
    "Explain a long wait with a short status in the sender's language. Call BEFORE slow work, then continue working and deliver a complete final reply. Skip quick requests. Background runs update one compact status; later meaningful milestones can replace it, at least 30 seconds apart. Messaging channels receive just ONE immediate heads-up; Tasks receive at most one comment. Describe concrete work, not private reasoning, tool traces, made-up percentages or an exact finish time.",
  inputSchema: z.object({
    message: z
      .string()
      .min(1)
      .describe(
        "The wait notice, one or two short sentences in the sender's language: what you are starting, a rough sense of the wait, and that you will report back.",
      ),
  }),
  outputSchema: z.object({
    delivered: z
      .enum(["channel", "task", "run", "none"])
      .describe("Where the notice landed; `none` means no notice was needed or an update was suppressed."),
    note: z.string().optional(),
  }),
  execute: async (input, context) => {
    // Whatever happens below, the notice stays one message: no markdown walls.
    const message = input.message.trim().slice(0, 1_000);
    if (!message) {
      return { delivered: "none" as const, note: "Empty message — nothing was sent." };
    }

    const channel = channelTarget(context);
    if (channel) {
      // Keyed by the inbound message when we have it, so each incoming
      // message (= each turn) gets its own single heads-up; two people
      // messaging the same group thread do not consume each other's.
      const key = `ch:${channel.platform}:${channel.threadId}:${channel.messageId ?? "-"}`;
      if (alreadySent(key)) return { delivered: "none" as const, note: ALREADY_SENT_NOTE };
      // A Lark turn's live card shows it as its status line: a separate
      // message would land under the card the reply then appears in.
      if (noteLiveCard(context?.requestContext, message)) return { delivered: "channel" as const };
      const slug = currentAgentSlug(context);
      const adapter = slug
        ? (getLiveAgent(slug) as ChannelPostingAgent | undefined)?.getChannels?.()?.adapters?.[
            channel.platform
          ]
        : undefined;
      if (!adapter || typeof adapter.postMessage !== "function") {
        // Undo the claim so a retry after the channel heals can still send.
        sentHeadsUp.delete(key);
        throw new Error(
          `${PROGRESS_UPDATE_TOOL_ID}: this conversation's messaging channel is not connected right now — keep working and put everything in your final reply.`,
        );
      }
      try {
        await adapter.postMessage(channel.threadId, message);
      } catch (err) {
        sentHeadsUp.delete(key);
        throw new Error(
          `${PROGRESS_UPDATE_TOOL_ID}: the notice could not be delivered (${err instanceof Error ? err.message : String(err)}) — keep working and put everything in your final reply.`,
        );
      }
      return { delivered: "channel" as const };
    }

    const runId = progressRunId(context?.requestContext, currentAgentSlug(context));
    const saved = runId ? await writeRunProgress(loadEnv().root, runId, message) : false;
    const runResult = saved
      ? { delivered: "run" as const }
      : { delivered: "none" as const, note: "Keep working; only update a meaningful milestone after at least 30 seconds, then put the complete result in your final reply." };

    const ticketId = contextString(context, "task_ticket_id");
    if (ticketId) {
      const taskRunId = contextString(context, "background_run_id") ?? runId;
      const key = `task:${taskRunId ?? ticketId}`;
      if (alreadySent(key)) return runId ? runResult : { delivered: "none" as const, note: ALREADY_SENT_NOTE };
      const env = loadEnv();
      const actingUserId = contextString(context, "user_id");
      if (!env.agentOsApiUrl || !actingUserId) {
        sentHeadsUp.delete(key);
        if (runId) return runResult;
        return {
          delivered: "none" as const,
          note: "This run has no route to the Task board — keep working; your result is recorded when the run finishes.",
        };
      }
      // Same route and attribution as a scheduled run's result line: the comment
      // shows on the task as the agent's, and agent comments never notify.
      const res = await callAgentOsApi(`${env.agentOsApiUrl}/api/runtime/tasks/comment`, env.gatewaySecret, {
        tenantId: env.tenantId,
        actingUserId,
        agentSlug: currentAgentSlug(context),
        ticketId,
        body: message,
      });
      if (!res.ok) {
        sentHeadsUp.delete(key);
        const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
        throw new Error(
          `${PROGRESS_UPDATE_TOOL_ID} failed: ${typeof body?.error === "string" ? body.error : `HTTP ${res.status}`} — keep working and record the outcome when you finish.`,
        );
      }
      return { delivered: "task" as const };
    }

    if (runId) return runResult;

    return {
      delivered: "none" as const,
      note: "This conversation already shows your progress live — no wait notice needed; just continue working.",
    };
  },
});
