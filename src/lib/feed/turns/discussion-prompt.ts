import "server-only";

import type { TenantRole } from "@/lib/agents/run-access";
import { projectCapabilitiesForUser } from "@/lib/api/projects";
import { buildClientTurnPrompt } from "@/lib/client-api/prompt";
import { CONTEXT_MESSAGE_LIMIT, KICKOFF_CHAR_BUDGET } from "@/lib/discussion/context-window";
import { canDispatchFromDepth, mentionAuthor, peerMentionLines } from "@/lib/discussion/mention-chain";
import {
  artifactMemoryResource,
  ticketMemoryResource,
  topicMemoryResource,
} from "@/lib/discussion/memory-resources";
import {
  artifactIntroLines,
  artifactReplyInstruction,
  artifactTitle,
  mentionOrderLine,
  ticketChannelTitle,
  ticketIntroLines,
  ticketReplyInstruction,
  topicIntroLine,
  topicReplyInstruction,
} from "@/lib/discussion/surface-copy";
import { normalizeLocale, type Locale } from "@/lib/i18n/locales";
import { mentionPeers } from "@/lib/projects/agent-reply-mentions";
import { ARTIFACT_MENTION_TRIGGER_KIND } from "@/lib/projects/artifact-agent-runs";
import { artifactAnchorKey, isArtifactAnchorKind } from "@/lib/projects/artifact-anchors";
import { loadProjectDirectory, runnableMentionAgents, type ProjectDirectory } from "@/lib/projects/directory";
import { supabaseAdmin } from "@/lib/supabase/server";
import { canAccessTicket } from "@/lib/tasks/access";
import { TICKET_MENTION_TRIGGER_KIND } from "@/lib/tasks/ticket-agent-runs";
import { loadTicketAgentRunAccess, loadTicketDirectory, runnableTicketAgents } from "@/lib/tasks/ticket-directory";

import { renderConversationContext, rowsSinceAgentSpoke, type ContextRow } from "./context";
import { ACCESS_ERROR_PREFIX, type TurnPrompt } from "./delivery";
import { buildGroupTurnPrompt, type TurnPromptResult } from "./prompt";
import { joinsRunningTurn, type TurnDelivery } from "./types";

/**
 * A turn's prompt on every surface: groups in prompt.ts, project discussions
 * (the project channel and the discussions beside tables, pages and apps) and
 * ticket discussions here. Each carries what that surface's kickoff prompt
 * carried on the old engine — same opening lines, reply instruction and
 * request-context entries, the same memory resource, and the memory thread
 * the old engine used, adopted so the agent keeps what it knew — and checks
 * access as it is now, at delivery, not as it was when the message was
 * posted.
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

export async function buildTurnPrompt(
  admin: SupabaseAdmin,
  delivery: TurnDelivery,
  directory: ProjectDirectory,
  names: ReadonlyMap<string, string>,
): Promise<TurnPromptResult> {
  switch (delivery.turn.surface) {
    case "project":
      return buildProjectTurnPrompt(admin, delivery, names);
    case "ticket":
      return buildTicketTurnPrompt(admin, delivery, names);
    case "client":
      return buildClientTurnPrompt(admin, delivery, names);
    default:
      return buildGroupTurnPrompt(admin, delivery, directory, names);
  }
}

function denial(delivery: TurnDelivery) {
  return (reason: string): TurnPromptResult => ({
    ok: false,
    error: `${ACCESS_ERROR_PREFIX}${reason}`,
    skip: joinsRunningTurn(delivery.turn),
  });
}

/** The people whose run access backs the turn: who asked, and who wrote its messages. */
function turnPeople(delivery: TurnDelivery): string[] {
  return [
    ...new Set(
      [delivery.turn.requested_by, ...delivery.inputs.map((message) => message.author_id)].filter(
        (id): id is string => Boolean(id),
      ),
    ),
  ];
}

/** Each person's role in the agent computer; absent for anyone who left it. */
async function tenantRoles(admin: SupabaseAdmin, tenantId: string, people: string[]): Promise<Map<string, TenantRole>> {
  if (people.length === 0) return new Map();
  const { data } = await admin.from("tenant_members").select("user_id, role").eq("tenant_id", tenantId).in("user_id", people);
  return new Map(((data ?? []) as { user_id: string; role: TenantRole }[]).map((row) => [row.user_id, row.role]));
}

