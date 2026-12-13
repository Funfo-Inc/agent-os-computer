import "server-only";

import { after } from "next/server";

import { serverEnv } from "@/env";
import { SITE_URL } from "@/lib/branding";
import { jsonArray } from "@/lib/feed/turns/types";
import { decryptJson, type EncryptedEnvelope } from "@/lib/serverless/crypto";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

import {
  CLIENT_EVENT_RETENTION_DAYS,
  EVENT_BATCH,
  EVENT_CLAIM_SECONDS,
  EVENT_SEND_TIMEOUT_MS,
  eventRetrySeconds,
  isLoopbackTarget,
  webhookTarget,
} from "./delivery-rules";
import { loadReplyFiles } from "./files";
import { SIGNATURE_HEADER, signatureHeader } from "./keys";
import { resolvesPublicly } from "./public-address";
import {
  renderCardEvent,
  renderComputerEvent,
  renderEvent,
  type RenderContext,
  type StoredEvent,
  type StoredReply,
} from "./render";

/**
 * Sending a client its events (docs/client-api.md). The queue is
 * `client_events`: the database numbers a conversation's events and hands
 * them out one at a time, lowest first (`client_events_claim`), so a client
 * receives each conversation in order and can apply the highest number it
 * has seen. This module posts what it is handed, signed, and reports back.
 *
 * Called right after anything that queues an event (a card frame, a turn
 * ending) for that one conversation, and from the one-minute cron for
 * everything, which is also what retries.
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

type ClaimedEvent = StoredEvent & {
  client_id: string;
  client_computer_id: string;
  /** Null on an event about a computer: a failed creation has no agent computer left. */
  tenant_id: string | null;
  /** Null on an event about a computer. */
  conversation_id: string | null;
  attempts: number;
};

export type EventDeliverySummary = { sent: number; failed: number; gaveUp: number };

/** Where the app is served: what a link or picture address we hand a client starts with. */
export function appOrigin(): string {
  return (serverEnv().appUrl ?? SITE_URL).replace(/\/+$/, "");
}

/** Our own web addresses: a reply button that points at one is no use to a client's users. */
export function ownOrigins(): string[] {
  const origins = new Set<string>();
  for (const value of [SITE_URL, serverEnv().appUrl]) {
    if (!value) continue;
    try {
      origins.add(new URL(value).origin);
    } catch {
      // Not an address: nothing to match.
    }
  }
  return [...origins];
}

type Target = { url: URL; secret: string } | { error: string };

/**
 * The database has no client API yet: the app was deployed before its
 * migration was applied. There is nothing to send or prune, and saying so
 * every minute would only bury real errors.
 */
function schemaMissing(error: { code?: string | null }): boolean {
  return error.code === "PGRST202" || error.code === "PGRST205" || error.code === "42883" || error.code === "42P01";
}

/** What a pass needs to know about each client, conversation and agent, looked up once. */
function lookups(admin: SupabaseAdmin) {
  const cache = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, load: () => Promise<T>): Promise<T> => {
    let entry = cache.get(key) as Promise<T> | undefined;
    if (!entry) {
      entry = load();
      cache.set(key, entry);
    }
    return entry;
  };
  return {
    target: (clientId: string) =>
      once<Target>(`client:${clientId}`, async () => {
        const { data } = await admin.from("api_clients").select("webhook_url, webhook_secret").eq("id", clientId).maybeSingle();
        const url = webhookTarget(data?.webhook_url, { allowLoopback: process.env.NODE_ENV !== "production" });
        if (!url) return { error: "the client has no address we can send events to" };
        if (!isLoopbackTarget(url) && !(await resolvesPublicly(url.hostname))) {
          return { error: "the client's address does not resolve to a public address" };
        }
        if (!data?.webhook_secret) return { error: "the client has no signing secret" };
        try {
          return { url, secret: decryptJson<string>(data.webhook_secret as unknown as EncryptedEnvelope) };
        } catch {
          return { error: "the client's signing secret could not be read" };
        }
      }),
    conversation: (conversationId: string) =>
      once(`conversation:${conversationId}`, async () => {
        const { data } = await admin.from("client_conversations").select("external_id").eq("id", conversationId).maybeSingle();
        return data?.external_id ?? null;
      }),
    locale: (computerId: string) =>
      once(`computer:${computerId}`, async () => {
        const { data } = await admin.from("api_client_computers").select("locale").eq("id", computerId).maybeSingle();
        return data?.locale ?? null;
      }),
    agentName: (tenantId: string, slug: string) =>
      once(`agent:${tenantId}:${slug}`, async () => {
        const { data } = await admin.from("agents").select("name").eq("tenant_id", tenantId).eq("slug", slug).maybeSingle();
        return data?.name ?? slug;
      }),
  };
}

async function settle(admin: SupabaseAdmin, event: ClaimedEvent, error: string | null): Promise<"sent" | "failed" | "gaveUp"> {
  const retry = error === null ? null : eventRetrySeconds(event.attempts + 1, event.created_at);
  const { error: rpcError } = await admin.rpc("client_event_settle", {
    p_event: event.id,
    p_delivered: error === null,
    p_error: error,
    p_retry_seconds: retry,
  });
  // Unsettled, the claim runs out and the event is sent again: a client drops a repeat by its id.
  if (rpcError) console.error(`[client api] event ${event.id} not settled`, rpcError.message);
  return error === null ? "sent" : retry === null ? "gaveUp" : "failed";
}

