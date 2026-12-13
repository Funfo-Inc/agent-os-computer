import { randomUUID } from "node:crypto";

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { formatClockContextMessage } from "../agent-request-context.js";
import { isAbortError, toRequestContext } from "../background-runs-util.js";
import { CALL_ORIGIN_CONTEXT_KEY } from "../caller-origin.js";
import { VISITOR_TURN_CONTEXT_KEY } from "../visitor-turn.js";
import { loadEnv } from "../config.js";
import { getLiveAgent, listLiveAgents } from "../live-agents.js";
import { noteLiveCardDelegation } from "../live-card.js";
import { WORKSPACE_CONVERSATION_CONTEXT_KEY, workspaceScopeFor } from "../workspace-scope.js";
import {
  dispatchPool,
  DispatchQueueTimeoutError,
  MAX_DISPATCH_DEPTH,
  type DispatchDepth,
  type DispatchSlot,
} from "./dispatch-pool.js";
import {
  AGENT_SLUG_PATTERN,
  type ActingScope,
  canDelegateTo,
  currentAgentSlug,
  requireActingScope,
} from "./agent-admin.js";
import { DISPATCH_TRIGGER_KIND, isRecord } from "./common.js";
import {
  DISPATCH_THREAD_ID_PATTERN,
  prepareDispatchConversation,
  withDispatchConversation,
} from "./dispatch-conversations.js";

import { createDispatchProgress, dispatchProgressSchema, type DispatchProgress } from "./dispatch-progress.js";

export const AGENT_RUN_TOOL_ID = "agent_run";

/**
 * How deep a dispatch chain may grow. Depth 0 is a run started by a person
 * (chat, task, channel); a dispatched run executes at depth 1 and may dispatch
 * once more (depth 2), which is the floor for "coordinator fans out to
 * workers". A run at the cap can still do everything except dispatch — the
 * guard exists so a mis-prompted roster can't turn the run queue into a fork
 * bomb, not to stop legitimate delegation.
 */
export { MAX_DISPATCH_DEPTH };

/** Longest result text a dispatch returns — the TAIL is kept, since a
 * truncated answer's ending (totals, conclusions, "done") is worth more than
 * its opening. */
export const MAX_RESULT_TEXT_CHARS = 6_000;

/** Longest roster a denial message spells out; the remainder is counted. */
export const MAX_DISPATCH_ROSTER_ENTRIES = 40;

export type DispatchRosterEntry = { slug: string; name: string | null; description: string | null };

/**
 * The live agents the acting user may dispatch to, minus the caller itself:
 * the same gate `agent_run` applies to its target, run over the whole fleet.
 * Sorted by slug so the list reads the same on every call. Pure over the
 * registry map so the tests can pin it.
 *
 * Exists because a plain agent has no other way to learn a teammate's slug.
 * `agent_run` is a baseline tool every agent carries, but `agent_list` is
 * admin-only (hidden from the picker and refused by self_update) and
 * `project_member_list` only exists inside a Project. Meanwhile the composer
 * sends "@Lark スペシャリスト" as plain text, so the model was left guessing
 * slugs from display names (`lark-specialist` for `lark-7310b81e`) — and every
 * guess dead-ended. `agent_directory` below serves this same list as a lookup,
 * and `agent_run`'s refusals still spell it out.
 */
export function dispatchableAgents(
  scope: ActingScope,
  actingUserId: string | undefined,
  callerSlug: string | null,
  live: ReadonlyMap<string, unknown>,
): DispatchRosterEntry[] {
  const entries: DispatchRosterEntry[] = [];
  for (const [slug, agent] of live) {
    if (slug === callerSlug) continue;
    if (!canDelegateTo(scope, slug, actingUserId)) continue;
    // A built Mastra Agent exposes its display name as a public `name`
    // field; anything else in the registry (the tests stub it) has none.
    const name = isRecord(agent) && typeof agent.name === "string" ? agent.name.trim() : "";
    entries.push({ slug, name: name || null, description: agentDescriptionOf(agent) });
  }
  return entries.sort((a, b) => a.slug.localeCompare(b.slug));
}

/** Longest description `agent_directory` returns for one agent. */
export const MAX_DIRECTORY_DESCRIPTION_CHARS = 200;

/**
 * An agent's stored one-line description, the first line only and capped:
 * it says what the agent is for, which is all a dispatcher needs to choose.
 * A built Mastra Agent answers `getDescription()`; a stub may carry a plain
 * `description` field.
 */
function agentDescriptionOf(agent: unknown): string | null {
  if (!isRecord(agent)) return null;
  let raw: unknown = null;
  try {
    raw = typeof agent.getDescription === "function" ? (agent.getDescription as () => unknown)() : agent.description;
  } catch {
    raw = null;
  }
  if (typeof raw !== "string") return null;
  const line = raw.trim().split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (!line) return null;
  return line.length > MAX_DIRECTORY_DESCRIPTION_CHARS
    ? `${line.slice(0, MAX_DIRECTORY_DESCRIPTION_CHARS - 1)}…`
    : line;
}

/** One sentence naming the dispatchable agents as `slug (name)` pairs. */
export function formatDispatchRoster(entries: readonly DispatchRosterEntry[]): string {
  if (entries.length === 0) return "There is no other agent you can dispatch to right now.";
  const shown = entries
    .slice(0, MAX_DISPATCH_ROSTER_ENTRIES)
    .map((entry) => (entry.name ? `${entry.slug} (${entry.name})` : entry.slug));
  const rest = entries.length - shown.length;
  return `Agents you can dispatch to, as slug (name): ${shown.join(", ")}${
    rest > 0 ? `, and ${rest} more` : ""
  }.`;
}

