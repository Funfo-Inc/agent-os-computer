/**
 * One attempt of an agent evaluation, run the way a real message runs.
 *
 * The attempt is an ordinary background run: same queue, same slots, same
 * `agent.stream`, same durable event log as a chat turn. What gets graded is what
 * that run recorded, read back from its log and its final status. So an evaluation
 * can't pass on a path no real message takes, and when a run dies its real reason
 * is on the record (`lastError`), with the whole log there to read afterwards.
 *
 * It has no control-plane run row: nothing here shows in anyone's chat, nothing
 * asks for an approval, and the failed-run alerts stay quiet. See
 * docs/agent-evaluation.md.
 */

import { randomUUID } from "node:crypto";

import { ToolMockMatcher } from "@mastra/core/datasets";
import type { ItemToolMock, UnmockedToolPolicy } from "@mastra/core/datasets";

import type { RuntimeState } from "./agents.js";
import type { EvalArtifact } from "./eval-artifacts.js";
import {
  cancelBackgroundRun,
  clearRunStreamOptions,
  drainBackgroundRuns,
  enqueueBackgroundRun,
  setRunStreamOptions,
} from "./background-runs.js";
import { listAllRunEvents, readBackgroundRun } from "./background-runs-store.js";
import type {
  BackgroundRunEvent,
  BackgroundRunRecord,
  BackgroundRunStatus,
} from "./background-runs-types.js";
import {
  EVAL_RUN_ID_CONTEXT_KEY,
  chunkTypeFromValue,
  errorMessage,
  framesOfPayload,
  isRecord,
  isTerminalStatus,
  logBackgroundRun,
  sleep,
} from "./background-runs-util.js";
import { modelStreamErrorText } from "./model-stream-error.js";

const POLL_MS = 200;
/** How long a run gets to wind down after being cancelled before the report moves on. */
const CANCEL_WAIT_MS = 15_000;

export type EvalToolCall = {
  tool: string;
  args: unknown;
  status: "ok" | "blocked" | "error" | "pending";
  detail?: string;
  result?: unknown;
};

export type EvalEvidence = {
  prompt: string;
  reply: string;
  toolCalls: EvalToolCall[];
  artifacts?: EvalArtifact[];
};

export type EvalRunUsage = { inputTokens?: number; outputTokens?: number };

export type EvalRunResult = {
  runId: string;
  /** The run's last status before an evaluation had to stop it. */
  status: BackgroundRunStatus;
  /** Why the agent never got to answer; null when there is an answer to grade. */
  error: string | null;
  reply: string;
  toolCalls: EvalToolCall[];
  usage: EvalRunUsage;
};

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

type RunningToolCall = {
  tool: string;
  args: unknown;
  errorText?: string;
  isError?: boolean;
  result?: unknown;
  state: "call" | "approval-requested" | "result";
};

function toolCallStatus(call: RunningToolCall): Pick<EvalToolCall, "status" | "detail"> {
  const resultError = asRecord(call.result).error;
  const message = call.errorText ?? (typeof resultError === "string" ? resultError : null);
  if (message && /is blocked in this run/i.test(message)) {
    return { status: "blocked", detail: message.slice(0, 300) };
  }
  if (call.isError === true || message) {
    return { status: "error", detail: (message ?? "the tool reported an error").slice(0, 300) };
  }
  if (call.state !== "result") return { status: "pending" };
  return { status: "ok" };
}

/** A tool failure's words. Its `message` doesn't survive serialization, so look where it does. */
function toolErrorText(error: unknown): string {
  const record = asRecord(error);
  const text =
    asRecord(record.cause).message ?? asRecord(record.details).errorMessage ?? record.message;
  if (typeof text === "string" && text) return text.replace(/^Error:\s*/, "");
  return typeof error === "string" && error ? error : "the tool reported an error";
}

function isFilled(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  return !isRecord(value) || Object.keys(value).length > 0;
}

/** The tokens a `step-finish` or `finish` frame reports. */
function reportedUsage(payload: Record<string, unknown>): EvalRunUsage {
  const reported = asRecord(asRecord(payload.output).usage);
  return {
    ...(typeof reported.inputTokens === "number" ? { inputTokens: reported.inputTokens } : {}),
    ...(typeof reported.outputTokens === "number" ? { outputTokens: reported.outputTokens } : {}),
  };
}

