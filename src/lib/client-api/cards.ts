import "server-only";

import { createHash, randomBytes } from "node:crypto";

import type { ConnectionAgent } from "@/lib/agents/connection-scope";
import { workspaceOwnerUserId } from "@/lib/agents/ownership";
import { composeConnectionConnectedMessage } from "@/lib/connections/connection-connected-message";
import { connectionLaneHandler, type LaneContext } from "@/lib/connections/handlers";
import { connectionLaneById } from "@/lib/connections/lanes";
import { parseReplyCard, type ReplyCardRequest } from "@/lib/feed/turns/card";
import { runTurnDispatch } from "@/lib/feed/turns/run";
import type { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

import type { ClientAuth } from "./auth";
import {
  CARD_LINK_TTL_MS,
  CARD_WATCH_MS,
  cardFinish,
  laneAccount,
  laneConnected,
  laneStartable,
  signInAddress,
} from "./card-rules";
import { appOrigin, deliverClientEvents } from "./events";
import { parseCardId, publicCardId } from "./ids";
import { renderCard, type PublicCard } from "./render";

/**
 * Connect cards in a client's conversation (docs/client-api.md).
 *
 * An agent asks for an account with a card under its reply. The client draws
 * the card; when a person presses it, the client asks us for a link (`open`),
 * the person signs in to the service on our page, and we tell the client the
 * card is done (`card.completed`) and start the agent's next turn, the way a
 * finished card does in a group.
 *
 * The person on our page is nobody's member. What lets them connect is the
 * link: one card, one agent, 15 minutes, handed out to a client that holds
 * this agent computer's key. The client decides who gets to press. The
 * connection is made the way the agent computer's owner would make it in the
 * web app, to this agent alone.
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

type LinkRow = {
  id: string;
  client_id: string;
  client_computer_id: string;
  tenant_id: string;
  conversation_id: string;
  message_id: string;
  request_index: number;
  kind: string;
  target: string;
  agent_id: string;
  opened_by: string | null;
  opened_by_name: string | null;
  expires_at: string;
  started_at: string | null;
  settled_at: string | null;
};

const LINK_COLUMNS =
  "id, client_id, client_computer_id, tenant_id, conversation_id, message_id, request_index, kind, target, agent_id, opened_by, opened_by_name, expires_at, started_at, settled_at";

const AGENT_COLUMNS = "id, slug, name, owner_user_id, run_visibility, template_id, cloned_from_agent_id, model";

type CardAgent = ConnectionAgent & { name: string | null };

function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

async function loadAgent(admin: SupabaseAdmin, tenantId: string, agentId: string): Promise<CardAgent | null> {
  const { data, error } = await admin.from("agents").select(AGENT_COLUMNS).eq("tenant_id", tenantId).eq("id", agentId).maybeSingle();
  if (error) throw new Error(`agent: ${error.message}`);
  return (data as CardAgent | null) ?? null;
}

/** The lane's operations, asked the way the agent computer's owner would ask in the web app. */
async function laneContext(tenantId: string, agent: CardAgent): Promise<LaneContext | null> {
  const owner = await workspaceOwnerUserId(tenantId);
  if (!owner) return null;
  return { tenantId, userId: owner, role: "owner", agent, canManage: true, shared: true };
}

type Card = {
  id: string;
  request: ReplyCardRequest;
  index: number;
  message: { id: string; tenant_id: string; conversation_id: string; agent_id: string };
  computer: { id: string; client_id: string; locale: string };
  agent: CardAgent;
  public: PublicCard;
};

/** The card a client named, if it is under a reply on one of its own agent computers. */
async function loadCard(admin: SupabaseAdmin, auth: ClientAuth, cardId: string): Promise<Card | null> {
  const parsed = parseCardId(cardId);
  if (!parsed) return null;
  const { data: message } = await admin
    .from("client_messages")
    .select("id, tenant_id, conversation_id, agent_id, card")
    .eq("id", parsed.messageId)
    .maybeSingle();
  if (!message?.agent_id) return null;
  const { data: conversation } = await admin
    .from("client_conversations")
    .select("client_computer_id")
    .eq("id", message.conversation_id)
    .maybeSingle();
  if (!conversation) return null;
  const { data: computer } = await admin
    .from("api_client_computers")
    .select("id, client_id, locale")
    .eq("id", conversation.client_computer_id)
    .eq("client_id", auth.clientId)
    .eq("mode", auth.mode)
    .maybeSingle();
  if (!computer) return null;
  const request = (parseReplyCard(message.card)?.requests ?? [])[parsed.index];
  if (!request) return null;
  const agent = await loadAgent(admin, message.tenant_id, message.agent_id);
  if (!agent) return null;
  return {
    id: publicCardId(message.id, parsed.index),
    request,
    index: parsed.index,
    message: { id: message.id, tenant_id: message.tenant_id, conversation_id: message.conversation_id, agent_id: message.agent_id },
    computer,
    agent,
    public: renderCard(message.id, request, parsed.index),
  };
}

async function cardSettled(admin: SupabaseAdmin, messageId: string, index: number): Promise<boolean> {
  const { count, error } = await admin
    .from("client_card_links")
    .select("id", { count: "exact", head: true })
    .eq("message_id", messageId)
    .eq("request_index", index)
    .not("settled_at", "is", null);
  if (error) throw new Error(`card links: ${error.message}`);
  return (count ?? 0) > 0;
}

/**
 * The model the reply a card is under was asked to run on: the model of the
 * message that started that reply's turn. The agent's next turn goes on with
 * it, or the answer a person waited for through a sign-in would come back on
 * another model, at another price. Null when none was asked for, when that
 * message is gone, and on a database the model migration has not reached.
 */
async function cardTurnModel(admin: SupabaseAdmin, replyMessageId: string): Promise<string | null> {
  const { data: reply } = await admin.from("client_messages").select("turn_id").eq("id", replyMessageId).maybeSingle();
  if (!reply?.turn_id) return null;
  const { data: turn } = await admin.from("agent_turns").select("trigger_message_id").eq("id", reply.turn_id).maybeSingle();
  if (!turn?.trigger_message_id) return null;
  const { data: trigger } = await admin.from("client_messages").select("model").eq("id", turn.trigger_message_id).maybeSingle();
  return trigger?.model ?? null;
}

/**
 * Tell the agent its card was finished: a message in the conversation that
 * mentions it, from the person who opened the link, which starts its next
 * turn like any other mention. The message has one id per card, so posting it
 * again is a replay that starts nothing: a link whose telling was cut short
 * is simply told again.
 */
async function tellAgent(admin: SupabaseAdmin, link: LinkRow, agent: CardAgent, account: string | null): Promise<void> {
  const [{ data: conversation }, { data: computer }] = await Promise.all([
    admin.from("client_conversations").select("external_id").eq("id", link.conversation_id).maybeSingle(),
    admin.from("api_client_computers").select("locale").eq("id", link.client_computer_id).maybeSingle(),
  ]);
  if (!conversation || !computer) return;
  const brand = connectionLaneById(link.target)?.brand ?? link.target;
  const model = await cardTurnModel(admin, link.message_id);
  const { error } = await admin.rpc("client_post_message", {
    p_computer: link.client_computer_id,
    p_conversation: conversation.external_id,
    p_kind: null,
    p_title: null,
    p_message: `agentos:${publicCardId(link.message_id, link.request_index)}`,
    p_author: link.opened_by ?? "agentos",
    p_author_name: link.opened_by_name,
    // English on purpose: the agent reads it, as it does in web chat and in a group.
    p_body: composeConnectionConnectedMessage({ lane: link.target, brand, account }),
    p_sent_at: new Date().toISOString(),
    p_recent: null,
    p_attachments: null,
    p_agents: [{ id: agent.id, slug: agent.slug }] as unknown as Json,
    p_locale: computer.locale,
    ...(model ? { p_model: model } : {}),
  });
  if (error) throw new Error(`client_post_message failed: ${error.message}`);
  await admin.from("client_card_links").update({ told_agent_at: new Date().toISOString() }).eq("id", link.id);
  await runTurnDispatch({ tenantId: link.tenant_id });
  await deliverClientEvents({ conversationId: link.conversation_id });
}

/**
 * The card is done: the client hears it (`card.completed`, queued by the one
 * call that settles), then the agent does.
 */
async function settle(admin: SupabaseAdmin, link: LinkRow, agent: CardAgent, account: string | null): Promise<void> {
  const { data, error } = await admin.rpc("client_card_settle", { p_link: link.id, p_account: account });
  if (error) throw new Error(`client_card_settle failed: ${error.message}`);
  if ((data as { settled?: boolean } | null)?.settled !== true) return;
  try {
    await tellAgent(admin, link, agent, account);
  } catch (tellError) {
    // The client knows the card is done, and the one-minute pass tells the agent again.
    console.error(`[client api] card ${link.id}: the agent was not told yet`, tellError instanceof Error ? tellError.message : tellError);
  }
}

type LaneState = { connected: boolean; startable: boolean; account: string | null };

/** The agent's own connection for the card's account, read through the lane's handler. */
async function laneState(link: Pick<LinkRow, "tenant_id" | "target">, agent: CardAgent): Promise<LaneState | null> {
  const handler = connectionLaneHandler(link.target);
  const context = await laneContext(link.tenant_id, agent);
  if (!handler || !context) return null;
  const status = await handler.status(context);
  return { connected: laneConnected(status), startable: laneStartable(status), account: laneAccount(status) };
}

/** Looks at the agent's own connection, and settles the card when it is there. */
async function settleIfConnected(admin: SupabaseAdmin, link: LinkRow, agent: CardAgent): Promise<boolean> {
  if (link.settled_at) return true;
  const state = await laneState(link, agent);
  if (!state?.connected) return false;
  await settle(admin, link, agent, state.account);
  return true;
}

function expired(link: LinkRow, now = Date.now()): boolean {
  return now > Date.parse(link.expires_at);
}

/** The agent still exists, is still shared with everyone, and the card is still one our page finishes. */
function usable(link: Pick<LinkRow, "kind" | "target">, agent: CardAgent | null): agent is CardAgent {
  if (!agent || agent.run_visibility !== "public" || link.kind !== "connection") return false;
  return cardFinish({ kind: "connection", lane: link.target, note: null }, agent.model) === "link";
}

export type OpenCardResult =
  | { ok: true; url: string; expires_at: string | null; sign_in: "none" | "agent_os"; card: PublicCard }
  | { ok: false; reason: "not_found" | "closed" };

/**
 * A link for one press of a card. For a card our page can finish, a page of
 * ours that needs no Agent OS account. For any other, the agent computer in
 * the web app, where its owner signs in.
 */
export async function openClientCard(
  admin: SupabaseAdmin,
  auth: ClientAuth,
  cardId: string,
  user: { id: string; name: string | null } | null,
): Promise<OpenCardResult> {
  const card = await loadCard(admin, auth, cardId);
  if (!card) return { ok: false, reason: "not_found" };
  // An agent its owner stopped sharing takes no card to the end.
  if (card.agent.run_visibility !== "public") return { ok: false, reason: "closed" };
  if (await cardSettled(admin, card.message.id, card.index)) return { ok: false, reason: "closed" };

  const target = { tenant_id: card.message.tenant_id, kind: card.request.kind, target: card.public.service };
  const state = usable(target, card.agent) ? await laneState(target, card.agent) : null;
  if (!state || (!state.connected && !state.startable)) {
    const { data: tenant } = await admin.from("tenants").select("slug").eq("id", card.message.tenant_id).maybeSingle();
    if (!tenant) return { ok: false, reason: "not_found" };
    return { ok: true, url: `${appOrigin()}/${encodeURIComponent(tenant.slug)}`, expires_at: null, sign_in: "agent_os", card: card.public };
  }

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + CARD_LINK_TTL_MS).toISOString();
  const { data: link, error } = await admin
    .from("client_card_links")
    .insert({
      client_id: card.computer.client_id,
      client_computer_id: card.computer.id,
      tenant_id: card.message.tenant_id,
      conversation_id: card.message.conversation_id,
      message_id: card.message.id,
      request_index: card.index,
      kind: card.request.kind,
      target: card.public.service,
      agent_id: card.agent.id,
      token_hash: hashToken(token),
      opened_by: user?.id ?? null,
      opened_by_name: user?.name ?? null,
      expires_at: expiresAt,
    })
    .select(LINK_COLUMNS)
    .single();
  if (error || !link) throw new Error(`card link: ${error?.message ?? "no row"}`);
  if (state.connected) {
    // Connected since the agent asked (its owner did it in the web app): the press finishes the card.
    await settle(admin, link as LinkRow, card.agent, state.account);
    return { ok: false, reason: "closed" };
  }
  return { ok: true, url: `${appOrigin()}/api/connect/${token}`, expires_at: expiresAt, sign_in: "none", card: card.public };
}

