// Which Agent OS turn each running agent loop belongs to, and the calls that
// keep the control plane's turn row honest: heartbeats while the run works,
// and the one `complete` that ends the turn (docs/channels/agentos-adapter.md).
//
// The control plane allows one live turn per (conversation, agent), so this
// keeps at most one run per (agent, conversation) too. Everything is in
// memory: a restart loses it, which the control plane notices when the lease
// runs out (the probe answers "not alive") and redelivers the turn.
//
// Follow-ups (redirects) are only ever delivered INTO a run that is reading:
// core queues them for the loop's next step. A follow-up the run never read
// (it arrived during the final step, or the run was stopped) would otherwise
// make core start a new run of its own once this one completes — one nobody
// tracks, with Stop disconnected, writing to a turn that has ended. So when a
// run's card finishes, or Stop is pressed, unread follow-ups are withdrawn
// from core's queue and reported back with `complete`, and the platform
// carries them into a turn of their own.
//
// A turn's end is reported until the control plane acknowledges it. Until
// then, and for a while after, the probe answers how the turn ended, so a
// complete call that never got through can't make the sweeper run a finished
// turn again.

import { loadEnv } from "./config.js";
import type { LiveCardOutcome } from "./live-card.js";
import { callAgentOsApi } from "./tool-http.js";
import { turnUsage, type TurnUsageReport } from "./turn-usage.js";

/** Request-context key holding the run's {@link TurnBinding}. */
export const AGENTOS_TURN_KEY = "agentos_turn";
/** Request-context key holding the per-turn instructions the control plane rendered. */
export const AGENTOS_INSTRUCTIONS_KEY = "agentos_instructions";

export const TURN_HEARTBEAT_MS = 30_000;
/**
 * A run that produced nothing at all for this long is wedged (a hung tool or
 * provider stream): it is stopped and its turn fails, instead of holding the
 * conversation, a slot of the tenant's turn capacity and the agent computer's
 * sleep forever.
 */
export const TURN_MAX_SILENCE_MS = 20 * 60_000;
/** How long a delivery waits for the conversation's previous run to wind down. */
const SETTLE_WAIT_MS = 30_000;
/** Ended turns remembered for the probe. */
const ENDED_LIMIT = 500;
const COMPLETE_RETRY_DELAYS_MS = [1_000, 3_000, 10_000, 30_000, 60_000, 120_000, 300_000];
/** Turn statuses the run may keep working under (`ready`: the platform hasn't seen the delivery's answer yet). */
const WORKING_STATUSES = new Set(["delivered", "working", "ready"]);

export type TurnOutcome = { outcome: "done" | "failed" | "stopped"; error: string | null };

type ContextReader = { get?: (key: string) => unknown } | null | undefined;

/** Withdraw signals from core's queue; answers which were still there (unread). */
export type CancelQueued = (signalIds: string[]) => string[];

/** What a binding needs from its live card (LiveCardSession). */
export type TurnCard = {
  redirect(author: string | null): void;
  finish(outcome: LiveCardOutcome): Promise<void>;
};

/**
 * Something the agent asked the people in the conversation to do, shown as a
 * card under its reply: connect one of its accounts (`request_connection`) or
 * a channel people reach it on (`request_channel`). The conversation draws
 * the card from this, and the connection's own live state says when it is
 * done, so nothing here is a record of the outcome.
 */
export type TurnRequest =
  | { kind: "connection"; lane: string; note: string | null }
  | { kind: "channel"; platform: string; note: string | null };

/** Cards one turn may show: more than this is an agent asking in a loop. */
export const MAX_TURN_REQUESTS = 6;

/**
 * The request-context entry the control plane sets on a delivery whose
 * conversation can draw these cards (src/lib/feed/turns/prompt.ts). Without
 * it the tools refuse, as they do on a chat channel: an agent computer newer
 * than the app must not promise a card nobody will see.
 */
export const CONNECT_CARDS_CONTEXT_KEY = "connect_cards";

/**
 * One run's tie to its turn. Shared by reference between the request context
 * (so the dispatch and the live card can reach it) and the registry.
 */
