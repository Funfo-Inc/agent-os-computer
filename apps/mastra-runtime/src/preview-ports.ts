/**
 * Preview (local edition): the programs an agent started that listen on a
 * port, such as a dev server, and the way the person's own computer reaches
 * them.
 *
 * In the Mac app the agent computer is a container in a VM. A server an agent
 * starts there answers at `localhost:<port>` inside the VM only, and usually
 * on the loopback address, which nothing outside the container can reach. Two
 * things here close that gap:
 *
 *   - `list` says which ports are listening and whose they are. Every
 *     container of the Mac app's VM shares one network, so the kernel's list
 *     also holds the database, the web app and this server. Only a port whose
 *     socket is held by a process inside an agent's command sandbox counts: a
 *     program an agent started. With no sandbox the list is empty.
 *   - `attachPreviewTunnel` answers HTTP `CONNECT 127.0.0.1:<port>` on this
 *     server's own port with a raw connection to that port. The VM tool on
 *     the Mac listens on `127.0.0.1:<port>` there and carries each connection
 *     through it (local/mac/vm, Preview.swift), so the page keeps its own
 *     address, its hot-reload socket and its cookies: nothing is rewritten.
 *
 * `stop` ends one of them when the person presses Stop beside it in the app,
 * and when nobody has used it for an hour (preview-idle-stop.ts). The list
 * says, for each, the connections open to it now and the memory it holds, so
 * a server is never running unseen, nor costing memory unseen.
 *
 * All of it needs the gateway secret. The list and Stop exist in the cloud
 * too, where the Browser tab of a chat shows them. The tunnel exists only when
 * the agent computer says it is a local edition (`AGENT_OS_EDITION=local`): a
 * cloud agent computer has a public address, and a tunnel there would hand
 * whoever holds the secret a way into every program on it.
 */

import { readdir, readFile, readlink } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { connect, type Socket } from "node:net";
import { join } from "node:path";
import type { Duplex } from "node:stream";

import type { MacDials } from "./browser-loopback.js";
import { SANDBOX_PURPOSE_ENV, type SandboxPurpose } from "./command-sandbox.js";
import { hasGatewaySecret } from "./gateway-auth.js";

export type PreviewPort = {
  port: number;
  /** Addresses to try inside the agent computer, in order. */
  hosts: string[];
  pid: number;
  /** The program's short name (`node`, `python3`). */
  name: string;
  /** Its command line, shortened. */
  command: string;
  /** Where it runs, as the agent sees the path. */
  cwd: string | null;
  /** The agent whose sandbox it runs in. */
  agentSlug: string | null;
  /** When it started, in ms since 1970, or null when the kernel did not say. */
  startedAt: number | null;
  /**
   * Connections open to it now: a page in a browser (its hot-reload socket
   * stays open while the page does), the agent's browser, or anything else.
   * Counted on its side of each, by its own port.
   */
  connections: number;
  /**
   * The memory its processes hold, in bytes: the server, its workers, and the
   * commands that only run it (what Stop ends, `stopTargets`). Their resident
   * sizes added up, so memory two of them share counts twice. Null when the
   * kernel did not say.
   */
  memoryBytes: number | null;
  /**
   * A coding tool's run is going on here: the program is Claude Code or Codex
   * itself, listening for its own reasons, or runs under one in its sandbox
   * (the run that started it is still going on).
   */
  codingRun: boolean;
  /**
   * What started its sandbox (`AGENT_OS_SANDBOX`, command-sandbox.ts): one of
   * the agent's commands, or the person's terminal. Null for anything else
   * (an MCP server, a sign-in), and on a sandbox from before the mark.
   */
  startedFrom: SandboxPurpose | null;
};

type ListeningSocket = { port: number; host: string; inode: string };

/** `start`: when it started, in the kernel's ticks since the computer came up. */
type Process = { pid: number; parent: number; name: string; start: number | null };

/** The kernel counts a process's start in hundredths of a second (`USER_HZ`), on every Linux this runs on. */
const TICKS_PER_SECOND = 100;
/** How long a program asked to stop has before it is made to. */
const STOP_GRACE_MS = 5_000;

const LISTEN = "0A";
const ESTABLISHED = "01";
const COMMAND_LIMIT = 200;

