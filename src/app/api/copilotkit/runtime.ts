// First on purpose: it switches CopilotKit's usage reporting off, and the
// package reads that switch while it is imported below.
import "./no-vendor-telemetry";

import { randomUUID } from "node:crypto";

import { EventType, type BaseEvent, type RunAgentInput } from "@ag-ui/core";
import {
  BuiltInAgent,
  CopilotRuntime,
  createCopilotRuntimeHandler,
} from "@copilotkit/runtime/v2";
import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { canRunAgent } from "@/lib/agents/run-access";
import { getSessionAccess } from "@/lib/chat/session-access";
import {
  extractMastraTextLine,
  persistRuntimeMessages,
} from "@/lib/mastra/open-agent-stream";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 800;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type TenantContext = {
  tenantId: string;
  userId: string;
  userEmail: string | null;
};

type AgentRow = {
  id: string;
  slug: string;
  run_visibility: string | null;
  owner_user_id: string | null;
};

export async function handleCopilotKitRequest(request: NextRequest): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const agents = await listAgents(tenant.tenantId);
  if (!agents.ok) {
    return NextResponse.json({ error: agents.error }, { status: 500, headers: NO_STORE });
  }

  const runtime = new CopilotRuntime({
    agents: Object.fromEntries(
      agents.agents.flatMap((agent) => {
        const copilotAgent = createRuntimeBackedAgent({ tenant, agent });
        return [
          [agent.slug, copilotAgent],
          [agent.id, copilotAgent],
        ];
      }),
    ),
  });

  const url = new URL(request.url);
  // Workspace-scoped calls arrive via the /api/w/<slug>/* rewrite
  // (src/proxy.ts), which re-routes the request but keeps the ORIGINAL URL on
  // it. CopilotKit routes by pathname (basePath matching), so strip the
  // workspace prefix before handing off — otherwise every /api/w/.../copilotkit
  // call 404s inside the handler.
  const originalPathname = url.pathname;
  url.pathname = url.pathname.replace(/^\/api\/w\/[^/]+\//, "/api/");
  const isBaseRoute = url.pathname.replace(/\/+$/, "") === "/api/copilotkit";
  const handler = createCopilotRuntimeHandler({
    runtime,
    basePath: "/api/copilotkit",
    mode: isBaseRoute && request.method !== "GET" ? "single-route" : "multi-route",
  });

  if (isBaseRoute && request.method === "GET") {
    url.pathname = "/api/copilotkit/info";
    return handler(new Request(url, { headers: request.headers }));
  }

  if (url.pathname === originalPathname) return handler(request);
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  return handler(
    new Request(url, {
      method: request.method,
      headers: request.headers,
      body: hasBody ? request.body : undefined,
      // Node fetch requires explicit half-duplex to forward a streamed body.
      ...(hasBody ? { duplex: "half" as const } : {}),
    } as RequestInit),
  );
}

function createRuntimeBackedAgent(input: { tenant: TenantContext; agent: AgentRow }) {
  const config = {
    type: "custom",
    capabilities: {
      identity: {
        name: input.agent.slug,
        type: "mastra",
        provider: "Agent OS",
        metadata: { agentId: input.agent.id, agentSlug: input.agent.slug },
      },
      transport: { streaming: true },
      tools: { supported: true, clientProvided: false },
      state: { memory: true, persistentState: true },
      humanInTheLoop: { supported: true, approvals: true },
    },
    factory: (ctx: { input: RunAgentInput; abortSignal: AbortSignal }) =>
      streamMastraAsAgUi({
        ctx,
        tenant: input.tenant,
        agent: input.agent,
      }),
  } as ConstructorParameters<typeof BuiltInAgent>[0];
  return new BuiltInAgent(config);
}

