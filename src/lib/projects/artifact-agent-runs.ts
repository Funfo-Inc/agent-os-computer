import "server-only";

import {
  createDiscussionRunEngine,
  MAX_AGENTS_PER_DISCUSSION_MESSAGE,
  metadataString,
  DISCUSSION_CONTEXT_COLUMNS,
  type DiscussionMentionAgent,
  type DiscussionRunOutcome,
  type DiscussionRunRequestBase,
  type DiscussionRunSurface,
} from "@/lib/discussion/agent-runs";
import { artifactMemoryResource } from "@/lib/discussion/memory-resources";
import { artifactIntroLines, artifactReplyInstruction, artifactTitle } from "@/lib/discussion/surface-copy";
import {
  chainedRunRequests,
  loadProjectName,
  resolveAgentReplyMentions,
} from "@/lib/projects/agent-reply-mentions";
import { artifactAnchorKey, isArtifactAnchorKind, type ArtifactAnchorKind } from "@/lib/projects/artifact-anchors";
import { notifyProjectComment } from "@/lib/projects/notifications";

/**
 * `@agent` in an artifact's discussion channel — a database table, one of its
 * rows, a page, or an app (docs/plans/artifact-discussion.md) — → an agent run
 * whose reply lands back in that channel.
 *
 * The lifecycle lives in the shared engine (`src/lib/discussion/agent-runs.ts`);
 * this is the fourth surface, and the first that is *anchor-generic*: one
 * trigger kind (`project_artifact`) covers every artifact kind, with the
 * anchor's identity carried in the run metadata's `anchor_key`. For page
 * anchors the kickoff additionally points the agent at the page's file on its
 * agent computer — the whole point of anchored discussion is that the agent
 * answers about the thing.
 */

/** How many mentioned agents one message may wake. Guards against `@`-spam. */
export const MAX_AGENTS_PER_ARTIFACT_MESSAGE = MAX_AGENTS_PER_DISCUSSION_MESSAGE;

export const ARTIFACT_MENTION_TRIGGER_KIND = "project_artifact";

export type ArtifactMentionAgent = DiscussionMentionAgent;

export type ArtifactRunRequest = DiscussionRunRequestBase & {
  projectId: string;
  projectName: string;
  anchorKind: ArtifactAnchorKind;
  anchorRef: string;
  /** Display label for the artifact (table title, page title, app name). */
  anchorLabel: string;
};

export type ArtifactRunOutcome = DiscussionRunOutcome;

type ArtifactAnchor = {
  projectId: string;
  anchorKind: ArtifactAnchorKind;
  anchorRef: string;
  anchorLabel: string | null;
};

function anchorTitle(req: ArtifactRunRequest): string {
  return artifactTitle(req.anchorKind, req.anchorRef, req.anchorLabel);
}

const artifactSurface: DiscussionRunSurface<ArtifactRunRequest, ArtifactAnchor> = {
  triggerKind: ARTIFACT_MENTION_TRIGGER_KIND,
  metadataKey: "project_artifact",
  logScope: "[projects] artifact",
  sessionTitle: (req) => anchorTitle(req),
  memoryResource: (req) => artifactMemoryResource(req.projectId, req.anchorKind, req.anchorRef),
  threadMetadata: (req) => ({
    source: "project-artifact-discussion",
    project_id: req.projectId,
    anchor_kind: req.anchorKind,
    anchor_ref: req.anchorRef,
  }),
  sessionKey: (req) => ({
    field: "anchor_key",
    value: artifactAnchorKey(req.anchorKind, req.anchorRef),
  }),
  runMetadata: (req) => ({
    project_id: req.projectId,
    anchor_kind: req.anchorKind,
    anchor_ref: req.anchorRef,
    anchor_key: artifactAnchorKey(req.anchorKind, req.anchorRef),
    anchor_label: anchorTitle(req),
    comment_id: req.message.id,
    thread_root_id: req.threadRootId,
    reply_parent_id: req.replyParentId,
    requested_by: req.requestedByUserId,
    locale: req.locale,
  }),
  requestContextExtras: (req) => ({ project_id: req.projectId }),
  introLines: (req) =>
    artifactIntroLines({
      locale: req.locale,
      kind: req.anchorKind,
      ref: req.anchorRef,
      name: anchorTitle(req),
      projectId: req.projectId,
      projectName: req.projectName,
    }),
  replyInstruction: (locale) => artifactReplyInstruction(locale),
  contextQuery: (req) =>
    req.admin
      .from("project_comments")
      .select(DISCUSSION_CONTEXT_COLUMNS)
      .eq("tenant_id", req.tenantId)
      .eq("project_id", req.projectId)
      .eq("anchor_kind", req.anchorKind)
      .eq("anchor_ref", req.anchorRef),
  anchorOf: (req) => ({
    projectId: req.projectId,
    anchorKind: req.anchorKind,
    anchorRef: req.anchorRef,
    anchorLabel: anchorTitle(req),
  }),
  anchorFromMetadata: (meta) => {
    const projectId = metadataString(meta.project_id);
    const anchorKind = metadataString(meta.anchor_kind);
    const anchorRef = metadataString(meta.anchor_ref);
    if (!projectId || !anchorRef || !isArtifactAnchorKind(anchorKind)) return null;
    return { projectId, anchorKind, anchorRef, anchorLabel: metadataString(meta.anchor_label) };
  },
  /**
   * Insert an agent-authored message, fan out its notifications, and — when
   * the agent named a colleague — wake it in the same channel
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
        anchor_kind: input.anchor.anchorKind,
        anchor_ref: input.anchor.anchorRef,
        parent_id: input.parentId,
        agent_id: input.agentId,
        body: resolved.body,
      })
      .select("id, created_at")
      .maybeSingle();
    if (error || !data) {
      console.error("[projects] failed to post agent artifact message", error);
      return;
    }
    const reply = data as { id: string; created_at: string };

    await notifyProjectComment({
      admin,
      tenantId: input.tenantId,
      projectId: input.anchor.projectId,
      commentId: reply.id,
      anchorKind: input.anchor.anchorKind,
      anchorRef: input.anchor.anchorRef,
      anchorName: input.anchor.anchorLabel,
      parentId: input.parentId,
      authorUserId: null,
      agentId: input.agentId,
      body: resolved.body,
      names: resolved.names,
    });

    if (input.origin && resolved.wake.length > 0) {
      const { projectId, anchorKind, anchorRef, anchorLabel } = input.anchor;
      const projectName = await loadProjectName(admin, projectId);
      await artifactDiscussionEngine.enqueueRuns(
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
        }).map(
          (base): ArtifactRunRequest => ({
            ...base,
            projectId,
            projectName,
            anchorKind,
            anchorRef,
            anchorLabel: anchorLabel ?? "",
          }),
        ),
      );
    }
  },
};

export const artifactDiscussionEngine = createDiscussionRunEngine(artifactSurface);

/**
 * Fire one run per mentioned agent. Never throws: a runtime that's down leaves
 * a short agent-authored note in the channel instead of failing the human's
 * message, which has already been persisted by the time we get here.
 */
export const enqueueArtifactAgentRuns = artifactDiscussionEngine.enqueueRuns;

export const reconcileArtifactAgentRunById = artifactDiscussionEngine.reconcileRunById;
