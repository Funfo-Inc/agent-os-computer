import type { RuntimeEnv } from "../config.js";
import { callRuntimeAdmin } from "../tool-http.js";
import { DISPATCH_TRIGGER_KIND, isRecord, readJson } from "./common.js";

export const DISPATCH_THREAD_ID_PATTERN =
  /^agent-run-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type DispatchConversation = {
  threadId: string;
  resourceId: string;
  targetAgent: string;
  parentAgent: string | null;
  parentThreadId: string | null;
};

/**
 * Memory is shared storage, not an access boundary. Bind a reusable dispatch
 * thread to its tenant, acting user, both agents and originating conversation.
 * A thread id from an ordinary chat (or another dispatch) is not a grant.
 * Persist the binding with the transcript so continuations survive a restart.
 */
export async function prepareDispatchConversation(
  env: RuntimeEnv,
  conversation: DispatchConversation,
  input: { continuing: boolean; prompt: string },
): Promise<void> {
  const metadata = {
    source: DISPATCH_TRIGGER_KIND,
    dispatch_version: 1,
    tenant_id: env.tenantId,
    target_agent: conversation.targetAgent,
    parent_agent: conversation.parentAgent,
    parent_thread_id: conversation.parentThreadId,
  };
  const query = new URLSearchParams({
    agentId: conversation.targetAgent,
    resourceId: conversation.resourceId,
  });
  const response = input.continuing
    ? await callRuntimeAdmin(
        env,
        "GET",
        `/api/memory/threads/${encodeURIComponent(conversation.threadId)}?${query}`,
      )
    : await callRuntimeAdmin(env, "POST", `/api/memory/threads?${query}`, {
        threadId: conversation.threadId,
        resourceId: conversation.resourceId,
        title: `Dispatch: ${input.prompt.slice(0, 60)}`,
        metadata,
      });

  if (!response.ok) {
    if (input.continuing && [403, 404].includes(response.status)) {
      throw new Error(
        "agent_run: this conversation is unavailable here. Start a new conversation by omitting thread_id and include the needed context.",
      );
    }
    throw new Error(
      `agent_run: could not ${input.continuing ? "load" : "save"} the conversation (HTTP ${response.status}). Try again; the agent has not started this turn.`,
    );
  }

  const thread = await readJson(response);
  const stored = isRecord(thread) && isRecord(thread.metadata) ? thread.metadata : null;
  if (
    !isRecord(thread) ||
    thread.id !== conversation.threadId ||
    thread.resourceId !== conversation.resourceId ||
    !stored ||
    Object.entries(metadata).some(([key, value]) => stored[key] !== value)
  ) {
    throw new Error(
      "agent_run: this conversation does not belong to the current caller, agent pair and chat. Start a new conversation by omitting thread_id.",
    );
  }
}

// One container serves a tenant. Serial turns keep the transcript and files
// coherent when a model accidentally starts two follow-ups in parallel.
const activeConversationThreads = new Set<string>();

export async function withDispatchConversation<T>(
  threadId: string,
  turn: () => Promise<T>,
): Promise<T> {
  if (activeConversationThreads.has(threadId)) {
    throw new Error(
      "agent_run: this conversation already has a turn in progress. Wait for its reply before sending a follow-up.",
    );
  }
  activeConversationThreads.add(threadId);
  try {
    return await turn();
  } finally {
    activeConversationThreads.delete(threadId);
  }
}
