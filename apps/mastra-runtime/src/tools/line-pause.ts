/**
 * `line_pause`: hand one LINE customer to staff, so nothing the agent writes
 * reaches them while staff reply from LINE Official Account Manager; the agent
 * still reads every message, and takes the chat back when the customer asks
 * for it (line-pause.ts).
 *
 * Offered per turn, never through `tool_names` (agents.ts):
 *   - in a LINE chat, to hand over or take back THAT chat only. The customer
 *     is the sender of the turn, read from the request context, never an
 *     argument, so a customer can only ever affect their own chat.
 *   - in the web app, to an agent with LINE connected: list who is with staff
 *     and resume one early. Only a member is behind a web turn.
 * Nowhere else: not on Lark, Slack or other channels (no member behind them),
 * not in tasks or delegated runs.
 */

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { readChannelFromRequestContext, readRunSurface } from "../agent-request-context.js";
import { runtimeRoot } from "../config.js";
import {
  LINE_PAUSE_QUIET_MS,
  endLinePause,
  listLinePauses,
  pauseLineChat,
  resumeLinePause,
  type LinePause,
} from "../line-pause.js";
import { channelTurn } from "../reply-buttons.js";
import { callingAgentSlug } from "./line.js";

export const LINE_PAUSE_TOOL_ID = "line_pause";

const QUIET_HOURS = LINE_PAUSE_QUIET_MS / (60 * 60 * 1000);

type ContextReader = { get?: (key: string) => unknown } | null | undefined;

function requestContextOf(context: unknown): ContextReader {
  return (context as { requestContext?: ContextReader } | undefined)?.requestContext;
}

/** Where the call came from, as far as this tool cares. A LINE group is not handed over. */
export function linePauseSurface(rc: ContextReader): "line" | "web" | "other" {
  const surface = readRunSurface(rc);
  if (surface === "channel") {
    const turn = channelTurn(rc);
    return turn?.platform === "line" && turn.isDM ? "line" : "other";
  }
  return surface === "web" ? "web" : "other";
}

/**
 * Whether this turn is offered `line_pause`: every LINE chat (a visitor's too,
 * listed or not), and the web app when the agent has LINE connected.
 */
export function offersLinePause(rc: ContextReader, lineConnected: boolean): boolean {
  const surface = linePauseSurface(rc);
  return surface === "line" || (surface === "web" && lineConnected);
}

/** For a member in the web app: the key to resume by, and the end as it stands now. */
function view(entry: LinePause) {
  return {
    key: entry.key,
    name: entry.name,
    pausedAt: entry.pausedAt,
    until: entry.until,
    by: entry.by,
  };
}

/**
 * For the agent inside the customer's LINE chat: no key (it can only act on
 * this chat) and no end time. This result stays in the conversation, and an
 * end time in it is wrong as soon as the customer writes again, and stale
 * forever after: two days after a hand-over (2026-11-21) the agent
 * read "until 10:23 UTC" from one, dropped the date, and refused to answer.
 * Each turn's instructions say whether the chat is with staff instead.
 */
function chatView(entry: LinePause) {
  return { name: entry.name, pausedAt: entry.pausedAt, by: entry.by };
}

const pauseView = z.object({
  key: z
    .string()
    .optional()
    .describe("Web app only: pass to `resume` to switch the agent back on for this customer."),
  name: z.string().nullable().describe("The customer's LINE name when the pause started, if readable."),
  pausedAt: z.string(),
  until: z
    .string()
    .optional()
    .describe("Web app only: the pause ends then, unless the customer writes again first."),
  by: z.enum(["agent", "member"]),
});

