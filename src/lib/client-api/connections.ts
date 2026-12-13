import "server-only";

import type { ConnectionAgent } from "@/lib/agents/connection-scope";
import { larkAuthDomainsForAgent } from "@/lib/agents/lark-auth";
import { connectionLaneHandler, type LaneContext } from "@/lib/connections/handlers";
import { connectionLanesForAgent, type ConnectionLane } from "@/lib/connections/lanes";
import { getMcpCatalogEntry } from "@/lib/mcp/catalog";
import { connectedAccountLabel } from "@/lib/mcp/connection-account";
import { pickMcpConnectionRow } from "@/lib/mcp/connection-pick";
import { RuntimeHttpError } from "@/lib/runtime/client";
import type { EncryptedEnvelope } from "@/lib/serverless/crypto";
import type { supabaseAdmin } from "@/lib/supabase/server";

import {
  CONNECTION_KEPT,
  MEMBER_ONLY_SERVICES,
  laneConnection,
  mergeConnections,
  toolServerStatus,
  type PublicConnection,
} from "./connection-rules";

/**
 * The accounts of each agent a client may mention: which ones it works with,
 * whether each is connected, and as whom. The services are the ones the web
 * app's connection chips show a member: those the agent's tools imply
 * (`connectionLanesForAgent`) and its tool servers (`mcp_client_ids`). Each
 * service's own status says the rest.
 *
 * Nobody is behind a client's conversation, so only the agent's own
 * connection counts, the one a turn there would act with
 * (docs/security/connection-fallback.md), and a service that works only for
 * a member is `unavailable`.
 *
 * Reading never wakes an agent computer and never fails the list: a service
 * that cannot be read says `unknown`.
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

export type AgentForConnections = ConnectionAgent & {
  tool_names: readonly string[] | null;
  mcp_client_ids: readonly string[] | null;
};

/** What one service's status may take before it is left `unknown`. */
const STATUS_TIMEOUT_MS = 8_000;
/**
 * What all reads of one agent computer may take together. Under the 10
 * seconds a health check of it is trusted for (`HEALTHY_PROBE_TTL_MS`), so
 * one list never pays for a second check.
 */
const COMPUTER_BUDGET_MS = 9_000;
const AT_ONCE = 6;
/** How long an answer read from an agent computer is reused on this server. */
const COMPUTER_ANSWER_KEEP_MS = 60_000;
/** A sleeping mark this recent in activity may be out of date: the agent computer is asked. */
const RECENTLY_ACTIVE_MS = 10 * 60_000;

/**
 * Who asks. A status handler answers for the agent's own connection first and
 * then for the asker's own; a client's conversation has no member, so the
 * asker is an id that is nobody's, and nothing of a member's is read or
 * refreshed on a client's request.
 */
const NOBODY = "00000000-0000-0000-0000-000000000000";

type Ask = { agent: AgentForConnections; lane: ConnectionLane };

/** `gone`: the agent computer is not answering, so nothing else is asked of it. */
type Answer = { status: Record<string, unknown> | null; gone: boolean };

class TookTooLong extends Error {}

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TookTooLong(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

async function inBatches<T>(items: readonly T[], atOnce: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++] as T;
      await work(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, worker));
}

/**
 * Is this the agent computer not answering at all? A gateway answer (502,
 * 503 or 504; 503 is also what a read of a sleeping one gets) or a request
 * that never reached it. Its own 4xx or 500, and a read that was merely slow,
 * are that one service's trouble.
 */
function computerGone(error: unknown): boolean {
  if (error instanceof TookTooLong) return false;
  if (error instanceof RuntimeHttpError) return error.status === 502 || error.status === 503 || error.status === 504;
  return true;
}

