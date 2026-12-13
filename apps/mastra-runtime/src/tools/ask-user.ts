import { randomUUID } from "node:crypto";

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { threadLocale } from "../channel-error-copy.js";
import { channelTurn } from "../reply-buttons.js";
import { SLACK_FORM_LIMITS } from "../slack-question-form.js";
import { postSlackQuestion } from "../slack-questions.js";
import { callAgentOsApi } from "../tool-http.js";
import { DISPATCH_TRIGGER_KIND } from "./common.js";

/**
 * `ask_user` — hand the user a decision as an interactive options card in the
 * workspace chat (docs/plans/ask-user-tool.md): either a FORK in the agent's
 * work, or a GATE in front of a consequential action it is about to take.
 *
 * The gate framing was added 2026-08-26: the original copy sold the tool as a
 * "multiple-choice question" for enumerable forks, and closed with "never use
 * it for things you can decide yourself" — so agents read a plain "should I
 * proceed?" as out of scope (a yes/no is not a menu) and vetoed by the last
 * line (it CAN decide that itself). They confirmed in prose, or not at all.
 * Both strings now name confirm-before-acting as a first-class use, and the
 * "don't ask" bar is scoped to forks only.
 *
 * The single-option button got its two named uses on 2026-09-28, after a
 * Sentry thread ended "please resend 'check today's errors'" and Lark
 * sign-ins kept ending with the user typing 完了. The prompt only showed the
 * "Done" button as an example after `show_qr`, while every sign-in flow's own
 * steps (lark-auth, gbp, mcp-auth) said "wait for the user to say they are
 * done", and nothing covered "this needs a fresh turn". The agent follows the
 * specific procedure and the freshest tool result, so those name the button
 * too.
 *
 * Two-turn pattern, deliberately NOT `requireApproval` suspend/resume: the
 * tool posts the question to the control plane (which renders the card and
 * files an inbox notification), the agent ENDS ITS TURN, and the user's pick
 * comes back as the next user message (`[Answer: …]`). A question can sit
 * unanswered across runtime sleeps and redeploys — a suspended run cannot
 * (see the header of lark-auth.ts for the scar tissue).
 *
 * Surface gate: chat runs carry `session_id` in requestContext; channel runs
 * (Lark/LINE inbound) do not. With no session the tool refuses softly and the
 * agent asks in plain text. Slack is the exception: a Slack turn posts the
 * question with one button per option, and a press comes back as the person's
 * next message, the same two turns (slack-questions.ts).
 *
 * A DISPATCHED run (`agent_run`) is the third case, and the one that has to be
 * excluded by name: it DOES carry a session id — its own fresh dispatch thread
 * — so it would otherwise sail through the check and post a card into a thread
 * no one can open. See the guard in `execute`.
 */
export const ASK_USER_TOOL_ID = "ask_user";

/**
 * The wait step every sign-in tool result ends on (lark-auth, gbp, mcp-auth):
 * the result the agent reads last decides how it waits, so each one names the
 * one-click button instead of "wait for the user to say they are done". Where
 * there is no chat card (channels, dispatched runs) `ask_user` refuses softly
 * and the agent asks in prose, as before.
 */
export const ASK_USER_DONE_STEP =
  'call ask_user with a single option like "Done" (allow_free_text: false) so the user clicks it once they have finished instead of typing it back, then end your turn';

/** Continuation labels are summaries; the complete request remains in chat history. */
export const ASK_USER_OPTION_LABEL_MAX_CHARS = 120;
export const ASK_USER_CONTINUE_STEP =
  `call ask_user with a single option labeled with a concise summary of the pending request, at most ${ASK_USER_OPTION_LABEL_MAX_CHARS} characters (allow_free_text: false) so the user can continue with one click, then end your turn. Do not copy a longer request into the label. When they answer, resume the full request with all original details and constraints from conversation history`;

