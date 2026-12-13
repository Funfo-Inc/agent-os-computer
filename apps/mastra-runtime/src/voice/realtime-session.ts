// One realtime voice session, shared by both transports (phone and web).
//
// The transports differ only in how audio gets in and out and in which codec
// they speak; everything else — session setup, turn detection, the tool bridge,
// barge-in — is identical, so it lives here and each transport is thin.
//
// WHY NOT `@mastra/voice-openai-realtime`: it is beta-era. It never sets an
// audio format (so it takes the pcm16 default), its `listen()` reinterprets the
// incoming buffer as an Int16Array outright — μ-law through that path decodes to
// noise — and it calls `tool.execute()` without consulting `requireApproval`.
// The official `openai` SDK (already a runtime dependency) ships GA realtime
// types and a Node WebSocket helper, so we build on that instead.

import { asSchema } from "ai";
import OpenAI from "openai";
import { OpenAIRealtimeWS } from "openai/realtime/ws";
import type { RealtimeServerEvent } from "openai/resources/realtime/realtime";

import type { VoiceTracingContext } from "./call-trace.js";
import { voiceCallInstructions } from "./call-instructions.js";
import { DEFAULT_REALTIME_MODEL } from "./models.js";
import { selectVoiceTools, withheldToolsInstruction, type VoiceToolLike } from "./tool-policy.js";
import { DEFAULT_REALTIME_VOICE } from "./voices.js";

/**
 * Which codec the TRANSPORT speaks. GA takes an object with a MIME-style type,
 * not the beta-era flat string (`'pcm16' | 'g711_ulaw'`) that every older
 * example and both `openai-realtime-api` and `@mastra/voice-openai-realtime`
 * still use — passing a bare string gets "expected an object, but got a string".
 *
 *   phone → `audio/pcmu`  G.711 μ-law 8 kHz, exactly what Twilio Media Streams
 *                         sends and accepts, so frames pass through untranscoded
 *                         in both directions.
 *   web   → `audio/pcm`   16-bit PCM at 24 kHz, what the browser captures.
 */
export type VoiceTransportCodec = "phone" | "web";

const CODEC_FORMAT = {
  phone: { type: "audio/pcmu" as const },
  web: { type: "audio/pcm" as const, rate: 24000 as const },
};

// The voice and model lists live in voices.ts / models.ts (dependency-free,
// for the control plane's parity tests); re-exported here so runtime
// consumers keep one import site.
export {
  DEFAULT_REALTIME_MODEL,
  isRealtimeModel,
  REALTIME_MODELS,
  type RealtimeModel,
} from "./models.js";
export {
  DEFAULT_REALTIME_VOICE,
  isRealtimeVoice,
  REALTIME_VOICES,
  type RealtimeVoice,
} from "./voices.js";

/**
 * Pinned, like OCR_MODEL and the voice-note transcriber: what a caller said
 * must not change quality depending on which agent took the call. Runs
 * asynchronously server-side; multilingual, so ja/zh calls transcribe without
 * a language hint.
 *
 * `gpt-transcribe`, not `gpt-live-transcribe`: we only consume the
 * `...input_audio_transcription.completed` event for each committed turn,
 * which is the batch model's job ($0.0045/min). The live model streams deltas
 * we never read and bills per minute of open session ($0.017/min).
 * `gpt-4o-mini-transcribe` (the previous pin) shuts down 2027-02-26.
 */
export const INPUT_TRANSCRIPTION_MODEL = "gpt-transcribe";