export const AGENT_DIRECTORY_TOOL_ID = "agent_directory";

/** Most agents one `agent_directory` answer lists; `total` still counts them all. */
export const MAX_DIRECTORY_ENTRIES = 100;

export type AgentDirectoryAnswer = {
  agents: DispatchRosterEntry[];
  total: number;
  note?: string;
};

/**
 * The pure core of `agent_directory`: narrow the dispatchable list by `query`.
 * Case-insensitive, over slug, name and description. When no agent holds the
 * whole query, agents matching any of its words come back, most words first.
 * When nothing matches at all, the whole list comes back with a note: an
 * empty answer is what sends a model back to guessing a slug.
 */
export function agentDirectoryAnswer(
  entries: readonly DispatchRosterEntry[],
  query: string | null | undefined,
): AgentDirectoryAnswer {
  const cap = (list: readonly DispatchRosterEntry[], note?: string): AgentDirectoryAnswer => {
    const notes = [note];
    if (list.length > MAX_DIRECTORY_ENTRIES) {
      notes.push(`Showing the first ${MAX_DIRECTORY_ENTRIES} of ${list.length}; pass a query to narrow the list.`);
    }
    const joined = notes.filter(Boolean).join(" ");
    return { agents: list.slice(0, MAX_DIRECTORY_ENTRIES), total: list.length, ...(joined ? { note: joined } : {}) };
  };
  if (entries.length === 0) return { agents: [], total: 0, note: "There is no other agent you can hand work to right now." };
  const needle = query?.trim().toLowerCase() ?? "";
  if (!needle) return cap(entries);
  const haystack = (entry: DispatchRosterEntry) =>
    [entry.slug, entry.name ?? "", entry.description ?? ""].join("\n").toLowerCase();
  const whole = entries.filter((entry) => haystack(entry).includes(needle));
  if (whole.length > 0) return cap(whole);
  const words = needle.split(/\s+/).filter(Boolean);
  const scored = entries
    .map((entry) => ({ entry, hits: words.filter((word) => haystack(entry).includes(word)).length }))
    .filter((item) => item.hits > 0)
    .sort((a, b) => b.hits - a.hits || a.entry.slug.localeCompare(b.entry.slug));
  if (scored.length > 0) return cap(scored.map((item) => item.entry));
  return cap(
    entries,
    `No agent matched "${query?.trim()}", so this is everyone you can hand work to. Pick from it by name and description; never make up a slug.`,
  );
}

/**
 * The lookup half of `agent_run`: the agents it will accept, with what each
 * is for. Not stored in any agent's tool_names and not in the catalog: the
 * per-turn tool builder adds it wherever `agent_run` is offered
 * (`withAgentDirectory`), so it reaches exactly the agents, surfaces and
 * people that may dispatch, and nobody else. It reads the same gate as
 * `agent_run` and shows no instructions or settings, unlike the admin-only
 * `agent_list`.
 *
 * Added after Ivy (AI 検索分析) on one agent computer, asked to find a brand's
 * competitors, dispatched to `research-assistant`: no such agent existed. It
 * carried neither lookup tool, and agent_run's own description used
 * 'research-assistant' as its example slug (2026-12-08).
 */
export const agentDirectoryTool = createTool({
  id: AGENT_DIRECTORY_TOOL_ID,
  description:
    "List the other agents on this agent computer you can hand work to with agent_run: each one's slug (the id agent_run takes), name and one-line description of what it does. Pass `query` with the job in a word or two, in any language ('research', 'Lark', '画像'), to narrow the list. Read-only: it runs nothing and shows no agent's instructions or settings. Call it before agent_run whenever you don't already have the exact slug from the user or another tool — never make up a slug from a name or a role.",
  inputSchema: z.object({
    query: z
      .string()
      .nullish()
      .describe(
        "Optional case-insensitive filter over slug, name and description — the job in a word or two. Omit to list everyone you can hand work to.",
      ),
  }),
  outputSchema: z.object({
    agents: z.array(
      z.object({
        slug: z.string(),
        name: z.string().nullable(),
        description: z.string().nullable(),
      }),
    ),
    total: z.number(),
    note: z.string().optional(),
  }),
  execute: async (input, context) => {
    const env = loadEnv();
    const reader = contextReader(context);
    const actingUserId = reader?.get("user_id") as string | undefined;
    const scope = await requireActingScope(AGENT_DIRECTORY_TOOL_ID, env, actingUserId);
    const entries = dispatchableAgents(scope, actingUserId, currentAgentSlug(context), listLiveAgents());
    return agentDirectoryAnswer(entries, input.query);
  },
});

/**
 * Adds the directory to a turn's tools exactly when `agent_run` is among
 * them. Call it after every cut (visitor, member-only) so the lookup never
 * outlives the tool it serves.
 */
export function withAgentDirectory<T>(tools: Record<string, T>, directory: T): Record<string, T> {
  if (!(AGENT_RUN_TOOL_ID in tools)) return tools;
  tools[AGENT_DIRECTORY_TOOL_ID] = directory;
  return tools;
}


/**
 * Identity keys copied from the dispatching turn into the child run, so the
 * child's tools resolve the same acting user (scoping, audit, approvals).
 * The child's per-turn prompt renders these as `on_behalf_of` in the Dispatch
 * context block — the authority the run acts under — while the block's sender
 * is the dispatching agent itself (`agent_run_parent_agent`/`_name` below).
 * Everything else in the parent context (attachments, delegation payloads,
 * task ids) is deliberately NOT forwarded: the child gets a clean context
 * that describes ITS run.
 */