export const ASK_USER_SYSTEM_PROMPT = `\`ask_user\` puts a decision in front of the user as clickable buttons in the chat; their pick comes back as their next message, prefixed \`[Answer: …]\`. Two situations call for it. A FORK — your work splits and the choices are enumerable (which account to use, which of three approaches to take, deploy now or wait): ask with 2-6 concise options. A GATE — you are about to do something consequential or hard to undo that the user did not specifically ask for (sending or posting anything that leaves this agent computer, messaging or emailing a person, deleting or overwriting data, spending money, deploying or changing a live setting, running a bulk edit across many records): say plainly what you are about to do and ask BEFORE you do it, with options like "Proceed" and "Cancel" — never act first and report afterwards. If the user already asked for exactly that action, just do it: the gate is for the steps you inferred, not the ones you were handed. A SINGLE option renders as one button, which covers two more situations; label it in the user's language. DONE — the user has to finish a step outside this chat (a sign-in link or QR you just showed, a browser step): ask with one option like "Done" (\`allow_free_text: false\`) so they click it when finished instead of typing "done" back. CONTINUE — your next step can only run on a fresh turn (a tool result says a change, or tools that were missing, only take effect on your next turn): never ask the user to send or retype their request — ${ASK_USER_CONTINUE_STEP}. After calling \`ask_user\`, END YOUR TURN with at most a one-line note — do not wait, poll, re-ask, or keep working past the question. Ask at most one question per turn (a newer question supersedes an older unanswered one). If the user replies in their own words instead of picking an option, that IS the answer. Don't ask about trivia you can decide yourself or read from context — but that bar is for forks, not for gates: a consequential action is worth confirming even when you are confident which way to go. If the tool reports it is unavailable, ask the question in plain text instead and end your turn there.`;

const optionSchema = z.object({
  label: z.string().min(1).max(ASK_USER_OPTION_LABEL_MAX_CHARS).describe("Short option label the user clicks (must be unique)."),
  description: z
    .string()
    .max(300)
    .optional()
    .describe("One-line explanation of what picking this option means."),
});

const fieldSchema = z.object({
  label: z.string().min(1).max(60).describe("Short label, in the person's language."),
  value: z.string().min(1).max(300).describe("The value as the person should read it."),
});

const choiceSchema = z.object({
  label: z.string().min(1).max(60).describe("What is being picked, in the person's language."),
  options: z
    .array(z.string().min(1).max(SLACK_FORM_LIMITS.optionChars))
    .min(1)
    .max(SLACK_FORM_LIMITS.options)
    .describe("The values to pick from, written exactly as you will use them afterwards. No duplicates."),
  selected: z
    .array(z.string())
    .max(SLACK_FORM_LIMITS.options)
    .optional()
    .describe("The options ticked when the message appears: your best guess. Each must be one of `options`."),
  multiple: z
    .boolean()
    .optional()
    .describe("true when several can apply at once (default false: exactly one)."),
});

/** What is wrong with the pickers, for the agent to correct; null when they are fine. */
export function choicesProblem(choices: z.infer<typeof choiceSchema>[] | undefined): string | null {
  for (const [index, choice] of (choices ?? []).entries()) {
    const name = `choices[${index}] ("${choice.label}")`;
    const options = choice.options.map((o) => o.replace(/\s+/g, " ").trim());
    if (new Set(options).size !== options.length) return `${name}: options must be unique.`;
    const selected = (choice.selected ?? []).map((o) => o.replace(/\s+/g, " ").trim());
    const stray = selected.find((value) => !options.includes(value));
    if (stray !== undefined) return `${name}: selected "${stray}" is not one of its options.`;
    if (!choice.multiple && selected.length > 1) return `${name}: takes one answer, so selected can hold one value. Set multiple: true if several can apply.`;
  }
  return null;
}

/** The question with its facts as lines, for a surface that draws no fields. */
function questionWithFields(question: string, fields: z.infer<typeof fieldSchema>[] | undefined): string {
  if (!fields?.length) return question;
  return [question, "", ...fields.map((f) => `${f.label}: ${f.value}`)].join("\n").slice(0, 2000);
}

