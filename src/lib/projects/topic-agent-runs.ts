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
import { topicMemoryResource } from "@/lib/discussion/memory-resources";
import { topicIntroLine, topicReplyInstruction } from "@/lib/discussion/surface-copy";
import {
  chainedRunRequests,
  loadProjectName,
  resolveAgentReplyMentions,
} from "@/lib/projects/agent-reply-mentions";
import { notifyProjectComment } from "@/lib/projects/notifications";
import { touchTopic } from "@/lib/projects/topics";
import type { ProjectTopicRow } from "@/lib/supabase/types";

/**
 * `@agent` in the project channel → an agent run whose reply lands back in the
 * channel (docs/plans/artifact-discussion.md). The channel is stored as the
 * project's default topic row, which is all "topic" means here now: the
 * topics view is gone, so nothing agent-facing names a topic.
 *
 * The lifecycle (enqueue → kickoff prompt → stream drain → reconcile → reply)
 * lives in the shared engine (`src/lib/discussion/agent-runs.ts`); this module
 * is the topic surface: `project_comments` rows anchored `topic`, run metadata
 * under `project_topic`, and topic-flavoured kickoff wording.
 */

/** How many mentioned agents one message may wake. Guards against `@`-spam. */
export const MAX_AGENTS_PER_MESSAGE = MAX_AGENTS_PER_DISCUSSION_MESSAGE;

export type TopicMentionAgent = DiscussionMentionAgent;

export type TopicRunRequest = DiscussionRunRequestBase & {
  projectId: string;
  projectName: string;
  topic: ProjectTopicRow;
};

export type TopicRunOutcome = DiscussionRunOutcome;

type TopicAnchor = { projectId: string; topicId: string };

const topicSurface: DiscussionRunSurface<TopicRunRequest, TopicAnchor> = {
  triggerKind: "project_topic",
  metadataKey: "project_topic",
  logScope: "[projects] topic",
  sessionTitle: (req) => req.projectName,
  memoryResource: (req) => topicMemoryResource(req.topic.id),
  threadMetadata: (req) => ({
    source: "project-topic",
    project_id: req.projectId,
    topic_id: req.topic.id,
  }),
  sessionKey: (req) => ({ field: "topic_id", value: req.topic.id }),
  runMetadata: (req) => ({
    project_id: req.projectId,
    topic_id: req.topic.id,
    comment_id: req.message.id,
    thread_root_id: req.threadRootId,
    reply_parent_id: req.replyParentId,
    requested_by: req.requestedByUserId,
    locale: req.locale,
  }),
  requestContextExtras: (req) => ({
    project_id: req.projectId,
    project_topic_id: req.topic.id,
  }),
  introLines: (req) => [topicIntroLine(req.locale, req.projectName)],
  replyInstruction: (locale) => topicReplyInstruction(locale),
  contextQuery: (req) =>
    req.admin
      .from("project_comments")
      .select(DISCUSSION_CONTEXT_COLUMNS)
      .eq("tenant_id", req.tenantId)
      .eq("project_id", req.projectId)
      .eq("anchor_kind", "topic")
      .eq("anchor_ref", req.topic.id),
  anchorOf: (req) => ({ projectId: req.projectId, topicId: req.topic.id }),
  anchorFromMetadata: (meta) => {
    const projectId = metadataString(meta.project_id);
    const topicId = metadataString(meta.topic_id);
    return projectId && topicId ? { projectId, topicId } : null;
  },
  /**
   * Insert an agent-authored message, fan out its notifications, and — when
   * the agent named a colleague — wake it in the same topic
   * (`agent-reply-mentions.ts`).
   */
  postReply: async (admin, input) => {
    const resolved = await resolveAgentReplyMentions(admin, {
      tenantId: input.tenantId,
      projectId: input.anchor.projectId,
      body: input.body,
      origin: input.origin,
    });
    const { data, error } = await admin
      .from("project_comments")
      .insert({
        tenant_id: input.tenantId,
        project_id: input.anchor.projectId,
        anchor_kind: "topic",
        anchor_ref: input.anchor.topicId,
        parent_id: input.parentId,
        agent_id: input.agentId,
        body: resolved.body,
      })
      .select("id, created_at")
      .maybeSingle();
    if (error || !data) {
      console.error("[projects] failed to post agent topic message", error);
      return;
    }
    const reply = data as { id: string; created_at: string };

    await touchTopic(admin, input.anchor.topicId, reply.created_at);
    await notifyProjectComment({
      admin,
      tenantId: input.tenantId,
      projectId: input.anchor.projectId,
      commentId: reply.id,
      anchorKind: "topic",
      anchorRef: input.anchor.topicId,
      topicId: input.anchor.topicId,
      parentId: input.parentId,
      authorUserId: null,
      agentId: input.agentId,
      body: resolved.body,
      names: resolved.names,
    });

    if (input.origin && resolved.wake.length > 0) {
      const { projectId, topicId } = input.anchor;
      const [projectName, topic] = await Promise.all([
        loadProjectName(admin, projectId),
        loadTopic(admin, topicId),
      ]);
      if (!topic) {
        console.error("[projects] topic disappeared before a chained mention could run", topicId);
        return;
      }
      await topicDiscussionEngine.enqueueRuns(
        chainedRunRequests({
          admin,
          tenantId: input.tenantId,
          reply: {
            id: reply.id,
            body: resolved.body,
            created_at: reply.created_at,
            parent_id: input.parentId,
          },
          origin: input.origin,
          resolved,
        }).map((base): TopicRunRequest => ({ ...base, projectId, projectName, topic })),
      );
    }
  },
};

async function loadTopic(
  admin: Parameters<typeof loadProjectName>[0],
  topicId: string,
): Promise<ProjectTopicRow | null> {
  const { data } = await admin.from("project_topics").select("*").eq("id", topicId).maybeSingle();
  return (data as ProjectTopicRow | null) ?? null;
}

export const topicDiscussionEngine = createDiscussionRunEngine(topicSurface);

/**
 * Fire one run per mentioned agent. Never throws: a runtime that's down leaves
 * a short agent-authored note in the topic instead of failing the human's
 * message, which has already been persisted by the time we get here.
 */
export const enqueueTopicAgentRuns = topicDiscussionEngine.enqueueRuns;

export const reconcileTopicAgentRunById = topicDiscussionEngine.reconcileRunById;

/**
 * Post the agent's answer into the topic once its run finishes. Idempotent via
 * `metadata.project_topic.reconciled_at`, so the several places that notice a
 * terminal run (stream drain, runtime sweeper, UI-triggered probe) can all call
 * it without duplicating the message.
 */
export const reconcileTopicAgentRun = topicDiscussionEngine.reconcileRun;

/**
 * Resolve the user's stored locale so the kickoff prompt and any status message
 * read in their language, matching the task-ticket path.
 */
export const resolveUserLocale = resolveMentionUserLocale;
