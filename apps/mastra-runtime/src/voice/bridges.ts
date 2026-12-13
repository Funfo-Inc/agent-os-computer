// The two transports. Each one is thin on purpose: open a realtime session,
// pump audio in one direction, pump it back in the other, and translate
// barge-in into whatever "stop playing" means for that transport.
//
// Everything else (session config, tool policy, the tool bridge) lives in
// realtime-session.ts and is identical for both.

import type { WebSocket } from "ws";

import type { PhoneCallControl, PhoneCallInfo } from "./call-tools.js";
import type { VoiceTracingContext } from "./call-trace.js";
import {
  openRealtimeSession,
  type RealtimeSession,
  type VoiceTransportCodec,
} from "./realtime-session.js";
import type { VoiceToolLike } from "./tool-policy.js";
import type { TransferTarget } from "./transfer-targets.js";
import {
  parseTwilioFrame,
  twilioClearFrame,
  twilioMarkFrame,
  twilioMediaFrame,
} from "./twilio-protocol.js";

/** What a transport needs to know about the agent it is voicing. */
export type VoiceAgentBinding = {
  slug: string;
  instructions: string;
  tools?: Record<string, VoiceToolLike | undefined>;
  voice?: string;
  model?: string;
};

/** What `onCallStart` may hand back for the bridge to wire into the session. */
export type VoiceCallStartHandle = {
  /** The call's root trace context; threaded into every tool execution. */
  tracingContext?: VoiceTracingContext;
  /** The call's conversation thread, so messages and hand-offs can point at it. */
  threadId?: string;
};

/** What a phone call runs with instead of the agent's roster (call-tools.ts). */
export type PreparedPhoneCall = {
  tools: Record<string, VoiceToolLike>;
  /** Appended to the session instructions: the phone rules and reception guide. */
  lanePolicy: string;
};

export type BridgeDeps = {
  apiKey: string;
  /** Resolve the agent named by the transport, or null if it can't be voiced. */
  resolveAgent: (slug: string) => Promise<VoiceAgentBinding | null> | VoiceAgentBinding | null;
  /**
   * A resolved agent is about to take this call. Fired once per call, BEFORE
   * the realtime session opens — the returned handle's tracing context must be
   * in the session's options so the very first tool call already nests under
   * the call's trace. Carries the call metadata (SID, direction, numbers) that
   * only the transport's own frames know, so the caller can scope a transcript
   * mirror and a call trace to the call.
   */
  onCallStart?: (info: {
    agentSlug: string;
    transport: "phone" | "web";
    callSid?: string | null;
    direction?: "inbound" | "outbound";
    from?: string;
    to?: string;
  }) => VoiceCallStartHandle | void;
  /**
   * The call this bridge reported via `onCallStart` is over. Fired exactly
   * once, however the call ends; `error` is set when the realtime session
   * failed to open (the call never went live).
   */
  onCallEnd?: (outcome: { agentSlug: string; error: string | null }) => void;
  /** Completed utterances, for the conversation mirror. */
  onTranscript?: (agentSlug: string, role: "user" | "assistant", text: string) => void;
  /**
   * PHONE calls only: the fixed tool set and phone rules for this call. The
   * Twilio bridge never offers the agent's own roster — absent this, a phone
   * call simply has no tools.
   */
  preparePhoneCall?: (input: {
    call: PhoneCallInfo;
    control: PhoneCallControl;
  }) => Promise<PreparedPhoneCall> | PreparedPhoneCall;
  /** Hand a live phone call to a person (live-call.ts). Rejects if Twilio refused. */
  transferCall?: (input: {
    call: PhoneCallInfo;
    target: TransferTarget;
    summary: string;
  }) => Promise<void>;
};

/** Echoed by Twilio once the agent's last words have played (twilioMarkFrame). */
const CALL_ENDING_MARK = "agent-os-call-ending";

/** If Twilio never echoes the mark, act anyway — a call must not hang open. */
const CALL_ENDING_FALLBACK_MS = 15_000;

/**
 * Twilio Media Streams ↔ realtime session.
 *
 * The session is opened lazily on the `start` frame, not on socket open: the
 * agent slug arrives as a custom parameter inside `start`, so before it we do
 * not yet know whose instructions and tools to load.
 */
/**
 * What the agent should say first, from the TwiML `<Parameter>`s.
 *
 * The purpose text comes from the `phone_call` tool's approved arguments, so it
 * is a human-reviewed sentence rather than anything the callee supplied.
 */