/**
 * The listening sockets in one of the kernel's tables (`/proc/net/tcp`,
 * `/proc/net/tcp6`). Each row gives its address and port in hexadecimal, the
 * address as the machine's own 32-bit words, so its bytes read back to front
 * on the chips we run on.
 */
export function parseListening(table: string, family: 4 | 6): ListeningSocket[] {
  const sockets: ListeningSocket[] = [];
  for (const line of table.split("\n").slice(1)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 10 || fields[3] !== LISTEN) continue;
    const [hexAddress, hexPort] = (fields[1] ?? "").split(":");
    const port = Number.parseInt(hexPort ?? "", 16);
    const inode = fields[9] ?? "0";
    if (!hexAddress || !Number.isInteger(port) || port <= 0 || inode === "0") continue;
    const host = family === 4 ? host4(hexAddress) : host6(hexAddress);
    if (host) sockets.push({ port, host, inode });
  }
  return sockets;
}

/**
 * How many connections are open to each port, from the same tables. A
 * connection between two programs on this computer is two rows, one for each
 * end; only the row whose own port is the port counts, the server's end. The
 * other end's own port is one the kernel picked, which nothing listens on.
 * Only connections that are open: not one closing, nor one the far end has
 * already closed.
 */
export function parseEstablished(tables: string[]): Map<number, number> {
  const open = new Map<number, number>();
  for (const table of tables) {
    for (const line of table.split("\n").slice(1)) {
      const fields = line.trim().split(/\s+/);
      if (fields.length < 4 || fields[3] !== ESTABLISHED) continue;
      const port = Number.parseInt((fields[1] ?? "").split(":")[1] ?? "", 16);
      if (Number.isInteger(port) && port > 0) open.set(port, (open.get(port) ?? 0) + 1);
    }
  }
  return open;
}

/** A process's resident memory in bytes, from `/proc/<pid>/status` (`VmRSS:  123456 kB`); null when absent. */
export function parseResidentBytes(status: string): number | null {
  const match = /^VmRSS:\s+(\d+)\s+kB/m.exec(status);
  return match ? Number(match[1]) * 1024 : null;
}

/** Where to connect for a socket bound to this IPv4 address: itself, or loopback for "every address". */
function host4(hex: string): string | null {
  if (!/^[0-9A-Fa-f]{8}$/.test(hex)) return null;
  const bytes = [6, 4, 2, 0].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  if (bytes.every((byte) => byte === 0)) return "127.0.0.1";
  return bytes.join(".");
}

