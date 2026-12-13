/**
 * A background command stays reachable after the agents are rebuilt.
 *
 * Mastra keeps a background process's handle in the sandbox that started it,
 * and `get_process_output` / `kill_process` look only there. The agents are
 * rebuilt now and then (a skill, a connection or the roster changes), and each
 * build makes new workspaces with new sandboxes (workspace.ts
 * `agentWorkspaceConfig`). A command started before a rebuild kept running and
 * its follow-up still came (process-follow-ups.ts holds its own handle), but
 * the agent could no longer read or stop it: "No background process found
 * with PID 319", after an 8-minute Claude Code run in the Mac app
 * (2026-12-03), and the agent paid for two more runs to rebuild the answer.
 *
 * So the sandboxes of one agent working for one person or conversation share
 * one list of the background processes started in any of them. A sandbox's
 * `get`, `list`, `kill` and `release` look in its own processes first and in
 * that list next. The list is keyed like the workspace (`processScope` in
 * workspace.ts), so it never reaches a process started for someone else.
 *
 * Mastra's own rules for one sandbox hold across them: an exited process is
 * read once (or left for later with `{ release: false }`), then it is gone
 * from every sandbox. A finished process nobody reads is dropped after
 * `KEEP_EXITED_MS`, and one scope keeps at most `MAX_PER_SCOPE`. Only Mastra's
 * public process calls are used.
 */

export const KEEP_EXITED_MS = 60 * 60 * 1000;
export const MAX_PER_SCOPE = 64;

type Pid = string | number;

type CarriedHandle = {
  pid: Pid;
  exitCode?: number;
  wait: () => Promise<unknown>;
};

type ProcessInfo = { pid: Pid; running: boolean; exitCode?: number };

/** What this module needs of a sandbox's `processes` (Mastra's `SandboxProcessManager`). */
export type CarriedProcesses = {
  spawn: (...args: never[]) => Promise<unknown>;
  get: (pid: never, options?: { release?: boolean }) => Promise<unknown>;
  list: () => Promise<unknown[]>;
  kill: (pid: never) => Promise<boolean>;
  release?: (pid: never) => void;
};

type Entry = {
  handle: CarriedHandle;
  /** The sandbox that started it, told to let go of it once another sandbox has taken it. */
  owner: CarriedProcesses;
  exitedAt: number | null;
};

const scopes = new Map<string, Map<string, Entry>>();
let now = () => Date.now();

function entriesOf(scope: string): Map<string, Entry> {
  let entries = scopes.get(scope);
  if (!entries) {
    entries = new Map();
    scopes.set(scope, entries);
  }
  return entries;
}

function releaseIn(owner: CarriedProcesses | undefined, pid: Pid): void {
  try {
    (owner?.release as ((pid: Pid) => void) | undefined)?.call(owner, pid);
  } catch {
    // Letting go of retained output never fails a call.
  }
}

/** Forget a process in every sandbox of the scope; `from` already let go of it itself. */
function forget(scope: string, pid: string, from: CarriedProcesses): void {
  const entries = scopes.get(scope);
  const entry = entries?.get(pid);
  if (!entries || !entry) return;
  entries.delete(pid);
  if (entry.owner !== from) releaseIn(entry.owner, entry.handle.pid);
  if (entries.size === 0) scopes.delete(scope);
}

function prune(scope: string): void {
  const entries = scopes.get(scope);
  if (!entries) return;
  const cutoff = now() - KEEP_EXITED_MS;
  for (const [pid, entry] of entries) {
    if (entry.exitedAt !== null && entry.exitedAt < cutoff) {
      entries.delete(pid);
      releaseIn(entry.owner, entry.handle.pid);
    }
  }
  // Over the cap: the oldest finished ones go first, then the oldest of all.
  if (entries.size > MAX_PER_SCOPE) {
    const order = [...entries].sort(([, a], [, b]) => (a.exitedAt === null ? 1 : 0) - (b.exitedAt === null ? 1 : 0));
    for (const [pid, entry] of order) {
      if (entries.size <= MAX_PER_SCOPE) break;
      entries.delete(pid);
      releaseIn(entry.owner, entry.handle.pid);
    }
  }
  if (entries.size === 0) scopes.delete(scope);
}