/** What the page shows about a link. */
export type CardLinkView = {
  state: "open" | "connected" | "expired" | "unavailable";
  label: string;
  note: string | null;
  agentName: string;
  computerName: string;
  appName: string;
};

type LoadedLink = { link: LinkRow; agent: CardAgent | null };

async function loadLink(admin: SupabaseAdmin, token: string): Promise<LoadedLink | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const { data, error } = await admin.from("client_card_links").select(LINK_COLUMNS).eq("token_hash", hashToken(token)).maybeSingle();
  // The table is not there before its migration is applied: no link is good then.
  if (error || !data) return null;
  const link = data as LinkRow;
  return { link, agent: await loadAgent(admin, link.tenant_id, link.agent_id) };
}

/**
 * The page itself. Reading only: opening a link, by a person, a preview or a
 * scanner, changes nothing and tells nobody anything.
 */
export async function viewCardLink(admin: SupabaseAdmin, token: string): Promise<CardLinkView | null> {
  const loaded = await loadLink(admin, token);
  if (!loaded) return null;
  const { link, agent } = loaded;
  const [{ data: tenant }, { data: client }, { data: message }] = await Promise.all([
    admin.from("tenants").select("name, slug").eq("id", link.tenant_id).maybeSingle(),
    admin.from("api_clients").select("name").eq("id", link.client_id).maybeSingle(),
    admin.from("client_messages").select("card").eq("id", link.message_id).maybeSingle(),
  ]);
  const request = (parseReplyCard(message?.card ?? null)?.requests ?? [])[link.request_index];
  let state: CardLinkView["state"] = "open";
  if (link.settled_at) state = "connected";
  else if (!usable(link, agent)) state = "unavailable";
  else if (expired(link)) state = "expired";
  return {
    state,
    label: connectionLaneById(link.target)?.brand ?? link.target,
    note: request?.note ?? null,
    agentName: agent?.name ?? agent?.slug ?? "",
    computerName: tenant?.name ?? tenant?.slug ?? "",
    appName: client?.name ?? "",
  };
}