export class TurnBinding {
  readonly turnId: string;
  readonly agentSlug: string;
  readonly conversationKey: string;
  /** This delivery is a follow-up for a run already going, never a run of its own. */
  readonly redirect: boolean;
  readonly abort = new AbortController();
  /** How the live card saw the turn end. */
  cardOutcome: LiveCardOutcome | null = null;
  stopped = false;
  /** Produced nothing for TURN_MAX_SILENCE_MS. */
  stalled = false;
  /** The run is finishing (its card finished, or Stop): no follow-up may join it. */
  closing = false;
  lastActivityAt = Date.now();
  /** Set by the dispatch: what core did with the delivered message. */
  accepted: { action: string; run: Promise<void> | null; signalId: string | null; cancel: CancelQueued | null } | null =
    null;
  /** Follow-ups delivered into this run, until it read them or they were withdrawn. */
  #redirects: { signalId: string; messageIds: string[]; cancel: CancelQueued }[] = [];
  /** Follow-ups withdrawn unread, reported with `complete`. */
  readonly undelivered: string[] = [];
  #card: TurnCard | null = null;
  #pendingRedirect: { author: string | null } | null = null;
  /** What this turn asked people to connect, in the order it asked. */
  readonly requests: TurnRequest[] = [];

  constructor(input: { turnId: string; agentSlug: string; conversationKey: string; redirect?: boolean }) {
    this.turnId = input.turnId;
    this.agentSlug = input.agentSlug;
    this.conversationKey = input.conversationKey;
    this.redirect = input.redirect === true;
  }

  /**
   * Called by the dispatch once core accepted the message. `run` settles when
   * a woken run's stream is drained (null when the message joined a run
   * already going, or started none).
   */
  noteAccepted(
    action: string,
    run: Promise<void> | null,
    signal: { signalId: string | null; cancel: CancelQueued | null } = { signalId: null, cancel: null },
  ): void {
    this.accepted = { action, run, ...signal };
  }

  /** The run produced a chunk. */
  touch(): void {
    this.lastActivityAt = Date.now();
  }

  /**
   * The turn asks for a connection: its reply card will carry it from the
   * next frame on. Asking twice for the same thing is one card; false once
   * the turn has asked for too many.
   */
  addRequest(request: TurnRequest): boolean {
    const target = (item: TurnRequest) => (item.kind === "connection" ? `c:${item.lane}` : `h:${item.platform}`);
    const existing = this.requests.find((item) => target(item) === target(request));
    if (existing) {
      if (request.note) existing.note = request.note;
      return true;
    }
    if (this.requests.length >= MAX_TURN_REQUESTS) return false;
    this.requests.push(request);
    return true;
  }

