import "server-only";

import { cancelTurnOnAgentComputer } from "@/lib/feed/turns/actions";
import { scheduleTurnDispatch } from "@/lib/feed/turns/kick";
import { cancelTurn } from "@/lib/feed/turns/store";
import type { TurnSnapshot } from "@/lib/feed/turns/types";
import { getSpecialistTemplate } from "@/lib/specialists/templates";
import type { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

import type { ClientAuth, ClientComputer } from "./auth";
import type { PublicConnection } from "./connection-rules";
import { loadAgentConnections, type AgentForConnections } from "./connections";
import { appOrigin, ownOrigins } from "./events";
import type { StoredClientFile } from "./file-rules";
import { loadReplyFiles } from "./files";
import { internalId, publicId } from "./ids";
import { publicTurnStatus, renderTurn, type PublicTurn, type PublicTurnStatus, type StoredReply } from "./render";
import type { PostMessageInput } from "./request";
import { agentAvatarUrl, agentOpenToClients } from "./specialists";
import { loadTurnUsage } from "./usage";

/**
 * Conversations in the client API (docs/client-api.md): the agents a client
 * may hand a message to, posting one, and reading or stopping the turn it
 * starts. The turn itself runs on the turn engine like a group's
 * (src/lib/feed/turns); this module is where a client's ids meet ours.
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

export type ClientAgentBase = {
  /** What goes in `mentions`: the agent's slug. */
  id: string;
  name: string;
  description: string | null;
  /** The pre-built agent it came from; null for one the organization made itself. */
  specialist: string | null;
  /** Its picture, readable without a key. Null for an agent the organization made itself. */
  avatar_url: string | null;
  /**
   * The model it answers on when a message names none: `<provider>/<model>`.
   * Null when it is not set to one.
   */
  model: string | null;
};

export type ClientAgent = ClientAgentBase & {
  /** The accounts it works with, each with whether it is connected and as whom. Empty: it needs none. */
  connections: PublicConnection[];
};

type AgentRow = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  status: string;
  kind: string;
  run_visibility: string;
  template_id: string | null;
  tool_names: string[] | null;
  owner_user_id: string | null;
  cloned_from_agent_id: string | null;
  model: string | null;
  mcp_client_ids: string[] | null;
};

/** An agent a client's conversations may use (`agentOpenToClients`). */
function usable(agent: AgentRow): boolean {
  return agent.status !== "deleted" && agentOpenToClients(agent);
}

const AGENT_COLUMNS =
  "id, slug, name, description, status, kind, run_visibility, template_id, tool_names, owner_user_id, cloned_from_agent_id, model, mcp_client_ids";

export async function listClientAgents(admin: SupabaseAdmin, tenantId: string): Promise<ClientAgent[]> {
  const { data, error } = await admin
    .from("agents")
    .select(AGENT_COLUMNS)
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: true });
  if (error) throw new Error(`agents: ${error.message}`);
  return withConnections(admin, tenantId, ((data ?? []) as AgentRow[]).filter(usable));
}

/** The agents as a client sees them, each with its accounts (./connections.ts). */
export async function withConnections<Row extends AgentForConnections & Parameters<typeof clientAgent>[0]>(
  admin: SupabaseAdmin,
  tenantId: string,
  agents: readonly Row[],
): Promise<ClientAgent[]> {
  const connections = await loadAgentConnections(admin, tenantId, agents);
  return agents.map((agent) => ({ ...clientAgent(agent), connections: connections.get(agent.id) ?? [] }));
}

export function clientAgent(
  agent: Pick<AgentRow, "slug" | "name" | "description" | "template_id"> & { model?: string | null },
): ClientAgentBase {
  // A specialist renamed since the agent was added: the client knows it by today's id.
  const template = agent.template_id ? getSpecialistTemplate(agent.template_id) : null;
  return {
    id: agent.slug,
    name: agent.name,
    description: agent.description,
    specialist: template?.slug ?? agent.template_id,
    avatar_url: agentAvatarUrl(appOrigin(), { templateId: agent.template_id }),
    model: agent.model?.trim() || null,
  };
}

/** The mentioned agents in the order given, or the first id that names no usable agent. */
export async function resolveMentions(
  admin: SupabaseAdmin,
  tenantId: string,
  mentions: readonly string[],
): Promise<{ ok: true; agents: { id: string; slug: string }[] } | { ok: false; missing: string }> {
  const { data, error } = await admin.from("agents").select(AGENT_COLUMNS).eq("tenant_id", tenantId).in("slug", [...mentions]);
  if (error) throw new Error(`agents: ${error.message}`);
  const bySlug = new Map(((data ?? []) as AgentRow[]).filter(usable).map((agent) => [agent.slug, agent]));
  const agents: { id: string; slug: string }[] = [];
  for (const slug of mentions) {
    const agent = bySlug.get(slug);
    if (!agent) return { ok: false, missing: slug };
    agents.push({ id: agent.id, slug: agent.slug });
  }
  return { ok: true, agents };
}

export type PostedClientMessage = {
  conversationId: string;
  replayed: boolean;
  /**
   * `model` is the model the turn runs on when a message named one: this
   * message's for a turn it started, the earlier message's for a turn it
   * joined. Null: the agent's own.
   */
  turns: { id: string; agent: string; status: PublicTurnStatus; joined: boolean; model: string | null }[];
};