export type RealtimeSessionOptions = {
  apiKey: string;
  model?: string;
  voice?: string;
  /** The agent's system prompt. Speaking style and tool policy are appended. */
  instructions: string;
  /** The agent's full roster; filtered through the voice tool policy. */
  tools?: Record<string, VoiceToolLike | undefined>;
  /**
   * Rules specific to this transport, appended after the speaking style next
   * to the tool policy — the phone lane's fixed-tool rules and the reception
   * guide. Kept in the session instructions (not just the first prompt) so a
   * custom greeting or a later reply cannot lose them.
   */
  lanePolicy?: string;
  codec: VoiceTransportCodec;
  /** Base64 audio from the model, already in the transport's codec. */
  onAudio: (base64Audio: string) => void;
  /**
   * The caller started speaking over the model. Transports must flush whatever
   * they have already buffered downstream, or the user hears the tail of a
   * sentence they interrupted seconds ago.
   */
  onBargeIn?: () => void;
  /** Completed utterances, for the mirror/log. `role` is who spoke. */
  onTranscript?: (role: "user" | "assistant", text: string) => void;
  onToolCall?: (toolId: string, args: unknown) => void;
  onError?: (error: Error) => void;
  onClose?: () => void;
  /** Correlates log lines with a call/session. */
  label?: string;
  /**
   * The call's root span, from `startVoiceCallTrace`. Passed into every
   * `tool.execute` so tool spans nest under the call's trace instead of each
   * becoming its own root trace (see call-trace.ts).
   */
  tracingContext?: VoiceTracingContext;
};

export type RealtimeSession = {
  /** Feed one base64 audio frame from the transport to the model. */
  sendAudio(base64Audio: string): void;
  /** Ask the model to greet first (outbound calls, or a web "start" button). */
  greet(prompt?: string): void;
  /**
   * The call is ending from our side (hang-up or transfer requested by a
   * tool): never ask the model for another reply. Without this the tool's own
   * result triggers a continuation, and the agent starts a fresh sentence that
   * the hang-up then cuts in half. The socket stays open so the goodbye
   * already sent can finish playing.
   */
  stopReplies(): void;
  /** Undo `stopReplies` — the transfer it was for did not go through. */
  resumeReplies(): void;
  close(): void;
  /** Tool ids withheld by policy — surfaced so callers can log/display them. */
  readonly withheldTools: string[];
};

/**
 * Open a realtime session and wire it to the callbacks. Resolves once the
 * socket is open and configured, so a transport can start pumping audio
 * immediately after awaiting it.
 */
