import { parseDispatchProgress } from "@/lib/chat/dispatch-progress";
import type {
  AgentOsApprovalEvent,
  MastraReasoningEvent,
  MastraToolEvent,
} from "@/components/shell/types";

export async function drainApprovalStream(
  stream: ReadableStream<Uint8Array> | null,
): Promise<void> {
  if (!stream) return;
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done } = await reader.read();
      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Durable-run streams prefix every event with a marker frame
 * (`event: run-event` + `data: {"seq":N}`) carrying the event's position
 * in the runtime's NDJSON log. Returns the seq when `rawLine` is exactly
 * that marker's data line, else null. The seq is what lets a client
 * reconnect with `?after=<seq>` and resume without replaying (or losing)
 * events.
 */
export function extractRunEventSeq(rawLine: string): number | null {
  let line = rawLine.trimEnd();
  if (!line || line.startsWith(":") || line.startsWith("event:")) return null;
  if (line.startsWith("data:")) line = line.slice("data:".length).trimStart();
  if (!line || line === "[DONE]") return null;
  if (!line.startsWith('{"seq":')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  if (typeof parsed.seq !== "number" || "type" in parsed) return null;
  return parsed.seq;
}

export function extractMastraTextDelta(chunk: string): string {
  let text = "";
  for (const rawLine of chunk.split(/\r?\n/)) {
    let line = rawLine.trimEnd();
    if (!line || line.startsWith(":") || line.startsWith("event:")) continue;
    if (line.startsWith("data:")) {
      line = line.slice("data:".length).trimStart();
    }
    if (!line || line === "[DONE]") continue;
    text += extractMastraTextLine(line);
  }
  return text;
}

export function extractMastraErrorEvents(chunk: string): string[] {
  const out: string[] = [];
  for (const rawLine of chunk.split(/\r?\n/)) {
    let line = rawLine.trimEnd();
    if (!line || line.startsWith(":") || line.startsWith("event:")) continue;
    if (line.startsWith("data:")) line = line.slice("data:".length).trimStart();
    if (!line || line === "[DONE]") continue;

    const dataStreamMatch = /^([0-9a-zA-Z]):(.*)$/.exec(line);
    if (dataStreamMatch) {
      const [, code, payloadText] = dataStreamMatch;
      if (code !== "3") continue;
      const message = extractErrorMessageFromText(payloadText);
      if (message) out.push(message);
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isPlainObject(parsed)) continue;
    if (isToolErrorFrame(parsed)) continue;
    const message = extractMastraErrorMessage(parsed);
    if (message) out.push(message);
  }
  return out;
}

/**
 * A run status frame from the runtime's event log. `behind: "thread"` rides
 * the `queued` status when the run is waiting for this chat's previous reply
 * to finish (the runtime's per-thread lock) rather than for a free slot —
 * the two waits are worded differently in the UI.
 */
export type MastraStatusEvent = {
  status: string;
  behind?: "thread";
};

export function extractMastraStatusEvents(chunk: string): MastraStatusEvent[] {
  const out: MastraStatusEvent[] = [];
  for (const rawLine of chunk.split(/\r?\n/)) {
    let line = rawLine.trimEnd();
    if (!line || line.startsWith(":") || line.startsWith("event:")) continue;
    if (line.startsWith("data:")) line = line.slice("data:".length).trimStart();
    if (!line || line === "[DONE]") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isPlainObject(parsed)) continue;
    const payload = isPlainObject(parsed.payload) ? parsed.payload : parsed;
    if (payload.type !== "status") continue;
    const status = payload.status;
    if (typeof status !== "string") continue;
    out.push(payload.behind === "thread" ? { status, behind: "thread" } : { status });
  }
  return out;
}

/**
 * What became of a message steered into the running reply
 * (docs/chat-follow-up-steer.md):
 *
 *   - `read`: the agent loop took it in. Core emits `data-user-message` at the
 *     point in the stream where that happened, with the message's id and text.
 *   - `withdrawn`: the reply ended (or was stopped) before the loop read it.
 *     The agent computer took it back and names it in `data-steer-withdrawn`;
 *     the sender's composer sends it as the next message instead.
 */