async function sendEvent(
  admin: SupabaseAdmin,
  event: ClaimedEvent,
  find: ReturnType<typeof lookups>,
  origins: readonly string[],
): Promise<"sent" | "failed" | "gaveUp"> {
  try {
    const target = await find.target(event.client_id);
    if ("error" in target) return settle(admin, event, target.error);
    let body: string;
    if (event.conversation_id === null || event.tenant_id === null) {
      body = JSON.stringify(renderComputerEvent(event, { computerId: event.client_computer_id }));
    } else if (event.type === "card.completed") {
      const conversation = await find.conversation(event.conversation_id);
      if (conversation === null) return settle(admin, event, "the conversation is gone");
      body = JSON.stringify(renderCardEvent(event, { computerId: event.client_computer_id, conversation }));
    } else {
      const slug = (event.payload as { turn?: { agent_slug?: string } | null } | null)?.turn?.agent_slug ?? "";
      const [conversation, locale, agentName] = await Promise.all([
        find.conversation(event.conversation_id),
        find.locale(event.client_computer_id),
        find.agentName(event.tenant_id, slug),
      ]);
      if (conversation === null) return settle(admin, event, "the conversation is gone");
      // Read only when the reply carries a file link among its buttons.
      const payload = event.payload as { message?: StoredReply | null; turn?: { created_at?: string } | null } | null;
      const reply = payload?.message ?? null;
      const started = payload?.turn?.created_at;
      const files =
        reply && slug && started
          ? await loadReplyFiles(admin, {
              tenantId: event.tenant_id,
              turn: { agentSlug: slug, startedAt: started },
              replies: [reply],
              ownOrigins: origins,
              origin: appOrigin(),
            })
          : undefined;
      const context: RenderContext = { locale, agentName, ownOrigins: origins, files };
      body = JSON.stringify(renderEvent(event, { computerId: event.client_computer_id, conversation, context }));
    }
    const response = await fetch(target.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "AgentOS-Events/1",
        [SIGNATURE_HEADER]: signatureHeader(target.secret, Math.floor(Date.now() / 1000), body),
      },
      body,
      // A redirect could lead anywhere, the signed body with it.
      redirect: "manual",
      signal: AbortSignal.timeout(EVENT_SEND_TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => undefined);
    return settle(admin, event, response.status >= 200 && response.status < 300 ? null : `the receiver answered ${response.status}`);
  } catch (error) {
    return settle(admin, event, error instanceof Error ? error.message : String(error));
  }
}

/**
 * Send what is waiting, for one conversation or for all of them, until
 * nothing is claimable or the time is up. Each round takes one event per
 * conversation, so a conversation's events leave in order while different
 * conversations go out side by side.
 */
export async function deliverClientEvents(
  opts: { conversationId?: string | null; budgetMs?: number } = {},
): Promise<EventDeliverySummary> {
  const admin = supabaseAdmin();
  const find = lookups(admin);
  const origins = ownOrigins();
  const summary: EventDeliverySummary = { sent: 0, failed: 0, gaveUp: 0 };
  const deadline = Date.now() + (opts.budgetMs ?? 20_000);
  while (Date.now() < deadline) {
    const { data, error } = await admin.rpc("client_events_claim", {
      p_limit: EVENT_BATCH,
      p_claim_seconds: EVENT_CLAIM_SECONDS,
      p_conversation: opts.conversationId ?? null,
    });
    if (error) {
      if (schemaMissing(error)) return summary;
      throw new Error(`client_events_claim failed: ${error.message}`);
    }
    const events = jsonArray<ClaimedEvent>(data as Json);
    if (events.length === 0) break;
    const outcomes = await Promise.all(events.map((event) => sendEvent(admin, event, find, origins)));
    for (const outcome of outcomes) summary[outcome] += 1;
  }
  return summary;
}

/**
 * Send a conversation's waiting events right after the response, instead of
 * waiting for the one-minute cron. Only the fast path: the events are already
 * in Postgres, so a kick that dies costs a minute, not an event.
 */
export function scheduleClientEventDelivery(conversationId: string): void {
  const start = async () => {
    try {
      await deliverClientEvents({ conversationId });
    } catch (error) {
      console.error("[client api] event delivery kick failed", error instanceof Error ? error.message : error);
    }
  };
  try {
    after(start);
  } catch {
    // Outside a request (scripts, tests): run it now instead.
    void start();
  }
}

/**
 * After the agent computer wrote to a turn: if the turn is in a client's
 * conversation, send that conversation's waiting events. A turn on any other
 * surface costs nothing here, and nothing here reads a column the old schema
 * lacks: only a `client` turn is looked up, and one can only exist once the
 * migration is applied.
 */
export function scheduleClientEventDeliveryForTurn(turn: { id: string; surface: string }): void {
  if (turn.surface !== "client") return;
  const start = async () => {
    try {
      const { data } = await supabaseAdmin()
        .from("agent_turns")
        .select("client_conversation_id")
        .eq("id", turn.id)
        .maybeSingle();
      if (data?.client_conversation_id) await deliverClientEvents({ conversationId: data.client_conversation_id });
    } catch (error) {
      console.error("[client api] event delivery kick failed", error instanceof Error ? error.message : error);
    }
  };
  try {
    after(start);
  } catch {
    // Outside a request (scripts, tests): run it now instead.
    void start();
  }
}

/** Drop events and messages past the catch-up window. */
export async function pruneClientEvents(admin: SupabaseAdmin, now: number = Date.now()): Promise<number> {
  const before = new Date(now - CLIENT_EVENT_RETENTION_DAYS * 86_400_000).toISOString();
  const { data, error } = await admin.rpc("client_events_prune", { p_before: before });
  if (error) {
    if (schemaMissing(error)) return 0;
    throw new Error(`client_events_prune failed: ${error.message}`);
  }
  return data ?? 0;
}
