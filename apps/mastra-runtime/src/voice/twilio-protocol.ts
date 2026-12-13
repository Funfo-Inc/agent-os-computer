// Twilio Media Streams wire protocol, kept separate from the socket so the
// parsing and framing are testable without a WebSocket or a phone call.
//
// Twilio sends newline-free JSON text frames over the stream WebSocket. The
// only ones that matter to us:
//
//   connected  — protocol handshake, no payload we need
//   start      — carries streamSid + custom parameters (we pass the agent slug
//                and call metadata through TwiML <Parameter> elements)
//   media      — one 20 ms frame of base64 G.711 μ-law, 8 kHz, mono
//   mark       — playback reached a mark we sent (or a `clear` discarded it)
//   stop       — the call ended
//
// Outbound we send `media` frames back on the same socket, plus `clear` to
// flush audio Twilio has buffered but not yet played — that is what makes
// barge-in sound instant rather than trailing a sentence the caller talked over
// — and `mark` to learn when everything sent so far has actually been heard.

export type TwilioInboundEvent =
  | { kind: "connected" }
  | { kind: "start"; streamSid: string; callSid: string | null; parameters: Record<string, string> }
  | { kind: "media"; payload: string }
  | { kind: "mark"; name: string }
  | { kind: "stop" }
  | { kind: "unknown"; event: string };

/**
 * Parse one Twilio frame. Never throws: a malformed frame on a live call should
 * be dropped, not kill the bridge.
 */
export function parseTwilioFrame(raw: string): TwilioInboundEvent | null {
  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  const event = typeof msg.event === "string" ? msg.event : "";
  switch (event) {
    case "connected":
      return { kind: "connected" };
    case "start": {
      const start = (msg.start ?? {}) as Record<string, unknown>;
      const streamSid =
        (typeof msg.streamSid === "string" && msg.streamSid) ||
        (typeof start.streamSid === "string" && start.streamSid) ||
        "";
      if (!streamSid) return null;
      const rawParams = (start.customParameters ?? {}) as Record<string, unknown>;
      const parameters: Record<string, string> = {};
      for (const [key, value] of Object.entries(rawParams)) {
        if (typeof value === "string") parameters[key] = value;
      }
      return {
        kind: "start",
        streamSid,
        callSid: typeof start.callSid === "string" ? start.callSid : null,
        parameters,
      };
    }
    case "media": {
      const media = (msg.media ?? {}) as Record<string, unknown>;
      return typeof media.payload === "string" ? { kind: "media", payload: media.payload } : null;
    }
    case "mark": {
      const mark = (msg.mark ?? {}) as Record<string, unknown>;
      return typeof mark.name === "string" ? { kind: "mark", name: mark.name } : null;
    }
    case "stop":
      return { kind: "stop" };
    default:
      return { kind: "unknown", event };
  }
}

/** One outbound audio frame. `payload` is base64 μ-law, straight from the model. */
export function twilioMediaFrame(streamSid: string, payload: string): string {
  return JSON.stringify({ event: "media", streamSid, media: { payload } });
}

/**
 * Drop everything Twilio has buffered for playback. Sent on barge-in — without
 * it the caller keeps hearing the sentence they interrupted, because Twilio has
 * already received seconds of audio we streamed ahead of real time.
 */
export function twilioClearFrame(streamSid: string): string {
  return JSON.stringify({ event: "clear", streamSid });
}

/**
 * Ask Twilio to report back when playback reaches this point. Audio we send is
 * buffered ahead of real time, so "we sent the goodbye" is seconds earlier than
 * "the caller heard it" — hanging up or transferring on the former cuts the
 * sentence off. Twilio echoes the mark once everything before it has played.
 */
export function twilioMarkFrame(streamSid: string, name: string): string {
  return JSON.stringify({ event: "mark", streamSid, mark: { name } });
}

/**
 * TwiML answering an inbound call by handing the audio to our stream socket.
 *
 * `<Connect><Stream>` is BIDIRECTIONAL (unlike `<Start><Stream>`, which only
 * forks audio to you and would give a caller silence). `<Parameter>` is how the
 * agent slug reaches the socket — the WebSocket URL's query string is not
 * reliably preserved, but custom parameters arrive in the `start` frame.
 *
 * `streamToken` is required: it is what lets the socket tell Twilio's stream
 * for this call from a stranger's (phone-stream-token.ts). TwiML is built only
 * after the webhook's Twilio signature verified, so the token is minted there.
 */