export async function openRealtimeSession(
  options: RealtimeSessionOptions,
): Promise<RealtimeSession> {
  const label = options.label ?? "voice";
  const { allowed, withheld } = selectVoiceTools(options.tools);
  const toolPolicy = [withheldToolsInstruction(withheld), options.lanePolicy ?? ""]
    .map((part) => part.trim())
    .filter(Boolean)
    .join("\n\n");
  if (withheld.length > 0) {
    console.warn(`[${label}] withholding ${withheld.length} tool(s) from voice: ${withheld.join(", ")}`);
  }

  const client = new OpenAI({ apiKey: options.apiKey });
  const rt = await OpenAIRealtimeWS.create(client, {
    model: options.model ?? DEFAULT_REALTIME_MODEL,
  });

  let closed = false;
  const seenCalls = new Set<string>();
  const runningCalls = new Set<string>();
  let activeResponseId: string | null = null;
  // Reserve the response slot synchronously when sending, before the server
  // acknowledges it with response.created. Two fast tools must not both send.
  let responseRequested = false;
  let replyNeeded = false;
  let replyInstructions: string | undefined;
  let userSpeaking = false;
  let awaitingUserCommit = false;
  let ending = false;

  function flushReply(): void {
    if (closed || ending || !replyNeeded || responseRequested || activeResponseId ||
        runningCalls.size > 0 || userSpeaking || awaitingUserCommit) return;
    replyNeeded = false;
    responseRequested = true;
    const instructions = replyInstructions;
    replyInstructions = undefined;
    rt.send({
      type: "response.create",
      // response.instructions replaces the session instructions. A custom
      // greeting must retain the agent's role, speaking style, and tool policy.
      ...(instructions ? {
        response: { instructions: voiceCallInstructions(options.instructions, toolPolicy, instructions) },
      } : {}),
    });
  }

  // Bound before the open-wait: a handshake failure (bad key → 401, network)
  // must land in these callbacks, not the SDK's "unhandled error" fallback.
  rt.on("error", (err) => {
    options.onError?.(err instanceof Error ? err : new Error(String(err)));
  });
  rt.socket.on("close", () => {
    if (closed) return;
    closed = true;
    options.onClose?.();
  });

  try {
    await waitForSocketOpen(rt.socket);
  } catch (error) {
    closed = true;
    try {
      rt.close();
    } catch {
      /* never opened */
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`[${label}] realtime socket failed to open: ${reason}`);
  }

  const format = CODEC_FORMAT[options.codec];
  rt.send({
    type: "session.update",
    session: {
      type: "realtime",
      instructions: voiceCallInstructions(options.instructions, toolPolicy),
      tools: toRealtimeTools(allowed),
      tool_choice: "auto",
      audio: {
        input: {
          format,
          // VAD still commits speech and cancels interrupted replies, but this
          // session owns response creation. Automatic VAD replies can race a
          // tool continuation even when our last observed response is idle.
          turn_detection: { type: "server_vad", create_response: false, interrupt_response: true },
          // Off by default in the realtime API. Without it the server never
          // emits `conversation.item.input_audio_transcription.completed`, so
          // `onTranscript("user", …)` below never fires — the caller's side of
          // the conversation is invisible to the mirror and the browser panel.
          transcription: { model: INPUT_TRANSCRIPTION_MODEL },
        },
        output: { format, voice: options.voice ?? DEFAULT_REALTIME_VOICE },
      },
    },
  });

  rt.on("event", (event: RealtimeServerEvent) => {
    if (closed) return;
    switch (event.type) {
      case "response.created":
        responseRequested = false;
        activeResponseId = event.response.id ?? null;
        // A request already in flight can reach the server after speech starts.
        if (userSpeaking && activeResponseId) {
          rt.send({ type: "response.cancel", response_id: activeResponseId });
        }
        break;

      case "response.done": {
        // Ignore stale/duplicate completion events; they cannot free the slot
        // occupied by a newer response (or replay a tool's side effects).
        if (!activeResponseId || event.response.id !== activeResponseId) break;
        activeResponseId = null;
        // arguments.done also fires for interrupted/incomplete responses. Only
        // a completed response's final output is eligible for tool execution.
        if (event.response.status === "completed") {
          const calls: { id: string; name: string; args: string }[] = [];
          // Register the whole batch before executing even the fastest tool.
          for (const item of event.response.output ?? []) {
            if (item.type !== "function_call" || !item.call_id || seenCalls.has(item.call_id)) continue;
            seenCalls.add(item.call_id);
            runningCalls.add(item.call_id);
            calls.push({ id: item.call_id, name: item.name ?? "", args: item.arguments ?? "{}" });
          }
          if (calls.length > 0) replyNeeded = true;
          for (const call of calls) {
            void runToolCall(call.id, call.name, call.args);
          }
        }
        flushReply();
        break;
      }

      // GA renamed this from `response.audio.delta`. Both the beta package and
      // every pre-GA example still use the old name; listening for it here
      // would produce a session that connects, "works", and is silent.
      case "response.output_audio.delta":
        options.onAudio(event.delta);
        break;

      // The caller started talking. The model stops on its own; the transport
      // still has to drop audio it already forwarded.
      case "input_audio_buffer.speech_started":
        userSpeaking = true;
        awaitingUserCommit = true;
        // Once the caller speaks, any queued greeting yields to their request.
        replyInstructions = undefined;
        options.onBargeIn?.();
        break;

      case "input_audio_buffer.speech_stopped":
        userSpeaking = false;
        // Wait for committed, so the reply includes the new conversation item.
        break;

      case "input_audio_buffer.committed":
        awaitingUserCommit = false;
        replyNeeded = true;
        replyInstructions = undefined;
        flushReply();
        break;

      case "conversation.item.input_audio_transcription.completed":
        if (event.transcript) options.onTranscript?.("user", event.transcript);
        break;

      case "response.output_audio_transcript.done":
        if (event.transcript) options.onTranscript?.("assistant", event.transcript);
        break;

      default:
        break;
    }
  });

  async function runToolCall(callId: string, name: string, rawArgs: string): Promise<void> {
    const tool = allowed[name];
    let output: unknown;
    try {
      const args = rawArgs ? JSON.parse(rawArgs) : {};
      options.onToolCall?.(name, args);
      if (!tool || typeof tool.execute !== "function") {
        // Policy withheld it, or the model hallucinated a name. Say so in the
        // tool result rather than staying silent: the model then tells the
        // caller instead of pretending the action happened.
        output = { error: `Tool "${name}" is not available on a voice call.` };
      } else {
        output = await (tool.execute as (a: unknown, o: unknown) => Promise<unknown>)(
          args,
          toolExecuteOptions(callId, options.tracingContext),
        );
      }
    } catch (error) {
      output = { error: error instanceof Error ? error.message : String(error) };
      console.warn(`[${label}] tool ${name} failed:`, output);
    }
    if (closed) return;
    rt.send({
      type: "conversation.item.create",
      item: {
        type: "function_call_output",
        call_id: callId,
        output: JSON.stringify(output ?? null),
      },
    });
    runningCalls.delete(callId);
    // One continuation includes every tool result and any speech committed
    // while the tools were running, without competing for the conversation.
    flushReply();
  }

  return {
    sendAudio(base64Audio: string) {
      if (closed) return;
      rt.send({ type: "input_audio_buffer.append", audio: base64Audio });
    },
    greet(prompt?: string) {
      if (closed || responseRequested || activeResponseId || replyNeeded || userSpeaking || awaitingUserCommit) return;
      replyNeeded = true;
      replyInstructions = prompt;
      flushReply();
    },
    stopReplies() {
      ending = true;
      replyNeeded = false;
      replyInstructions = undefined;
    },
    resumeReplies() {
      ending = false;
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        rt.close();
      } catch {
        /* already gone */
      }
    },
    withheldTools: withheld,
  };
}

