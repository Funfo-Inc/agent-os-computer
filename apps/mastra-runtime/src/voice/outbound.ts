// Place an outbound call from the agent's connected number.
//
// The technical delta from answering a call is small — the same TwiML and the
// same bridge, started from Twilio's REST API instead of an inbound webhook.
// Two things genuinely differ:
//
//   1. **Answering-machine detection is mandatory.** Without it the agent holds
//      a realtime session open talking to a voicemail greeting. We ask for
//      SYNCHRONOUS detection so Twilio resolves it BEFORE requesting TwiML,
//      which also sidesteps the fork-limit conflict between Media Streams and
//      an async AMD callback.
//   2. **Consent is a real constraint, not a formality.** The FCC's Feb 2024
//      ruling puts AI-generated voices under the TCPA's artificial-voice rules:
//      telemarketing to a mobile or residential line needs prior express
//      written consent, at $500/call statutory damages trebled to $1,500 for
//      willful, with a private right of action. Informational calls inside an
//      existing relationship sit far lower. Same code, very different risk — so
//      the tool that reaches this is approval-gated, which puts a human on
//      every call rather than leaving the distinction to a prompt.

import { twilioSecretKeys } from "./twilio-signature.js";

const TWILIO_API = "https://api.twilio.com/2010-04-01";

/** E.164 — Twilio rejects anything else, and so do we, earlier and clearer. */
export const E164_RE = /^\+[1-9]\d{6,14}$/;

export type OutboundCallInput = {
  agentSlug: string;
  /** Who to call, E.164. */
  to: string;
  /** Why — reaches the voice session so the agent can open with it. */
  purpose: string;
};

export type OutboundCallResult = {
  callSid: string;
  to: string;
  from: string;
  status: string;
};

export class OutboundCallError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * Read this agent's Twilio credentials from the runtime secret store. Absent
 * credentials mean the agent has no phone line connected — a clearer failure
 * than letting Twilio reject the request.
 */
export function readTwilioCredentials(agentSlug: string): {
  accountSid: string;
  authToken: string;
  phoneNumber: string;
  /** The inbound TwiML URL this agent's number was pointed at, at register time. */
  webhookUrl: string;
} {
  // The `voice` namespace is env-mirrored (shouldApplyToEnv), the same way the
  // Lark/LINE adapter creds are, so process.env is the live view of the store.
  const keys = twilioSecretKeys(agentSlug);
  const accountSid = process.env[keys.accountSid]?.trim() ?? "";
  const authToken = process.env[keys.authToken]?.trim() ?? "";
  const phoneNumber = process.env[keys.phoneNumber]?.trim() ?? "";
  const webhookUrl = process.env[keys.webhookUrl]?.trim() ?? "";
  if (!accountSid || !authToken || !phoneNumber) {
    throw new OutboundCallError(
      `${agentSlug} has no phone number connected — connect one on the agent's Channels tab first.`,
      409,
    );
  }
  return { accountSid, authToken, phoneNumber, webhookUrl };
}

/**
 * The outbound TwiML URL, derived from the inbound one stored at register time.
 *
 * Deriving rather than rebuilding from a host header is deliberate: when the
 * agent is the CALLER there is no inbound request to read a forwarded host
 * from, and the two URLs must live on the same origin Twilio already reaches.
 */
export function outboundTwimlUrl(webhookUrl: string): string {
  if (!webhookUrl) {
    throw new OutboundCallError(
      "This agent's phone connection predates outbound calling — reconnect the number on the Channels tab.",
      409,
    );
  }
  return webhookUrl.replace(/\/incoming$/, "/outbound");
}

export async function placeOutboundCall(
  input: OutboundCallInput,
): Promise<OutboundCallResult> {
  const to = input.to.trim();
  if (!E164_RE.test(to)) {
    throw new OutboundCallError(
      `"to" must be an international number starting with + and the country code (got ${to || "empty"}).`,
      400,
    );
  }
  const creds = readTwilioCredentials(input.agentSlug);
  if (to === creds.phoneNumber) {
    throw new OutboundCallError("Refusing to call this agent's own number.", 400);
  }

  const params = new URLSearchParams({
    To: to,
    From: creds.phoneNumber,
    Url: outboundTwimlUrl(creds.webhookUrl),
    Method: "POST",
    // Synchronous AMD: Twilio waits (~2-4s) and passes `AnsweredBy` with the
    // TwiML request, so the stream only ever starts on a human.
    // DetectMessageEnd waits for the greeting to finish, which is what makes
    // leaving a coherent voicemail possible at all.
    MachineDetection: "DetectMessageEnd",
  });

  const response = await fetch(
    `${TWILIO_API}/Accounts/${encodeURIComponent(creds.accountSid)}/Calls.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${creds.accountSid}:${creds.authToken}`).toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: params,
    },
  );
  const body = (await response.json().catch(() => null)) as {
    sid?: string;
    status?: string;
    message?: string;
    code?: number;
  } | null;
  if (!response.ok || !body?.sid) {
    // Twilio's own message names the real problem (unverified number on a
    // trial account, geo permissions, invalid destination) far better than a
    // status code, so pass it through.
    throw new OutboundCallError(
      body?.message ?? `Twilio refused the call (HTTP ${response.status}).`,
      response.status === 400 || response.status === 401 ? 422 : 502,
    );
  }
  return {
    callSid: body.sid,
    to,
    from: creds.phoneNumber,
    status: body.status ?? "queued",
  };
}
