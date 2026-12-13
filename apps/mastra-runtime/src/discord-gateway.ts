// Lifecycle guard for the Discord Gateway connection.
//
// Discord delivers ordinary messages (DMs, @mentions) ONLY over its Gateway
// WebSocket, so the adapter is registered with `gateway: true` and core runs
// `startGatewayListener` inside its reconnect loop (AgentChannels
// `startGatewayLoop`): a `while (true)` that restarts the listener whenever a
// session ends, with no way to stop it. Two things go wrong without this
// guard:
//
//   1. Reloads leak connections. `reloadAgents()` rebuilds every agent's
//      AgentChannels and calls each old adapter's `disconnect()`
//      (channels.ts `disconnectChannelAdapters`) — but the Discord adapter has
//      no `disconnect()`, so the old session keeps its socket for up to a day
//      and the loop then reconnects it forever, bound to the ousted agent.
//      Discord fans each event out to every live session of the bot, so the
//      stale instance answers too (with stale instructions) — the duplicated
//      replies Lark had on 2026-09-02 (channels.ts `guardLarkConnect`).
//   2. Failed logins spin. The adapter catches a login failure (revoked
//      token, the Message Content intent switched off → close code 4014) and
//      returns normally, so core's loop never hits its retry delay and
//      re-identifies immediately, over and over — burning Discord's daily
//      identify budget, which can get the token reset.
//
// The guard gives the adapter a `disconnect()` that aborts the live session
// and parks the loop for good, backs off when sessions end almost as soon as
// they start, and records the last failure so the control plane can show it.

import type { Logger } from "chat";

/** A session shorter than this counts as a failed connect. */
const HEALTHY_SESSION_MS = 60_000;
const BASE_BACKOFF_MS = 5_000;
const MAX_BACKOFF_MS = 10 * 60_000;

/** Last Gateway failure per agent, cleared on connect and on rebuild. */
const discordConnectErrors = new Map<string, string>();

export function getDiscordConnectError(agentSlug: string): string | null {
  return discordConnectErrors.get(agentSlug) ?? null;
}

export function clearDiscordConnectError(agentSlug: string): void {
  discordConnectErrors.delete(agentSlug);
}

/**
 * The adapter's logger, teed so Gateway failures land in
 * `getDiscordConnectError`. The adapter reports them only through its logger
 * (`"Discord Gateway listener error"`), never by throwing.
 */
export function discordGatewayLogger(agentSlug: string, prefix = "discord"): Logger {
  const tag = `[${prefix}] agent ${agentSlug}:`;
  const logger: Logger = {
    debug: () => {},
    // The adapter logs every inbound message at info (with a content
    // preview) — keep only the lifecycle lines out of the runtime log.
    info: (message: string) => {
      if (message === "Discord Gateway connected") discordConnectErrors.delete(agentSlug);
      if (/^Discord Gateway (connected|listener stopped)/.test(message)) {
        console.log(tag, message);
      }
    },
    warn: (message: string, ...args: unknown[]) => console.warn(tag, message, ...args),
    error: (message: string, ...args: unknown[]) => {
      console.error(tag, message, ...args);
      if (message === "Discord Gateway listener error") {
        const detail = (args[0] as { error?: unknown } | undefined)?.error;
        discordConnectErrors.set(agentSlug, describeGatewayError(String(detail ?? message)));
      }
    },
    child: (childPrefix: string) => discordGatewayLogger(agentSlug, `${prefix}:${childPrefix}`),
  };
  return logger;
}

/**
 * Operator-facing wording for the failures they can fix. Exported for tests.
 */
export function describeGatewayError(raw: string): string {
  if (/disallowed intents|4014/i.test(raw)) {
    return "Discord refused the connection: turn on the Message Content Intent in the Developer Portal (Bot tab), then reconnect.";
  }
  if (/invalid token|TokenInvalid|4004|401/i.test(raw)) {
    return "Discord rejected the bot token — it was probably reset. Paste a fresh token to reconnect.";
  }
  return `Discord connection failed: ${raw.slice(0, 200)}`;
}

type WaitUntil = (task: Promise<unknown>) => void;
type StartGatewayListener = (
  options: { waitUntil?: WaitUntil },
  durationMs?: number,
  abortSignal?: AbortSignal,
  webhookUrl?: string,
) => Promise<Response>;

type GuardableAdapter = {
  startGatewayListener: StartGatewayListener;
  disconnect?: () => Promise<void>;
};

/**
 * Patch the adapter in place (returns the same instance). Exported for tests;
 * `sleep` / `now` are test hooks.
 */
export function guardDiscordGateway<A extends GuardableAdapter>(
  adapter: A,
  options: {
    agentSlug: string;
    sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
    now?: () => number;
  },
): A {
  const start = adapter.startGatewayListener.bind(adapter);
  const sleep = options.sleep ?? abortableSleep;
  const now = options.now ?? Date.now;
  const controller = new AbortController();
  let failures = 0;

  // A promise that never settles: handed to core's `waitUntil`, it parks the
  // reconnect loop for good once this adapter is retired.
  const park = (waitUntil: WaitUntil | undefined): Response => {
    waitUntil?.(new Promise(() => {}));
    return new Response(JSON.stringify({ status: "disconnected" }), { status: 200 });
  };

  adapter.startGatewayListener = async (listenerOptions, durationMs, abortSignal, webhookUrl) => {
    if (controller.signal.aborted) return park(listenerOptions.waitUntil);
    if (failures > 0) {
      const delay = Math.min(BASE_BACKOFF_MS * 2 ** (failures - 1), MAX_BACKOFF_MS);
      await sleep(delay, controller.signal).catch(() => undefined);
      if (controller.signal.aborted) return park(listenerOptions.waitUntil);
    }
    const signal = abortSignal ? AbortSignal.any([abortSignal, controller.signal]) : controller.signal;
    const startedAt = now();
    return start(
      {
        ...listenerOptions,
        waitUntil: (task) => {
          const tracked = task.finally(() => {
            failures = now() - startedAt < HEALTHY_SESSION_MS ? failures + 1 : 0;
          });
          listenerOptions.waitUntil?.(tracked);
        },
      },
      durationMs,
      signal,
      webhookUrl,
    );
  };

  adapter.disconnect = async () => {
    controller.abort();
  };

  return adapter;
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new Error("aborted"));
      },
      { once: true },
    );
  });
}
