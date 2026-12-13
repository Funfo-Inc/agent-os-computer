import { tenantRuntimeFetch } from "@/lib/runtime/client";

export async function ensureMastraMemoryThread(input: {
  tenantId: string;
  agentSlug: string;
  threadId: string;
  resourceId: string;
  title: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const { response } = await tenantRuntimeFetch(
    input.tenantId,
    `/api/memory/threads?agentId=${encodeURIComponent(input.agentSlug)}`,
    {
      method: "POST",
      body: JSON.stringify({
        threadId: input.threadId,
        resourceId: input.resourceId,
        title: input.title || "New chat",
        metadata: input.metadata ?? {},
      }),
    },
  );
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Mastra memory thread create failed (${response.status}): ${text.slice(0, 400)}`);
  }
}

export async function openMastraStreamWithRetry(input: {
  tenantId: string;
  agentSlug: string;
  body: unknown;
  signal?: AbortSignal;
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

export async function drainMastraSseResponse(res: Response): Promise<void> {
  if (!res.body) {
    const t = await res.text().catch(() => "");
    if (!res.ok) {
      throw new Error(`Mastra stream failed (${res.status}): ${t.slice(0, 400)}`);
    }
    return;
  }
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done } = await reader.read();
      if (done) break;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  if (!res.ok) {
    throw new Error(`Mastra stream failed (${res.status})`);
  }
}

/**
 * Drain Mastra's SSE response while accumulating the assistant text deltas it
 * emits across `0:"..."`, `data: {type: "text-delta", ...}`, and other frame
 * shapes. Use this variant when the caller needs to persist the assistant
 * message after the stream completes (because Mastra's `agent.stream()`
 * internal save hook is unreliable on editor-forked agents — see
 * `apps/mastra-runtime/src/background-runs.ts` for the runtime-side workaround).
 */
export async function drainMastraSseResponseCollectingText(
  res: Response,
): Promise<string> {
  if (!res.body) {
    const t = await res.text().catch(() => "");
    if (!res.ok) {
      throw new Error(`Mastra stream failed (${res.status}): ${t.slice(0, 400)}`);
    }
    return "";
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let assistantText = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex >= 0) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        const delta = extractMastraTextLine(line);
        if (delta) assistantText += delta;
        newlineIndex = buffer.indexOf("\n");
      }
    }
    const trailing = buffer.trim();
    if (trailing) {
      const delta = extractMastraTextLine(trailing);
      if (delta) assistantText += delta;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  if (!res.ok) {
    throw new Error(`Mastra stream failed (${res.status})`);
  }
  return assistantText;
}

/**
 * Extract the text-delta payload from a single SSE line emitted by Mastra's
 * `/api/agents/:slug/stream`. Tolerates v4-style `0:"text"` data-stream frames,
 * v5-style JSON `{type: "text-delta", delta}`, and the `data: {...}` SSE
 * wrapper. Returns "" for non-text frames (tool calls, status, reasoning).
 */
export function extractMastraTextLine(rawLine: string): string {
  let line = rawLine.trimEnd();
  if (!line || line.startsWith(":") || line.startsWith("event:")) return "";
  if (line.startsWith("data:")) {
    line = line.slice("data:".length).trimStart();
  }
  if (!line || line === "[DONE]") return "";

  const dataStreamMatch = /^([0-9a-zA-Z]):(.*)$/.exec(line);
  if (dataStreamMatch) {
    const [, code, payload] = dataStreamMatch;
    if (code !== "0") return "";
    try {
      const parsed = JSON.parse(payload) as unknown;
      return typeof parsed === "string" ? parsed : extractTextFromMastraPayload(parsed);
    } catch {
      return "";
    }
  }

  try {
    const parsed = JSON.parse(line) as unknown;
    return typeof parsed === "string" ? parsed : extractTextFromMastraPayload(parsed);
  } catch {
    return "";
  }
}

function extractTextFromMastraPayload(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const payload = value as Record<string, unknown>;
  const type = typeof payload.type === "string" ? payload.type : "";
  const isTextFrame =
    type === "" ||
    type.includes("text") ||
    type === "message" ||
    type === "response.output_text.delta";
  let text = "";
  if (isTextFrame) {
    for (const key of ["text", "delta", "textDelta", "content", "output"]) {
      if (typeof payload[key] === "string") text += payload[key];
    }
  }
  if (payload.payload && typeof payload.payload === "object") {
    text += extractTextFromMastraPayload(payload.payload);
  }
  if (Array.isArray(payload.choices)) {
    for (const choice of payload.choices) {
      if (!choice || typeof choice !== "object") continue;
      const delta = (choice as Record<string, unknown>).delta;
      if (!delta || typeof delta !== "object") continue;
      const content = (delta as Record<string, unknown>).content;
      if (typeof content === "string") text += content;
    }
  }
  return text;
}

export type RuntimeMemoryMessage = {
  id: string;
  role: "user" | "assistant";
  content: string | { format: 2; parts: Array<Record<string, unknown>>; content: string };
  type: "text";
  threadId: string;
  resourceId: string;
  createdAt: string;
};

/**
 * Explicitly persist user + assistant messages by POSTing to the runtime's
 * `/api/memory/save-messages` bypass route. Mastra's `agent.stream()` is
 * supposed to write these rows itself, but on the editor-forked Agent that
 * write silently no-ops, leaving the chat blank after refresh. Both the
 * CopilotKit transport and the scheduled-tickets runner use this helper to
 * guarantee the transcript survives.
 *
 * `dedupeAfter` is an ISO timestamp captured BEFORE invoking the stream. If
 * the runtime sees any message in the target thread created at-or-after that
 * timestamp, it assumes Mastra's hook already persisted the turn and skips
 * this save (returns `{skipped: true}`) — preventing duplicate messages in
 * the UI once the underlying auto-persist starts working.
 */
export async function persistRuntimeMessages(input: {
  tenantId: string;
  agentSlug: string;
  threadId: string;
  resourceId: string;
  messages: RuntimeMemoryMessage[];
  dedupeAfter?: string;
}): Promise<void> {
  if (input.messages.length === 0) return;
  const { response } = await tenantRuntimeFetch(
    input.tenantId,
    `/api/memory/save-messages?agentId=${encodeURIComponent(input.agentSlug)}`,
    {
      method: "POST",
      body: JSON.stringify({
        messages: input.messages,
        ...(input.dedupeAfter ? { dedupeAfter: input.dedupeAfter } : {}),
      }),
    },
  );
  if (response.ok) {
    await response.text().catch(() => "");
    return;
  }
  const text = await response.text().catch(() => "");
  throw new Error(`Mastra memory message save failed (${response.status}): ${text.slice(0, 400)}`);
}
