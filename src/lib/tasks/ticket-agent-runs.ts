import "server-only";

import {
  createDiscussionRunEngine,
  MAX_AGENTS_PER_DISCUSSION_MESSAGE,
  metadataString,
  resolveMentionUserLocale,
  DISCUSSION_CONTEXT_COLUMNS,
  type DiscussionMentionAgent,
  type DiscussionRunOutcome,
  type DiscussionRunRequestBase,
  type DiscussionRunSurface,
} from "@/lib/discussion/agent-runs";
import { ticketMemoryResource } from "@/lib/discussion/memory-resources";
import { ticketChannelTitle, ticketIntroLines, ticketReplyInstruction } from "@/lib/discussion/surface-copy";
import type { TaskTicketRow } from "@/lib/supabase/types";
import { notifyTaskComment } from "@/lib/tasks/notifications";

/**
 * `@agent` in a ticket's discussion channel → an agent run whose reply lands
 * back in that channel.
 *
 * The lifecycle lives in the shared engine (`src/lib/discussion/agent-runs.ts`);
 * this module is the ticket surface: `task_comments` rows, run metadata under
 * `task_mention`, and the ticket-flavoured kickoff that carries the ticket's
 * title and description.
 *
 * Deliberately distinct from the ticket's *own* scheduled/manual run
 * (`run-due-agent-tickets.ts`): a mention is a conversation turn, not the
 * ticket's work. It therefore leaves `background_agent_runs.task_ticket_id`
 * null — setting it would make `reconcileTaskTicketRun` flip the ticket's
 * `run_status` and reschedule its cron just because somebody asked a question.
 */

/** How many mentioned agents one message may wake. Guards against `@`-spam. */
export const MAX_AGENTS_PER_TICKET_MESSAGE = MAX_AGENTS_PER_DISCUSSION_MESSAGE;

export const TICKET_MENTION_TRIGGER_KIND = "task_mention";

export type TicketMentionAgent = DiscussionMentionAgent;

export type TicketRunRequest = DiscussionRunRequestBase & {
  ticket: Pick<TaskTicketRow, "id" | "title" | "description">;
};

export type TicketRunOutcome = DiscussionRunOutcome;

type TicketAnchor = { ticketId: string };

const ticketSurface: DiscussionRunSurface<TicketRunRequest, TicketAnchor> = {
  triggerKind: TICKET_MENTION_TRIGGER_KIND,
  metadataKey: "task_mention",
  logScope: "[tasks] ticket mention",
  sessionTitle: (req) => ticketChannelTitle(req.ticket.title),
  memoryResource: (req) => ticketMemoryResource(req.ticket.id),
  threadMetadata: (req) => ({
    source: "task-ticket-discussion",
    task_ticket_id: req.ticket.id,
  }),
  sessionKey: (req) => ({ field: "ticket_id", value: req.ticket.id }),
  runMetadata: (req) => ({
    ticket_id: req.ticket.id,
    comment_id: req.message.id,
    thread_root_id: req.threadRootId,
    reply_parent_id: req.replyParentId,
    requested_by: req.requestedByUserId,
    locale: req.locale,
  }),
  requestContextExtras: (req) => ({ task_ticket_id: req.ticket.id }),
  introLines: (req) => ticketIntroLines(req.locale, req.ticket),
  replyInstruction: (locale) => ticketReplyInstruction(locale),
  contextQuery: (req) =>
    req.admin
      .from("task_comments")
      .select(DISCUSSION_CONTEXT_COLUMNS)
      .eq("tenant_id", req.tenantId)
      .eq("ticket_id", req.ticket.id),
  anchorOf: (req) => ({ ticketId: req.ticket.id }),
  anchorFromMetadata: (meta) => {
    const ticketId = metadataString(meta.ticket_id);
    return ticketId ? { ticketId } : null;
  },
  /** Insert an agent-authored comment and fan out its notifications. */
  postReply: async (admin, input) => {
    const { data, error } = await admin
      .from("task_comments")
      .insert({
        tenant_id: input.tenantId,
        ticket_id: input.anchor.ticketId,
        parent_id: input.parentId,
        agent_id: input.agentId,
        body: input.body,
      })
      .select("id")
      .maybeSingle();
    if (error || !data) {
      console.error("[tasks] failed to post agent ticket message", error);
      return;
    }

    await notifyTaskComment({
      admin,
      tenantId: input.tenantId,
      ticketId: input.anchor.ticketId,
      agentId: input.agentId,
      parentId: input.parentId,
      body: input.body,
      commentId: (data as { id: string }).id,
    });
  },
};

export const ticketDiscussionEngine = createDiscussionRunEngine(ticketSurface);

/**
 * Fire one run per mentioned agent. Never throws: a runtime that's down leaves
 * a short agent-authored note on the ticket instead of failing the human's
 * message, which has already been persisted by the time we get here.
 */
export const enqueueTicketAgentRuns = ticketDiscussionEngine.enqueueRuns;

export const reconcileTicketMentionRunById = ticketDiscussionEngine.reconcileRunById;

/**
 * Post the agent's answer onto the ticket once its run finishes. Idempotent via
 * `metadata.task_mention.reconciled_at`, so the several places that notice a
 * terminal run (stream drain, runtime sweeper, UI-triggered probe) can all call
 * it without duplicating the message.
 */
export const reconcileTicketMentionRun = ticketDiscussionEngine.reconcileRun;

/**
 * Resolve the user's stored locale so the kickoff prompt and any status message
 * read in their language, matching the project-topic path.
 */
export const resolveTicketUserLocale = resolveMentionUserLocale;
