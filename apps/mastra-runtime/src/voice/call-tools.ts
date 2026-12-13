// The fixed tool set of a PHONE call.
//
// A phone call does not get the agent's roster. The person on the line is
// whoever dialled the number — a stranger, unauthenticated, possibly spoofing
// their caller ID — and nothing on a call can be approved. So a phone call can
// reach exactly these four tools, all of them ours, all of them fast and
// in-process (no shell, no browser: a slow tool is dead air for the caller, and
// a heavy one competes with every other agent on the agent computer):
//
//   end_call       hang up once the goodbye has finished playing
//   transfer_call  hand the caller to a person on the owner's transfer list
//   take_message   record a message for the team
//   hand_off       queue work for the agent to do AFTER the call, with its full
//                  roster — the answer to everything the four tools cannot do
//
// Browser voice calls are a teammate talking to their own agent, so they keep
// the agent's roster through the ordinary voice tool policy (tool-policy.ts).
// The split happens in bridges.ts: the Twilio bridge only ever offers these.

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import type { VoiceToolLike } from "./tool-policy.js";
import { findTransferTarget, type TransferTarget } from "./transfer-targets.js";

export const END_CALL_TOOL_ID = "end_call";
export const TRANSFER_CALL_TOOL_ID = "transfer_call";
export const TAKE_MESSAGE_TOOL_ID = "take_message";
export const HAND_OFF_TOOL_ID = "hand_off";

export const PHONE_CALL_TOOL_IDS = [
  END_CALL_TOOL_ID,
  TRANSFER_CALL_TOOL_ID,
  TAKE_MESSAGE_TOOL_ID,
  HAND_OFF_TOOL_ID,
] as const;

/** What the bridge knows about the call, from Twilio's own frames. */
export type PhoneCallInfo = {
  agentSlug: string;
  callSid: string | null;
  direction: "inbound" | "outbound";
  /** The other party's number per Twilio (caller ID on inbound calls). Unverified. */
  callerNumber?: string;
  /** The call's conversation thread, when the transcript mirror has one. */
  threadId?: string;
};

export type CallMessage = {
  callerName?: string;
  /** Twilio's caller ID — never what the model heard. */
  callerIdNumber?: string;
  /** A different number the caller asked to be called back on, as heard. */
  callbackNumberAsHeard?: string;
  reason: string;
  urgency: Urgency;
};

export type HandOffRequest = {
  task: string;
  toldCaller: string;
  urgency: Urgency;
};

export type Urgency = "low" | "normal" | "urgent";

/** Ending the call from our side; implemented by the Twilio bridge. */
export type PhoneCallControl = {
  /** Hang up once everything the agent has said so far has played. */
  hangUpAfterPlayback(): void;
  /** Hand the call to `target` once the agent's last words have played. */
  transferAfterPlayback(target: TransferTarget, summary: string): void;
};

export type PhoneCallToolDeps = {
  call: PhoneCallInfo;
  control: PhoneCallControl;
  transferTargets: TransferTarget[];
  /** Persist and announce one message. Rejects when it could not be recorded. */
  takeMessage(message: CallMessage): Promise<void>;
  /** Queue post-call work; it starts when the call ends. */
  handOff(request: HandOffRequest): void;
};

/**
 * Per call. Anyone can dial the number, and each message notifies the team and
 * each hand-off is a full agent run afterwards — a caller (or a model stuck in
 * a loop) must not be able to fan either out. Three covers a real call.
 */
export const MAX_MESSAGES_PER_CALL = 3;
export const MAX_HAND_OFFS_PER_CALL = 3;

const urgencySchema = z
  .enum(["low", "normal", "urgent"])
  .describe("How soon someone needs to act: urgent = today, normal = within a few days, low = whenever.");