/**
 * Options for a direct `tool.execute` call from the voice bridge.
 *
 * `tracingContext` is what keeps a call's tools in ONE trace: Mastra's tool
 * wrapper reads it (`execOptions?.tracingContext || options.tracingContext`)
 * to parent the `tool_call` span, and with neither present it starts a brand
 * new root span — one trace per tool call, the exact regression this guards.
 */
export function toolExecuteOptions(
  callId: string,
  tracingContext: VoiceTracingContext | undefined,
): Record<string, unknown> {
  return {
    toolCallId: callId,
    messages: [],
    ...(tracingContext ? { tracingContext } : {}),
  };
}

/** The WHATWG `WebSocket.OPEN` constant; `ws` uses the same values. */
const WS_OPEN = 1;

const OPEN_TIMEOUT_MS = 10_000;

type SocketLike = {
  readyState: number;
  once(event: "open" | "error" | "close", listener: (...args: unknown[]) => void): unknown;
  off(event: "open" | "error" | "close", listener: (...args: unknown[]) => void): unknown;
};

/**
 * `OpenAIRealtimeWS.create` resolves the API key and STARTS connecting, but
 * returns without waiting for the WebSocket handshake. Sending in that window
 * makes `ws` throw ("WebSocket is not open: readyState 0 (CONNECTING)"), which
 * the SDK swallows into an `error` event — the message is simply lost. The
 * `session.update` carrying codec, instructions, tools and VAD config went
 * down exactly that hole, leaving every call an unconfigured session. Await
 * this between `create` and the first send.
 */