/** The request-context entries every surface shares; the caller adds its own. */
function baseRequestContext(delivery: TurnDelivery, email: string | null, thread: string | null): Record<string, string> {
  const { turn } = delivery;
  const context: Record<string, string> = {
    tenant_id: turn.tenant_id,
    mention_author: mentionAuthor({ mentionDepth: turn.mention_depth }),
    agent_turn_id: turn.id,
  };
  if (turn.requested_by) {
    context.user_id = turn.requested_by;
    context.owner_user_id = turn.requested_by;
  }
  if (email) context.user_email = email;
  if (thread) context.session_id = thread;
  return context;
}

function asker(delivery: TurnDelivery, names: ReadonlyMap<string, string>, email: string | null): TurnPrompt["asker"] {
  const id = delivery.turn.requested_by;
  return id ? { id, name: names.get(`user:${id}`) ?? null, email } : null;
}

async function userEmail(admin: SupabaseAdmin, userId: string | null): Promise<string | null> {
  if (!userId) return null;
  try {
    const { data } = await admin.auth.admin.getUserById(userId);
    return data?.user?.email ?? null;
  } catch {
    return null;
  }
}

/** The agents one message mentioned, in answering order, by display name. */
async function mentionOrderNames(
  admin: SupabaseAdmin,
  delivery: TurnDelivery,
  names: ReadonlyMap<string, string>,
): Promise<string[]> {
  const { data } = await admin
    .from("agent_turns")
    .select("agent_slug, created_at")
    .eq("tenant_id", delivery.turn.tenant_id)
    .eq("conversation_key", delivery.turn.conversation_key)
    .eq("trigger_message_id", delivery.turn.trigger_message_id)
    .order("created_at", { ascending: true });
  return ((data ?? []) as { agent_slug: string }[]).map((row) => names.get(`agent:${row.agent_slug}`) ?? row.agent_slug);
}