/** A person's message and the turns it starts or joins, atomically (`client_post_message`). */
export async function postClientMessage(
  admin: SupabaseAdmin,
  input: {
    computer: ClientComputer;
    conversation: string;
    post: PostMessageInput;
    agents: { id: string; slug: string }[];
    /** The files sent with the message, as taken (files.ts): what is kept of each, and where our copy is. */
    files: readonly StoredClientFile[];
  },
): Promise<PostedClientMessage> {
  const { post } = input;
  const { data, error } = await admin.rpc("client_post_message", {
    p_computer: input.computer.id,
    p_conversation: input.conversation,
    p_kind: post.conversation.kind,
    p_title: post.conversation.title,
    p_message: post.message.id,
    p_author: post.message.author.id,
    p_author_name: post.message.author.name,
    p_body: post.message.text,
    p_sent_at: post.message.createdAt,
    p_recent: post.recent.length > 0 ? (post.recent as unknown as Json) : null,
    p_attachments: input.files.length > 0 ? (input.files as unknown as Json) : null,
    p_agents: input.agents as unknown as Json,
    p_locale: input.computer.locale,
    // Only when one was asked for: a call without it also runs on a database
    // the model migration has not reached yet.
    ...(post.model ? { p_model: post.model } : {}),
  });
  if (error) throw new Error(`client_post_message failed: ${error.message}`);
  const posted = data as unknown as {
    conversation_id: string;
    replayed: boolean;
    turns: (TurnSnapshot & { joined: boolean })[];
  };
  return {
    conversationId: posted.conversation_id,
    replayed: posted.replayed,
    turns: posted.turns.map((turn) => ({
      id: publicId("turn", turn.id),
      agent: turn.agent_slug,
      status: publicTurnStatus(turn.status),
      joined: turn.joined,
      model: turn.model ?? null,
    })),
  };
}

type TurnRow = {
  id: string;
  tenant_id: string;
  agent_id: string;
  agent_slug: string;
  status: string;
  locale: string | null;
  trigger_message_id: string;
  client_conversation_id: string | null;
  created_at: string;
  completed_at: string | null;
};

export type ClientTurn = {
  turn: TurnRow;
  conversation: { id: string; externalId: string; computerId: string };
};

const TURN_COLUMNS =
  "id, tenant_id, agent_id, agent_slug, status, locale, trigger_message_id, client_conversation_id, created_at, completed_at";

/** The turn a `turn_…` id names, if it happened on an agent computer this key may use. */
export async function loadClientTurn(admin: SupabaseAdmin, auth: ClientAuth, turn: string): Promise<ClientTurn | null> {
  const id = internalId("turn", turn);
  if (!id) return null;
  const { data: row, error } = await admin.from("agent_turns").select(TURN_COLUMNS).eq("id", id).eq("surface", "client").maybeSingle();
  if (error) throw new Error(`agent_turns: ${error.message}`);
  if (!row?.client_conversation_id) return null;
  const { data: conversation } = await admin
    .from("client_conversations")
    .select("id, external_id, client_computer_id")
    .eq("id", row.client_conversation_id)
    .maybeSingle();
  if (!conversation) return null;
  const { data: computer } = await admin
    .from("api_client_computers")
    .select("id")
    .eq("id", conversation.client_computer_id)
    .eq("client_id", auth.clientId)
    .eq("mode", auth.mode)
    .maybeSingle();
  if (!computer) return null;
  return {
    turn: row as TurnRow,
    conversation: { id: conversation.id, externalId: conversation.external_id, computerId: computer.id },
  };
}

/** A turn as the client reads it: its state and every reply it has written so far. */
export async function renderClientTurn(admin: SupabaseAdmin, found: ClientTurn): Promise<PublicTurn> {
  const { turn, conversation } = found;
  const [{ data: replies, error }, { data: trigger }, { data: agent }, { data: computer }] = await Promise.all([
    admin
      .from("client_messages")
      .select("id, body, status, card, created_at")
      .eq("turn_id", turn.id)
      .not("agent_id", "is", null)
      .order("created_at", { ascending: true }),
    admin.from("client_messages").select("external_id").eq("id", turn.trigger_message_id).maybeSingle(),
    admin.from("agents").select("name").eq("id", turn.agent_id).maybeSingle(),
    admin.from("api_client_computers").select("locale").eq("id", conversation.computerId).maybeSingle(),
  ]);
  if (error) throw new Error(`client_messages: ${error.message}`);
  const origins = ownOrigins();
  const files = await loadReplyFiles(admin, {
    tenantId: turn.tenant_id,
    turn: { agentSlug: turn.agent_slug, startedAt: turn.created_at },
    replies: (replies ?? []) as StoredReply[],
    ownOrigins: origins,
    origin: appOrigin(),
  });
  return renderTurn({
    turn,
    replies: (replies ?? []) as StoredReply[],
    computerId: conversation.computerId,
    conversation: conversation.externalId,
    triggerMessage: trigger?.external_id ?? null,
    usage: await loadTurnUsage(admin, turn.id),
    context: {
      locale: turn.locale ?? computer?.locale ?? null,
      agentName: agent?.name ?? turn.agent_slug,
      ownOrigins: origins,
      files,
    },
  });
}

/**
 * Stop a turn: end it (its reply stays as written, and whoever waited behind
 * it starts), then tell the agent computer to stop the run. False when the
 * turn had already ended.
 */
export async function cancelClientTurn(admin: SupabaseAdmin, found: ClientTurn): Promise<boolean> {
  const { turn } = found;
  const finish = await cancelTurn(admin, turn.id);
  if (!finish.changed) return false;
  // Only a delivered turn has a run on the agent computer to stop.
  if (turn.status === "delivered" || turn.status === "working") await cancelTurnOnAgentComputer(turn.tenant_id, turn.id);
  if (finish.promoted.length > 0 || finish.carried) scheduleTurnDispatch(turn.tenant_id);
  return true;
}