export const askUserTool = createTool({
  id: ASK_USER_TOOL_ID,
  description:
    "Ask the user to decide or confirm, rendered as clickable buttons in the chat (with an optional free-text answer). Two uses: a FORK — a decision that splits your work into enumerable choices; and a GATE — you are about to do something consequential or hard to undo that the user did not specifically ask for (send or post outside this agent computer, message a person, delete or overwrite data, spend money, deploy, bulk-edit), so you ask \"Proceed\"/\"Cancel\" BEFORE acting instead of reporting afterwards. A single option renders as one button: \"Done\" once the user finishes a sign-in or other out-of-chat step, or a concise request summary of at most 120 characters when it can only continue on a fresh turn (retain the full request from conversation history) — never ask them to type either back. The answer arrives as the user's NEXT message — end your turn right after calling this. In Slack, add `fields` (the facts of a draft to check) and `choices` (pickers for what is still undecided, one answer or several) so one message and one press settle everything.",
  inputSchema: z.object({
    question: z
      .string()
      .min(1)
      .max(2000)
      .describe(
        "The full question. End with a question mark. For a confirm gate, state plainly what you are about to do before asking.",
      ),
    header: z
      .string()
      .max(40)
      .optional()
      .describe('Very short topic chip for the card, e.g. "Deploy target".'),
    options: z
      .array(optionSchema)
      .min(1)
      .max(6)
      .describe(
        '1-6 mutually distinct choices. Two options like "Proceed" / "Cancel" for a confirm gate; a single option renders as one button (e.g. "Done", or a request summary of at most 120 characters to continue it on a fresh turn).',
      ),
    multi_select: z
      .boolean()
      .optional()
      .describe("Allow picking several options (default false)."),
    allow_free_text: z
      .boolean()
      .optional()
      .describe('Offer an "Other…" free-text answer too (default true).'),
    fields: z
      .array(fieldSchema)
      .max(SLACK_FORM_LIMITS.fields)
      .optional()
      .describe(
        "Facts for the person to check before they answer, e.g. the rows of a draft you are about to save. In Slack they are drawn two per row above the question; elsewhere they are added to the question as lines.",
      ),
    choices: z
      .array(choiceSchema)
      .max(SLACK_FORM_LIMITS.choices)
      .optional()
      .describe(
        "Slack only. What the person has to pick before pressing a button, each drawn as a picker in the same message, pre-set to your best guess. Use it for everything still undecided, so ONE message and ONE press settle the whole draft instead of a question per turn. The picks come back with the answer.",
      ),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    question_id: z.string().optional(),
    note: z.string(),
  }),
  execute: async (input, context) => {
    const rc =
      context && typeof context === "object" && "requestContext" in context
        ? (context.requestContext as { get?: (key: string) => unknown } | undefined)
        : undefined;
    const sessionId = stringFrom(rc?.get?.("session_id") ?? rc?.get?.("sessionId"));
    const userId = stringFrom(rc?.get?.("user_id"));
    const agentSlug = stringFrom(rc?.get?.("agent_slug"));

    // A Slack turn: the question goes into the thread with one button per
    // option, and a press comes back as the person's next message
    // (slack-questions.ts). The other channels still ask in plain text.
    const turn = channelTurn(rc);
    if (turn?.platform === "slack") {
      if (input.multi_select === true) {
        return {
          ok: false,
          note: "Slack buttons take one pick. Ask this one in plain text instead, listing the options, and end your turn.",
        };
      }
      const problem = choicesProblem(input.choices);
      if (problem) return { ok: false, note: `Nothing was posted. ${problem} Correct it and call ask_user again.` };
      const posted = await postSlackQuestion(rc, {
        header: input.header,
        question: input.question,
        options: input.options,
        forUserId: turn.userId,
        fields: input.fields,
        choices: input.choices,
        locale: threadLocale("slack", turn.threadId),
      });
      if (!posted) {
        return {
          ok: false,
          note: "Couldn't post the buttons in Slack — ask the question in plain text instead.",
        };
      }
      const form = Boolean(input.fields?.length || input.choices?.length);
      return {
        ok: true,
        question_id: randomUUID(),
        note: form
          ? "Posted in Slack as one message: the facts, the pickers and one button per option. It is already in the chat, so don't repeat it: end your turn now with nothing more, or one short line at most. The answer arrives as the person's next message: `[Answer: …]`, then what they picked on the card and the facts it showed. Go by the picks in that message, not by your earlier guess. A reply in their own words is an answer too."
          : "Question posted in Slack with one button per option. It is already in the chat, so don't repeat it: end your turn now with nothing more, or one short line at most. The pick arrives as the person's next message, as `[Answer: …]`. A reply in their own words is an answer too.",
      };
    }

    // Pickers are Slack's. Anywhere else the facts ride in the question and
    // each undecided thing is its own question.
    if (input.choices?.length) {
      return {
        ok: false,
        note: "`choices` (pickers) only work in Slack. Here, ask one thing at a time with `options`, or ask in plain text.",
      };
    }

    if (!sessionId || !userId) {
      // Channel / system runs: no interactive chat surface to hang a card on.
      return {
        ok: false,
        note: "No interactive chat surface here — ask the question in plain text instead.",
      };
    }

    // A DISPATCHED run passes the check above — `buildDispatchContext` gives
    // the child its own `agent-run-<uuid>` thread as `session_id` and forwards
    // the real `user_id` — but that thread has no entry point in the UI.
    // Posting there is asking a question into an empty room: the card renders
    // where nobody can reach it, and the inbox notification points the user at
    // a thread they cannot open.
    //
    // So the teammate asks in prose instead. That prose comes back as the
    // dispatch's `result_text`, and the agent that dispatched it — which IS in
    // a real chat, with a real card — relays the question and can put it to
    // the user itself. The fork resolves on the surface that exists.
    if (stringFrom(rc?.get?.("trigger_kind")) === DISPATCH_TRIGGER_KIND) {
      return {
        ok: false,
        note: "You're working on a dispatched task, so there's no chat surface here. Put the exact question in your final answer instead — the dispatching agent can answer from its context or ask the user, then continue this conversation with the decision. End this turn; do not wait here.",
      };
    }

    // A test run's thread has no chat to post a card into, and a run graded
    // on what it says must not be told its card failed: it would apologise
    // for a failure a real chat never has. The question is in the call's
    // arguments, where the judge reads it; the turn ends as it would in chat.
    if (rc?.get?.("eval_real_run") === true || rc?.get?.("assessment_mode") === true) {
      return {
        ok: true,
        question_id: randomUUID(),
        note: "Question posted. End your turn now — the answer arrives as the user's next message.",
      };
    }

    const env = loadEnv();
    if (!env.agentOsApiUrl) {
      return {
        ok: false,
        note: "Question card unavailable (control plane not configured) — ask in plain text instead.",
      };
    }

    const questionId = randomUUID();
    try {
      const res = await callAgentOsApi(
        `${env.agentOsApiUrl}/api/runtime/agent-questions`,
        env.gatewaySecret,
        {
          tenantId: env.tenantId,
          questionId,
          sessionId,
          agentSlug: agentSlug ?? "unknown",
          targetUserId: userId,
          question: {
            question: questionWithFields(input.question, input.fields),
            header: input.header,
            options: input.options,
            multiSelect: input.multi_select === true,
            allowFreeText: input.allow_free_text !== false,
          },
        },
        { timeoutMs: 10_000 },
      );
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        console.warn(`[ask_user] control-plane post failed (HTTP ${res.status}): ${detail.slice(0, 300)}`);
        return {
          ok: false,
          note: "Couldn't post the question card — ask the question in plain text instead.",
        };
      }
    } catch (err) {
      console.warn("[ask_user] control-plane post threw", err);
      return {
        ok: false,
        note: "Couldn't post the question card — ask the question in plain text instead.",
      };
    }

    return {
      ok: true,
      question_id: questionId,
      note: "Question posted. End your turn now — the answer arrives as the user's next message.",
    };
  },
});

function stringFrom(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