function isHandle(value: unknown): value is CarriedHandle {
  if (!value || typeof value !== "object") return false;
  const handle = value as Partial<CarriedHandle>;
  return (typeof handle.pid === "string" || typeof handle.pid === "number") && typeof handle.wait === "function";
}

function remember(scope: string, handle: CarriedHandle, owner: CarriedProcesses): void {
  const entry: Entry = { handle, owner, exitedAt: handle.exitCode === undefined ? null : now() };
  entriesOf(scope).set(String(handle.pid), entry);
  if (entry.exitedAt === null) {
    const ended = () => {
      entry.exitedAt = now();
    };
    handle.wait().then(ended, ended);
  }
  prune(scope);
}

/**
 * Share `processes`' background processes with every other sandbox of the same
 * `scope`, and let it reach theirs. Wraps the instance's own methods, as
 * sandbox-exec-limit.ts does: Mastra assigns them in its constructor.
 */
export function carryProcesses(processes: CarriedProcesses, scope: string): void {
  const spawn = processes.spawn.bind(processes) as (...args: unknown[]) => Promise<unknown>;
  const get = processes.get.bind(processes) as (pid: Pid, options?: { release?: boolean }) => Promise<unknown>;
  const list = processes.list.bind(processes) as () => Promise<unknown[]>;
  const kill = processes.kill.bind(processes) as (pid: Pid) => Promise<boolean>;
  const release = processes.release ? (processes.release.bind(processes) as (pid: Pid) => void) : undefined;

  const wrapped = processes as unknown as {
    spawn: (...args: unknown[]) => Promise<unknown>;
    get: (pid: Pid, options?: { release?: boolean }) => Promise<unknown>;
    list: () => Promise<unknown[]>;
    kill: (pid: Pid) => Promise<boolean>;
    release?: (pid: Pid) => void;
  };

  wrapped.spawn = async (...args) => {
    const handle = await spawn(...args);
    if (isHandle(handle)) remember(scope, handle, processes);
    return handle;
  };

  wrapped.get = async (pid, options) => {
    prune(scope);
    const key = String(pid);
    const keep = options?.release === false;
    const own = await get(pid, options);
    if (isHandle(own)) {
      if (own.exitCode !== undefined && !keep) forget(scope, key, processes);
      return own;
    }
    const entry = scopes.get(scope)?.get(key);
    if (!entry) return own;
    if (entry.handle.exitCode !== undefined && !keep) forget(scope, key, processes);
    return entry.handle;
  };

  wrapped.list = async () => {
    prune(scope);
    const own = await list();
    const seen = new Set(own.map((info) => String((info as ProcessInfo).pid)));
    const carried: ProcessInfo[] = [];
    for (const [pid, entry] of scopes.get(scope) ?? []) {
      if (seen.has(pid)) continue;
      carried.push({
        pid: entry.handle.pid,
        running: entry.handle.exitCode === undefined,
        ...(entry.handle.exitCode !== undefined && { exitCode: entry.handle.exitCode }),
      });
    }
    return [...own, ...carried];
  };

  // Mastra's `kill` finds the process through `this.get`, the wrapper above,
  // so a carried one is stopped like one of this sandbox's own.
  wrapped.kill = async (pid) => {
    const killed = await kill(pid);
    if (killed) forget(scope, String(pid), processes);
    return killed;
  };

  if (release) {
    wrapped.release = (pid) => {
      release(pid);
      forget(scope, String(pid), processes);
    };
  }
}

export function resetCarriedProcessesForTests(clock?: () => number): void {
  scopes.clear();
  now = clock ?? (() => Date.now());
}

export function carriedProcessCountForTests(scope: string): number {
  return scopes.get(scope)?.size ?? 0;
}