function host6(hex: string): string | null {
  if (!/^[0-9A-Fa-f]{32}$/.test(hex)) return null;
  // Four 32-bit words, each with its bytes back to front.
  const bytes: number[] = [];
  for (let word = 0; word < 4; word += 1) {
    for (const at of [6, 4, 2, 0]) bytes.push(Number.parseInt(hex.slice(word * 8 + at, word * 8 + at + 2), 16));
  }
  if (bytes.every((byte) => byte === 0)) return "::";
  if (bytes.slice(0, 15).every((byte) => byte === 0) && bytes[15] === 1) return "::1";
  const mapped = bytes.slice(0, 10).every((byte) => byte === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
  if (mapped) {
    const four = bytes.slice(12);
    return four.every((byte) => byte === 0) ? "127.0.0.1" : four.join(".");
  }
  const groups: string[] = [];
  for (let at = 0; at < 16; at += 2) groups.push((((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0)).toString(16));
  return groups.join(":");
}

/**
 * `<pid> (<name>) <state> <parent> …`: the name may hold spaces and brackets.
 * `start` is the 22nd field, when the process started, in ticks since the
 * computer came up; null when the line is cut short.
 */
export function parseStat(stat: string): { parent: number; name: string; start: number | null } | null {
  const open = stat.indexOf("(");
  const close = stat.lastIndexOf(")");
  if (open < 0 || close < open) return null;
  const fields = stat.slice(close + 2).split(" ");
  const parent = Number(fields[1]);
  if (!Number.isInteger(parent)) return null;
  const start = Number(fields[19]);
  return { parent, name: stat.slice(open + 1, close), start: fields[19] && Number.isFinite(start) ? start : null };
}

/** When the computer came up, in seconds since 1970, from `/proc/stat` (`btime 1796300000`); null when absent. */
export function parseBootTime(stat: string): number | null {
  const seconds = Number(/^btime\s+(\d+)/m.exec(stat)?.[1]);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

/** A coding tool is never ended to stop a server it started: it is the agent's work in progress. */
const CODING_TOOLS: ReadonlySet<string> = new Set(["claude", "codex"]);

/**
 * Whether `pid` is a coding tool, or runs under one inside its sandbox: the
 * run is going on. Read from the process names, as `stopTargets` does.
 */
export function inCodingRun(pid: number, table: Map<number, { pid: number; parent: number; name: string }>): boolean {
  let at = table.get(pid);
  for (let depth = 0; at && depth < 64; depth += 1) {
    if (at.name === "bwrap") return false;
    if (CODING_TOOLS.has(at.name)) return true;
    at = table.get(at.parent);
  }
  return false;
}

/**
 * What a sandbox runs, from its own arguments: the `--setenv AGENT_OS_SANDBOX
 * <purpose>` that `agentCommandSandbox` puts before the command. Only before
 * `--`: what follows is the command, which may say anything.
 */
export function sandboxPurpose(args: string[]): SandboxPurpose | null {
  for (let at = 0; at < args.length - 2; at += 1) {
    if (args[at] === "--") return null;
    if (args[at] !== "--setenv" || args[at + 1] !== SANDBOX_PURPOSE_ENV) continue;
    const purpose = args[at + 2];
    return purpose === "command" || purpose === "terminal" ? purpose : null;
  }
  return null;
}

/**
 * Which processes to end to stop the program whose listening process is `pid`.
 *
 * Always that process and everything it started (its workers). Then the
 * processes above it that exist only to run it, up to the sandbox: a dev
 * server is usually `sh -c` → a package manager → the tool's own command →
 * the server, and ending only the last leaves the rest waiting for nothing.
 * "Only to run it" is read off the tree: a process with this one child. The
 * climb stops at the first process that runs something else too, and at a
 * coding tool (which may have started the server on the side and be thinking
 * right now): there only the server and its own wrappers stop.
 *
 * Deepest first, so a parent is not asked to stop before what it waits for.
 */
export function stopTargets(pid: number, table: Map<number, { pid: number; parent: number; name: string }>): number[] {
  const children = new Map<number, number[]>();
  for (const entry of table.values()) children.set(entry.parent, [...(children.get(entry.parent) ?? []), entry.pid]);
  const below: number[] = [];
  const walk = (at: number, depth: number) => {
    if (depth > 64) return;
    for (const child of children.get(at) ?? []) walk(child, depth + 1);
    below.push(at);
  };
  walk(pid, 0);
  // Only inside a sandbox: with none above it, this is not a program an agent started.
  const sandboxed = (() => {
    let at = table.get(table.get(pid)?.parent ?? -1);
    for (let depth = 0; at && depth < 64; depth += 1) {
      if (at.name === "bwrap") return true;
      at = table.get(at.parent);
    }
    return false;
  })();
  const above: number[] = [];
  let at = sandboxed ? table.get(table.get(pid)?.parent ?? -1) : undefined;
  for (let depth = 0; at && depth < 64; depth += 1) {
    if (at.name === "bwrap" || CODING_TOOLS.has(at.name) || (children.get(at.pid) ?? []).length !== 1) break;
    above.push(at.pid);
    at = table.get(at.parent);
  }
  return [...below, ...above];
}

/**
 * The agent a sandbox belongs to, read from the sandbox's own arguments: it
 * binds (or, for a visitor, creates) `<root>/agents/<slug>`.
 */
export function sandboxAgentSlug(args: string[], root: string): string | null {
  const prefix = `${root.replace(/\/+$/, "")}/agents/`;
  for (let at = 0; at < args.length - 1; at += 1) {
    if (args[at] !== "--bind" && args[at] !== "--dir") continue;
    const path = args[at + 1] ?? "";
    if (!path.startsWith(prefix)) continue;
    const slug = path.slice(prefix.length);
    if (slug && !slug.includes("/")) return slug;
  }
  return null;
}

/** Hosts for one port, loopback first; a socket on every IPv6 address usually takes IPv4 too. */
function connectHosts(hosts: string[]): string[] {
  const wanted = new Set<string>();
  for (const host of hosts) {
    if (host === "::") {
      wanted.add("127.0.0.1");
      wanted.add("::1");
    } else {
      wanted.add(host);
    }
  }
  const order = (host: string) => (host === "127.0.0.1" ? 0 : host === "::1" ? 1 : 2);
  return [...wanted].sort((a, b) => order(a) - order(b));
}

async function readText(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return "";
  }
}

export type PreviewPorts = {
  list: () => Promise<PreviewPort[]>;
  find: (port: number) => Promise<PreviewPort | null>;
  /**
   * Stop the program an agent runs on `port`: asked first, and made to after
   * a few seconds. Resolves to the processes it ended, none when no program
   * of an agent's listens there (any other port on this computer is not this
   * list's to stop). `agentSlug` narrows it to that agent's program.
   */
  stop: (port: number, agentSlug?: string | null) => Promise<number[]>;
};

/**
 * `root` is the volume (`MASTRA_ROOT`); `proc` is `/proc`, or a folder shaped
 * like it in a test. `kill` is `process.kill`, or the test's.
 */
export function createPreviewPorts(options: {
  root: string;
  proc?: string;
  now?: () => number;
  kill?: (pid: number, signal: NodeJS.Signals) => void;
  /** How long a program asked to stop has before it is made to; the test's is short. */
  graceMs?: number;
}): PreviewPorts {
  const proc = options.proc ?? "/proc";
  const now = options.now ?? Date.now;
  const kill = options.kill ?? ((pid: number, signal: NodeJS.Signals) => void process.kill(pid, signal));
  /** Who holds each port, worked out by walking every process: kept while the same sockets listen. */
  let attributed: { at: number; signature: string; ports: PreviewPort[] } | null = null;
  /** The last answer, with the connections open then. */
  let answered: { at: number; ports: PreviewPort[] } | null = null;

  /** The kernel's two tables of TCP sockets, IPv4 and IPv6. */
  async function tables(): Promise<[string, string]> {
    return Promise.all([readText(join(proc, "net/tcp")), readText(join(proc, "net/tcp6"))]);
  }

  async function listening(read?: [string, string]): Promise<ListeningSocket[]> {
    const [four, six] = read ?? (await tables());
    return [...parseListening(four, 4), ...parseListening(six, 6)];
  }

  /** The resident memory of these processes added up; null when none of them said. */
  async function memoryOf(pids: number[]): Promise<number | null> {
    const sizes = await Promise.all(pids.map(async (pid) => parseResidentBytes(await readText(join(proc, String(pid), "status")))));
    const known = sizes.filter((size): size is number => size !== null);
    return known.length > 0 ? known.reduce((sum, size) => sum + size, 0) : null;
  }

  async function processes(): Promise<Map<number, Process>> {
    const table = new Map<number, Process>();
    let names: string[] = [];
    try {
      names = await readdir(proc);
    } catch {
      return table;
    }
    await Promise.all(
      names
        .filter((name) => /^\d+$/.test(name))
        .map(async (name) => {
          const stat = parseStat(await readText(join(proc, name, "stat")));
          if (stat) table.set(Number(name), { pid: Number(name), ...stat });
        }),
    );
    return table;
  }

  /**
   * The sandbox a process runs in: the pids of the `bwrap` processes above
   * it, nearest first (a sandbox is two of them, one inside the other), or
   * none.
   */
  function sandboxOf(pid: number, table: Map<number, Process>): number[] {
    const sandbox: number[] = [];
    let at = table.get(pid);
    for (let depth = 0; at && depth < 64; depth += 1) {
      if (at.name === "bwrap") sandbox.push(at.pid);
      at = table.get(at.parent);
    }
    return sandbox;
  }

  async function agentOf(sandbox: number[]): Promise<string | null> {
    for (const pid of sandbox) {
      const slug = sandboxAgentSlug(await argsOf(pid), options.root);
      if (slug) return slug;
    }
    return null;
  }

  async function purposeOf(sandbox: number[]): Promise<SandboxPurpose | null> {
    for (const pid of sandbox) {
      const purpose = sandboxPurpose(await argsOf(pid));
      if (purpose) return purpose;
    }
    return null;
  }

  async function socketsHeldBy(pid: number): Promise<Set<string>> {
    const held = new Set<string>();
    let entries: string[] = [];
    try {
      entries = await readdir(join(proc, String(pid), "fd"));
    } catch {
      return held;
    }
    await Promise.all(
      entries.map(async (entry) => {
        try {
          const match = /^socket:\[(\d+)\]$/.exec(await readlink(join(proc, String(pid), "fd", entry)));
          if (match?.[1]) held.add(match[1]);
        } catch {
          // The descriptor closed while we looked.
        }
      }),
    );
    return held;
  }

  async function argsOf(pid: number): Promise<string[]> {
    return (await readText(join(proc, String(pid), "cmdline"))).split("\0").filter(Boolean);
  }

  async function attribute(sockets: ListeningSocket[], table: Map<number, Process>): Promise<PreviewPort[]> {
    const byInode = new Map<string, ListeningSocket[]>();
    for (const socket of sockets) byInode.set(socket.inode, [...(byInode.get(socket.inode) ?? []), socket]);
    const boot = parseBootTime(await readText(join(proc, "stat")));
    const found = new Map<number, { pid: number; sandbox: number[]; hosts: string[] }>();
    // Lowest pid first: of a server and the workers it started, the server.
    const sandboxed = [...table.keys()].sort((a, b) => a - b).flatMap((pid) => {
      const sandbox = sandboxOf(pid, table);
      // Not the sandbox's own two processes: they hold no program's socket.
      return sandbox.length === 0 || table.get(pid)?.name === "bwrap" ? [] : [{ pid, sandbox }];
    });
    for (const { pid, sandbox } of sandboxed) {
      for (const inode of await socketsHeldBy(pid)) {
        for (const socket of byInode.get(inode) ?? []) {
          const entry = found.get(socket.port);
          if (!entry) found.set(socket.port, { pid, sandbox, hosts: [socket.host] });
          else if (entry.pid === pid) entry.hosts.push(socket.host);
        }
      }
    }
    const ports = await Promise.all(
      [...found.entries()].map(async ([port, entry]): Promise<PreviewPort> => {
        const args = await argsOf(entry.pid);
        const command = args.join(" ");
        let cwd: string | null = null;
        try {
          cwd = await readlink(join(proc, String(entry.pid), "cwd"));
        } catch {
          // Gone, or not ours to read.
        }
        return {
          port,
          hosts: connectHosts(entry.hosts),
          pid: entry.pid,
          name: table.get(entry.pid)?.name ?? "",
          command: command.length > COMMAND_LIMIT ? `${command.slice(0, COMMAND_LIMIT - 1)}…` : command,
          cwd,
          agentSlug: await agentOf(entry.sandbox),
          startedAt: (() => {
            const start = table.get(entry.pid)?.start ?? null;
            return boot === null || start === null ? null : Math.round((boot + start / TICKS_PER_SECOND) * 1000);
          })(),
          // Counted afresh at every look (`list`).
          connections: 0,
          memoryBytes: await memoryOf(stopTargets(entry.pid, table)),
          codingRun: inCodingRun(entry.pid, table),
          startedFrom: await purposeOf(entry.sandbox),
        };
      }),
    );
    return ports.sort((a, b) => a.port - b.port);
  }

  async function list(): Promise<PreviewPort[]> {
    // A page asks for many things at once, each through `find`.
    if (answered && now() - answered.at < 1_000) return answered.ports;
    const read = await tables();
    const sockets = await listening(read);
    const signature = sockets
      .map((socket) => `${socket.port}:${socket.inode}`)
      .sort()
      .join(",");
    // The same sockets as last time are the same programs: no need to walk
    // every process again. Looked at afresh now and then all the same (the
    // memory each holds with it).
    if (!attributed || attributed.signature !== signature || now() - attributed.at >= 15_000) {
      attributed = { at: now(), signature, ports: await attribute(sockets, await processes()) };
    }
    // Connections come and go without a socket starting to listen: counted at every look.
    const open = parseEstablished(read);
    const ports = attributed.ports.map((entry) => ({ ...entry, connections: open.get(entry.port) ?? 0 }));
    answered = { at: now(), ports };
    return ports;
  }

  async function stop(port: number, agentSlug?: string | null): Promise<number[]> {
    // Looked at afresh: what is ended must be what listens there now.
    const table = await processes();
    const program = (await attribute(await listening(), table)).find((entry) => entry.port === port);
    if (!program || (agentSlug && program.agentSlug !== agentSlug)) return [];
    const targets = stopTargets(program.pid, table).map((pid) => ({ pid, start: table.get(pid)?.start ?? null }));
    const signal = (pid: number, name: NodeJS.Signals) => {
      try {
        kill(pid, name);
      } catch {
        // Already gone, or not this server's to end.
      }
    };
    for (const target of targets) signal(target.pid, "SIGTERM");
    attributed = null;
    answered = null;
    const timer = setTimeout(() => {
      void (async () => {
        for (const target of targets) {
          // Only the same process: a number is given to another one once it is free.
          const stat = parseStat(await readText(join(proc, String(target.pid), "stat")));
          if (stat && stat.start === target.start) signal(target.pid, "SIGKILL");
        }
        attributed = null;
        answered = null;
      })();
    }, options.graceMs ?? STOP_GRACE_MS);
    timer.unref?.();
    return targets.map((target) => target.pid);
  }

  return {
    list,
    find: async (port) => (await list()).find((entry) => entry.port === port) ?? null,
    stop,
  };
}

/** `127.0.0.1:5173` or `localhost:5173`: only a port on this computer itself. */
export function tunnelPort(target: string | undefined): number | null {
  const match = /^(?:127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})$/.exec(target ?? "");
  if (!match) return null;
  const port = Number(match[1]);
  return port >= 1 && port <= 65_535 ? port : null;
}

/** `mac-dial:<id>`, the Mac app's way back in for one dial (browser-loopback.ts); null for anything else. */
export function macDialId(target: string | undefined): string | null {
  return /^mac-dial:(\d{1,12})$/.exec(target ?? "")?.[1] ?? null;
}

function dial(host: string, port: number): Promise<Socket | null> {
  return new Promise((resolve) => {
    const socket = connect({ host, port, allowHalfOpen: true });
    const fail = () => {
      socket.destroy();
      resolve(null);
    };
    socket.once("error", fail);
    socket.setTimeout(5_000, fail);
    socket.once("connect", () => {
      socket.off("error", fail);
      socket.setTimeout(0);
      resolve(socket);
    });
  });
}

function header(request: IncomingMessage, name: string): string | null {
  const value = request.headers[name];
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

type ConnectServer = {
  on(event: "connect", listener: (request: IncomingMessage, socket: Duplex, head: Buffer) => void): unknown;
};

/**
 * Answers `CONNECT 127.0.0.1:<port>` with a raw connection to a program an
 * agent is running on that port. Any other port is refused: the caller holds
 * the gateway secret, but this must not be a way to the database either.
 *
 * `CONNECT mac-dial:<id>` is the other direction: the Mac app's connection to
 * a server on the Mac, which an agent's browser asked for
 * (browser-loopback.ts). It is handed to that browser as it is.
 */
export function attachPreviewTunnel(
  server: ConnectServer,
  options: { gatewaySecret: string; ports: Pick<PreviewPorts, "find">; dials?: Pick<MacDials, "accept"> },
): void {
  server.on("connect", (request, socket, head) => {
    const refuse = (status: number, text: string) => {
      socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    socket.on("error", () => socket.destroy());
    void (async () => {
      const authorized = hasGatewaySecret(
        { authorization: header(request, "authorization"), mastraAuth: header(request, "x-mastra-auth") },
        options.gatewaySecret,
      );
      if (!authorized) return refuse(401, "Unauthorized");
      const dialId = macDialId(request.url);
      if (dialId !== null) {
        if (!options.dials) return refuse(404, "Not Found");
        socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        // Nobody waits for it any more (too late): the Mac's side sees it close.
        if (!options.dials.accept(dialId, socket, head)) socket.destroy();
        return;
      }
      const port = tunnelPort(request.url);
      if (port === null) return refuse(400, "Bad Request");
      const target = await options.ports.find(port);
      if (!target) return refuse(404, "Not Found");
      let upstream: Socket | null = null;
      for (const host of target.hosts) {
        upstream = await dial(host, port);
        if (upstream) break;
      }
      if (!upstream) return refuse(502, "Bad Gateway");
      if (socket.destroyed) {
        upstream.destroy();
        return;
      }
      const there = upstream;
      const close = () => {
        there.destroy();
        socket.destroy();
      };
      there.on("error", close);
      there.on("close", close);
      socket.on("close", close);
      there.setNoDelay(true);
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) there.write(head);
      there.pipe(socket);
      socket.pipe(there);
    })().catch(() => socket.destroy());
  });
}
