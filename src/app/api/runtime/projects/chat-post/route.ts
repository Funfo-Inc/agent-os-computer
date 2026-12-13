import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE } from "@/lib/api/projects";
import {
  authorizeRuntimeProjectAccess,
  runtimeProjectError,
  stringValue,
} from "@/lib/api/runtime-agent-auth";
import { MAX_DISCUSSION_MESSAGE_CHARS } from "@/lib/discussion/message-limits";
import { notifyProjectComment } from "@/lib/projects/notifications";
import { ensureDefaultTopic, touchTopic } from "@/lib/projects/topics";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * POST /api/runtime/projects/chat-post
 *
 * Runtime-only callback behind the `project_chat_post` agent tool: post a
 * message in a Project's chat, as the agent. The Project-chat twin of
 * `/api/runtime/feed/post` (`group_post`), and how a task's run puts its
 * result where its instructions say (docs/tasks.md, "Where a result is
 * posted").
 *
 * Two memberships back every post, both checked here on every call:
 *
 *  - **the person the agent works for** (`actingUserId`: the person in the
 *    chat, or the creator of the task whose run this is) must be a member of
 *    the Project. A person who is not cannot have an agent write there for
 *    them, which is the same rule as their own message.
 *  - **the agent** must be a member too. The runtime attaches the tool only to
 *    agents on at least one Project; which Project a call reaches is decided
 *    here, never from the runtime's copy.
 *
 * Any role will do for both, like a person's own message: viewers can talk in
 * a Project's chat. The message lands in the Project's main chat (its default
 * topic) at the top level, with `agent_id` set and no `author_id`, and the
 * Project's members get the usual Inbox line for it. Mentions in the body stay
 * text: a post from a schedule must not wake another agent.
 *
 * Body: { tenantId, actingUserId, agentSlug, projectId, body, turnId? }
 */

/**
 * Soft per-agent throttle, the same number as a group's: enough for a busy
 * session, too few for an agent stuck in a loop to flood a Project's chat.
 */
const AGENT_POSTS_PER_PROJECT_PER_HOUR = 30;

export async function POST(request: NextRequest) {
  const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const access = await authorizeRuntimeProjectAccess(request, payload, "read");
  if (!access.ok) return access.response;
  const { tenantId, actingUserId, agentSlug } = access.actor;
  const projectId = access.projectId;
  if (!agentSlug) return runtimeProjectError("agentSlug is required", 400);

  const text = typeof payload?.body === "string" ? payload.body.trim() : "";
  if (!text) return runtimeProjectError("body is required", 400);
  if (text.length > MAX_DISCUSSION_MESSAGE_CHARS) {
    return runtimeProjectError(
      `the message is ${text.length} characters and a chat message holds ${MAX_DISCUSSION_MESSAGE_CHARS} — post a shorter summary, and put the full text on a Page with project_upsert and link it`,
      400,
    );
  }

  const admin = supabaseAdmin();
  const [{ data: agentData, error: agentError }, { data: projectData, error: projectError }] =
    await Promise.all([
      admin
        .from("agents")
        .select("id, slug, status")
        .eq("tenant_id", tenantId)
        .eq("slug", agentSlug)
        .maybeSingle(),
      admin
        .from("task_projects")
        .select("id, name, archived_at")
        .eq("tenant_id", tenantId)
        .eq("id", projectId)
        .maybeSingle(),
    ]);
  if (agentError) return runtimeProjectError(agentError.message, 500);
  if (projectError) return runtimeProjectError(projectError.message, 500);
  const agent = agentData as { id: string; slug: string; status: string } | null;
  if (!agent || agent.status === "deleted") return runtimeProjectError("agent not found", 404);
  const project = projectData as { id: string; name: string; archived_at: string | null } | null;
  if (!project) return runtimeProjectError("project not found", 404);
  if (project.archived_at) {
    return runtimeProjectError(`the Project "${project.name}" is archived, so its chat takes no new messages`, 409);
  }

  const { data: agentMembership, error: membershipError } = await admin
    .from("project_members")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("project_id", projectId)
    .eq("member_kind", "agent")
    .eq("agent_slug", agent.slug)
    .maybeSingle();
  if (membershipError) return runtimeProjectError(membershipError.message, 500);
  if (!agentMembership) {
    return runtimeProjectError(
      `you are not a member of the Project "${project.name}" — one of its owners has to add you before you can post in its chat`,
      403,
    );
  }

  const topic = await ensureDefaultTopic(admin, tenantId, projectId, actingUserId);
  if (!topic || topic.archived_at) {
    return runtimeProjectError(`the chat of "${project.name}" is closed`, 409);
  }

  // Answering a mention in this chat already posts the reply, live, as the
  // turn's message (src/lib/feed/turns). Posting it again would say it twice.
  const turnId = stringValue(payload?.turnId);
  if (turnId && (await answersTurnInTopic(admin, tenantId, turnId, projectId, topic.id))) {
    return runtimeProjectError(
      `your reply in the chat of "${project.name}" is posted for you — write it as your answer instead of calling project_chat_post`,
      409,
    );
  }

  const throttled = await postThrottleError(admin, tenantId, projectId, project.name, agent.id);
  if (throttled) return throttled;

  const { data: inserted, error: insertError } = await admin
    .from("project_comments")
    .insert({
      tenant_id: tenantId,
      project_id: projectId,
      anchor_kind: "topic",
      anchor_ref: topic.id,
      parent_id: null,
      // The agent wrote it, never the person it works for: the chat must not
      // show a person as the author of text they did not write.
      agent_id: agent.id,
      body: text,
    })
    .select("id, created_at, body")
    .single();
  if (insertError || !inserted) {
    return runtimeProjectError(insertError?.message ?? "failed to post the message", 500);
  }
  const message = inserted as { id: string; created_at: string; body: string };

  await touchTopic(admin, topic.id, message.created_at);
  await notifyProjectComment({
    admin,
    tenantId,
    projectId,
    commentId: message.id,
    anchorKind: "topic",
    anchorRef: topic.id,
    topicId: topic.id,
    parentId: null,
    authorUserId: null,
    agentId: agent.id,
    body: message.body,
  });

  return NextResponse.json(
    {
      message: { id: message.id, created_at: message.created_at },
      project: { id: project.id, name: project.name },
    },
    { status: 201, headers: NO_STORE },
  );
}

async function postThrottleError(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  projectId: string,
  projectName: string,
  agentId: string,
): Promise<NextResponse | null> {
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count, error } = await admin
    .from("project_comments")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("project_id", projectId)
    .eq("agent_id", agentId)
    .gte("created_at", hourAgo);
  // Soft: a failed count must not block a legitimate post.
  if (error || count === null) return null;
  if (count < AGENT_POSTS_PER_PROJECT_PER_HOUR) return null;
  return runtimeProjectError(
    `you have posted ${count} messages in the chat of "${projectName}" within the last hour — wait before posting there again, and post fewer, fuller messages`,
    429,
  );
}

/** Whether `turnId` is a live turn of this tenant answering in this Project's main chat. */
async function answersTurnInTopic(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  turnId: string,
  projectId: string,
  topicId: string,
): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(turnId)) return false;
  const { data } = await admin
    .from("agent_turns")
    .select("project_id, anchor_kind, anchor_ref, status")
    .eq("tenant_id", tenantId)
    .eq("id", turnId)
    .maybeSingle();
  const turn = data as {
    project_id: string | null;
    anchor_kind: string | null;
    anchor_ref: string | null;
    status: string;
  } | null;
  return Boolean(
    turn &&
      turn.project_id === projectId &&
      turn.anchor_kind === "topic" &&
      turn.anchor_ref === topicId &&
      (turn.status === "delivered" || turn.status === "working"),
  );
}