async function* streamMastraAsAgUi(input: {
  ctx: { input: RunAgentInput; abortSignal: AbortSignal };
  tenant: TenantContext;
  agent: AgentRow;
}): AsyncGenerator<BaseEvent> {
  const content = lastUserText(input.ctx.input.messages);
  if (!content.trim()) {
    throw new Error("content is required");
  }

  // Per-user run access: the CopilotKit runtime registers every workspace agent
  // (config is workspace-visible), but only the owner + invited members may run
  // a private one. Gate here — the chokepoint right before any session/run row
  // is created — so this holds regardless of how agents get registered.
  const allowed = await canRunAgent({
    agentId: input.agent.id,
    runVisibility: input.agent.run_visibility,
    ownerUserId: input.agent.owner_user_id,
    userId: input.tenant.userId,
    // TenantContext has no role here; pass tenantId so the 'admins' tier can
    // resolve the caller's tenant role.
    tenantId: input.tenant.tenantId,
  });
  if (!allowed) {
    throw new Error("you don't have access to run this agent");
  }

  const isExistingSession = UUID_RE.test(input.ctx.input.threadId);
  const sessionId = isExistingSession ? input.ctx.input.threadId : randomUUID();
  // The thread id comes from the client. When it names a conversation that
  // exists, that conversation must be in THIS agent computer and one the
  // caller may post in, exactly as `POST /api/chat` requires: without this, a
  // member who knew another conversation's id could run a turn in it, retitle
  // it, or bump it, in any agent computer. A turn then runs under the
  // conversation OWNER's memory resource, so a shared chat keeps one thread.
  let memoryResourceId = input.tenant.userId;
  if (isExistingSession) {
    const admin = supabaseAdmin();
    const { data: existing, error: lookupError } = await admin
      .from("chat_sessions")
      .select("id, tenant_id")
      .eq("id", sessionId)
      .maybeSingle<{ id: string; tenant_id: string }>();
    if (lookupError) throw new Error("could not load the conversation");
    if (existing) {
      // Another agent computer's row: say nothing about it existing.
      if (existing.tenant_id !== input.tenant.tenantId) throw new Error("session not found");
      const access = await getSessionAccess(admin, {
        sessionId,
        tenantId: input.tenant.tenantId,
        userId: input.tenant.userId,
      });
      if (!access.ok) throw new Error(access.error);
      if (access.access.channelPlatform || access.access.runSurface) {
        throw new Error("this conversation is read-only here");
      }
      // A conversation is with one agent: someone a chat was shared with must
      // not run a different agent in it, under its owner's memory.
      if (access.access.agentId !== input.agent.id) {
        throw new Error("this conversation is with a different agent");
      }
      memoryResourceId = access.access.memoryResourceId;
    }
  }
  await ensureRuntimeMemoryThread({
    tenantId: input.tenant.tenantId,
    agentSlug: input.agent.slug,
    threadId: sessionId,
    resourceId: memoryResourceId,
    title: content.slice(0, 80),
  });
  if (isExistingSession) {
    await touchSession({
      sessionId,
      tenantId: input.tenant.tenantId,
      title: content,
    });
  } else {
    await createSession({
      id: sessionId,
      tenantId: input.tenant.tenantId,
      agentId: input.agent.id,
      userId: input.tenant.userId,
      title: content.slice(0, 80) || "New chat",
    });
  }

  const controlRunId = randomUUID();
  await supabaseAdmin()
    .from("background_agent_runs")
    .insert({
      id: controlRunId,
      tenant_id: input.tenant.tenantId,
      agent_id: input.agent.id,
      session_id: sessionId,
      trigger_kind: "copilotkit",
      status: "running",
      created_by: input.tenant.userId,
      owner_user_id: input.tenant.userId,
      started_at: new Date().toISOString(),
      metadata: { agent_slug: input.agent.slug },
    });

  // Captured before opening the stream so the bypass save-route can dedupe
  // against Mastra's auto-persist: if Mastra's hook wrote rows during the
  // stream (newer than this), our explicit save is skipped to avoid the
  // double-bubble in the UI.
  const streamStartedAt = new Date().toISOString();
  const upstream = await openMastraStreamWithRetry({
    tenantId: input.tenant.tenantId,
    agentSlug: input.agent.slug,
    body: {
      messages: [{ role: "user", content }],
      memory: { thread: sessionId, resource: memoryResourceId },
      requestContext: {
        tenant_id: input.tenant.tenantId,
        user_id: input.tenant.userId,
        user_email: input.tenant.userEmail,
        session_id: sessionId,
      },
      runtimeContext: {
        tenant_id: input.tenant.tenantId,
        user_id: input.tenant.userId,
        user_email: input.tenant.userEmail,
        session_id: sessionId,
      },
    },
    signal: input.ctx.abortSignal,
  });

  if (!upstream.ok || !upstream.body) {
    const text = await upstream.text().catch(() => "");
    throw new Error(`Mastra runtime returned ${upstream.status}: ${text.slice(0, 500)}`);
  }

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  const messageId = `msg_${randomUUID()}`;
  const userMessageId = `msg_${randomUUID()}`;
  let messageStarted = false;
  let assistantText = "";
  let buffer = "";
  const approvalKeys = new Set<string>();

  try {
    while (!input.ctx.abortSignal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const text = extractMastraTextLine(line);
        if (text) {
          assistantText += text;
          if (!messageStarted) {
            messageStarted = true;
            yield {
              type: EventType.TEXT_MESSAGE_START,
              messageId,
              role: "assistant",
            };
          }
          yield {
            type: EventType.TEXT_MESSAGE_CONTENT,
            messageId,
            delta: text,
          };
        }

        for await (const event of approvalEventsFromLine(line, {
          tenantId: input.tenant.tenantId,
          agentId: input.agent.id,
          sessionId,
          userId: input.tenant.userId,
          seen: approvalKeys,
          parentMessageId: messageId,
        })) {
          if (!messageStarted) {
            messageStarted = true;
            yield {
              type: EventType.TEXT_MESSAGE_START,
              messageId,
              role: "assistant",
            };
          }
          yield event;
        }
      }
    }

    const trailing = buffer.trim();
    if (trailing) {
      const text = extractMastraTextLine(trailing);
      if (text) {
        assistantText += text;
        if (!messageStarted) {
          messageStarted = true;
          yield {
            type: EventType.TEXT_MESSAGE_START,
            messageId,
            role: "assistant",
          };
        }
        yield { type: EventType.TEXT_MESSAGE_CONTENT, messageId, delta: text };
      }
    }

    if (!input.ctx.abortSignal.aborted) {
      await persistRuntimeMessages({
        tenantId: input.tenant.tenantId,
        agentSlug: input.agent.slug,
        threadId: sessionId,
        resourceId: memoryResourceId,
        dedupeAfter: streamStartedAt,
        messages: [
          {
            id: userMessageId,
            role: "user",
            content,
            type: "text",
            threadId: sessionId,
            resourceId: memoryResourceId,
            createdAt: new Date().toISOString(),
          },
          ...(assistantText.trim()
            ? [
                {
                  id: messageId,
                  role: "assistant" as const,
                  content: assistantText,
                  type: "text" as const,
                  threadId: sessionId,
                  resourceId: memoryResourceId,
                  createdAt: new Date().toISOString(),
                },
              ]
            : []),
        ],
      });
    }
    if (messageStarted) {
      yield { type: EventType.TEXT_MESSAGE_END, messageId };
    }
    await updateBackgroundRunStatus(controlRunId, "succeeded");
  } catch (error) {
    await updateBackgroundRunStatus(
      controlRunId,
      input.ctx.abortSignal.aborted ? "cancelled" : "failed",
      error instanceof Error ? error.message : String(error),
    );
    throw error;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

async function ensureRuntimeMemoryThread(input: {
  tenantId: string;
  agentSlug: string;
  threadId: string;
  resourceId: string;
  title: string;
}): Promise<void> {
  const ownership = new URLSearchParams({
    agentId: input.agentSlug,
    resourceId: input.resourceId,
  });
  const existing = await runtimeJsonWithRetry({
    tenantId: input.tenantId,
    path: `/api/memory/threads/${encodeURIComponent(input.threadId)}?${ownership.toString()}`,
    method: "GET",
  });
  if (existing.ok) return;
  if (existing.status !== 404) {
    throw new Error(`Mastra memory lookup failed (${existing.status}): ${existing.body.slice(0, 300)}`);
  }

  const created = await runtimeJsonWithRetry({
    tenantId: input.tenantId,
    path: `/api/memory/threads?agentId=${encodeURIComponent(input.agentSlug)}`,
    method: "POST",
    body: {
      threadId: input.threadId,
      resourceId: input.resourceId,
      title: input.title || "New chat",
      metadata: { source: "funfo-copilotkit" },
    },
  });
  if (!created.ok) {
    throw new Error(`Mastra memory thread create failed (${created.status}): ${created.body.slice(0, 300)}`);
  }
}

async function runtimeJsonWithRetry(input: {
  tenantId: string;
  path: string;
  method: "GET" | "POST";
  body?: unknown;
}): Promise<{ ok: boolean; status: number; body: string }> {
  const { response: res } = await tenantRuntimeFetch(input.tenantId, input.path, {
    method: input.method,
    body: input.body === undefined ? undefined : JSON.stringify(input.body),
  });
  const body = await res.text().catch(() => "");
  return { ok: res.ok, status: res.status, body };
}

async function listAgents(
  tenantId: string,
): Promise<{ ok: true; agents: AgentRow[] } | { ok: false; error: string }> {
  const { data, error } = await supabaseAdmin()
    .from("agents")
    .select("id, slug, run_visibility, owner_user_id")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: true });
  if (error) return { ok: false, error: error.message };
  return { ok: true, agents: data ?? [] };
}