export function inboundCallTwiml(input: {
  streamUrl: string;
  agentSlug: string;
  streamToken: string;
  greeting?: string;
  /** Caller / called number from the webhook form, for the transcript mirror. */
  from?: string;
  to?: string;
  /** Only for a resumed call the AGENT placed: the other party is then `to`. */
  direction?: "outbound";
  /**
   * Set when the caller comes BACK to the agent after a transfer nobody
   * answered: who we tried, and what the call was about, so the agent picks the
   * conversation up instead of greeting the caller as if they had just dialled.
   */
  resume?: { transferTarget: string; context?: string };
}): string {
  const say = input.greeting
    ? `<Say>${escapeXml(input.greeting)}</Say>`
    : "";
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<Response>",
    say,
    "<Connect>",
    `<Stream url="${escapeXml(input.streamUrl)}">`,
    `<Parameter name="agentSlug" value="${escapeXml(input.agentSlug)}"/>`,
    streamTokenParameter(input.streamToken),
    input.direction === "outbound" ? `<Parameter name="direction" value="outbound"/>` : "",
    numberParameters(input),
    input.resume
      ? [
          `<Parameter name="resume" value="transfer_unanswered"/>`,
          `<Parameter name="transferTarget" value="${escapeXml(input.resume.transferTarget)}"/>`,
          input.resume.context
            ? `<Parameter name="context" value="${escapeXml(input.resume.context)}"/>`
            : "",
        ].join("")
      : "",
    "</Stream>",
    "</Connect>",
    "</Response>",
  ].join("");
}

/** How long a transferred call rings before it comes back to the agent. */
export const TRANSFER_RING_SECONDS = 20;

/**
 * TwiML that hands the live call to a person.
 *
 * `<Dial>` with an `action` URL: when the dialled leg ends — answered and hung
 * up, or never answered — Twilio asks that URL what to do next, with
 * `DialCallStatus`. That is what lets an unanswered transfer come back to the
 * agent rather than leaving the caller in silence. No `callerId`: on an inbound
 * call Twilio then presents the original caller's number, so the person picking
 * up sees who is calling.
 */
export function transferCallTwiml(input: { number: string; actionUrl: string }): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<Response>",
    `<Dial timeout="${TRANSFER_RING_SECONDS}" action="${escapeXml(input.actionUrl)}" method="POST">`,
    `<Number>${escapeXml(input.number)}</Number>`,
    "</Dial>",
    "</Response>",
  ].join("");
}

/** Twilio's `DialCallStatus` values that mean a person took the call. */
export function transferWasAnswered(dialCallStatus: string | null | undefined): boolean {
  return dialCallStatus === "completed" || dialCallStatus === "answered";
}

export function hangupTwiml(): string {
  return '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';
}

/**
 * Twilio's answering-machine verdict, passed to our TwiML endpoint on an
 * outbound call. We ask for SYNCHRONOUS detection (`MachineDetection`, not
 * `AsyncAmdStatusCallback`) precisely so this value is already decided by the
 * time TwiML is requested: the media stream then only ever starts on a human,
 * and we never have to sequence it against an async callback — Twilio's fork
 * limit is shared between Media Streams, SIPREC and Real-Time Transcription,
 * so starting a stream before AMD resolves is a real conflict, not a nicety.
 */
export function answeredByHuman(answeredBy: string | null | undefined): boolean {
  // `unknown` means detection timed out. Treat it as human: a person hearing
  // silence and hanging up is a far better failure than talking over someone's
  // voicemail — or worse, leaving a realtime session open on dead air.
  return !answeredBy || answeredBy === "human" || answeredBy === "unknown";
}

/**
 * TwiML for an outbound call once answered.
 *
 * A machine gets a short spoken message and a hangup — never a stream. An open
 * realtime session against a voicemail greeting burns minutes on dead air and
 * produces a recording of an AI talking to an answering machine.
 */
export function outboundCallTwiml(input: {
  streamUrl: string;
  agentSlug: string;
  /** See `inboundCallTwiml`. Unused when an answering machine picked up. */
  streamToken: string;
  answeredBy: string | null | undefined;
  /** Why the agent is calling; reaches the session so it can open properly. */
  purpose?: string;
  /** Spoken to voicemail. Omit to hang up silently. */
  voicemailMessage?: string;
  /** Caller / called number from the webhook form, for the transcript mirror. */
  from?: string;
  to?: string;
}): string {
  if (!answeredByHuman(input.answeredBy)) {
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      "<Response>",
      input.voicemailMessage ? `<Say>${escapeXml(input.voicemailMessage)}</Say>` : "",
      "<Hangup/>",
      "</Response>",
    ].join("");
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<Response>",
    "<Connect>",
    `<Stream url="${escapeXml(input.streamUrl)}">`,
    `<Parameter name="agentSlug" value="${escapeXml(input.agentSlug)}"/>`,
    streamTokenParameter(input.streamToken),
    `<Parameter name="direction" value="outbound"/>`,
    input.purpose ? `<Parameter name="purpose" value="${escapeXml(input.purpose)}"/>` : "",
    numberParameters(input),
    "</Stream>",
    "</Connect>",
    "</Response>",
  ].join("");
}

/** The name of the `<Parameter>` (and `start`-frame custom parameter) carrying the stream token. */
export const STREAM_TOKEN_PARAMETER = "token";

function streamTokenParameter(token: string): string {
  return `<Parameter name="${STREAM_TOKEN_PARAMETER}" value="${escapeXml(token)}"/>`;
}

/** `<Parameter>`s for the call's phone numbers, when the webhook supplied them. */
function numberParameters(input: { from?: string; to?: string }): string {
  return [
    input.from ? `<Parameter name="from" value="${escapeXml(input.from)}"/>` : "",
    input.to ? `<Parameter name="to" value="${escapeXml(input.to)}"/>` : "",
  ].join("");
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
