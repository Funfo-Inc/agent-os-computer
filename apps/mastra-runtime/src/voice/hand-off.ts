// Post-call work: the `hand_off` requests a phone call queued, sent to the
// control plane once the call has ended.
//
// The control plane starts each one as an ordinary background run of the
// same agent, with its FULL roster — that is where shell, browser and every
// slow tool belong, not on a live call. It has to be the control plane: only a
// run with a control-plane record gets approval cards, and a run started by a
// stranger on the phone must ask a team member before anything leaves the team
// (see the caller-origin gate in agents.ts).
//
// Waiting for the call to end is deliberate: the run then has the whole
// transcript, it does not compete with the live call for the box, and a call
// that drops mid-way still delivers what was promised in it.

import { loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";
import type { HandOffRequest, PhoneCallInfo } from "./call-tools.js";

export type CallTranscriptLine = { role: "user" | "assistant"; text: string };

/** The tail is what matters; a whole long call would crowd the run's prompt. */
const MAX_TRANSCRIPT_CHARS = 8000;
const RETRY_DELAYS_MS = [1_000, 4_000];

export function formatCallTranscript(lines: CallTranscriptLine[]): string {
  const text = lines
    .map((line) => `${line.role === "user" ? "Caller" : "You"}: ${line.text}`)
    .join("\n");
  return text.length > MAX_TRANSCRIPT_CHARS ? `…${text.slice(-MAX_TRANSCRIPT_CHARS)}` : text;
}

export async function startCallHandOffs(input: {
  call: PhoneCallInfo;
  requests: HandOffRequest[];
  transcript: CallTranscriptLine[];
}): Promise<void> {
  if (input.requests.length === 0) return;
  const env = loadEnv();
  if (!env.agentOsApiUrl) {
    console.warn(`[voice/hand-off] no control-plane URL; dropping ${input.requests.length} hand-off(s)`);
    return;
  }
  const payload = {
    tenantId: env.tenantId,
    agentSlug: input.call.agentSlug,
    callSid: input.call.callSid,
    threadId: input.call.threadId ?? null,
    direction: input.call.direction,
    callerNumber: input.call.callerNumber ?? null,
    requests: input.requests,
    transcript: formatCallTranscript(input.transcript),
  };
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await callAgentOsApi(
        `${env.agentOsApiUrl}/api/runtime/reception/hand-off`,
        env.gatewaySecret,
        payload,
      );
      if (response.ok) return;
      const text = await response.text().catch(() => "");
      // A 4xx will not get better by retrying (unknown agent, bad payload).
      if (response.status < 500 || attempt >= RETRY_DELAYS_MS.length) {
        console.warn(`[voice/hand-off] HTTP ${response.status}: ${text.slice(0, 200)}`);
        return;
      }
    } catch (error) {
      if (attempt >= RETRY_DELAYS_MS.length) {
        console.warn(`[voice/hand-off] could not hand off after the call:`, error);
        return;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
  }
}