export type SteerEvent =
  | { kind: "read"; id: string; text: string; createdAt: string | null }
  | { kind: "withdrawn"; ids: string[] };

export function extractSteerEvents(chunk: string): SteerEvent[] {
  const out: SteerEvent[] = [];
  for (const rawLine of chunk.split(/\r?\n/)) {
    let line = rawLine.trimEnd();
    if (!line || line.startsWith(":") || line.startsWith("event:")) continue;
    if (line.startsWith("data:")) line = line.slice("data:".length).trimStart();
    // Cheap reject: these two frames are rare, text deltas are not.
    if (!line.includes('"data-user-message"') && !line.includes('"data-steer-withdrawn"')) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isPlainObject(parsed)) continue;
    const frame = typeof parsed.type === "string" ? parsed : isPlainObject(parsed.payload) ? parsed.payload : parsed;
    const data = isPlainObject(frame.data) ? frame.data : null;
    if (!data) continue;
    if (frame.type === "data-user-message") {
      const id = typeof data.id === "string" ? data.id : "";
      if (!id) continue;
      out.push({
        kind: "read",
        id,
        text: steeredText(data.contents),
        createdAt: typeof data.createdAt === "string" ? data.createdAt : null,
      });
    } else if (frame.type === "data-steer-withdrawn") {
      const ids = Array.isArray(data.ids)
        ? data.ids.filter((id): id is string => typeof id === "string" && id.length > 0)
        : [];
      if (ids.length > 0) out.push({ kind: "withdrawn", ids });
    }
  }
  return out;
}

/** A signal's contents: the text itself, or parts of which only the text ones are words. */
function steeredText(contents: unknown): string {
  if (typeof contents === "string") return contents;
  if (!Array.isArray(contents)) return "";
  return contents
    .map((part) => (isPlainObject(part) && part.type === "text" && typeof part.text === "string" ? part.text : ""))
    .filter((text) => text.length > 0)
    .join("\n");
}

export function extractAgentOsApprovals(chunk: string): AgentOsApprovalEvent[] {
  const out: AgentOsApprovalEvent[] = [];
  for (const rawLine of chunk.split(/\r?\n/)) {
    let line = rawLine.trimEnd();
    if (!line || line.startsWith(":") || line.startsWith("event:")) continue;
    if (line.startsWith("data:")) line = line.slice("data:".length).trimStart();
    if (!line || line === "[DONE]") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object") continue;
    const obj = parsed as Record<string, unknown>;
    if (obj.type !== "funfo-approval") continue;
    const payload =
      obj.payload && typeof obj.payload === "object"
        ? (obj.payload as Record<string, unknown>)
        : null;
    if (!payload) continue;
    const approvalId = typeof payload.approvalId === "string" ? payload.approvalId : "";
    if (!approvalId) continue;
    const kind =
      payload.kind === "tool-call-suspended"
        ? "tool-call-suspended"
        : "tool-call-approval";
    const rawDecision = payload.decision;
    const decision =
      rawDecision === "approved" || rawDecision === "approve"
        ? "approve"
        : rawDecision === "denied" ||
            rawDecision === "reject" ||
            rawDecision === "deny"
          ? "reject"
          : undefined;
    out.push({
      approvalId,
      runId: typeof payload.runId === "string" ? payload.runId : "",
      toolCallId: typeof payload.toolCallId === "string" ? payload.toolCallId : "",
      toolName: typeof payload.toolName === "string" ? payload.toolName : "tool",
      kind,
      args: payload.args,
      decision,
    });
  }
  return out;
}


