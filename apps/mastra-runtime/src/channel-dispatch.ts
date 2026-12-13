// How an inbound channel message reaches the agent (core ≥1.72).
//
// Core routes every inbound Lark/LINE/Slack/Teams message through the
// protected `AgentChannels.dispatchInboundMessage`, and since 1.72 that method
// awaits the woken run's whole stream. Our handlers wrap the default pipeline
// and assume it returns once the run is queued, so on 1.75 every one of them
// started blocking for the entire turn: LINE's webhook answered only after
// the agent finished (LINE redelivers slow webhooks), Teams held the HTTP turn
// open, a Lark group's turn lock (lark-group-thread.ts) stayed held for the
// whole run with no timeout, and the sidebar mirror waited too.
//
// This override keeps core's routing but returns as soon as the message is
// accepted, letting the woken run drain in the background — the 1.36 timing.
// It also decides what a message sent mid-run does:
//
//   - DMs steer. A message sent while the agent works on the previous one is
//     delivered into the running turn (core's `sendMessage`), the way Claude
//     Code / Codex take a follow-up mid-task. Same person, same context.
//   - Group mentions queue (core's `queueMessage`): each @-mention gets its own
//     turn after the current one. A delivered message keeps the RUNNING turn's
//     requestContext — sender, message id, workspace folder, progress key —
//     so a second person's mention would run as the first person.
//     On LINE a member's follow-up mention while THEIR OWN turn runs steers
//     instead, as in a DM: same person, same context, one reply
//     (line-steer.ts). The running turn's sender comes from
//     channel-turn-end.ts; if their turn ended at that moment and someone
//     else's queued turn took its place, the mention is pulled back out of
//     that turn and queued.
//   - Agent OS conversations (the `agentos` adapter) steer, groups included:
//     the platform already decided a follow-up joins the running turn (the
//     redirect decision, docs/plans/robust-group-chat.md). Each delivery is
//     exactly one of two things: a start, which wakes an idle thread and is
//     discarded rather than slipped into a run still winding down; or a
//     follow-up, which joins the running loop and is discarded rather than
//     waking a run of its own. The turn binding in the request context learns
//     what core did (and the signal, so an unread follow-up can be withdrawn)
//     and carries the turn's Stop signal.
//
// The prototype is patched rather than each instance so the AgentChannels
// `@mastra/slack` rebuilds on reconnect are covered too. Every shape
// assumption is guarded; if core renames the method this logs and leaves
// upstream behavior in place. Replaces channel-thread-retarget.ts, whose
// target (`ensureThreadSubscription`) is gone: core builds the reply target
// per inbound message now.

import { AgentChannels } from "@mastra/core/channels";

import { readTurnBinding } from "./agentos-turns.js";
import { runningChannelTurn, type RunningChannelTurn } from "./channel-turn-end.js";
import { rememberChannelDispatch, type RetryingAgent } from "./channel-turn-retry.js";

/** Platforms where a group member's mention joins their own running turn. */
const SAME_SENDER_STEER_PLATFORMS = new Set(["line"]);

type Accepted = {
  action: string;
  runId?: string;
  output?: { consumeStream(): Promise<unknown> };
};

type MessageTarget = {
  resourceId: string;
  threadId: string;
  ifActive?: { behavior: "deliver" | "discard" };
  ifIdle: { behavior: "wake" | "discard"; streamOptions: Record<string, unknown> };
};

type Sent = { accepted: Promise<Accepted>; signal?: { id?: unknown } };

type DispatchingAgent = {
  id?: unknown;
  sendMessage?: (message: unknown, target: MessageTarget) => Sent;
  queueMessage?: (message: unknown, target: MessageTarget) => Sent;
  cancelQueuedMessages?: (target: { resourceId: string; threadId: string; signalIds: string[] }) => {
    cancelledSignalIds?: string[];
  };
};

export type InboundDispatchArgs = {
  signalContents: unknown;
  attributes: Record<string, string | undefined>;
  signalMetadata: Record<string, unknown>;
  providerOptions: unknown;
  requestContext: { get(key: string): unknown };
  memory: { thread: string; resource: string };
  autoResumeSuspendedTools?: true;
};

type Dispatch = ((this: { agent?: DispatchingAgent }, args: InboundDispatchArgs) => Promise<void>) & {
  __agentOsDispatch?: true;
};

/** Whether the message came from a DM, read off the channel context core set for it. */
function isDirectMessage(args: InboundDispatchArgs): boolean {
  const channel = args.requestContext?.get?.("channel") as { isDM?: unknown } | undefined;
  return channel?.isDM === true;
}

/** The sender's own turn running in this group, when their mention may join it. */
function ownRunningTurn(agent: DispatchingAgent, args: InboundDispatchArgs): RunningChannelTurn | null {
  const channel = args.requestContext?.get?.("channel") as
    | { platform?: unknown; threadId?: unknown; userId?: unknown }
    | undefined;
  if (typeof channel?.platform !== "string" || !SAME_SENDER_STEER_PLATFORMS.has(channel.platform)) return null;
  if (typeof channel.threadId !== "string" || typeof channel.userId !== "string" || !channel.userId) return null;
  if (typeof agent.id !== "string" || typeof agent.sendMessage !== "function") return null;
  const running = runningChannelTurn(agent.id, channel.platform, channel.threadId);
  return running?.userId === channel.userId ? running : null;
}