async function agentNamesById(admin: SupabaseAdmin, rows: readonly ContextRow[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.map((row) => row.agent_id).filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Map();
  const { data } = await admin.from("agents").select("id, name").in("id", ids);
  return new Map(((data ?? []) as { id: string; name: string }[]).map((row) => [row.id, row.name]));
}

/**
 * The memory thread the old engine kept for this agent here: one
 * `chat_sessions` row per conversation and agent, found through its latest
 * run's metadata (`DiscussionRunSurface.sessionKey`).
 */
async function legacyMemoryThread(
  admin: SupabaseAdmin,
  turn: TurnDelivery["turn"],
  key: { triggerKind: string; metadataKey: string; field: string; value: string },
): Promise<string | null> {
  const { data } = await admin
    .from("background_agent_runs")
    .select("session_id")
    .eq("tenant_id", turn.tenant_id)
    .eq("agent_id", turn.agent_id)
    .eq("trigger_kind", key.triggerKind)
    .filter(`metadata->${key.metadataKey}->>${key.field}`, "eq", key.value)
    .not("session_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as { session_id?: string | null } | null)?.session_id ?? null;
}

async function contextBlock(
  admin: SupabaseAdmin,
  delivery: TurnDelivery,
  locale: Locale,
  names: ReadonlyMap<string, string>,
  newestFirst: ContextRow[],
): Promise<string | null> {
  const rows = rowsSinceAgentSpoke(
    newestFirst,
    delivery.turn.agent_id,
    new Set(delivery.inputs.map((message) => message.id)),
  );
  return renderConversationContext({
    rows,
    locale,
    names,
    agentNames: await agentNamesById(admin, rows),
    budget: KICKOFF_CHAR_BUDGET - delivery.inputs.reduce((total, message) => total + message.body.length, 0),
  });
}

const CONTEXT_COLUMNS = "id, body, author_id, agent_id, status, created_at";

// ---------------------------------------------------------------------------
// Project discussions

async function buildProjectTurnPrompt(
  admin: SupabaseAdmin,
  delivery: TurnDelivery,
  names: ReadonlyMap<string, string>,
): Promise<TurnPromptResult> {
  const { turn } = delivery;
  const denied = denial(delivery);
  const locale = normalizeLocale(turn.locale);
  const projectId = turn.project_id;
  const kind = turn.anchor_kind;
  const ref = turn.anchor_ref;
  if (!projectId || !kind || !ref) return denied("the discussion is gone");

  const { data: project } = await admin.from("task_projects").select("id, name").eq("tenant_id", turn.tenant_id)
    .eq("id", projectId).maybeSingle();
  if (!project) return denied("the project was deleted");
  if (kind === "topic") {
    const { data } = await admin.from("project_topics").select("id, archived_at").eq("project_id", projectId)
      .eq("id", ref).maybeSingle();
    const topic = data as { id: string; archived_at: string | null } | null;
    if (!topic || topic.archived_at) return denied("the discussion was archived or deleted");
  } else if (!isArtifactAnchorKind(kind)) {
    return denied("the discussion is gone");
  }

  const people = turnPeople(delivery);
  if (!turn.requested_by || people.length === 0) return denied("nobody asked for this turn");
  const roles = await tenantRoles(admin, turn.tenant_id, people);
  for (const userId of people) {
    if (!roles.has(userId)) return denied("the person who asked is no longer in this agent computer");
    const capabilities = await projectCapabilitiesForUser({ tenantId: turn.tenant_id, userId, projectId });
    if (!capabilities?.canRead) return denied("the person who asked is no longer in this project");
  }
  const directory = await loadProjectDirectory(admin, turn.tenant_id, projectId);
  const agent = directory.agents.find((candidate) => candidate.slug === turn.agent_slug);
  if (!agent) return denied("the agent is no longer in this project");
  // Mentioning an agent runs it on the asker's authority (delegated, never granted).
  if ((await runnableMentionAgents([agent], turn.tenant_id, turn.requested_by)).length === 0) {
    return denied("the person who asked can no longer run this agent");
  }

  const isTopic = kind === "topic";
  const thread = isTopic
    ? await legacyMemoryThread(admin, turn, {
        triggerKind: "project_topic",
        metadataKey: "project_topic",
        field: "topic_id",
        value: ref,
      })
    : await legacyMemoryThread(admin, turn, {
        triggerKind: ARTIFACT_MENTION_TRIGGER_KIND,
        metadataKey: "project_artifact",
        field: "anchor_key",
        value: artifactAnchorKey(kind, ref),
      });
  const email = await userEmail(admin, turn.requested_by);
  const requestContext = baseRequestContext(delivery, email, thread);
  requestContext.trigger_kind = isTopic ? "project_topic" : ARTIFACT_MENTION_TRIGGER_KIND;
  requestContext.project_id = projectId;
  if (isTopic) requestContext.project_topic_id = ref;

  const projectName = (project as { name: string }).name ?? "";
  const title = isTopic || !isArtifactAnchorKind(kind) ? projectName : artifactTitle(kind, ref, null);
  const lines = isTopic
    ? [topicIntroLine(locale, projectName)]
    : isArtifactAnchorKind(kind)
      ? artifactIntroLines({ locale, kind, ref, name: title, projectId, projectName })
      : [];
  const order = mentionOrderLine(locale, await mentionOrderNames(admin, delivery, names));
  if (order) lines.push("", order);
  lines.push("", isTopic ? topicReplyInstruction(locale) : artifactReplyInstruction(locale));
  // Only while the reply may still bring someone in: an agent at the chain
  // cap isn't told about peers, so it doesn't write an `@` that stays inert.
  if (canDispatchFromDepth(turn.mention_depth)) {
    const peers = peerMentionLines(locale, mentionPeers(directory, turn.agent_slug));
    if (peers.length > 0) lines.push("", ...peers);
  }

  let context: string | null = null;
  const first = delivery.inputs[0];
  if (!joinsRunningTurn(turn) && first) {
    let query = admin
      .from("project_comments")
      .select(CONTEXT_COLUMNS)
      .eq("tenant_id", turn.tenant_id)
      .eq("project_id", projectId)
      .eq("anchor_kind", kind)
      .eq("anchor_ref", ref)
      .lt("created_at", first.created_at);
    if (first.parent_id) query = query.or(`id.eq.${first.parent_id},parent_id.eq.${first.parent_id}`);
    const { data } = await query.order("created_at", { ascending: false }).limit(CONTEXT_MESSAGE_LIMIT);
    context = await contextBlock(admin, delivery, locale, names, (data ?? []) as ContextRow[]);
  }

  return {
    ok: true,
    prompt: {
      conversation: { key: turn.conversation_key, surface: "project", id: isTopic ? ref : projectId, title },
      memory: {
        thread,
        resource: isTopic
          ? topicMemoryResource(ref)
          : artifactMemoryResource(projectId, kind as Parameters<typeof artifactMemoryResource>[1], ref),
      },
      asker: asker(delivery, names, email),
      requestContext,
      instructions: lines.join("\n"),
      context,
    },
  };
}

// ---------------------------------------------------------------------------
// Ticket discussions

async function buildTicketTurnPrompt(
  admin: SupabaseAdmin,
  delivery: TurnDelivery,
  names: ReadonlyMap<string, string>,
): Promise<TurnPromptResult> {
  const { turn } = delivery;
  const denied = denial(delivery);
  const locale = normalizeLocale(turn.locale);
  const ticketId = turn.ticket_id;
  if (!ticketId) return denied("the ticket is gone");
  const { data: ticket } = await admin.from("task_tickets").select("id, title, description")
    .eq("tenant_id", turn.tenant_id).eq("id", ticketId).maybeSingle();
  if (!ticket) return denied("the ticket was deleted");

  const people = turnPeople(delivery);
  if (!turn.requested_by || people.length === 0) return denied("nobody asked for this turn");
  const roles = await tenantRoles(admin, turn.tenant_id, people);
  for (const userId of people) {
    const role = roles.get(userId);
    if (!role) return denied("the person who asked is no longer in this agent computer");
    const access = await canAccessTicket({ admin, tenantId: turn.tenant_id, ticketId, userId, role });
    if (!access.allowed) return denied("the person who asked can no longer open this ticket");
  }
  const directory = await loadTicketDirectory(admin, turn.tenant_id, ticketId);
  const agent = directory.agents.find((candidate) => candidate.slug === turn.agent_slug);
  const requesterRole = roles.get(turn.requested_by);
  if (!agent || !requesterRole) return denied("the agent is gone");
  const runAccess = await loadTicketAgentRunAccess(admin, turn.tenant_id, turn.requested_by);
  if (runnableTicketAgents([agent], turn.requested_by, requesterRole, runAccess.grants, runAccess.runFields).length === 0) {
    return denied("the person who asked can no longer run this agent");
  }

  const thread = await legacyMemoryThread(admin, turn, {
    triggerKind: TICKET_MENTION_TRIGGER_KIND,
    metadataKey: "task_mention",
    field: "ticket_id",
    value: ticketId,
  });
  const email = await userEmail(admin, turn.requested_by);
  const requestContext = baseRequestContext(delivery, email, thread);
  requestContext.trigger_kind = TICKET_MENTION_TRIGGER_KIND;
  requestContext.task_ticket_id = ticketId;

  const row = ticket as { id: string; title: string; description: string | null };
  const lines = ticketIntroLines(locale, row);
  const order = mentionOrderLine(locale, await mentionOrderNames(admin, delivery, names));
  if (order) lines.push("", order);
  lines.push("", ticketReplyInstruction(locale));

  let context: string | null = null;
  const first = delivery.inputs[0];
  if (!joinsRunningTurn(turn) && first) {
    let query = admin
      .from("task_comments")
      .select(CONTEXT_COLUMNS)
      .eq("tenant_id", turn.tenant_id)
      .eq("ticket_id", ticketId)
      .lt("created_at", first.created_at);
    if (first.parent_id) query = query.or(`id.eq.${first.parent_id},parent_id.eq.${first.parent_id}`);
    const { data } = await query.order("created_at", { ascending: false }).limit(CONTEXT_MESSAGE_LIMIT);
    context = await contextBlock(admin, delivery, locale, names, (data ?? []) as ContextRow[]);
  }

  return {
    ok: true,
    prompt: {
      conversation: { key: turn.conversation_key, surface: "ticket", id: ticketId, title: ticketChannelTitle(row.title) },
      memory: { thread, resource: ticketMemoryResource(ticketId) },
      asker: asker(delivery, names, email),
      requestContext,
      instructions: lines.join("\n"),
      context,
    },
  };
}