/**
 * What a run did, from its event log: everything it said, every tool it called
 * with the result, and its token use. A `tool-call` frame often carries empty
 * arguments (they arrive as deltas), so the result frame's copy fills them in.
 * Tokens are the `finish` frame's total; a run cut off before that frame (a
 * provider refusal, a timeout, a stop at an approval) counts the steps that
 * finished, and reports nothing if none did.
 * Pure; pinned by eval-run.test.ts.
 */
export function evidenceFromRunEvents(events: BackgroundRunEvent[]): {
  reply: string;
  toolCalls: EvalToolCall[];
  usage: EvalRunUsage;
} {
  const blocks: string[] = [];
  const openBlocks = new Map<string, number>();
  const calls = new Map<string, RunningToolCall>();
  const stepUsage: EvalRunUsage = {};
  let finishUsage: EvalRunUsage | null = null;

  const blockFor = (id: string): number => {
    const open = openBlocks.get(id);
    if (open !== undefined) return open;
    blocks.push("");
    openBlocks.set(id, blocks.length - 1);
    return blocks.length - 1;
  };
  const callFor = (payload: Record<string, unknown>): RunningToolCall => {
    const id = String(payload.toolCallId ?? `call-${calls.size}`);
    let call = calls.get(id);
    if (!call) {
      call = { tool: String(payload.toolName ?? "unknown"), args: null, state: "call" };
      calls.set(id, call);
    }
    if (isFilled(payload.args) || !isFilled(call.args)) call.args = payload.args ?? call.args;
    return call;
  };

  for (const event of events) {
    for (const frame of framesOfPayload(event.payload)) {
      const payload = asRecord(asRecord(frame).payload);
      switch (chunkTypeFromValue(frame)) {
        case "text-start":
          openBlocks.delete(String(payload.id ?? ""));
          blockFor(String(payload.id ?? ""));
          break;
        case "text-delta": {
          const index = blockFor(String(payload.id ?? ""));
          if (typeof payload.text === "string") blocks[index] += payload.text;
          break;
        }
        case "tool-call":
          callFor(payload);
          break;
        case "tool-call-approval":
        case "tool-call-suspended":
          callFor(payload).state = "approval-requested";
          break;
        case "tool-result": {
          const call = callFor(payload);
          call.state = "result";
          call.result = payload.result;
          if (payload.isError === true) call.isError = true;
          break;
        }
        case "tool-error": {
          const call = callFor(payload);
          call.state = "result";
          call.isError = true;
          call.errorText = toolErrorText(payload.error);
          break;
        }
        case "step-finish": {
          const step = reportedUsage(payload);
          if (step.inputTokens !== undefined) stepUsage.inputTokens = (stepUsage.inputTokens ?? 0) + step.inputTokens;
          if (step.outputTokens !== undefined) stepUsage.outputTokens = (stepUsage.outputTokens ?? 0) + step.outputTokens;
          break;
        }
        case "finish":
          finishUsage = reportedUsage(payload);
          break;
      }
    }
  }

  return {
    reply: blocks
      .map((block) => block.trim())
      .filter(Boolean)
      .join("\n\n"),
    toolCalls: [...calls.values()].map((call) => ({
      tool: call.tool,
      args: call.args ?? null,
      ...toolCallStatus(call),
      ...(call.result !== undefined ? { result: call.result } : {}),
    })),
    usage: finishUsage ?? stepUsage,
  };
}

/**
 * Why a run that ended without an answer ended, in words for the report. The
 * run's own message can name internals, and this reaches the person reading the
 * evaluation. Pure; pinned by eval-run.test.ts.
 */
export function evalRunErrorText(lastError: string | undefined): string {
  if (lastError?.startsWith("queue_timeout") || lastError?.includes("queue is full")) {
    return "The agent computer was too busy to start this test in time.";
  }
  return modelStreamErrorText(lastError);
}