export function openingPromptFor(parameters: Record<string, string>): string {
  if (parameters.resume === "transfer_unanswered") {
    // The same caller, back from a transfer nobody picked up. A fresh greeting
    // would make them explain everything again.
    const target = parameters.transferTarget?.trim() || "the person you tried";
    const context = parameters.context?.trim();
    return [
      `You just tried to transfer this caller to ${target}, but nobody answered.`,
      context ? `What the call is about: ${context}` : "",
      `Tell the caller briefly that ${target} isn't available right now, and offer to take a message.`,
    ]
      .filter(Boolean)
      .join(" ");
  }
  if (parameters.direction !== "outbound") {
    return "Greet the caller briefly and ask how you can help.";
  }
  const purpose = parameters.purpose?.trim();
  return [
    "You placed this call. Open by saying who you are, that you are an AI assistant,",
    "and why you are calling — then stop and let them respond.",
    purpose ? `The reason for the call: ${purpose}` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * How the phone bridge tells Twilio's stream for a call we answered from a
 * socket anyone opened. Required: the stream socket is public and unsigned, so
 * a bridge without this would voice any agent for any caller of the URL.
 */
export type PhoneStreamAuth = {
  /**
   * Check the `start` frame's custom parameters (the stream token minted into
   * our TwiML). On success it names the agent: the frame's own `agentSlug` is
   * never trusted.
   */
  verifyStart: (
    parameters: Record<string, string>,
  ) => { ok: true; agentSlug: string } | { ok: false; reason: string };
  /** How long a socket may stay open without a `start` frame. */
  startTimeoutMs?: number;
};

/** Twilio sends `start` right after the socket opens; a socket that has not by now is not Twilio. */
const START_TIMEOUT_MS = 10_000;

export function attachTwilioBridge(socket: WebSocket, deps: BridgeDeps, auth: PhoneStreamAuth): void {
  let session: RealtimeSession | null = null;
  let streamSid: string | null = null;
  let closing = false;
  // One `start` per socket. A second one would otherwise open a second
  // realtime session on the same call.
  let startSeen = false;
  // Set once the `start` frame's token verified. Until then nothing is
  // buffered and nothing is opened.
  let verified = false;
  // Set once onCallStart fired, so onCallEnd fires exactly once and only for
  // calls that were actually reported.
  let startedSlug: string | null = null;
  let call: PhoneCallInfo | null = null;

  // A tool ended the call from our side (hang-up or transfer). The action waits
  // for Twilio to echo CALL_ENDING_MARK — i.e. for the goodbye to finish
  // playing — and `ending` blocks a second request and barge-in clears.
  let ending = false;
  let afterPlayback: (() => void) | null = null;
  let afterPlaybackTimer: ReturnType<typeof setTimeout> | null = null;

  // Frames that arrive between `start` and the session being ready would
  // otherwise be dropped — that is the caller's opening words, the ones most
  // likely to matter ("hi, I'm calling about…").
  const pending: string[] = [];
  const MAX_PENDING_FRAMES = 200; // ~4s at 20ms/frame; beyond that, drop.

  const endCall = (error: string | null) => {
    if (!startedSlug) return;
    const agentSlug = startedSlug;
    startedSlug = null;
    deps.onCallEnd?.({ agentSlug, error });
  };

  const closeAll = () => {
    if (closing) return;
    closing = true;
    clearTimeout(startTimer);
    if (afterPlaybackTimer) clearTimeout(afterPlaybackTimer);
    endCall(null);
    session?.close();
    session = null;
    try {
      socket.close();
    } catch {
      /* already gone */
    }
  };

  // A socket that never sends `start` holds a connection open for nothing.
  const startTimer = setTimeout(() => {
    if (startSeen) return;
    console.warn("[voice/twilio] closing stream: no start frame");
    closeAll();
  }, auth.startTimeoutMs ?? START_TIMEOUT_MS);
  startTimer.unref?.();

  const runAfterPlayback = () => {
    if (afterPlaybackTimer) clearTimeout(afterPlaybackTimer);
    afterPlaybackTimer = null;
    const action = afterPlayback;
    afterPlayback = null;
    action?.();
  };

  const scheduleAfterPlayback = (action: () => void) => {
    if (ending || closing) return;
    ending = true;
    afterPlayback = action;
    session?.stopReplies();
    try {
      if (streamSid) socket.send(twilioMarkFrame(streamSid, CALL_ENDING_MARK));
    } catch {
      /* socket gone; the fallback timer still acts */
    }
    afterPlaybackTimer = setTimeout(runAfterPlayback, CALL_ENDING_FALLBACK_MS);
    afterPlaybackTimer.unref?.();
  };

  const control: PhoneCallControl = {
    // Closing our socket ends a <Connect><Stream>; with no TwiML after it,
    // Twilio hangs up.
    hangUpAfterPlayback: () => scheduleAfterPlayback(closeAll),
    transferAfterPlayback: (target, summary) =>
      scheduleAfterPlayback(() => {
        const live = call;
        if (!live || !deps.transferCall) {
          closeAll();
          return;
        }
        // On success Twilio stops this stream itself (a `stop` frame), so
        // there is nothing to close here.
        deps.transferCall({ call: live, target, summary }).catch((err) => {
          console.warn(`[voice/twilio] transfer to ${target.name} failed:`, err);
          ending = false;
          session?.resumeReplies();
          session?.greet(
            `The transfer to ${target.name} did not go through. Apologize briefly and offer to take a message instead.`,
          );
        });
      }),
  };

  socket.on("message", (data: unknown) => {
    void (async () => {
      const frame = parseTwilioFrame(String(data));
      if (!frame) return;

      switch (frame.kind) {
        case "start": {
          if (startSeen) return;
          startSeen = true;
          clearTimeout(startTimer);
          // Before anything is resolved or opened: is this Twilio's stream for
          // a call we answered? The token came from our own TwiML, which is
          // only ever returned to a webhook that carried Twilio's signature.
          const verdict = auth.verifyStart(frame.parameters);
          if (!verdict.ok) {
            console.warn(`[voice/twilio] refusing stream: ${verdict.reason}`);
            closeAll();
            return;
          }
          verified = true;
          streamSid = frame.streamSid;
          // The token names the agent, not the frame.
          const slug = verdict.agentSlug;
          const agent = await deps.resolveAgent(slug);
          if (!agent) {
            console.warn(`[voice/twilio] no voiceable agent for slug "${slug}"; closing call`);
            closeAll();
            return;
          }
          const direction = frame.parameters.direction === "outbound" ? "outbound" : "inbound";
          // Report the call BEFORE opening the session: the handle's tracing
          // context has to be in the session options, and a session that fails
          // to open should still leave an (errored) trace behind.
          const handle = deps.onCallStart?.({
            agentSlug: agent.slug,
            transport: "phone",
            callSid: frame.callSid,
            direction,
            ...(frame.parameters.from ? { from: frame.parameters.from } : {}),
            ...(frame.parameters.to ? { to: frame.parameters.to } : {}),
          });
          startedSlug = agent.slug;
          // The other party: the caller on an inbound call, the callee on ours.
          const otherParty = direction === "inbound" ? frame.parameters.from : frame.parameters.to;
          call = {
            agentSlug: agent.slug,
            callSid: frame.callSid,
            direction,
            ...(otherParty ? { callerNumber: otherParty } : {}),
            ...(handle?.threadId ? { threadId: handle.threadId } : {}),
          };
          // The fixed phone tool set — never `agent.tools`. If preparing fails
          // the call still goes ahead, with no tools, rather than not at all.
          let prepared: PreparedPhoneCall = { tools: {}, lanePolicy: "" };
          try {
            if (deps.preparePhoneCall) prepared = await deps.preparePhoneCall({ call, control });
          } catch (err) {
            console.warn(`[voice/twilio] could not prepare the phone tools; continuing without:`, err);
          }
          let opened: RealtimeSession;
          try {
            opened = await openRealtimeSession({
              apiKey: deps.apiKey,
              instructions: agent.instructions,
              tools: prepared.tools,
              lanePolicy: prepared.lanePolicy,
              voice: agent.voice,
              model: agent.model,
              codec: "phone",
              label: `voice/twilio ${frame.callSid ?? streamSid}`,
              tracingContext: handle?.tracingContext,
              onAudio: (payload) => {
                if (streamSid) socket.send(twilioMediaFrame(streamSid, payload));
              },
              onBargeIn: () => {
                // Twilio has buffered audio we streamed ahead of real time.
                // Without this the caller keeps hearing the sentence they
                // just talked over. Not while ending, though: the goodbye
                // must finish so the mark after it can fire.
                if (streamSid && !ending) socket.send(twilioClearFrame(streamSid));
              },
              onTranscript: (role, text) => deps.onTranscript?.(agent.slug, role, text),
              onError: (err) => console.warn(`[voice/twilio] session error:`, err.message),
              onClose: closeAll,
            });
          } catch (err) {
            console.warn(`[voice/twilio] could not open realtime session:`, err);
            endCall(err instanceof Error ? err.message : String(err));
            closeAll();
            return;
          }
          // The caller hung up while the session was opening: closeAll already
          // ran with no session to close, so this one would bill an empty line.
          if (closing) {
            opened.close();
            return;
          }
          session = opened;
          for (const payload of pending.splice(0)) session.sendAudio(payload);
          // Whoever answers expects the other side to speak: on an INBOUND call
          // we are the callee and open with a greeting; on an OUTBOUND call we
          // dialled, so we open by saying who we are and why. Without either the
          // line sits silent until someone talks first.
          session.greet(openingPromptFor(frame.parameters));
          return;
        }

        case "media":
          // Audio is held only for a stream that proved itself (Twilio never
          // sends media before `start`), so a stranger's socket buffers nothing.
          if (!verified) return;
          if (session) session.sendAudio(frame.payload);
          else if (pending.length < MAX_PENDING_FRAMES) pending.push(frame.payload);
          return;

        case "mark":
          if (frame.name === CALL_ENDING_MARK) runAfterPlayback();
          return;

        case "stop":
          closeAll();
          return;

        default:
          return;
      }
    })().catch((err) => {
      console.warn("[voice/twilio] frame handling failed:", err);
    });
  });

  socket.on("close", closeAll);
  socket.on("error", closeAll);
}

/**
 * Browser ↔ realtime session.
 *
 * The browser speaks a tiny JSON protocol rather than Twilio's: `{type:"start",
 * agentSlug}` once, then `{type:"audio", audio:<base64 pcm16>}` frames. We send
 * back `{type:"audio"}`, `{type:"clear"}` on barge-in, and `{type:"transcript"}`
 * so the page can show what was said.
 *
 * Audio stays server-side rather than going browser→OpenAI over WebRTC, so tool
 * execution, the tool policy, and the transcript mirror are identical to the
 * phone path — one implementation, two front doors.
 */
export function attachWebBridge(socket: WebSocket, deps: BridgeDeps): void {
  let session: RealtimeSession | null = null;
  let closing = false;
  let startedSlug: string | null = null;

  const send = (payload: Record<string, unknown>) => {
    try {
      socket.send(JSON.stringify(payload));
    } catch {
      /* socket gone */
    }
  };

  const endCall = (error: string | null) => {
    if (!startedSlug) return;
    const agentSlug = startedSlug;
    startedSlug = null;
    deps.onCallEnd?.({ agentSlug, error });
  };

  const closeAll = () => {
    if (closing) return;
    closing = true;
    endCall(null);
    session?.close();
    session = null;
    try {
      socket.close();
    } catch {
      /* already gone */
    }
  };

  socket.on("message", (data: unknown) => {
    void (async () => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(data)) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === "start" && !session) {
        const slug = typeof msg.agentSlug === "string" ? msg.agentSlug : "";
        const agent = await deps.resolveAgent(slug);
        if (!agent) {
          send({ type: "error", error: `Agent "${slug}" cannot take voice calls.` });
          closeAll();
          return;
        }
        // Before the session opens, for the same reason as the Twilio bridge:
        // the tracing context must cover the first tool call, and a failed
        // open should still trace as an errored call.
        const handle = deps.onCallStart?.({ agentSlug: agent.slug, transport: "web" });
        startedSlug = agent.slug;
        try {
          session = await openRealtimeSession({
            apiKey: deps.apiKey,
            instructions: agent.instructions,
            tools: agent.tools,
            voice: agent.voice,
            model: agent.model,
            codec: "web",
            label: `voice/web ${agent.slug}`,
            tracingContext: handle?.tracingContext,
            onAudio: (audio) => send({ type: "audio", audio }),
            onBargeIn: () => send({ type: "clear" }),
            onTranscript: (role, text) => {
              send({ type: "transcript", role, text });
              deps.onTranscript?.(agent.slug, role, text);
            },
            onError: (err) => send({ type: "error", error: err.message }),
            onClose: closeAll,
          });
        } catch (err) {
          send({
            type: "error",
            error: err instanceof Error ? err.message : "could not start voice session",
          });
          endCall(err instanceof Error ? err.message : String(err));
          closeAll();
          return;
        }
        send({ type: "ready", withheldTools: session.withheldTools });
        return;
      }

      if (msg.type === "audio" && typeof msg.audio === "string") {
        session?.sendAudio(msg.audio);
        return;
      }

      if (msg.type === "stop") closeAll();
    })().catch((err) => {
      console.warn("[voice/web] frame handling failed:", err);
    });
  });

  socket.on("close", closeAll);
  socket.on("error", closeAll);
}
