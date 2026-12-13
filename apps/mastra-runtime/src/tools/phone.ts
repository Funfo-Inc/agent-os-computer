import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { OutboundCallError, placeOutboundCall } from "../voice/outbound.js";
import { describeError } from "./common.js";

export const PHONE_CALL_TOOL_ID = "phone_call";

/**
 * Guidance for agents that can place calls. The legal distinction here is not
 * decoration: the same tool is routine for one purpose and creates real
 * liability for another, and only the agent knows which it is doing.
 */
export const PHONE_CALL_SYSTEM_PROMPT = [
  "Placing phone calls:",
  "1. A phone call executes immediately. Use the user's explicit request as authorization; if the recipient or purpose is unclear, ask in chat and end your turn before calling.",
  "2. Only call people your team already has a relationship with (a customer, a vendor, someone who asked for a callback). Never call a list of prospects, and never call a number the user has not named.",
  "3. Say who you are and that you are an AI assistant at the start of the call. Some jurisdictions require this and it is good manners everywhere.",
  "4. If the person asks to be taken off the list, or asks not to be called again, agree, end the call, and tell the user.",
  "5. Voicemail is detected automatically — you will not be connected to an answering machine, so do not plan around leaving one.",
].join("\n");

export const phoneCallTool = createTool({
  id: PHONE_CALL_TOOL_ID,
  description:
    "Call a phone number from this agent's connected number and talk to whoever answers, in real time. Requires the user's approval before dialling. Voicemail is detected and hung up on rather than talked to. Only for people your team already has a relationship with — never for cold outreach.",
  inputSchema: z.object({
    to: z
      .string()
      .describe("The number to call, international form, e.g. +15551234567."),
    purpose: z
      .string()
      .min(1)
      .describe(
        "Why you are calling, in one or two sentences. Spoken context for the call — the agent opens with this, so write it as what you intend to accomplish.",
      ),
  }),
  outputSchema: z.object({
    callSid: z.string(),
    to: z.string(),
    from: z.string(),
    status: z.string(),
  }),
  // A human confirms every call. This is the structural half of the consent
  // rule in the prompt above: an agent cannot dial autonomously, so it cannot
  // work through a list. It also means the voice tool policy withholds this
  // tool from a live call — an agent on the phone cannot start another one.
  execute: async ({ to, purpose }, options) => {
    const agentSlug = agentSlugFrom(options);
    if (!agentSlug) {
      throw new Error("phone_call could not determine which agent is calling.");
    }
    try {
      return await placeOutboundCall({ agentSlug, to, purpose });
    } catch (error) {
      if (error instanceof OutboundCallError) throw new Error(error.message);
      throw new Error(describeError(error));
    }
  },
});

/** Which agent is calling — set on the per-turn requestContext in agents.ts. */
function agentSlugFrom(options: unknown): string | null {
  const context = (options as { requestContext?: { get?: (key: string) => unknown } } | undefined)
    ?.requestContext;
  const value = context?.get?.("agent_slug");
  return typeof value === "string" && value ? value : null;
}