export function extractMastraToolEvents(chunk: string): MastraToolEvent[] {
  const out: MastraToolEvent[] = [];
  for (const rawLine of chunk.split(/\r?\n/)) {
    let line = rawLine.trimEnd();
    if (!line || line.startsWith(":") || line.startsWith("event:")) continue;
    if (line.startsWith("data:")) line = line.slice("data:".length).trimStart();
    if (!line || line === "[DONE]") continue;

    const dataStreamMatch = /^([0-9a-zA-Z]):(.*)$/.exec(line);
    if (dataStreamMatch) {
      const [, code, payloadText] = dataStreamMatch;
      let payload: unknown;
      try {
        payload = JSON.parse(payloadText);
      } catch {
        continue;
      }
      const event = toolEventFromDataStreamFrame(code, payload);
      if (event) out.push(event);
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const event = toolEventFromJsonFrame(parsed);
    if (event) out.push(event);
  }
  return out;
}

/**
 * Pull model "thinking" frames out of a Mastra/AI-SDK stream chunk. We map
 * the provider-agnostic lifecycle:
 *
 *   - `reasoning-start`  → `{ kind: "start" }`  (open the "Thinking…" window)
 *   - `reasoning-delta`  → `{ kind: "delta", text }`  (summary/thinking text)
 *   - `reasoning-end`    → `{ kind: "end" }`   (close the window)
 *
 * Plus the data-stream `g:"…"` reasoning frame and the OpenAI Responses raw
 * `response.reasoning*` deltas. Anthropic extended thinking and verified
 * OpenAI orgs carry real text in the delta; unverified OpenAI orgs emit only
 * empty start/end markers — both are handled (the latter just has no text).
 */
export function extractMastraReasoningEvents(chunk: string): MastraReasoningEvent[] {
  const out: MastraReasoningEvent[] = [];
  for (const rawLine of chunk.split(/\r?\n/)) {
    let line = rawLine.trimEnd();
    if (!line || line.startsWith(":") || line.startsWith("event:")) continue;
    if (line.startsWith("data:")) line = line.slice("data:".length).trimStart();
    if (!line || line === "[DONE]") continue;

    const dataStreamMatch = /^([0-9a-zA-Z]):(.*)$/.exec(line);
    if (dataStreamMatch) {
      const [, code, payloadText] = dataStreamMatch;
      // `g` is the AI SDK data-stream reasoning frame; payload is a JSON string.
      if (code !== "g") continue;
      try {
        const parsed = JSON.parse(payloadText) as unknown;
        const text = typeof parsed === "string" ? parsed : reasoningTextOf(parsed);
        if (text) out.push({ kind: "delta", text });
      } catch {
        // ignore malformed reasoning frame
      }
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const event = reasoningEventFromJsonFrame(parsed);
    if (event) out.push(event);
  }
  return out;
}

function reasoningEventFromJsonFrame(payload: unknown): MastraReasoningEvent | null {
  const obj = isPlainObject(payload) ? payload : null;
  if (!obj) return null;
  const nested = isPlainObject(obj.payload) ? obj.payload : obj;
  const type = String(obj.type ?? nested.type ?? "").toLowerCase();
  if (!isReasoningFrameType(type)) return null;
  // OpenAI Responses raw events: `response.reasoning*.added` opens, `.done`
  // closes, `.delta` carries text. AI SDK normalized: `reasoning-start/-delta/-end`.
  if (type.includes("start") || type.endsWith(".added") || type.includes("part.added")) {
    return { kind: "start" };
  }
  if (type.includes("end") || type.includes("stop") || type.endsWith(".done")) {
    return { kind: "end" };
  }
  if (type.includes("delta") || type === "reasoning" || type.includes("summary")) {
    const text = reasoningTextOf(nested) || reasoningTextOf(obj);
    if (text) return { kind: "delta", text };
    // A `reasoning` frame with no text still implies thinking is happening.
    return type === "reasoning" ? { kind: "start" } : null;
  }
  return null;
}

function reasoningTextOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (!isPlainObject(value)) return "";
  let text = "";
  for (const key of ["text", "delta", "textDelta", "reasoning", "summary"]) {
    const v = value[key];
    if (typeof v === "string") text += v;
  }
  if (isPlainObject(value.payload)) text += reasoningTextOf(value.payload);
  return text;
}

function toolEventFromDataStreamFrame(code: string, payload: unknown): MastraToolEvent | null {
  const obj = isPlainObject(payload) ? payload : {};
  const toolCallId = stringField(obj, "toolCallId") ?? stringField(obj, "tool_call_id");
  if (!toolCallId) return null;
  if (code === "b") {
    const name = stringField(obj, "toolName") ?? stringField(obj, "tool_name") ?? "tool";
    return {
      kind: "start",
      toolCallId,
      name,
      inputDelta: stringField(obj, "argsTextDelta") ?? stringField(obj, "delta") ?? undefined,
    };
  }
  if (code === "c") {
    return {
      kind: "args",
      toolCallId,
      inputDelta: stringField(obj, "argsTextDelta") ?? stringField(obj, "delta") ?? undefined,
    };
  }
  if (code === "9") {
    const name = stringField(obj, "toolName") ?? stringField(obj, "tool_name") ?? "tool";
    return {
      kind: "start",
      toolCallId,
      name,
      input: obj.args ?? obj.arguments ?? obj.input,
    };
  }
  if (code === "a") {
    return {
      kind: "result",
      toolCallId,
      output: obj.result ?? obj.output ?? obj.content,
      error: stringField(obj, "error") ?? undefined,
    };
  }
  return null;
}

/**
 * Marker the runtime stamps on a dispatch progress payload (see
 * `apps/mastra-runtime/src/tools/agent-run.ts`). Tool `writer` output is an
 * open channel — any tool could write anything to it — so ours is claimed by
 * name rather than by guessing at shape.
 */
const DISPATCH_PROGRESS_MARKER = "funfo_dispatch_progress";

/**
 * A live progress update off a `tool-output` chunk, or null for anything else.
 *
 * `writer.write(x)` wraps `x` as `{type: "tool-output", payload: {output: x,
 * toolCallId, toolName}}`, so the parent's tool call id arrives for free and
 * the update needs no correlation at this end.
 */
function dispatchProgressFromJsonFrame(payload: unknown): MastraToolEvent | null {
  const obj = isPlainObject(payload) ? payload : null;
  if (!obj) return null;
  if (String(obj.type ?? "").toLowerCase() !== "tool-output") return null;
  const nested = isPlainObject(obj.payload) ? obj.payload : obj;
  const output = isPlainObject(nested.output) ? nested.output : null;
  if (!output || output[DISPATCH_PROGRESS_MARKER] !== true) return null;
  const toolCallId = stringField(nested, "toolCallId") ?? stringField(nested, "tool_call_id");
  const dispatchId = stringField(output, "dispatch_id");
  if (!toolCallId || !dispatchId) return null;
  const stepIndex = output.step_index;
  const stepArgs = output.step_args;
  // `phase` arrived with the runtime's dispatch pool (0.127.0): "queued" while
  // the teammate waits for a free slot, "running" once it has one. Older
  // runtimes send neither, and their updates read as running, as before.
  const phase = output.phase;
  const queuePosition = output.queue_position;
  const progress = parseDispatchProgress(output.progress);
  return {
    kind: "progress",
    ...(progress ? { progress } : {}),
    toolCallId,
    dispatchId,
    agent: stringField(output, "agent"),
    step: stringField(output, "step"),
    stepIndex: typeof stepIndex === "number" && Number.isFinite(stepIndex) ? stepIndex : 0,
    stepArgs: isPlainObject(stepArgs) ? stepArgs : null,
    phase: phase === "queued" || phase === "running" ? phase : null,
    queuePosition:
      typeof queuePosition === "number" && Number.isFinite(queuePosition) && queuePosition > 0
        ? Math.floor(queuePosition)
        : null,
  };
}

function toolEventFromJsonFrame(payload: unknown): MastraToolEvent | null {
  const obj = isPlainObject(payload) ? payload : null;
  if (!obj) return null;
  const progress = dispatchProgressFromJsonFrame(obj);
  if (progress) return progress;
  const nested = isPlainObject(obj.payload) ? obj.payload : obj;
  const type = String(obj.type ?? nested.type ?? "").toLowerCase();
  if (!type.includes("tool") || type.includes("approval") || type.includes("suspended")) {
    return null;
  }
  // `tool-output` is a tool talking WHILE it runs, not a tool finishing. Any
  // that reach here are another tool's writer output, and reading them as a
  // result would settle a card that is still working — the exact bug this
  // guard exists to prevent.
  if (type.includes("output") && !type.includes("result")) return null;
  const toolCallId =
    stringField(nested, "toolCallId") ??
    stringField(nested, "tool_call_id") ??
    stringField(obj, "toolCallId") ??
    stringField(obj, "tool_call_id");
  if (!toolCallId) return null;
  const name =
    stringField(nested, "toolName") ??
    stringField(nested, "tool_name") ??
    stringField(nested, "name") ??
    stringField(obj, "toolName") ??
    stringField(obj, "tool_name") ??
    "tool";
  if (type.includes("error")) {
    return {
      kind: "result",
      toolCallId,
      output: nested.error ?? obj.error ?? nested,
      error: extractMastraErrorMessage(nested) ?? extractMastraErrorMessage(obj) ?? "Tool failed.",
    };
  }
  if (type.includes("result") || type.includes("output")) {
    return {
      kind: "result",
      toolCallId,
      output: nested.result ?? nested.output ?? nested.content ?? nested,
      error: stringField(nested, "error") ?? stringField(obj, "error") ?? undefined,
    };
  }
  if (type.includes("delta") || type.includes("args")) {
    return {
      kind: "args",
      toolCallId,
      input: nested.args ?? nested.arguments ?? nested.input,
      inputDelta:
        stringField(nested, "argsTextDelta") ??
        stringField(nested, "delta") ??
        stringField(nested, "textDelta") ??
        undefined,
    };
  }
  if (type.includes("end") || type.includes("finish")) {
    return { kind: "end", toolCallId };
  }
  return {
    kind: "start",
    toolCallId,
    name,
    input: nested.args ?? nested.arguments ?? nested.input,
  };
}

function isToolErrorFrame(value: Record<string, unknown>): boolean {
  const nested = isPlainObject(value.payload) ? value.payload : value;
  const type = String(value.type ?? nested.type ?? "").toLowerCase();
  if (!type.includes("tool") || !type.includes("error")) return false;
  return Boolean(
    stringField(nested, "toolCallId") ??
      stringField(nested, "tool_call_id") ??
      stringField(value, "toolCallId") ??
      stringField(value, "tool_call_id"),
  );
}

function stringField(obj: Record<string, unknown>, key: string): string | null {
  const value = obj[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function normalizeToolValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

function extractErrorMessageFromText(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    return extractMastraErrorMessage(JSON.parse(trimmed) as unknown) ?? trimmed;
  } catch {
    return trimmed;
  }
}

function extractMastraErrorMessage(value: unknown): string | null {
  if (typeof value === "string") {
    return extractErrorMessageFromText(value);
  }
  if (!isPlainObject(value)) return null;

  const type = typeof value.type === "string" ? value.type.toLowerCase() : "";

  // Mastra wraps AI SDK provider errors as
  //   { type: "error", from: "AGENT", payload: { type: "error", error: { message, name, … } } }
  // so we have to descend into common nesting fields rather than only
  // following `value.error`. Without this, the top-level event has
  // neither `error` nor `message`, and we'd fall through to dumping the
  // entire stringified JSON into the chat — which is what the
  // "thread looks stuck" bug was.
  for (const key of ["error", "payload", "data", "cause"] as const) {
    const nested = (value as Record<string, unknown>)[key];
    if (nested === undefined) continue;
    const nestedMessage = extractMastraErrorMessage(nested);
    if (nestedMessage) return nestedMessage;
  }

  const message = stringField(value, "message");
  const isErrorLike =
    type === "error" ||
    type.includes("error") ||
    "error" in value ||
    Boolean(stringField(value, "code")) ||
    stringField(value, "name") === "Error";
  if (message && isErrorLike) {
    return extractErrorMessageFromText(message);
  }

  return type === "error" ? prettyJson(value) : null;
}

function extractMastraTextLine(line: string): string {
  // Mastra can proxy either SSE JSON frames or AI SDK data-stream frames
  // like `0:"hello"`. Cover both so the UI does not silently drop output.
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
  if (isReasoningFrameType(type)) return "";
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
      if (delta && typeof delta === "object") {
        const content = (delta as Record<string, unknown>).content;
        if (typeof content === "string") text += content;
      }
    }
  }
  return text;
}

function isReasoningFrameType(type: string): boolean {
  const normalized = type.toLowerCase();
  return (
    normalized.includes("reason") ||
    normalized.includes("thinking") ||
    normalized.includes("thought")
  );
}

export function prettyJson(value: unknown): string {
  if (value === undefined) return "(none)";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