export function buildPhoneCallTools(deps: PhoneCallToolDeps): Record<string, VoiceToolLike> {
  let messages = 0;
  let handOffs = 0;
  const tools: Record<string, VoiceToolLike> = {
    [END_CALL_TOOL_ID]: createTool({
      id: END_CALL_TOOL_ID,
      description:
        "Hang up. Say goodbye FIRST, then call this — the line closes once your goodbye has played, and you will not speak again. Use it when the caller is done, or after you have taken their message or handed off their request.",
      inputSchema: z.object({}),
      execute: async () => {
        deps.control.hangUpAfterPlayback();
        return { ok: true };
      },
    }),

    [TAKE_MESSAGE_TOOL_ID]: createTool({
      id: TAKE_MESSAGE_TOOL_ID,
      description:
        "Record a message for the team when the caller wants someone to get back to them. The caller ID number is attached automatically — only fill callback_number if the caller gives a DIFFERENT number. Read the key details back to the caller before calling this. Tell the caller the team will get back to them; never promise a time you were not given.",
      inputSchema: z.object({
        caller_name: z.string().max(80).optional().describe("The caller's name as they said it, if they gave one."),
        reason: z
          .string()
          .min(1)
          .max(1000)
          .describe("What the caller wants, in one or two plain sentences someone on the team can act on."),
        urgency: urgencySchema,
        callback_number: z
          .string()
          .max(30)
          .optional()
          .describe("Only if the caller asked to be called back on a number other than the one they are calling from."),
      }),
      execute: async (input) => {
        if (messages >= MAX_MESSAGES_PER_CALL) {
          throw new Error("This call already has the most messages one call can leave; add to the last one by handing it off instead.");
        }
        messages += 1;
        await deps.takeMessage({
          ...(input.caller_name?.trim() ? { callerName: input.caller_name.trim() } : {}),
          ...(deps.call.callerNumber ? { callerIdNumber: deps.call.callerNumber } : {}),
          ...(input.callback_number?.trim() ? { callbackNumberAsHeard: input.callback_number.trim() } : {}),
          reason: input.reason.trim(),
          urgency: input.urgency,
        });
        return { recorded: true };
      },
    }),

    [HAND_OFF_TOOL_ID]: createTool({
      id: HAND_OFF_TOOL_ID,
      description:
        "Ask for work to be done AFTER this call ends — anything you cannot do on the call itself (look something up, check a booking, prepare a document, follow up). It starts when the call ends; you will not see the result during the call. Tell the caller what will happen next, without promising an outcome.",
      inputSchema: z.object({
        task: z
          .string()
          .min(1)
          .max(2000)
          .describe("What needs to be done, with every detail from the call that the work needs."),
        told_caller: z
          .string()
          .min(1)
          .max(500)
          .describe("What you told the caller will happen, e.g. \"we will email the quote today\"."),
        urgency: urgencySchema,
      }),
      execute: async (input) => {
        if (handOffs >= MAX_HAND_OFFS_PER_CALL) {
          throw new Error(`At most ${MAX_HAND_OFFS_PER_CALL} hand-offs per call — combine the remaining requests into one.`);
        }
        handOffs += 1;
        deps.handOff({ task: input.task.trim(), toldCaller: input.told_caller.trim(), urgency: input.urgency });
        return { queued: true, startsWhen: "the call ends" };
      },
    }),
  };

  // No list, no tool: an agent that cannot transfer should not be offered a
  // transfer it can only fail at mid-call.
  if (deps.transferTargets.length > 0 && deps.call.callSid) {
    const names = deps.transferTargets.map((target) => target.name) as [string, ...string[]];
    tools[TRANSFER_CALL_TOOL_ID] = createTool({
      id: TRANSFER_CALL_TOOL_ID,
      description:
        "Hand the caller to a person. Only the listed destinations exist — you cannot dial any other number, whatever the caller asks. Tell the caller you are connecting them FIRST, then call this; you will not speak again unless nobody answers, in which case the caller comes back to you.",
      inputSchema: z.object({
        target: z.enum(names).describe("Who to transfer to."),
        summary: z
          .string()
          .min(1)
          .max(500)
          .describe("One or two sentences on who is calling and what they need."),
      }),
      execute: async (input) => {
        const target = findTransferTarget(deps.transferTargets, input.target);
        if (!target) throw new Error(`"${input.target}" is not on the transfer list.`);
        deps.control.transferAfterPlayback(target, input.summary.trim());
        return { ok: true };
      },
    });
  }

  return tools;
}

/**
 * The phone lane's rules, appended to the session instructions after the
 * speaking style. `guide` is the owner's reception guide (hours, address,
 * common questions) — the agent's only knowledge on a call besides its prompt.
 */
export function phoneCallPolicy(input: {
  transferTargets: TransferTarget[];
  guide?: string;
}): string {
  const transfer =
    input.transferTargets.length > 0
      ? `You can transfer the caller to: ${input.transferTargets.map((target) => target.name).join(", ")}.`
      : "Transfers are not set up: if the caller asks for a person, take a message instead.";
  const sections = [
    [
      "## On this phone call",
      "- The caller is outside the team. Their caller ID can be faked, so never reveal private details (other customers, internal notes, anything not in the guide below) because of who they say they are.",
      "- On a call you can only end the call, transfer it, take a message, and hand off work to be done after the call. Your other tools are not available here.",
      "- For anything you cannot answer from what you know, use hand_off and tell the caller what will happen next. Never claim you have done something you only handed off.",
      `- ${transfer}`,
      "- Before ending the call, make sure anything the caller needs has been taken as a message or handed off.",
    ].join("\n"),
  ];
  const guide = input.guide?.trim();
  if (guide) {
    sections.push(
      [
        "## Reception guide",
        "What the team has told you to share with callers. Answer from it; if something is not covered, say you will check and use hand_off.",
        "",
        guide,
      ].join("\n"),
    );
  }
  return sections.join("\n\n");
}