async function askService(tenantId: string, item: Ask, timeoutMs: number): Promise<Answer> {
  const handler = connectionLaneHandler(item.lane.id);
  if (!handler) return { status: null, gone: false };
  const context: LaneContext = { tenantId, userId: NOBODY, role: "member", agent: item.agent, canManage: false, shared: true };
  try {
    return { status: await within(handler.status(context), timeoutMs), gone: false };
  } catch (error) {
    console.warn(
      `[client api] ${item.lane.id} status of ${item.agent.slug}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return { status: null, gone: CONNECTION_KEPT[item.lane.id] === "computer" && computerGone(error) };
  }
}

/**
 * May the agent computer be asked? Not when our record says it sleeps. That
 * mark can stay set after an agent computer was woken some other way, so
 * activity in the last minutes overrules it: the one read that follows finds
 * out, at the cost of one request to its provider.
 */
async function computerMayAnswer(admin: SupabaseAdmin, tenantId: string, now: number): Promise<boolean> {
  try {
    const { data, error } = await admin
      .from("workspace_runtimes")
      .select("sleeping, last_active_at")
      .eq("tenant_id", tenantId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return false;
    if (data.sleeping !== true) return true;
    const active = typeof data.last_active_at === "string" ? Date.parse(data.last_active_at) : Number.NaN;
    return Number.isFinite(active) && now - active < RECENTLY_ACTIVE_MS;
  } catch (error) {
    console.warn(`[client api] agent computer state of ${tenantId}: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

/** Answers read from agent computers, by tenant, agent and service, on this server only. */
const keptAnswers = new Map<string, { until: number; status: Record<string, unknown> }>();
const KEPT_ANSWERS_MAX = 2_000;

function keptKey(tenantId: string, item: Ask): string {
  return `${tenantId} ${item.agent.id} ${item.lane.id}`;
}

/** For tests. */
export function forgetComputerAnswers(): void {
  keptAnswers.clear();
}

/**
 * The sign-ins kept on the agent computer. Each read of one that sleeps costs
 * a request to its provider, whose hourly limit all agent computers share, and
 * so does the first read of one that is awake. So: an answer is reused for a
 * minute, the first read goes alone, and when it finds nobody there the rest
 * are not sent.
 */
async function askComputer(
  admin: SupabaseAdmin,
  tenantId: string,
  asks: readonly Ask[],
  answers: Map<Ask, Record<string, unknown> | null>,
): Promise<void> {
  const now = Date.now();
  const open: Ask[] = [];
  for (const item of asks) {
    const kept = keptAnswers.get(keptKey(tenantId, item));
    if (kept && kept.until > now) answers.set(item, kept.status);
    else open.push(item);
  }
  if (open.length === 0 || !(await computerMayAnswer(admin, tenantId, now))) return;

  // Lark's status runs its command-line tool several times: it goes last, so
  // a slow one never stands in front of the others.
  const ordered = [...open].sort((a, b) => Number(a.lane.id === "lark") - Number(b.lane.id === "lark"));
  const deadline = now + COMPUTER_BUDGET_MS;
  let gone = false;
  const read = async (item: Ask) => {
    const left = deadline - Date.now();
    if (gone || left <= 0) return;
    const answer = await askService(tenantId, item, Math.min(STATUS_TIMEOUT_MS, left));
    if (answer.gone) gone = true;
    if (!answer.status) return;
    answers.set(item, answer.status);
    if (keptAnswers.size >= KEPT_ANSWERS_MAX) keptAnswers.clear();
    keptAnswers.set(keptKey(tenantId, item), { until: Date.now() + COMPUTER_ANSWER_KEEP_MS, status: answer.status });
  };
  const [first, ...rest] = ordered as [Ask, ...Ask[]];
  await read(first);
  await inBatches(rest, AT_ONCE, read);
}

type ServerRow = {
  id: string;
  runtime_mcp_client_id: string | null;
  runtime_server_key: string | null;
  name: string | null;
  oauth_status: string | null;
  agent_id: string | null;
  owner_user_id: string | null;
};

const SERVER_COLUMNS = "id, runtime_mcp_client_id, runtime_server_key, name, oauth_status, agent_id, owner_user_id";

/** What may name a tool server's account to a client: never the bare id (`sub`) only its provider can read. */
const ACCOUNT_CLAIMS = ["email", "preferred_username", "name"] as const;

function serverLabel(service: string, own: ServerRow | null): string {
  return getMcpCatalogEntry(service)?.name ?? own?.name ?? service;
}

/**
 * Each agent's tool servers, from our record (`agent_mcp_servers`), through
 * the chain the token mint uses (`pickMcpConnectionRow`) with nobody behind
 * the request: the agent's own row, or none. The stored sign-in is read only
 * for an agent's own connected row, to name its account.
 */
async function toolServers(
  admin: SupabaseAdmin,
  tenantId: string,
  agents: readonly AgentForConnections[],
): Promise<Map<string, PublicConnection[]>> {
  const found = new Map<string, PublicConnection[]>();
  if (agents.length === 0) return found;
  const wanted = [...new Set(agents.flatMap((agent) => agent.mcp_client_ids ?? []))];

  let rows: ServerRow[];
  try {
    const { data, error } = await admin
      .from("agent_mcp_servers")
      .select(SERVER_COLUMNS)
      .eq("tenant_id", tenantId)
      .eq("lane", "runtime")
      .in("runtime_mcp_client_id", wanted);
    if (error) throw new Error(error.message);
    rows = (data ?? []) as ServerRow[];
  } catch (error) {
    console.warn(`[client api] tool servers of ${tenantId}: ${error instanceof Error ? error.message : String(error)}`);
    for (const agent of agents) {
      found.set(
        agent.id,
        [...new Set(agent.mcp_client_ids ?? [])].sort().map((service) => ({
          service,
          label: serverLabel(service, null),
          type: "tool_server" as const,
          status: "unknown" as const,
          account: null,
        })),
      );
    }
    return found;
  }

  const servers = new Map<string, ServerRow[]>();
  for (const row of rows) {
    if (typeof row.runtime_mcp_client_id !== "string") continue;
    const key = `${row.runtime_mcp_client_id} ${row.runtime_server_key ?? ""}`;
    const held = servers.get(key);
    if (held) held.push(row);
    else servers.set(key, [row]);
  }
  const picked: { agent: AgentForConnections; service: string; own: ServerRow | null }[] = [];
  for (const agent of agents) {
    const attached = new Set(agent.mcp_client_ids ?? []);
    for (const group of servers.values()) {
      const service = group[0]!.runtime_mcp_client_id as string;
      // A listed id with no row at all (the server was removed) is nothing to sign in to.
      if (!attached.has(service)) continue;
      const own = pickMcpConnectionRow(group, {
        agentId: agent.id,
        agentIsClone: Boolean(agent.cloned_from_agent_id),
        ownerUserId: null,
      });
      picked.push({ agent, service, own });
    }
  }

  const connected = picked.flatMap(({ own }) => (own && own.oauth_status === "active" ? [own.id] : []));
  const stored = new Map<string, EncryptedEnvelope | null>();
  if (connected.length > 0) {
    try {
      const { data, error } = await admin.from("agent_mcp_servers").select("id, oauth_data_enc").eq("tenant_id", tenantId).in("id", connected);
      if (error) throw new Error(error.message);
      for (const row of (data ?? []) as { id: string; oauth_data_enc: EncryptedEnvelope | null }[]) stored.set(row.id, row.oauth_data_enc);
    } catch (error) {
      // Connected is still true; the account is left unnamed.
      console.warn(`[client api] tool server accounts of ${tenantId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  for (const agent of agents) found.set(agent.id, []);
  for (const { agent, service, own } of picked) {
    const status = toolServerStatus(own?.oauth_status, Boolean(own));
    found.get(agent.id)?.push({
      service,
      label: serverLabel(service, own),
      type: "tool_server",
      status,
      account: status === "connected" && own ? connectedAccountLabel(stored.get(own.id) ?? null, ACCOUNT_CLAIMS) : null,
    });
  }
  for (const list of found.values()) list.sort((a, b) => a.service.localeCompare(b.service));
  return found;
}

/** Every agent's connections, by the agent's row id. An agent that needs no account has an empty list. */
export async function loadAgentConnections(
  admin: SupabaseAdmin,
  tenantId: string,
  agents: readonly AgentForConnections[],
): Promise<Map<string, PublicConnection[]>> {
  const asks: Ask[] = agents.flatMap((agent) =>
    connectionLanesForAgent(agent)
      .filter((lane) => lane.checklistRow)
      .map((lane) => ({ agent, lane })),
  );
  const withServers = agents.filter((agent) => (agent.mcp_client_ids?.length ?? 0) > 0);
  const found = new Map<string, PublicConnection[]>(agents.map((agent) => [agent.id, []]));
  if (asks.length === 0 && withServers.length === 0) return found;

  // A service that works only for a member is never read: its answer is fixed.
  const readable = asks.filter((item) => !MEMBER_ONLY_SERVICES.has(item.lane.id));
  const answers = new Map<Ask, Record<string, unknown> | null>();
  const onRecord = readable.filter((item) => CONNECTION_KEPT[item.lane.id] === "record");
  const onComputer = readable.filter((item) => CONNECTION_KEPT[item.lane.id] === "computer");

  const [servers] = await Promise.all([
    toolServers(admin, tenantId, withServers),
    inBatches(onRecord, AT_ONCE, async (item) => {
      answers.set(item, (await askService(tenantId, item, STATUS_TIMEOUT_MS)).status);
    }),
    onComputer.length > 0 ? askComputer(admin, tenantId, onComputer, answers) : Promise.resolve(),
  ]);

  for (const item of asks) {
    const areas = item.lane.id === "lark" ? larkAuthDomainsForAgent(item.agent.slug, item.agent.template_id) : [];
    found.get(item.agent.id)?.push({
      service: item.lane.id,
      label: item.lane.brand,
      type: "account",
      ...laneConnection(item.lane.id, answers.get(item) ?? null, areas),
    });
  }
  for (const agent of agents) {
    found.set(agent.id, mergeConnections([...(found.get(agent.id) ?? []), ...(servers.get(agent.id) ?? [])]));
  }
  return found;
}
