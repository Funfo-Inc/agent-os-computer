/**
 * A dev server nobody uses stops by itself after an hour.
 *
 * Until 2026-12-11 a server an agent started ran until somebody pressed Stop
 * (preview-ports.ts). The fear was a preview vanishing while the person still
 * looks at it. But a forgotten `next dev` holds a gigabyte or more for as long
 * as the agent computer runs, and in the cloud nothing listed it at all. So a
 * server one of the agent's commands started stops once nothing has used it
 * for an hour, where "used" is what looking at it does:
 *
 *   - a connection is open to it. A page open in a browser holds one: a dev
 *     server's hot-reload socket stays open for as long as the page does, and
 *     a browser keeps a used connection open for minutes after its last
 *     request. The agent's own browser counts (the Browser tab shows it), and
 *     on the Mac the person's browser too (the Mac app carries its connection
 *     in, Preview.swift).
 *   - the run that started it is still going: a coding tool above it in its
 *     sandbox (Claude Code, Codex) is still running. A coding tool listening
 *     on a port itself is never stopped: that is the run.
 *   - its chat has a run going. A command runs in its chat's own folder, so
 *     the server's working directory names the chat. A server in no chat's
 *     folder is in use while its agent has any run going.
 *
 * The clock starts when the server is first seen, and again at every look
 * that finds it used. A restarted agent computer starts every clock afresh:
 * a server gets at least its hour.
 *
 * A server launched again gets a new process, and with it a new clock.
 *
 * Only what an agent's command started (`startedFrom: "command"`). A server
 * the person started in their own terminal is theirs to stop, and an MCP
 * server or a sign-in that listens on a port is not a server to open: they
 * are listed, and never stopped here.
 */

import type { PreviewPort, PreviewPorts } from "./preview-ports.js";

/** How long a server may go unused before it is stopped. */
export const IDLE_STOP_MS = 60 * 60_000;
/** How often the servers are looked at. */
export const IDLE_LOOK_MS = 60_000;

/** A web chat's id: its folder inside the agent computer is named after it. */
const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The chat whose folder a program runs in (`…/agents/<agent>/users/<person>/workspace/<chat>/…`),
 * when it is that agent's and the folder is named after a web chat. Null
 * otherwise: the agent's own folder, a Project, or a channel's folder (a DM's
 * work has no folder of its own, so what follows `workspace/` there names a
 * folder, not a chat).
 */
export function programChatFolder(cwd: string | null, agentSlug: string | null): string | null {
  if (!cwd || !agentSlug) return null;
  const match = /\/agents\/([^/]+)\/users\/[^/]+\/workspace\/([^/]+)(?:\/|$)/.exec(cwd);
  if (!match || match[1] !== agentSlug || !CHAT_ID.test(match[2] ?? "")) return null;
  return match[2]!;
}

/** What is going on now on this computer. */
export type Busy = {
  /** Agents with a run going. */
  agents: ReadonlySet<string>;
  /** Chats with a run going, as `<agent>/<chat folder>`. */
  chats: ReadonlySet<string>;
};

/** One program: a process may listen on several ports, and is one server. */
function programKey(program: Pick<PreviewPort, "pid" | "startedAt">): string {
  return `${program.pid}:${program.startedAt ?? "?"}`;
}

/** Whether a program is one this stops when unused: one an agent's command started. */
export function stopsWhenUnused(program: Pick<PreviewPort, "startedFrom">): boolean {
  return program.startedFrom === "command";
}

/** Whether this one port of a program counts as used now. */
export function portInUse(program: PreviewPort, busy: Busy): boolean {
  if (program.connections > 0 || program.codingRun) return true;
  if (!program.agentSlug) return false;
  const chat = programChatFolder(program.cwd, program.agentSlug);
  return chat ? busy.chats.has(`${program.agentSlug}/${chat}`) : busy.agents.has(program.agentSlug);
}

export type IdleStopped = { port: number; agentSlug: string | null; command: string; unusedMs: number };

export type PreviewIdleStop = {
  /** Look once: start or restart each clock, and stop what has gone unused too long. */
  look: () => Promise<IdleStopped[]>;
  /**
   * The list with, for each, when it will be stopped if nothing uses it
   * first (`idleStopAt`, ms since 1970). Null while it is in use, and for one
   * this never stops.
   */
  annotate: (programs: PreviewPort[]) => (PreviewPort & { idleStopAt: number | null })[];
  /** Look every `IDLE_LOOK_MS` until `stop`. */
  start: () => void;
  stop: () => void;
};

export function createPreviewIdleStop(options: {
  ports: Pick<PreviewPorts, "list" | "stop">;
  busy: () => Busy;
  now?: () => number;
  limitMs?: number;
  everyMs?: number;
  log?: (line: string) => void;
}): PreviewIdleStop {
  const now = options.now ?? Date.now;
  const limit = options.limitMs ?? IDLE_STOP_MS;
  const log = options.log ?? ((line: string) => console.log(line));
  /** When each program was last seen used, or first seen. */
  const lastUsed = new Map<string, number>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let looking = false;

  /** The programs, one entry per process, with whether any of its ports is used now. */
  function programs(list: PreviewPort[], busy: Busy): Map<string, { ports: PreviewPort[]; used: boolean }> {
    const found = new Map<string, { ports: PreviewPort[]; used: boolean }>();
    for (const entry of list) {
      const key = programKey(entry);
      const program = found.get(key) ?? { ports: [], used: false };
      program.ports.push(entry);
      program.used ||= portInUse(entry, busy);
      found.set(key, program);
    }
    return found;
  }

  async function look(): Promise<IdleStopped[]> {
    if (looking) return [];
    looking = true;
    try {
      const at = now();
      const found = programs(await options.ports.list(), options.busy());
      for (const key of [...lastUsed.keys()]) if (!found.has(key)) lastUsed.delete(key);
      const stopped: IdleStopped[] = [];
      for (const [key, program] of found) {
        if (!program.ports.every(stopsWhenUnused)) continue;
        if (program.used || !lastUsed.has(key)) {
          lastUsed.set(key, at);
          continue;
        }
        const unusedMs = at - (lastUsed.get(key) ?? at);
        if (unusedMs < limit) continue;
        const first = program.ports[0]!;
        const ended = await options.ports.stop(first.port, first.agentSlug);
        lastUsed.delete(key);
        if (ended.length === 0) continue;
        const ports = program.ports.map((entry) => entry.port).join(", ");
        log(
          `[preview] stopped the program on port ${ports}${first.agentSlug ? ` (${first.agentSlug})` : ""}: unused for ${Math.round(unusedMs / 60_000)} min (${ended.length} process(es))`,
        );
        stopped.push({ port: first.port, agentSlug: first.agentSlug, command: first.command, unusedMs });
      }
      return stopped;
    } finally {
      looking = false;
    }
  }

  function annotate(list: PreviewPort[]): (PreviewPort & { idleStopAt: number | null })[] {
    const at = now();
    const found = programs(list, options.busy());
    return list.map((entry) => {
      const key = programKey(entry);
      const program = found.get(key);
      const stops = program ? program.ports.every(stopsWhenUnused) : false;
      return { ...entry, idleStopAt: !stops || program?.used ? null : (lastUsed.get(key) ?? at) + limit };
    });
  }

  return {
    look,
    annotate,
    start: () => {
      if (timer) return;
      timer = setInterval(() => {
        void look().catch((error: unknown) => {
          log(`[preview] looking for unused servers failed: ${error instanceof Error ? error.message : String(error)}`);
        });
      }, options.everyMs ?? IDLE_LOOK_MS);
      timer.unref?.();
    },
    stop: () => {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