async function createSession(input: {
  id: string;
  tenantId: string;
  agentId: string;
  userId: string;
  title: string;
}): Promise<string> {
  const { data, error } = await supabaseAdmin()
    .from("chat_sessions")
    .insert({
      id: input.id,
      tenant_id: input.tenantId,
      agent_id: input.agentId,
      user_id: input.userId,
      title: input.title,
      last_message_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(error?.message ?? "chat session insert failed");
  return data.id;
}

async function touchSession(input: { sessionId: string; tenantId: string; title: string }): Promise<void> {
  const now = new Date().toISOString();
  // Scoped to the caller's agent computer: a session id is client input, and
  // an id alone must never reach a row in another one.
  await supabaseAdmin()
    .from("chat_sessions")
    .update({ title: input.title.slice(0, 80), last_message_at: now })
    .eq("id", input.sessionId)
    .eq("tenant_id", input.tenantId)
    .eq("title", "New chat");
  await supabaseAdmin()
    .from("chat_sessions")
    .update({ last_message_at: now })
    .eq("id", input.sessionId)
    .eq("tenant_id", input.tenantId);
}

async function updateBackgroundRunStatus(
  id: string,
  status: string,
  lastError?: string,
): Promise<void> {
  const now = new Date().toISOString();
  await supabaseAdmin()
    .from("background_agent_runs")
    .update({
      status,
      updated_at: now,
      completed_at: status === "succeeded" || status === "failed" ? now : null,
      last_error: lastError ?? null,
    })
    .eq("id", id);
}

async function openMastraStreamWithRetry(input: {
  tenantId: string;
  agentSlug: string;
  body: unknown;
  signal: AbortSignal;
}): Promise<Response> {
  const { response } = await tenantRuntimeFetch(
    input.tenantId,
    `/api/agents/${encodeURIComponent(input.agentSlug)}/stream`,
    {
      method: "POST",
      body: JSON.stringify(input.body),
      signal: input.signal,
    },
  );
  return response;
}

async function* approvalEventsFromLine(
  rawLine: string,
  input: {
    tenantId: string;
    agentId: string;
    sessionId: string;
    userId: string;
    parentMessageId: string;
    seen: Set<string>;
  },
): AsyncGenerator<BaseEvent> {
  const parsed = parseMastraFrame(rawLine);
  if (!parsed) return;

  const type = String(parsed.type ?? "");
  if (type !== "tool-call-approval" && type !== "tool-call-suspended") return;

  const payload = isRecord(parsed.payload) ? parsed.payload : parsed;
  const toolCallId = String(payload.toolCallId ?? payload.tool_call_id ?? "");
  const runId = String(parsed.runId ?? payload.runId ?? "");
  const key = `${runId}:${toolCallId}:${type}`;
  if (input.seen.has(key)) return;
  input.seen.add(key);
  const args = payload.args ?? payload.arguments ?? payload.input ?? payload;
  const toolName = String(payload.toolName ?? payload.tool_name ?? "tool");

  const existingApprovalId = await findExistingApprovalId(input.sessionId, toolCallId);
  const approvalId = existingApprovalId ?? (await insertApprovalRequest({
    tenantId: input.tenantId,
    agentId: input.agentId,
    sessionId: input.sessionId,
    userId: input.userId,
    runId,
    toolCallId,
    kind: type,
    toolName,
    payload,
  }));

  if (!approvalId) {
    throw new Error("failed to persist approval request: missing id");
  }

  const approvalToolCallId = toolCallId || `approval_${randomUUID()}`;
  const approvalArgs = JSON.stringify({
    approvalId,
    sessionId: input.sessionId,
    runId,
    toolCallId,
    toolName,
    kind: type,
    args,
  });

  yield {
    type: EventType.TOOL_CALL_START,
    parentMessageId: input.parentMessageId,
    toolCallId: approvalToolCallId,
    toolCallName: "mastra_approval",
  };
  yield {
    type: EventType.TOOL_CALL_ARGS,
    toolCallId: approvalToolCallId,
    delta: approvalArgs,
  };
  yield { type: EventType.TOOL_CALL_END, toolCallId: approvalToolCallId };
}

async function insertApprovalRequest(input: {
  tenantId: string;
  agentId: string;
  sessionId: string;
  userId: string;
  runId: string;
  toolCallId: string;
  kind: string;
  toolName: string;
  payload: Record<string, unknown>;
}): Promise<string | null> {
  const { data, error } = await supabaseAdmin()
    .from("pending_approvals")
    .insert({
      tenant_id: input.tenantId,
      agent_id: input.agentId,
      session_id: input.sessionId,
      run_id: input.runId || null,
      tool_call_id: input.toolCallId || null,
      kind: input.kind === "tool-call-approval" ? "tool_call" : "tool_suspend",
      status: "pending",
      resource: input.toolName,
      diff_preview: JSON.stringify({
        runId: input.runId,
        toolCallId: input.toolCallId,
        payload: input.payload,
      }),
      requester: input.userId,
    })
    .select("id")
    .single();
  if (!error && data?.id) return data.id;
  return findExistingApprovalId(input.sessionId, input.toolCallId);
}

async function findExistingApprovalId(
  sessionId: string,
  toolCallId: string,
): Promise<string | null> {
  if (!toolCallId) return null;
  const { data, error } = await supabaseAdmin()
    .from("pending_approvals")
    .select("id, status")
    .eq("session_id", sessionId)
    .eq("tool_call_id", toolCallId)
    .order("requested_at", { ascending: true });
  if (error || !data || data.length === 0) return null;

  const selected = data.reduce((best, row) =>
    approvalStatusRank(row.status) >= approvalStatusRank(best.status) ? row : best,
  );
  return selected.id;
}

function approvalStatusRank(status: string | null): number {
  if (status === "approved" || status === "denied") return 3;
  if (status === "expired") return 2;
  return 1;
}

function lastUserText(messages: RunAgentInput["messages"]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "user") continue;
    if (typeof message.content === "string") return message.content;
    if (Array.isArray(message.content)) {
      return message.content
        .map((part) => (part.type === "text" ? part.text : ""))
        .join("")
        .trim();
    }
  }
  return "";
}

function parseMastraFrame(rawLine: string): Record<string, unknown> | null {
  let line = rawLine.trimEnd();
  if (!line || line.startsWith(":") || line.startsWith("event:")) return null;
  if (line.startsWith("data:")) line = line.slice("data:".length).trimStart();
  if (!line || line === "[DONE]") return null;

  const dataStreamMatch = /^([0-9a-zA-Z]):(.*)$/.exec(line);
  if (dataStreamMatch) {
    const [, , payloadText] = dataStreamMatch;
    line = payloadText.trimStart();
  }

  try {
    const parsed = JSON.parse(line) as unknown;
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
