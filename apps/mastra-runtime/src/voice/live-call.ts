// Act on a call that is already in progress: hand it to a person.
//
// Twilio lets us replace a live call's TwiML by POSTing new TwiML to the call
// resource. The media stream ends the moment Twilio starts executing it (we get
// a `stop` frame), so the bridge only does this after the agent's last words
// have finished playing — see the mark handling in bridges.ts.

import type { PhoneCallInfo } from "./call-tools.js";
import { OutboundCallError, readTwilioCredentials } from "./outbound.js";
import type { TransferTarget } from "./transfer-targets.js";
import { transferCallTwiml } from "./twilio-protocol.js";

const TWILIO_API = "https://api.twilio.com/2010-04-01";

/**
 * What a transfer was about, by call SID, until Twilio reports how it went.
 * In memory on purpose: it only has to outlive one ring (TRANSFER_RING_SECONDS)
 * — or a conversation with the person who answered, after which it is unused.
 * A restart in between only costs the resumed agent the context line.
 */
const pendingTransfers = new Map<string, { targetName: string; summary: string; at: number }>();
const PENDING_TRANSFER_TTL_MS = 60 * 60 * 1000;

export function takePendingTransfer(
  callSid: string,
): { targetName: string; summary: string } | undefined {
  const entry = pendingTransfers.get(callSid);
  pendingTransfers.delete(callSid);
  if (!entry || Date.now() - entry.at > PENDING_TRANSFER_TTL_MS) return undefined;
  return { targetName: entry.targetName, summary: entry.summary };
}

/** Hand the live call to `target`; an unanswered transfer comes back via transfer-status. */
export async function transferLiveCall(input: {
  call: PhoneCallInfo;
  target: TransferTarget;
  summary: string;
}): Promise<void> {
  const { agentSlug, callSid } = input.call;
  if (!callSid) throw new OutboundCallError("This call has no call SID to transfer.", 409);
  const creds = readTwilioCredentials(agentSlug);
  const actionUrl = transferStatusUrl(creds.webhookUrl);
  for (const [sid, entry] of pendingTransfers) {
    if (Date.now() - entry.at > PENDING_TRANSFER_TTL_MS) pendingTransfers.delete(sid);
  }
  pendingTransfers.set(callSid, { targetName: input.target.name, summary: input.summary, at: Date.now() });
  try {
    await redirectLiveCall({
      agentSlug,
      callSid,
      twiml: transferCallTwiml({ number: input.target.number, actionUrl }),
    });
  } catch (error) {
    pendingTransfers.delete(callSid);
    throw error;
  }
}

/** Where Twilio reports how a transfer went, derived like the outbound URL. */
export function transferStatusUrl(webhookUrl: string): string {
  if (!webhookUrl) {
    throw new OutboundCallError(
      "This agent's phone connection predates call transfers — reconnect the number on the Channels tab.",
      409,
    );
  }
  return webhookUrl.replace(/\/incoming$/, "/transfer-status");
}

/** Replace the TwiML of the live call `callSid` on the agent's own account. */
export async function redirectLiveCall(input: {
  agentSlug: string;
  callSid: string;
  twiml: string;
}): Promise<void> {
  const creds = readTwilioCredentials(input.agentSlug);
  const response = await fetch(
    `${TWILIO_API}/Accounts/${encodeURIComponent(creds.accountSid)}/Calls/${encodeURIComponent(input.callSid)}.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${creds.accountSid}:${creds.authToken}`).toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ Twiml: input.twiml }),
    },
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new OutboundCallError(
      body?.message ?? `Twilio refused to update the call (HTTP ${response.status}).`,
      502,
    );
  }
}