  /** The run's live card, which a redirect seals and continues. */
  attachCard(card: TurnCard): void {
    this.#card = card;
    if (this.#pendingRedirect) {
      card.redirect(this.#pendingRedirect.author);
      this.#pendingRedirect = null;
    }
  }

  /**
   * Close the card if the run ended without its final render (aborted by
   * Stop, or a stream that ended early). A no-op once the card finished.
   */
  async finishCard(outcome: TurnOutcome): Promise<void> {
    if (!this.#card) return;
    const card: LiveCardOutcome =
      outcome.outcome === "done"
        ? { kind: "done" }
        : outcome.outcome === "stopped"
          ? { kind: "stopped" }
          : { kind: "error", message: outcome.error ?? "The run failed." };
    await this.#card.finish(card).catch(() => undefined);
  }

  /**
   * A follow-up joined this run: remember how to take it back, and move the
   * card under it. False when the run started finishing while the follow-up
   * was on its way: it is taken back at once, and the platform carries it.
   */
  addRedirect(input: { signalId: string | null; cancel: CancelQueued | null; messageIds: string[]; author: string | null }): boolean {
    if (this.closing) {
      if (input.signalId && input.cancel) {
        try {
          if (input.cancel([input.signalId]).includes(input.signalId)) return false;
        } catch {
          // Fall through: count it as joined, the end of the run withdraws nothing more.
        }
      }
      return true;
    }
    if (input.signalId && input.cancel) {
      this.#redirects.push({ signalId: input.signalId, messageIds: input.messageIds, cancel: input.cancel });
    }
    if (this.#card) this.#card.redirect(input.author);
    else this.#pendingRedirect = { author: input.author };
    return true;
  }

  /**
   * The run is finishing: no follow-up joins it any more, and the ones it
   * never read leave core's queue (core would otherwise start an untracked
   * run for them) and go back to the platform with `complete`.
   */
  close(): void {
    this.closing = true;
    const redirects = this.#redirects;
    this.#redirects = [];
    for (const redirect of redirects) {
      let withdrawn: string[] = [];
      try {
        withdrawn = redirect.cancel([redirect.signalId]);
      } catch (err) {
        console.warn(`[agentos] withdraw_failed turn=${this.turnId} reason=${err instanceof Error ? err.message : String(err)}`);
      }
      if (withdrawn.includes(redirect.signalId)) this.undelivered.push(...redirect.messageIds);
    }
  }
}

export function readTurnBinding(requestContext: ContextReader): TurnBinding | null {
  const value = requestContext?.get?.(AGENTOS_TURN_KEY);
  return value instanceof TurnBinding ? value : null;
}

/**
 * The turn's binding when its conversation can show a connect card: an Agent
 * OS conversation whose app says it draws them. Null anywhere else.
 */
export function connectCardTurn(requestContext: ContextReader): TurnBinding | null {
  const binding = readTurnBinding(requestContext);
  return binding && requestContext?.get?.(CONNECT_CARDS_CONTEXT_KEY) === "1" ? binding : null;
}

/**
 * The request-context entry the control plane sets on every turn of a
 * conversation that happens in another app (the client API,
 * src/lib/client-api/prompt.ts): that conversation's id.
 */
export const CLIENT_CONVERSATION_CONTEXT_KEY = "client_conversation_id";

/**
 * Is this turn's card drawn by another app, for people who have no Agent OS
 * account? Who finishes a card there is that app's to say (it asks the
 * control plane when the card is pressed), not ours: the rule of a group,
 * that only someone who manages the agent completes one, does not hold.
 */
export function cardDrawnByAnotherApp(requestContext: ContextReader): boolean {
  const value = requestContext?.get?.(CLIENT_CONVERSATION_CONTEXT_KEY);
  return typeof value === "string" && value.length > 0;
}

/** The live card's word on how the turn ended (agentos-card.ts): the run is finishing. */
export function noteTurnCardOutcome(requestContext: ContextReader, outcome: LiveCardOutcome): void {
  const binding = readTurnBinding(requestContext);
  if (!binding) return;
  binding.cardOutcome = outcome;
  binding.close();
}

/**
 * How a turn ended, or null when its run stopped without finishing: the
 * stream ended before the final step (the agent computer shutting down for
 * an update, a dropped provider stream). That turn is not reported, so the
 * control plane's lease sweep finds it gone and runs it again; reporting it
 * done would close it with half an answer or none.
 */
export function turnOutcome(binding: TurnBinding, runError: unknown): TurnOutcome | null {
  if (binding.stalled) {
    return { outcome: "failed", error: "The agent stopped responding, so this reply was stopped." };
  }
  if (binding.stopped || binding.cardOutcome?.kind === "stopped") return { outcome: "stopped", error: null };
  if (binding.cardOutcome?.kind === "error") return { outcome: "failed", error: binding.cardOutcome.message };
  if (runError) return { outcome: "failed", error: runError instanceof Error ? runError.message : String(runError) };
  return binding.cardOutcome?.kind === "done" ? { outcome: "done", error: null } : null;
}

/** The control plane's turn routes (`/api/runtime/turns/<id>/…`). */
export type TurnApi = {
  call(turnId: string, action: "heartbeat" | "messages" | "complete", body: Record<string, unknown>): Promise<Response>;
};

export function controlPlaneTurnApi(agentSlug: string): TurnApi {
  return {
    async call(turnId, action, body) {
      const env = loadEnv();
      if (!env.agentOsApiUrl) throw new Error("this agent computer has no route to Agent OS");
      return callAgentOsApi(
        `${env.agentOsApiUrl}/api/runtime/turns/${encodeURIComponent(turnId)}/${action}`,
        env.gatewaySecret,
        { tenantId: env.tenantId, agentSlug, ...body },
        { timeoutMs: 15_000 },
      );
    },
  };
}

type ActiveRun = {
  binding: TurnBinding;
  /** Settles once the run is over and its end is being reported. */
  finished: Promise<void>;
  heartbeat: ReturnType<typeof setInterval> | null;
};

const runKey = (agentSlug: string, conversationKey: string) => `${agentSlug}\u0000${conversationKey}`;

export class TurnRegistry {
  readonly #runs = new Map<string, ActiveRun>();
  readonly #ended = new Map<string, TurnOutcome>();
  /** Deliveries for one conversation are handled one at a time. */
  readonly #locks = new Map<string, Promise<void>>();
  readonly #api: (agentSlug: string) => TurnApi;
  readonly #heartbeatMs: number;
  readonly #maxSilenceMs: number;
  readonly #retryDelays: readonly number[];
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #now: () => number;
  /** The model calls a turn made, read once when the turn ends (turn-usage.ts). */
  readonly #usage: (turnId: string) => TurnUsageReport | null;

  constructor(
    opts: {
      api?: (agentSlug: string) => TurnApi;
      heartbeatMs?: number;
      maxSilenceMs?: number;
      retryDelaysMs?: readonly number[];
      sleep?: (ms: number) => Promise<void>;
      now?: () => number;
      usage?: (turnId: string) => TurnUsageReport | null;
    } = {},
  ) {
    this.#api = opts.api ?? controlPlaneTurnApi;
    this.#usage = opts.usage ?? ((turnId) => turnUsage.take(turnId));
    this.#heartbeatMs = opts.heartbeatMs ?? TURN_HEARTBEAT_MS;
    this.#maxSilenceMs = opts.maxSilenceMs ?? TURN_MAX_SILENCE_MS;
    this.#retryDelays = opts.retryDelaysMs ?? COMPLETE_RETRY_DELAYS_MS;
    this.#sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.()));
    this.#now = opts.now ?? Date.now;
  }

  /**
   * Run `work` once every earlier delivery for this conversation is done, so
   * a retry racing the original can't both find the conversation idle.
   */
  async exclusive<T>(agentSlug: string, conversationKey: string, work: () => Promise<T>): Promise<T> {
    const key = runKey(agentSlug, conversationKey);
    const before = this.#locks.get(key) ?? Promise.resolve();
    let release: () => void = () => {};
    const mine = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = before.then(() => mine);
    this.#locks.set(key, tail);
    await before;
    try {
      return await work();
    } finally {
      release();
      if (this.#locks.get(key) === tail) this.#locks.delete(key);
    }
  }

  /** The run working on this conversation for this agent, if any. */
  active(agentSlug: string, conversationKey: string): TurnBinding | null {
    return this.#runs.get(runKey(agentSlug, conversationKey))?.binding ?? null;
  }

  byTurn(turnId: string): TurnBinding | null {
    for (const run of this.#runs.values()) if (run.binding.turnId === turnId) return run.binding;
    return null;
  }

  /** Runs working on a turn right now (the idle sweep's "busy" probe counts them). */
  activeCount(): number {
    return this.#runs.size;
  }

  /** How a turn this agent computer ran ended, while it is remembered. */
  ended(turnId: string): TurnOutcome | null {
    return this.#ended.get(turnId) ?? null;
  }

  /**
   * Wait until the conversation's run is gone or belongs to `turnId`. False
   * when another turn's run is still going after the wait.
   */
  async settle(agentSlug: string, conversationKey: string, turnId: string, waitMs = SETTLE_WAIT_MS): Promise<boolean> {
    const run = this.#runs.get(runKey(agentSlug, conversationKey));
    if (!run || run.binding.turnId === turnId) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), waitMs);
      timer.unref?.();
    });
    const outcome = await Promise.race([run.finished.then(() => "finished" as const), timeout]);
    clearTimeout(timer);
    return outcome === "finished";
  }

  /**
   * Track a run core just woke for `binding`. Heartbeats until the run ends,
   * then reports how it ended until the control plane has it.
   */
  start(binding: TurnBinding, run: Promise<void>): void {
    const key = runKey(binding.agentSlug, binding.conversationKey);
    let markFinished: () => void = () => {};
    const active: ActiveRun = {
      binding,
      finished: new Promise<void>((resolve) => {
        markFinished = resolve;
      }),
      heartbeat: null,
    };
    binding.lastActivityAt = this.#now();
    this.#runs.set(key, active);
    active.heartbeat = setInterval(() => void this.#heartbeat(binding), this.#heartbeatMs);
    active.heartbeat.unref?.();
    void run
      .then(
        () => null,
        (error: unknown) => error ?? new Error("the run failed"),
      )
      .then(async (runError) => {
        if (active.heartbeat) clearInterval(active.heartbeat);
        // Whatever ended the run, a follow-up it never read must not become a
        // run of its own.
        binding.close();
        const outcome = turnOutcome(binding, runError);
        if (outcome) {
          await binding.finishCard(outcome);
          this.#remember(binding.turnId, outcome);
        } else {
          console.warn(`[agentos] run_interrupted turn=${binding.turnId}; leaving it to the lease sweep`);
        }
        if (this.#runs.get(key) === active) this.#runs.delete(key);
        markFinished();
        if (outcome) await this.#complete(binding, outcome);
      });
  }

  /** Stop the run working on `turnId`. False when none is. */
  cancel(turnId: string): boolean {
    const binding = this.byTurn(turnId);
    if (!binding) return false;
    binding.stopped = true;
    binding.close();
    binding.abort.abort();
    return true;
  }

  async #heartbeat(binding: TurnBinding): Promise<void> {
    if (this.#now() - binding.lastActivityAt > this.#maxSilenceMs) {
      console.warn(`[agentos] run_stalled turn=${binding.turnId}; stopping it`);
      binding.stalled = true;
      binding.close();
      binding.abort.abort();
      return;
    }
    try {
      const res = await this.#api(binding.agentSlug).call(binding.turnId, "heartbeat", {});
      const body = (await res.json().catch(() => null)) as { status?: unknown } | null;
      // Stop pressed, or the turn ended some other way (the sweep gave up on
      // it, it was closed from a probe): the run must not keep working, and
      // running tools, for a turn that is over.
      if (res.ok && !(typeof body?.status === "string" && WORKING_STATUSES.has(body.status))) {
        console.warn(`[agentos] turn_over turn=${binding.turnId} status=${String(body?.status)}; stopping the run`);
        this.cancel(binding.turnId);
      }
    } catch (err) {
      console.warn(
        `[agentos] heartbeat_failed turn=${binding.turnId} reason=${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async #complete(binding: TurnBinding, outcome: TurnOutcome): Promise<void> {
    const api = this.#api(binding.agentSlug);
    // Read once: a retry must report the same calls, and the ledger forgets
    // the turn as it hands them over.
    const usage = this.#usage(binding.turnId);
    for (let attempt = 0; ; attempt += 1) {
      try {
        const res = await api.call(binding.turnId, "complete", {
          outcome: outcome.outcome,
          error: outcome.error,
          ...(binding.undelivered.length > 0 ? { undelivered: binding.undelivered } : {}),
          ...(usage ? { usage } : {}),
        });
        // 4xx other than 429: the turn is unknown or the call malformed, and
        // asking again can't help. The probe still answers how it ended.
        if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429)) {
          await res.body?.cancel().catch(() => {});
          if (!res.ok) console.warn(`[agentos] complete_refused turn=${binding.turnId} status=${res.status}`);
          return;
        }
        await res.body?.cancel().catch(() => {});
      } catch (err) {
        console.warn(
          `[agentos] complete_failed turn=${binding.turnId} attempt=${attempt + 1} reason=${err instanceof Error ? err.message : String(err)}`,
        );
      }
      const delay = this.#retryDelays[attempt];
      if (delay === undefined) {
        console.error(`[agentos] complete_gave_up turn=${binding.turnId}`);
        return;
      }
      await this.#sleep(delay);
    }
  }

  #remember(turnId: string, outcome: TurnOutcome): void {
    this.#ended.set(turnId, outcome);
    while (this.#ended.size > ENDED_LIMIT) {
      const oldest = this.#ended.keys().next().value;
      if (oldest === undefined) break;
      this.#ended.delete(oldest);
    }
  }
}

/** The agent computer's registry. */
export const agentosTurns = new TurnRegistry();