export const linePauseTool = createTool({
  id: LINE_PAUSE_TOOL_ID,
  description: [
    `Hand a LINE customer to your team's staff, so you don't answer at the same time as staff, who reply from LINE Official Account Manager. While the chat is with staff you still read each of the customer's messages, but nothing you write reaches them. It ends when ${QUIET_HOURS} hours pass with no message from them (each one restarts the ${QUIET_HOURS} hours), when you take the chat back, or when a team member resumes it. Everyone else on the account is answered as usual. You never see what staff wrote.`,
    "`pause`: only in the customer's own LINE chat, and only when they ask for a person or you are handing them to staff (something you can't or shouldn't answer). Never to end a conversation you find difficult. In the same reply, tell them staff will answer here; that reply is still sent. If your instructions say how to alert the team, do that too.",
    "`resume` in the customer's LINE chat takes it back from staff: only when they ask for you (the AI assistant) again, or say staff have finished and ask something new. Call it before you write your reply; that reply is then sent.",
    "`list`, and `resume` with a key: in the web app, for a team member who wants to see who is with staff, or to switch you back on for one customer early.",
  ].join("\n"),
  inputSchema: z.object({
    action: z
      .enum(["pause", "list", "resume"])
      .describe("`pause` hands this LINE chat to staff; `resume` takes it back (in the web app: one customer, by key); `list` who is with staff."),
    key: z.string().optional().describe("For `resume` in the web app: the key from `list`."),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    pause: pauseView.nullable(),
    pauses: z.array(pauseView),
    note: z.string(),
  }),
  execute: async (input, context) => {
    const agentSlug = callingAgentSlug(context, LINE_PAUSE_TOOL_ID);
    const rc = requestContextOf(context);
    const surface = linePauseSurface(rc);
    const root = runtimeRoot();

    if (input.action === "pause") {
      if (surface !== "line") {
        throw new Error(
          "line_pause can only pause from inside the customer's own LINE chat. In the web app, use `list` and `resume`.",
        );
      }
      const lineUserId = channelTurn(rc)?.userId;
      if (!lineUserId) {
        throw new Error("line_pause could not tell who this LINE chat is with, so nothing was paused.");
      }
      const name = readChannelFromRequestContext(rc?.get?.("channel"))?.userName ?? null;
      const entry = pauseLineChat(root, { agentSlug, lineUserId, name, by: "agent" });
      return {
        ok: true,
        pause: chatView(entry),
        pauses: [],
        note: `Handed to staff. Your reply in this turn is still sent, so tell them staff will answer here. After it, nothing you write reaches this customer until you take the chat back, ${QUIET_HOURS} hours pass with no message from them, or a team member switches you back on. Each later turn's instructions say whether the chat is still with staff: go by them, not by this result.`,
      };
    }

    if (input.action === "resume" && surface === "line") {
      const lineUserId = channelTurn(rc)?.userId;
      if (!lineUserId) {
        throw new Error("line_pause could not tell who this LINE chat is with, so nothing changed.");
      }
      const ended = endLinePause(root, agentSlug, lineUserId);
      return {
        ok: true,
        pause: ended ? chatView(ended) : null,
        pauses: [],
        note: ended
          ? "Taken back from staff. What you write now is sent. You haven't seen what staff told them."
          : "This chat wasn't with staff: what you write is sent as usual.",
      };
    }

    if (surface !== "web") {
      throw new Error(
        "line_pause `list` is for team members in the web app. In a LINE chat you can `pause` or `resume` that chat only.",
      );
    }

    if (input.action === "list") {
      const pauses = listLinePauses(root, agentSlug).map(view);
      return {
        ok: true,
        pause: null,
        pauses,
        note:
          pauses.length === 0
            ? "Nobody is with staff: you are answering every LINE customer."
            : `${pauses.length} LINE customer${pauses.length === 1 ? " is" : "s are"} with staff. Pass a key to \`resume\` to answer them again.`,
      };
    }

    const key = input.key?.trim();
    if (!key) throw new Error("line_pause `resume` in the web app needs the key from `list`.");
    const ended = resumeLinePause(root, agentSlug, key);
    if (!ended) {
      return {
        ok: false,
        pause: null,
        pauses: listLinePauses(root, agentSlug).map(view),
        note: "No customer with staff has that key; the hand-over may have ended by itself. These are the ones with staff now.",
      };
    }
    return {
      ok: true,
      pause: view(ended),
      pauses: [],
      note: "Resumed. You'll answer this customer's next LINE message. You haven't seen what staff told them.",
    };
  },
});