export type StartCardLinkResult =
  | { ok: true; url: string }
  | { ok: false; reason: "not_found" | "expired" | "connected" | "unavailable" | "busy" };

/** The link's turn to sign in is given back: nothing was sent to the service. */
async function release(admin: SupabaseAdmin, link: LinkRow): Promise<void> {
  await admin.from("client_card_links").update({ started_at: null }).eq("id", link.id).is("settled_at", null);
}

/** The person pressed Continue: the address of the service's own sign-in. */
export async function startCardLink(admin: SupabaseAdmin, token: string): Promise<StartCardLinkResult> {
  const loaded = await loadLink(admin, token);
  if (!loaded) return { ok: false, reason: "not_found" };
  const { link, agent } = loaded;
  if (link.settled_at) return { ok: false, reason: "connected" };
  if (!usable(link, agent)) return { ok: false, reason: "unavailable" };

  // One sign-in at a time per agent and account: starting one resets what the
  // agent has pending, so two at once would wipe whichever finished first.
  const { data: turn, error } = await admin.rpc("client_card_start", { p_link: link.id });
  if (error) throw new Error(`client_card_start failed: ${error.message}`);
  if (turn === "settled") return { ok: false, reason: "connected" };
  if (turn === "expired") return { ok: false, reason: "expired" };
  if (turn !== "started") return { ok: false, reason: "busy" };

  try {
    const handler = connectionLaneHandler(link.target);
    const context = await laneContext(link.tenant_id, agent);
    if (!handler || !context) {
      await release(admin, link);
      return { ok: false, reason: "unavailable" };
    }
    const status = await handler.status(context);
    if (laneConnected(status)) {
      await settle(admin, link, agent, laneAccount(status));
      return { ok: false, reason: "connected" };
    }
    // A connection that exists is never a link's to reset: see `laneStartable`.
    if (!laneStartable(status)) {
      await release(admin, link);
      return { ok: false, reason: "unavailable" };
    }
    const address = signInAddress(await handler.connect(context, {}));
    if (!address) {
      await release(admin, link);
      return { ok: false, reason: "unavailable" };
    }
    return { ok: true, url: address };
  } catch (startError) {
    await release(admin, link).catch(() => undefined);
    throw startError;
  }
}