/**
 * The dispatch itself, against an explicit agent. Resolves once core has
 * decided what to do with the message; the run (if one was started) keeps
 * draining in the background. Exported for tests.
 */
export async function dispatchWithoutWaiting(
  agent: DispatchingAgent,
  args: InboundDispatchArgs,
): Promise<"sent" | "queued" | null> {
  const binding = readTurnBinding(args.requestContext);
  const group = !binding && !isDirectMessage(args);
  const ownTurn = group ? ownRunningTurn(agent, args) : null;
  let queue = group && !ownTurn && typeof agent.queueMessage === "function";
  const route = queue ? agent.queueMessage : agent.sendMessage;
  if (typeof route !== "function") return null;
  const { signalContents, attributes, signalMetadata, providerOptions, requestContext, memory, autoResumeSuspendedTools } =
    args;
  // Same message and target core builds; only the waiting differs.
  const message = {
    contents: signalContents,
    attributes,
    ...(Object.keys(signalMetadata).length > 0 ? { metadata: signalMetadata } : {}),
    providerOptions,
  };
  const target: MessageTarget = {
    resourceId: memory.resource,
    threadId: memory.thread,
    ...(binding ? { ifActive: { behavior: binding.redirect ? "deliver" : "discard" } } : {}),
    ifIdle: {
      behavior: binding?.redirect ? "discard" : "wake",
      streamOptions: {
        requestContext,
        memory,
        ...(autoResumeSuspendedTools ? { autoResumeSuspendedTools } : {}),
        ...(binding ? { abortSignal: binding.abort.signal } : {}),
      },
    },
  };
  let sent = route.call(agent, message, target);
  let accepted = await sent.accepted;
  if (ownTurn && accepted.action === "deliver" && ownTurn.runId && accepted.runId && accepted.runId !== ownTurn.runId) {
    // Their turn ended just now and another member's queued turn started:
    // this mention must not run as that person. Pull it out and queue it.
    const signalId = typeof sent.signal?.id === "string" ? sent.signal.id : null;
    const pulled =
      signalId && typeof agent.cancelQueuedMessages === "function"
        ? (agent.cancelQueuedMessages({ resourceId: memory.resource, threadId: memory.thread, signalIds: [signalId] })
            ?.cancelledSignalIds ?? [])
        : [];
    if (signalId && pulled.includes(signalId) && typeof agent.queueMessage === "function") {
      queue = true;
      sent = agent.queueMessage(message, target);
      accepted = await sent.accepted;
    } else {
      console.warn(
        `[channel-dispatch] a follow-up mention on thread ${memory.thread} joined another member's turn and could not be pulled back`,
      );
    }
  }
  // What a platform needs to run this turn again if it fails (channel-turn-retry.ts).
  rememberChannelDispatch(agent as RetryingAgent, { requestContext, memory, autoResumeSuspendedTools });
  const signalId = typeof sent.signal?.id === "string" ? sent.signal.id : null;
  const cancelQueued = agent.cancelQueuedMessages;
  const signal = {
    signalId,
    cancel:
      typeof cancelQueued === "function"
        ? (signalIds: string[]) =>
            cancelQueued.call(agent, { resourceId: memory.resource, threadId: memory.thread, signalIds })
              ?.cancelledSignalIds ?? []
        : null,
  };
  if (accepted.action === "wake" && accepted.output) {
    const run = accepted.output.consumeStream();
    binding?.noteAccepted("wake", run.then(() => undefined), signal);
    void run.catch((err: unknown) => {
      console.warn(
        `[channel-dispatch] run on thread ${memory.thread} failed:`,
        err instanceof Error ? err.message : err,
      );
    });
  } else {
    binding?.noteAccepted(accepted.action, null, signal);
  }
  if (!binding && accepted.action !== "wake" && accepted.action !== "deliver") {
    // `blocked`: the thread has a run suspended on a tool approval.
    console.warn(
      `[channel-dispatch] inbound message on thread ${memory.thread} did not start a run (action: ${accepted.action})`,
    );
  }
  return queue ? "queued" : "sent";
}

/** Install the override on `AgentChannels.prototype`. Idempotent. */
export function installChannelDispatch(): void {
  const proto = AgentChannels.prototype as unknown as Record<string, unknown>;
  const original = proto.dispatchInboundMessage as Dispatch | undefined;
  if (typeof original !== "function") {
    console.error(
      "[channel-dispatch] AgentChannels.dispatchInboundMessage not found; channel handlers block until each run ends",
    );
    return;
  }
  if (original.__agentOsDispatch) return;
  const patched: Dispatch = async function (this, args) {
    const agent = this.agent;
    if (!agent || (await dispatchWithoutWaiting(agent, args)) === null) {
      return original.call(this, args);
    }
  };
  patched.__agentOsDispatch = true;
  proto.dispatchInboundMessage = patched;
}