const FORWARDED_CONTEXT_KEYS = [
  "tenant_id",
  "user_id",
  "user_email",
  "caller_email",
  "caller_name",
  "locale",
  // A phone caller's request stays gated in whoever it is delegated to
  // (caller-origin.ts) — otherwise delegating would be the way around it.
  CALL_ORIGIN_CONTEXT_KEY,
  // Same for a visitor on a public address (visitor-turn.ts).
  VISITOR_TURN_CONTEXT_KEY,
] as const;

type ContextReader = { get: (key: string) => unknown } | undefined;

function contextReader(context: unknown): ContextReader {
  if (!isRecord(context)) return undefined;
  const rc = context.requestContext;
  if (!isRecord(rc) || typeof rc.get !== "function") return undefined;
  return rc as { get: (key: string) => unknown };
}

/** The dispatch depth stamped on the calling turn, 0 when absent/garbled. */
export function dispatchDepthOf(reader: ContextReader): number {
  const raw = reader?.get("agent_run_depth");
  const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : 0;
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * The child run's requestContext: forwarded identity, the conversation's thread id, and
 * the dispatch markers (`trigger_kind`, depth, parent slug) that the depth
 * guard reads back. Pure so the tests can pin the exact shape.
 */
export function buildDispatchContext(input: {
  reader: ContextReader;
  parentSlug: string | null;
  threadId: string;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of FORWARDED_CONTEXT_KEYS) {
    const value = input.reader?.get(key);
    if (typeof value === "string" && value.length > 0) out[key] = value;
  }
  // The conversation belongs to the acting user who asked for the dispatch:
  // owner and caller are the same person on every dispatched run.
  if (typeof out.user_id === "string") out.owner_user_id = out.user_id;
  if (typeof out.caller_email === "string") out.owner_email = out.caller_email;
  if (typeof out.caller_name === "string") out.owner_name = out.caller_name;
  out.session_id = input.threadId;
  out.trigger_kind = DISPATCH_TRIGGER_KIND;
  // A dispatch from a group conversation stays in that conversation's files:
  // otherwise the child, scoped to the asker, could carry their personal
  // files back into the group (workspace-scope.ts).
  const parentScope = workspaceScopeFor(input.reader);
  if (parentScope.kind === "conversation") {
    out[WORKSPACE_CONVERSATION_CONTEXT_KEY] = parentScope.conversation;
  }
  out.agent_run_depth = dispatchDepthOf(input.reader) + 1;
  if (input.parentSlug) out.agent_run_parent_agent = input.parentSlug;
  // The parent's display name, published into its own turn context by the
  // prompt assembly (`agent_name`, next to `agent_slug`). The child's Dispatch
  // context block names the dispatcher with it; slug-only when absent.
  const parentName = input.reader?.get("agent_name");
  if (typeof parentName === "string" && parentName.length > 0) {
    out.agent_run_parent_agent_name = parentName;
  }
  return out;
}

type AnswerPiece = { kind: "tool" | "text"; seq: number; text: string };

/**
 * The "answer" policy for the inline stream collector: everything said after
 * the run's last tool call — falling back to the last text block when a run
 * ends on a tool call — because trailing prose is the reply, while earlier
 * blocks are narration between steps. Overlong answers keep the TAIL, since a
 * truncated answer's ending (totals, conclusions, "done") is worth more than
 * its opening.
 */
function answerFromPieces(pieces: AnswerPiece[]): string | null {
  pieces.sort((a, b) => a.seq - b.seq);
  const lastTool = pieces.map((p) => p.kind).lastIndexOf("tool");
  let answer = pieces
    .slice(lastTool + 1)
    .map((p) => p.text)
    .join("\n\n");
  if (!answer) {
    const lastText = pieces.filter((p) => p.kind === "text").at(-1);
    answer = lastText?.text ?? "";
  }
  if (!answer) return null;
  return answer.length > MAX_RESULT_TEXT_CHARS ? answer.slice(-MAX_RESULT_TEXT_CHARS) : answer;
}

/**
 * Incremental answer assembly over a live agent stream — the inline dispatch
 * lane. Text arrives as `text-start … text-delta* … text-end` blocks keyed by
 * a provider message id that is REUSED across blocks, so blocks are closed on
 * `text-end` (or on a reused id's next `text-start`) rather than keyed once;
 * chunk order stands in for event seq.
 */
export function createAnswerCollector(): {
  onChunk: (value: unknown) => void;
  answer: () => string | null;
} {
  const pieces: AnswerPiece[] = [];
  const open = new Map<string, { seq: number; parts: string[] }>();
  let seq = 0;

  const flush = (id: string) => {
    const block = open.get(id);
    if (!block) return;
    open.delete(id);
    const text = block.parts.join("").trim();
    if (text) pieces.push({ kind: "text", seq: block.seq, text });
  };

  return {
    onChunk(value: unknown): void {
      seq += 1;
      if (!isRecord(value) || typeof value.type !== "string") return;
      const payload = isRecord(value.payload) ? value.payload : {};
      const id = typeof payload.id === "string" ? payload.id : null;
      if (value.type === "tool-call") {
        pieces.push({ kind: "tool", seq, text: "" });
      } else if (value.type === "text-start" && id) {
        flush(id);
        open.set(id, { seq, parts: [] });
      } else if (value.type === "text-delta" && id) {
        const text = typeof payload.text === "string" ? payload.text : "";
        if (!text) return;
        const block = open.get(id) ?? { seq, parts: [] };
        block.parts.push(text);
        open.set(id, block);
      } else if (value.type === "text-end" && id) {
        flush(id);
      }
    },
    answer(): string | null {
      for (const id of [...open.keys()]) flush(id);
      return answerFromPieces(pieces);
    },
  };
}

const runStatusSchema = z.enum(["succeeded", "failed", "cancelled"]);

/**
 * Guidance the model reads next to each outcome. The voice matters as much as
 * the fact: the user should hear one teammate passing on another's work
 * ("Kai found…"), never status enums or tool names — those are plumbing, and
 * surfacing them is the exact UX the inline dispatch exists to avoid.
 */
function statusNote(input: { status: string; agent: string }): string {
  const { status, agent } = input;
  switch (status) {
    case "succeeded":
      return `'${agent}' replied — this turn finished, but the task may still need work. Read result_text: answer clarification questions from the context you already have, review drafts and evidence, and send concrete feedback or the next step with agent_run using the returned thread_id. Keep collaborating in this turn until the user's goal is met; involve the user only for missing information, a decision or permission you cannot resolve. Once the work is ready, relay the findings in your own words and credit the agent by name. Never show the user statuses, thread ids or tool names.`;
    case "failed":
      return `'${agent}' hit a problem and couldn't finish — see error. Follow the error's guidance; do not repeat an action whose outcome is uncertain. When a corrected prompt can help, continue with this agent using the returned thread_id; omit thread_id if you choose another agent. Nothing retries automatically. Explain any unresolved blocker plainly without statuses or tool names.`;
    case "cancelled":
      // The user pressed Stop. Left vaguer than this, models reflexively
      // re-dispatch — which is the one thing someone who just stopped the
      // work does not want.
      return `The user STOPPED this task — '${agent}' did not finish, and result_text is at best partial. Do NOT dispatch it again on your own. Tell the user plainly that the task was stopped, say what (if anything) came back before it was, and ask what they want to do next.`;
    default:
      return "";
  }
}

/** The parent turn's abort signal, when the tool context carries one (see
 * makeCoreTool's execution context) — cancelling the calling run must tear
 * down the inline child with it. */
function abortSignalOf(context: unknown): AbortSignal | undefined {
  if (!isRecord(context)) return undefined;
  return context.abortSignal instanceof AbortSignal ? context.abortSignal : undefined;
}

/** Error text off an agent-stream `error` chunk; null when unreadable. */
function chunkErrorMessage(value: unknown): string | null {
  if (!isRecord(value)) return null;
  const payload = isRecord(value.payload) ? value.payload : value;
  const error = isRecord(payload.error) ? payload.error : null;
  const first = [error?.message, payload.message, payload.error].find(
    (candidate) => typeof candidate === "string" && candidate.length > 0,
  );
  return typeof first === "string" ? first : null;
}

/**
 * Why a dispatch cannot sit on a human approval: approval prompts render in
 * the surface the run belongs to (a chat run's approval card, a scheduled
 * run's approvals-inbox entry), and a dispatched child has neither — its
 * suspension would wait forever with nothing rendered anywhere. Failing fast
 * with a route to the approval keeps the work reachable.
 */
function inlineApprovalError(agent: string): string {
  return (
    `'${agent}' stopped at a tool call that needs a person's approval, which a dispatched run cannot wait on. ` +
    `The work has to happen where the approval can be granted: tell the user to send this task to '${agent}' ` +
    `directly in that agent's own chat, where the approval prompt will appear.`
  );
}

type InlineOutcome = {
  progress: DispatchProgress;
  status: "succeeded" | "failed" | "cancelled";
  resultText: string | null;
  error: string | null;
};

/**
 * The chunk type carried on `writer.write(...)` output, and the marker that
 * tells the control plane one of those chunks is ours. Everything else on
 * the parent's stream during a dispatch is the parent's own turn.
 */
export const DISPATCH_PROGRESS_MARKER = "funfo_dispatch_progress";

/**
 * Live dispatches, keyed by dispatch id, so `POST /admin/agent-run/:id/cancel`
 * can abort ONE teammate's work without touching the turn that asked for it.
 *
 * Deliberately in-memory and per-process, matching what the thing it holds is
 * worth: a dispatch lives entirely inside one tool call on one box. If the
 * runtime restarts, the call it belonged to died with it and there is nothing
 * left to cancel.
 */
const liveDispatches = new Map<string, AbortController>();

/**
 * Abort one in-flight dispatch. Returns false when the id is unknown — it
 * already finished, or never ran here.
 *
 * The child sees an abort, `runInlineDispatch` returns `cancelled`, and the
 * PARENT's turn continues with that as the tool result: this drops a sub-task,
 * it does not stop the run that asked for it (the composer's Stop does that,
 * and reaches the child through `parentSignal`).
 */
export function cancelDispatch(dispatchId: string): boolean {
  const controller = liveDispatches.get(dispatchId);
  if (!controller) return false;
  controller.abort();
  return true;
}

/** Live dispatch ids — the cancel route's 404 body, and a test seam. */
export function liveDispatchIds(): string[] {
  return [...liveDispatches.keys()];
}

/**
 * The progress channel for a dispatch.
 *
 * `writer.write(...)` puts a `tool-output` chunk on the PARENT's stream
 * already stamped with the parent's `toolCallId` — which is the id the chat
 * client keys its tool card by, so the update lands on the right card with no
 * correlation work at either end. The runtime persists every chunk to the
 * durable run log on the way past, so progress survives a refresh for free.
 *
 * `progress` is the bounded activity snapshot also returned in the final
 * result, so the committed transcript keeps its steps and timing. The web
 * localizes tool identities using the group card's label helpers. `step_args`
 * stays on live updates for older control planes; it is never saved in the
 * activity summary or rendered by the current DM card.
 */
function dispatchProgressWriter(context: unknown): (payload: Record<string, unknown>) => void {
  const writer = isRecord(context) ? context.writer : undefined;
  const write =
    isRecord(writer) && typeof writer.write === "function"
      ? (writer.write as (data: unknown) => Promise<void>).bind(writer)
      : null;
  // The turn's live card (a project discussion, a group, Lark) draws this
  // call's step, so it shows how far the teammate has got. Web chat draws the
  // written progress instead.
  const requestContext = isRecord(context)
    ? (context.requestContext as Parameters<typeof noteLiveCardDelegation>[0])
    : undefined;
  const agent = isRecord(context) && isRecord(context.agent) ? context.agent : null;
  const toolCallId = typeof agent?.toolCallId === "string" ? agent.toolCallId : null;
  return (payload) => {
    if (toolCallId) {
      noteLiveCardDelegation(requestContext, toolCallId, {
        queued: payload.phase === "queued",
        tool: typeof payload.tree_step === "string" ? payload.tree_step : null,
        steps: typeof payload.tree_steps === "number" ? payload.tree_steps : 0,
      });
    }
    // Progress is decoration on someone else's turn: a failed write must
    // never take down the dispatch it is describing.
    if (write) void write({ [DISPATCH_PROGRESS_MARKER]: true, ...payload }).catch(() => undefined);
  };
}

/** How often a nested dispatch's progress is passed up to the parent's card. */
const NESTED_REPORT_INTERVAL_MS = 2_000;

/**
 * Progress one of the child's OWN dispatches reported, off the child's stream
 * (its `agent_run` call's writer output). Older agent computers send no tree
 * fields, so the step count and step fall back to the plain ones.
 */
export function nestedProgressOfChunk(
  value: unknown,
): { dispatchId: string; treeSteps: number; treeStep: string | null } | null {
  if (!isRecord(value) || value.type !== "tool-output") return null;
  const payload = isRecord(value.payload) ? value.payload : value;
  const output = isRecord(payload.output) ? payload.output : null;
  if (!output || output[DISPATCH_PROGRESS_MARKER] !== true) return null;
  const dispatchId = typeof output.dispatch_id === "string" && output.dispatch_id ? output.dispatch_id : null;
  if (!dispatchId) return null;
  const count = [output.tree_steps, output.step_index].find(
    (n): n is number => typeof n === "number" && Number.isFinite(n),
  );
  const step = [output.tree_step, output.step].find((s): s is string => typeof s === "string" && s.length > 0);
  return { dispatchId, treeSteps: Math.max(0, Math.floor(count ?? 0)), treeStep: step ?? null };
}

/**
 * Run the dispatched agent IN-PROCESS, inside the calling turn's tool call —
 * the "asking a teammate and watching them work" lane, and since the
 * background lane's removal the ONLY lane. The child takes a dispatch-pool
 * slot, with capacity reserved for nested work, but no background-run slot.
 * It inherits the calling run's durability (chat runs survive viewer
 * disconnects and resume at a cursor), and aborting the
 * parent aborts the child. The trade-offs, accepted for parity with the
 * framework's native subagent delegation (which runs the same way): no run
 * record — nothing for the audit pages to see. A suspension (human approval)
 * cannot be resumed without a record, so it fails fast with
 * guidance to the approval surface instead of hanging.
 */
async function runInlineDispatch(input: {
  child: unknown;
  agentSlug: string;
  prompt: string;
  maxSteps?: number | null;
  threadId: string;
  resource: string;
  dispatchContext: Record<string, unknown>;
  parentSignal?: AbortSignal;
  dispatchId: string;
  /** The calling turn, for the pool's per-turn width (dispatch-pool.ts). */
  turnKey: string;
  depth: DispatchDepth;
  onProgress: (payload: Record<string, unknown>) => void;
}): Promise<InlineOutcome> {
  const progress = createDispatchProgress();
  const finish = (outcome: Omit<InlineOutcome, "progress">): InlineOutcome => ({
    ...outcome,
    progress: progress.snapshot(true),
  });
  // The child's own tool calls, and the whole tree below this dispatch: what
  // each of the child's own dispatches last reported, and the newest step
  // anywhere in it. A child that hands its work on (Sam → Project Manager →
  // helpers) makes no tool call of its own while its helpers work, so without
  // the tree the card above would sit still, and its turn's silence watchdog
  // would stop a run that is busy.
  let steps = 0;
  const nestedSteps = new Map<string, number>();
  let treeStep: string | null = null;
  let lastStepArgs: Record<string, unknown> | null = null;
  let lastNestedReport = 0;
  const treeSteps = () => steps + [...nestedSteps.values()].reduce((sum, n) => sum + n, 0);
  const report = (payload: Record<string, unknown>) =>
    input.onProgress({ ...payload, progress: progress.snapshot(), tree_steps: treeSteps(), tree_step: treeStep });
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  if (input.parentSignal?.aborted) controller.abort();
  input.parentSignal?.addEventListener("abort", onParentAbort);
  // Registered BEFORE the pool, so a queued dispatch can be stopped from its
  // card exactly like a running one.
  liveDispatches.set(input.dispatchId, controller);

  // A slot in the bounded pool. Waiting is announced on the card ("waiting
  // for a free slot") so a queued teammate never looks like a stuck one, and
  // the wait ends the moment the parent stops or the card's Stop is pressed.
  let slot: DispatchSlot;
  try {
    slot = await dispatchPool().acquire({
      turnKey: input.turnKey,
      depth: input.depth,
      signal: controller.signal,
      onQueued: (info) =>
        report({
          dispatch_id: input.dispatchId,
          agent: input.agentSlug,
          step: null,
          step_index: 0,
          phase: "queued",
          queue_position: info.position,
          queue_reason: info.reason,
        }),
    });
  } catch (error) {
    input.parentSignal?.removeEventListener("abort", onParentAbort);
    liveDispatches.delete(input.dispatchId);
    if (isAbortError(error)) return finish({ status: "cancelled", resultText: null, error: null });
    return finish({
      status: "failed",
      resultText: null,
      error:
        error instanceof DispatchQueueTimeoutError
          ? busyError(input.agentSlug, error.waitedMs)
          : error instanceof Error
            ? error.message
            : String(error),
    });
  }

  // Announced before the first chunk, not after it: this is what puts the
  // Stop control on screen, and the moment a teammate is most likely to be
  // stuck (a cold model call, a slow first tool) is exactly when there are
  // no chunks yet.
  report({
    dispatch_id: input.dispatchId,
    agent: input.agentSlug,
    step: null,
    step_index: 0,
    phase: "running",
  });

  const collector = createAnswerCollector();
  try {
    const streamer = input.child as {
      stream: (
        messages: unknown,
        options?: Record<string, unknown>,
      ) => Promise<{ fullStream?: ReadableStream<unknown> }>;
    };
    // Mirrors the background runner's stream call (background-runs.ts): plain
    // runtimeContext, RequestContext-wrapped requestContext, explicit memory
    // thread/resource. The child's own defaultOptions (uncapped steps, reasoning
    // keepalive, context limiter) merge in exactly as they do on every lane.
    const result = await streamer.stream([{ role: "user", content: input.prompt }], {
      ...(typeof input.maxSteps === "number" ? { maxSteps: input.maxSteps } : {}),
      // Same per-turn clock the background runner attaches (background-runs.ts).
      context: [formatClockContextMessage(Date.now())],
      memory: { thread: input.threadId, resource: input.resource },
      requestContext: toRequestContext(input.dispatchContext),
      runtimeContext: input.dispatchContext,
      abortSignal: controller.signal,
    });
    if (!result.fullStream) {
      return finish({
        status: "failed",
        resultText: null,
        error: `'${input.agentSlug}' returned no stream — the dispatch could not run.`,
      });
    }
    const reader = result.fullStream.getReader();
    // Racing the read against the abort is the whole point: `reader.read()`
    // parks until the child produces its NEXT chunk, so a cancel arriving
    // while the teammate is mid-model-call would otherwise not be noticed
    // until that call returns — tens of seconds later, or never. Passing
    // `abortSignal` into `stream()` is not enough on its own; the background
    // runner keeps its own `cancelledRuns` check between reads for exactly
    // this reason ("even if the abort hasn't yet propagated through Mastra's
    // internal stream"). This is that check, in promise form.
    const abortLost = new Promise<never>((_, reject) => {
      const fail = () =>
        reject(Object.assign(new Error("dispatch cancelled"), { name: "AbortError" }));
      if (controller.signal.aborted) fail();
      else controller.signal.addEventListener("abort", fail, { once: true });
    });
    try {
      for (;;) {
        const { value, done } = await Promise.race([reader.read(), abortLost]);
        if (done) break;
        collector.onChunk(value);
        const progressChanged = progress.onChunk(value);
        const type = isRecord(value) && typeof value.type === "string" ? value.type : null;
        if (type === "tool-call") {
          steps += 1;
          treeStep = toolNameOfChunk(value) ?? treeStep;
          const stepArgs = stepArgsOfChunk(value);
          lastStepArgs = stepArgs ?? null;
          report({
            dispatch_id: input.dispatchId,
            agent: input.agentSlug,
            step: toolNameOfChunk(value),
            step_index: steps,
            ...(stepArgs ? { step_args: stepArgs } : {}),
          });
        }
        if (progressChanged && type !== "tool-call") {
          report({
            dispatch_id: input.dispatchId,
            agent: input.agentSlug,
            step: progress.snapshot().steps.at(-1)?.tool ?? null,
            step_index: steps,
          });
        }
        // One of the child's own dispatches moved: pass it up, at most every
        // couple of seconds. The step stays the child's own (with its args),
        // which is what web chat's teammate card shows; the tree fields are
        // what a project or group card counts.
        const nested = nestedProgressOfChunk(value);
        if (nested) {
          nestedSteps.set(nested.dispatchId, nested.treeSteps);
          if (nested.treeStep) treeStep = nested.treeStep;
          const now = Date.now();
          if (now - lastNestedReport >= NESTED_REPORT_INTERVAL_MS) {
            lastNestedReport = now;
            report({
              dispatch_id: input.dispatchId,
              agent: input.agentSlug,
              step: progress.snapshot().steps.at(-1)?.tool ?? null,
              step_index: steps,
              ...(lastStepArgs ? { step_args: lastStepArgs } : {}),
            });
          }
        }
        if (type === "error") {
          return finish({
            status: "failed",
            resultText: collector.answer(),
            error: chunkErrorMessage(value) ?? "the dispatched agent's stream emitted an error",
          });
        }
        if (type === "tool-call-approval" || type === "tool-call-suspended") {
          await reader.cancel().catch(() => undefined);
          controller.abort();
          return finish({
            status: "failed",
            resultText: collector.answer(),
            error: inlineApprovalError(input.agentSlug),
          });
        }
      }
    } finally {
      // `cancel()` tells the producer to stop; `releaseLock` alone just walks
      // away and leaves the teammate talking to an empty room.
      if (controller.signal.aborted) await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
    // Reaching here means the stream ENDED, not that the work finished. An
    // abort can close the stream cleanly rather than erroring it, so without
    // this check a stopped dispatch reports `succeeded` with no answer — the
    // card renders "finished the task" and the caller tells the user their
    // teammate "returned no verifiable result", when in fact the user stopped
    // it themselves. The signal is the only honest witness.
    if (controller.signal.aborted) {
      return finish({ status: "cancelled", resultText: collector.answer(), error: null });
    }
    return finish({ status: "succeeded", resultText: collector.answer(), error: null });
  } catch (error) {
    if (isAbortError(error)) {
      return finish({ status: "cancelled", resultText: collector.answer(), error: null });
    }
    return finish({
      status: "failed",
      resultText: collector.answer(),
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    slot.release();
    input.parentSignal?.removeEventListener("abort", onParentAbort);
    liveDispatches.delete(input.dispatchId);
  }
}

/** The failed-dispatch error when the pool stayed full for the whole wait. */
export function busyError(agentSlug: string, waitedMs: number): string {
  const minutes = Math.max(1, Math.round(waitedMs / 60_000));
  return `agent_run: this agent computer is busy — '${agentSlug}' waited ${minutes} min for a free dispatch slot and none opened. Try again in a moment, or do the work in this turn.`;
}

/** The tool id off a child `tool-call` chunk, in either chunk shape. */
export function toolNameOfChunk(value: unknown): string | null {
  if (!isRecord(value)) return null;
  const payload = isRecord(value.payload) ? value.payload : value;
  const name = payload.toolName ?? payload.tool_name ?? payload.name;
  return typeof name === "string" && name.length > 0 ? name : null;
}

/**
 * The arg keys worth showing on a live progress chip — the same identifying
 * fields the control plane's one-line tool summary reads (path, query, slug,
 * …), so "Write File" can become "Write File · outputs/report.csv". An
 * allowlist, not the full args: a `write_file` call carries the whole file
 * body, and progress updates are persisted to the run log on the way past.
 */
const STEP_ARG_KEYS = [
  "agent_slug",
  "slug",
  "agentSlug",
  "skillId",
  "skill_id",
  "scope",
  "thread_id",
  "threadId",
  "path",
  "file_path",
  "filePath",
  "query",
  "q",
  "url",
] as const;

/** Longest single arg value forwarded on a progress update. */
const MAX_STEP_ARG_CHARS = 200;

/**
 * The chip-worthy subset of a child `tool-call` chunk's args, in either chunk
 * shape; null when the chunk carries none of the allowlisted keys.
 */
export function stepArgsOfChunk(value: unknown): Record<string, string> | null {
  if (!isRecord(value)) return null;
  const payload = isRecord(value.payload) ? value.payload : value;
  const args = isRecord(payload.args) ? payload.args : null;
  if (!args) return null;
  const out: Record<string, string> = {};
  for (const key of STEP_ARG_KEYS) {
    const raw = args[key];
    if (typeof raw !== "string" || raw.length === 0) continue;
    out[key] = raw.length > MAX_STEP_ARG_CHARS ? `${raw.slice(0, MAX_STEP_ARG_CHARS)}…` : raw;
  }
  return Object.keys(out).length > 0 ? out : null;
}

export const agentRunTool = createTool({
  id: AGENT_RUN_TOOL_ID,
  description:
    "Work with ANOTHER agent on this agent computer over as many exchanges as the task needs. Each call waits for ONE reply and returns result_text plus a reusable thread_id. For substantial or ambiguous work, start with a focused question, proposal or first draft, review what comes back, then send concrete feedback, answers or the next step using that thread_id. A reply can be a checkpoint or a clarification question, not a finished deliverable. Keep collaborating within your current turn until the user's goal is met or you need information or a decision only the user can provide. Simple lookups may take one exchange; do not add empty review rounds. Find the right agent first: use the slug the user gave you, or look it up with agent_directory (every agent you can hand work to, with what each does; its query answers which agent handles a topic) — inside a Project, project_member_list names its members. A slug is the id those tools return, never a display name, and never one you make up from a name or a role: if a slug is refused, the error lists every agent you may dispatch to, so retry with an exact slug from it. You may only call agents the acting user is allowed to chat with, and never yourself. Omit thread_id to start: the first prompt must stand alone with the goal, facts, constraints and expected reply because the other agent cannot see your conversation. For follow-ups, pass the returned thread_id with the same slug: the other agent retains that conversation's history and local files, so send only new information and feedback. This thread belongs to the same acting user, agent pair and originating chat; never borrow one from elsewhere. File handoff between agents goes through Drive: drive_upload a local file and pass its driveObjectId for the other agent to drive_download, or reuse an existing attachment's id. Ask for output files back as driveObjectIds. When the work is ready, relay the findings in your own words and credit the agent by name; never show thread ids, statuses or tool names. A tool that requires a person's approval cannot suspend here: follow the error's guidance to that agent's own chat.",
  inputSchema: z.object({
    slug: z
      .string()
      .regex(AGENT_SLUG_PATTERN)
      .describe("Slug of the agent to run: from the user, agent_directory or project_member_list, never made up."),
    prompt: z
      .string()
      .min(1)
      .describe(
        "First exchange: the goal, needed facts and Drive file ids, constraints, and a useful first checkpoint. Follow-up: answers, specific feedback or the next step; prior exchanges are already in this conversation's history.",
      ),
    thread_id: z
      .string()
      .regex(DISPATCH_THREAD_ID_PATTERN)
      .nullish()
      .describe(
        "Conversation id returned by a previous agent_run to this same agent in this chat. Reuse it for clarification, feedback and next steps. Omit to start a separate conversation.",
      ),
    max_steps: z
      .number()
      .int()
      .min(1)
      .nullish()
      .describe(
        "Optional cap on the run's agentic steps (tool calls + replies). Omit for the default — no cap, the run takes as many steps as the task needs; set low (5-20) for small lookups so a confused run stops early.",
      ),
  }),
  outputSchema: z.object({
    agent: z.string(),
    thread_id: z.string(),
    status: runStatusSchema,
    result_text: z.string().nullable(),
    progress: dispatchProgressSchema,
    error: z.string().nullable(),
    note: z.string(),
  }),
  execute: async (input, context) => {
    const env = loadEnv();
    const target = input.slug?.trim();
    if (!target) throw new Error("agent_run requires slug (see agent_directory).");
    const prompt = input.prompt?.trim();
    if (!prompt) throw new Error("agent_run requires a non-empty prompt.");
    const continuingThreadId = input.thread_id?.trim();
    if (continuingThreadId && !DISPATCH_THREAD_ID_PATTERN.test(continuingThreadId)) {
      throw new Error("agent_run: thread_id must be a conversation id returned by this tool.");
    }

    const callerSlug = currentAgentSlug(context);
    if (callerSlug && target === callerSlug) {
      throw new Error(
        "agent_run: an agent cannot dispatch itself — do the work in this turn, or pick another agent from agent_directory.",
      );
    }

    const reader = contextReader(context);
    const depth = dispatchDepthOf(reader);
    if (depth >= MAX_DISPATCH_DEPTH) {
      throw new Error(
        `agent_run: this run is already ${depth} dispatches deep — the chain stops here. Do the remaining work yourself and put the answer in your reply.`,
      );
    }

    // Run access, not config visibility: dispatching hands the agent work and
    // reads its output, so the gate is the same one subagent attachment uses.
    const actingUserId = reader?.get("user_id") as string | undefined;
    const scope = await requireActingScope(AGENT_RUN_TOOL_ID, env, actingUserId);
    const roster = () =>
      formatDispatchRoster(dispatchableAgents(scope, actingUserId, callerSlug, listLiveAgents()));
    if (!canDelegateTo(scope, target, actingUserId)) {
      // A member's scope is a plain allow-list, so a misspelled slug fails the
      // gate exactly like another member's private agent does. Telling the two
      // apart matters: "private" sent users off to share an agent they already
      // owned, when the slug was simply guessed from its display name.
      if (!getLiveAgent(target)) {
        throw new Error(
          `agent_run: no agent with slug '${target}' is runnable on this agent computer. A slug is the id agent_directory lists, not a display name and not a guess — retry with the exact slug from this list. ${roster()}`,
        );
      }
      throw new Error(
        `agent_run: you may only dispatch to agents you can chat with. '${target}' is private to another member (or admin-only) — ask its owner to share it, or pick another agent. ${roster()}`,
      );
    }

    const runId = randomUUID();
    const threadId = continuingThreadId || `agent-run-${runId}`;
    const dispatchContext = buildDispatchContext({ reader, parentSlug: callerSlug, threadId });
    const resource =
      typeof dispatchContext.user_id === "string"
        ? dispatchContext.user_id
        : `agent-dispatch:${callerSlug ?? "unknown"}`;

    // The dispatch needs the built agent instance; resolve it before creating
    // the thread so an unknown/mid-update slug fails without side effects.
    const child = getLiveAgent(target);
    if (!child) {
      throw new Error(
        `agent_run: '${target}' is not runnable on this agent computer right now (it may be archived, mid-update, or a misspelled or made-up slug — a slug is the id agent_directory lists, not a display name). ${roster()}`,
      );
    }

    const parentThread = reader?.get("session_id") ?? reader?.get("sessionId");
    await prepareDispatchConversation(
      env,
      {
        threadId,
        resourceId: resource,
        targetAgent: target,
        parentAgent: callerSlug,
        parentThreadId: typeof parentThread === "string" && parentThread ? parentThread : null,
      },
      { continuing: Boolean(continuingThreadId), prompt },
    );

    // The tool call lasts as long as the teammate's work, so the user watches
    // one "asking a colleague" step per exchange. The returned thread id lets
    // the parent review this reply and continue the same conversation.
    const outcome = await withDispatchConversation(threadId, () =>
      runInlineDispatch({
        child,
        agentSlug: target,
        prompt,
        maxSteps: input.max_steps,
        threadId,
        resource,
        dispatchContext,
        parentSignal: abortSignalOf(context),
        dispatchId: runId,
        depth: depth === 0 ? 1 : 2,
        // One chat turn = one thread; a turn with no thread (a bare tool
        // call in a test, a lane without a session) keys on its own run id,
        // so it is width-unbounded rather than sharing a bucket with strangers.
        turnKey:
          typeof parentThread === "string" && parentThread
            ? parentThread
            : `${callerSlug ?? "unknown"}:${runId}`,
        onProgress: dispatchProgressWriter(context),
      }),
    );
    return {
      agent: target,
      thread_id: threadId,
      status: outcome.status,
      result_text: outcome.resultText,
      progress: outcome.progress,
      error: outcome.error,
      note: statusNote({ status: outcome.status, agent: target }),
    };
  },
});