/** A link whose person went on to sign in, and may still be signing in. */
function watched(link: LinkRow, now = Date.now()): boolean {
  return link.started_at !== null && now <= Date.parse(link.started_at) + CARD_WATCH_MS;
}

/**
 * What the page asks while the person signs in elsewhere. It settles the card
 * when the account is there, and only for a link whose person did go on to
 * sign in: an old or never-used link asks in vain.
 */
export async function checkCardLink(admin: SupabaseAdmin, token: string): Promise<"waiting" | "connected" | "expired" | "gone"> {
  const loaded = await loadLink(admin, token);
  if (!loaded) return "gone";
  const { link, agent } = loaded;
  if (link.settled_at) return "connected";
  if (!usable(link, agent)) return "gone";
  if (!watched(link)) return expired(link) ? "expired" : "waiting";
  return (await settleIfConnected(admin, link, agent)) ? "connected" : "waiting";
}

function schemaMissing(error: { code?: string | null }): boolean {
  return ["PGRST202", "PGRST204", "PGRST205", "42883", "42P01", "42703"].includes(error.code ?? "");
}

/**
 * The one-minute pass. A card whose person went on to sign in and closed our
 * page is settled here, and an agent that was not told about a settled card
 * (the function died in between) is told.
 */
export async function settleWaitingCards(admin: SupabaseAdmin): Promise<{ settled: number; told: number }> {
  const since = new Date(Date.now() - CARD_WATCH_MS).toISOString();
  const waiting = await admin
    .from("client_card_links")
    .select(LINK_COLUMNS)
    .not("started_at", "is", null)
    .is("settled_at", null)
    .gt("started_at", since)
    .order("started_at", { ascending: true })
    .limit(50);
  if (waiting.error) {
    // The app deploys before its migration is applied: nothing to look at yet.
    if (schemaMissing(waiting.error)) return { settled: 0, told: 0 };
    throw new Error(`card links: ${waiting.error.message}`);
  }
  let settled = 0;
  for (const link of (waiting.data ?? []) as LinkRow[]) {
    try {
      const agent = await loadAgent(admin, link.tenant_id, link.agent_id);
      if (usable(link, agent) && (await settleIfConnected(admin, link, agent))) settled += 1;
    } catch (linkError) {
      console.error(`[client api] card ${link.id} not checked`, linkError instanceof Error ? linkError.message : linkError);
    }
  }

  const untold = await admin
    .from("client_card_links")
    .select(LINK_COLUMNS)
    .eq("winner", true)
    .is("told_agent_at", null)
    .gt("settled_at", since)
    .limit(50);
  if (untold.error) throw new Error(`card links: ${untold.error.message}`);
  let told = 0;
  for (const link of (untold.data ?? []) as LinkRow[]) {
    try {
      const agent = await loadAgent(admin, link.tenant_id, link.agent_id);
      if (!agent) continue;
      await tellAgent(admin, link, agent, (await laneState(link, agent))?.account ?? null);
      told += 1;
    } catch (linkError) {
      console.error(`[client api] card ${link.id}: the agent was not told`, linkError instanceof Error ? linkError.message : linkError);
    }
  }
  return { settled, told };
}

/** The card as it stands, for a client that asks. */
export async function readClientCard(
  admin: SupabaseAdmin,
  auth: ClientAuth,
  cardId: string,
): Promise<(PublicCard & { status: "open" | "completed" }) | null> {
  const card = await loadCard(admin, auth, cardId);
  if (!card) return null;
  return { ...card.public, status: (await cardSettled(admin, card.message.id, card.index)) ? "completed" : "open" };
}