export function waitForSocketOpen(
  socket: SocketLike,
  timeoutMs = OPEN_TIMEOUT_MS,
): Promise<void> {
  if (socket.readyState === WS_OPEN) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const settle = (err?: Error) => {
      clearTimeout(timer);
      socket.off("open", onOpen);
      socket.off("error", onError);
      socket.off("close", onClose);
      if (err) reject(err);
      else resolve();
    };
    const onOpen = () => settle();
    const onError = (err: unknown) =>
      settle(err instanceof Error ? err : new Error(String(err)));
    const onClose = () => settle(new Error("socket closed before the connection opened"));
    const timer = setTimeout(
      () => settle(new Error(`socket did not open within ${timeoutMs}ms`)),
      timeoutMs,
    );
    socket.once("open", onOpen);
    socket.once("error", onError);
    socket.once("close", onClose);
  });
}

/** Mastra/Vercel tool objects → the realtime API's function-tool shape. */
function toRealtimeTools(tools: Record<string, VoiceToolLike>) {
  return Object.entries(tools).map(([name, tool]) => ({
    type: "function" as const,
    name,
    description: tool.description ?? "",
    parameters: extractJsonSchema(tool),
  }));
}

/** A tool that advertises no parameters. Closed, so the model invents nothing. */
const EMPTY_PARAMETERS = {
  type: "object",
  properties: {},
  additionalProperties: false,
} as const;

/**
 * JSON Schema for a tool's input, as the realtime API's `parameters`.
 *
 * The roster arrives from `getToolsForExecution`, whose conversion stores the
 * input schema in `parameters` as an **AI-SDK Schema wrapper** — an object
 * holding the real JSON Schema one level down in `.jsonSchema` (or, for a tool
 * that declared none, a bare Zod `z.object({})`). Passing the wrapper itself
 * through — what the plain-object branch below would do — fails in the worst
 * way: the session connects, the tools appear, and every call fails because
 * the "schema" the model saw was `{jsonSchema, validate}`. So the wrapper is
 * unwrapped first, raw JSON Schema (MCP-shaped tools) passes through, and
 * anything convertible (Zod, standard schemas) goes through `asSchema`
 * (re-exported by `ai` from the provider utils the tools themselves use).
 */
export function extractJsonSchema(tool: VoiceToolLike): Record<string, unknown> {
  const candidate = tool as { parameters?: unknown; jsonSchema?: unknown; inputSchema?: unknown };
  const direct = candidate.jsonSchema ?? candidate.parameters;

  // An AI-SDK Schema wrapper: the JSON Schema itself sits under `.jsonSchema`.
  const wrapped = isPlainObject(direct) ? (direct as { jsonSchema?: unknown }).jsonSchema : undefined;
  if (isPlainObject(wrapped)) return stripSchemaDialect(wrapped);

  // An already-converted raw JSON Schema (MCP-shaped tools) passes through.
  if (isPlainObject(direct) && !isConvertibleSchema(direct)) return stripSchemaDialect(direct);

  const source = (isConvertibleSchema(direct) ? direct : undefined) ?? candidate.inputSchema;
  if (source == null) return { ...EMPTY_PARAMETERS };
  try {
    const converted = asSchema(source as Parameters<typeof asSchema>[0]).jsonSchema;
    return isPlainObject(converted) ? stripSchemaDialect(converted) : { ...EMPTY_PARAMETERS };
  } catch (error) {
    // A tool whose schema will not convert is worse than useless on a call —
    // the model would guess arguments forever. Advertise no parameters so it
    // fails fast and visibly instead.
    console.warn(
      `[voice] could not convert tool input schema; advertising no parameters: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return { ...EMPTY_PARAMETERS };
  }
}

/** Zod (`safeParse`), AI-SDK Schema (`validate`), or any standard schema. */
function isConvertibleSchema(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const v = value as { safeParse?: unknown; validate?: unknown };
  return (
    typeof v.safeParse === "function" || typeof v.validate === "function" || "~standard" in value
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** `$schema` is metadata the function-calling schema validator rejects. */
function stripSchemaDialect(schema: Record<string, unknown>): Record<string, unknown> {
  if (!("$schema" in schema)) return schema;
  const { $schema: _drop, ...rest } = schema;
  return rest;
}