/** The hooks that serve fake tool results, composed with the agent's own (Mastra's order). */
function fakeToolHooks(
  agent: { getConfiguredToolHooks?: () => unknown },
  matcher: ToolMockMatcher,
  stopRun: () => void,
): Record<string, unknown> {
  type Hooks = {
    beforeToolCall?: (context: Record<string, unknown>) => Promise<{ proceed?: boolean } | void>;
    afterToolCall?: (context: Record<string, unknown>) => Promise<void> | void;
  };
  const own = agent.getConfiguredToolHooks?.() as Hooks | undefined;
  return {
    beforeToolCall: async (context: Record<string, unknown>) => {
      const decided = await own?.beforeToolCall?.(context);
      if (decided?.proceed === false) return decided;
      const resolution = matcher.resolve(String(context.toolName), context.input);
      if (resolution.kind === "serve") {
        await own?.afterToolCall?.({ ...context, output: resolution.output });
        return { proceed: false, output: resolution.output };
      }
      if (resolution.kind === "fail") {
        // Stop here so the model can't go on to call a real tool in its place.
        stopRun();
        return { proceed: false, output: { error: resolution.code } };
      }
      return undefined;
    },
    afterToolCall: own?.afterToolCall,
  };
}

function fakeToolFailureText(failure: { code: string; toolName: string }): string {
  return failure.code === "TOOL_MOCK_NOT_DECLARED"
    ? `${failure.code}: the agent called "${failure.toolName}", which has no fake result in this test.`
    : `${failure.code}: the agent called "${failure.toolName}" with arguments that match no fake result in this test.`;
}

/**
 * Wait for a run to end or to stop at an approval. `drain` is safe to repeat:
 * while one is going it only asks it to look again, and a queued run must not
 * depend on a single wake-up having landed.
 */
async function settled(
  state: RuntimeState,
  runId: string,
  signal: AbortSignal,
): Promise<BackgroundRunRecord> {
  for (;;) {
    const run = await readBackgroundRun(state, runId);
    if (!run) throw new Error(`the run for this test disappeared (${runId})`);
    if (isTerminalStatus(run.status) || run.status === "waiting_approval" || signal.aborted) return run;
    if (run.status === "queued") wake(state);
    await sleep(POLL_MS);
  }
}

function wake(state: RuntimeState): void {
  void drainBackgroundRuns(state).catch((error) => {
    logBackgroundRun("error", "eval run wake failed", { error: errorMessage(error) });
  });
}

export async function runEvalAsBackgroundRun(
  state: RuntimeState,
  input: {
    agent: { getConfiguredToolHooks?: () => unknown };
    slug: string;
    prompt: string;
    threadId: string;
    resourceId: string;
    requestContext: Record<string, unknown>;
    signal: AbortSignal;
    toolMocks?: ItemToolMock[];
    unmockedToolPolicy?: UnmockedToolPolicy;
  },
): Promise<EvalRunResult> {
  const runId = randomUUID();
  const matcher = new ToolMockMatcher(input.toolMocks, input.unmockedToolPolicy ?? "allow");
  if (matcher.hasMocks || matcher.unmockedToolPolicy === "deny") {
    setRunStreamOptions(runId, {
      hooks: fakeToolHooks(input.agent, matcher, () => state.runControllers.get(runId)?.abort()),
      // Fake results are served in the order they're listed, so calls can't overlap.
      toolCallConcurrency: 1,
    });
  }
  try {
    await enqueueBackgroundRun(state, {
      runId,
      agentSlug: input.slug,
      messages: [{ role: "user", content: input.prompt }],
      options: {
        memory: {
          thread: input.threadId,
          resource: input.resourceId,
          options: { generateTitle: false },
        },
        requestContext: { ...input.requestContext, [EVAL_RUN_ID_CONTEXT_KEY]: runId },
      },
    });
    wake(state);

    const reached = await settled(state, runId, input.signal);
    let final = reached;
    if (!isTerminalStatus(reached.status)) {
      // Out of time, or stopped at an approval nobody can give in a test.
      await cancelBackgroundRun(state, runId);
      final = await settled(state, runId, AbortSignal.timeout(CANCEL_WAIT_MS));
    }

    const events = await listAllRunEvents(state, runId);
    const { reply, toolCalls, usage } = evidenceFromRunEvents(events);
    const fakeFailure = matcher.report().failure;
    const stoppedAtApproval = reached.status === "waiting_approval";
    const answered = final.status === "succeeded" || stoppedAtApproval;
    const outOfTime = (input.signal.reason as { name?: string } | undefined)?.name === "TimeoutError";
    const error = fakeFailure
      ? fakeToolFailureText(fakeFailure)
      : final.status === "failed"
        ? evalRunErrorText(final.lastError)
        : answered
          ? null
          : outOfTime
            ? "The test ran out of time before the agent finished."
            : "The test was stopped before the agent finished.";
    return { runId, status: reached.status, error, reply, toolCalls, usage };
  } finally {
    clearRunStreamOptions(runId);
  }
}
