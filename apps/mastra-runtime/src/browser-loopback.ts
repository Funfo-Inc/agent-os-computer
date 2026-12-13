/**
 * The agent's browser and `localhost`, in the app on a person's Mac.
 *
 * An agent's browser runs inside the agent computer, a container in a VM, so
 * `localhost` in it is the VM: every container there shares one network, and
 * the VM's port 3000 is the database's API. A coding agent's dev server runs
 * somewhere else since the coding tool moved to the Mac, into the folder the
 * person picked (docs/mac-coding-folder.md). So `localhost:3000` in the
 * agent's browser answered with the database's error while the person's own
 * browser showed the page, and the agent could not check what it built.
 *
 * The agent's Chromium therefore sends its connections to `localhost`, and
 * only those (`--proxy-bypass-list=*;<-loopback>`: the later rule wins, so
 * every other host is still reached directly), to a SOCKS5 proxy here, which
 * picks where each one goes:
 *
 *   1. A program the same agent runs in its sandbox on that port: there, as
 *      before (preview-ports.ts).
 *   2. A server on the Mac that runs from a folder the person picked for that
 *      agent: through the Mac app, which opens the connection from its side
 *      (`MacDials` below; local/mac/vm, MacServers.swift decides).
 *   3. Anything else: the agent computer's own port, as before.
 *
 * Who is asking matters. The proxy is on the loopback address, which every
 * sandboxed command shares, and a way to the Mac must not be open to them. A
 * connection counts only when the kernel says a Chromium this server started
 * for an agent holds its other end (`createBrowserOwners`), and it reaches
 * only that agent's folders.
 *
 * Nothing here runs in the cloud: there is no Mac, and a cloud agent
 * computer's browser keeps reaching `localhost` directly.
 */

import { readdir, readFile, readlink } from "node:fs/promises";
import { connect, createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import type { Duplex } from "node:stream";

import { parseStat } from "./preview-ports.js";

/**
 * The address of the proxy, as the agent's browser is started with it. The
 * launcher the image carries reads it (Dockerfile, `agent-os-chromium`): the
 * browser library takes the path of a program and no launch flags.
 */
export const BROWSER_LOOPBACK_ENV = "AGENT_OS_BROWSER_LOOPBACK_PROXY";

// MARK: the Mac's side of a connection

export type MacDial = { id: string; port: number; agent: string };

export type MacDials = {
  /**
   * A connection to `port` on the Mac for `agent`'s browser. Null when no Mac
   * app is asking (an older one, or none), when the Mac refuses (no server
   * there from that agent's folders), or when it does not answer in time.
   */
  request(input: { port: number; agent: string }): Promise<Duplex | null>;
  /** For the Mac app: the connections wanted, waiting up to `waitMs` for one. */
  next(waitMs: number, signal?: AbortSignal): Promise<MacDial[]>;
  /** The Mac's connection for dial `id`; false when that dial is not waiting. */
  accept(id: string, socket: Duplex, head: Buffer): boolean;
  /** The Mac says no; false when that dial is not waiting. */
  refuse(id: string): boolean;
  /** Whether a Mac app is asking now. */
  listening(): boolean;
};

type Waiting = { dial: MacDial; sent: boolean; settle: (socket: Duplex | null) => void };

/**
 * The connections the agents' browsers want from the Mac, and the Mac's
 * answers. Nothing in the VM can open a connection to the Mac, so the Mac
 * app asks here, with a long wait, and opens each one from its side with a
 * `CONNECT mac-dial:<id>` (preview-ports.ts, `attachPreviewTunnel`).
 */
export function createMacDials(options: { now?: () => number; dialMs?: number } = {}): MacDials {
  const now = options.now ?? Date.now;
  // Long enough for the Mac to look up who holds the port and connect.
  const dialMs = options.dialMs ?? 5_000;
  const waiting = new Map<string, Waiting>();
  let wakers: (() => void)[] = [];
  let sequence = 0;
  let asking = 0;
  let lastAsked = Number.NEGATIVE_INFINITY;

  const wake = () => {
    const ready = wakers;
    wakers = [];
    for (const waker of ready) waker();
  };

  const unsent = (): MacDial[] => {
    const dials: MacDial[] = [];
    for (const entry of waiting.values()) {
      if (entry.sent) continue;
      entry.sent = true;
      dials.push(entry.dial);
    }
    return dials;
  };

  return {
    listening: () => asking > 0 || now() - lastAsked < 5_000,

    request({ port, agent }) {
      if (!(asking > 0 || now() - lastAsked < 5_000)) return Promise.resolve(null);
      sequence += 1;
      const id = String(sequence);
      return new Promise((resolve) => {
        const timer = setTimeout(() => settle(null), dialMs);
        const settle = (socket: Duplex | null) => {
          if (!waiting.delete(id)) {
            // Answered already: one that comes late is nobody's.
            socket?.destroy();
            return;
          }
          clearTimeout(timer);
          resolve(socket);
        };
        waiting.set(id, { dial: { id, port, agent }, sent: false, settle });
        wake();
      });
    },

    async next(waitMs, signal) {
      asking += 1;
      try {
        let dials = unsent();
        if (dials.length === 0 && waitMs > 0 && !signal?.aborted) {
          await new Promise<void>((resolve) => {
            const done = () => {
              clearTimeout(timer);
              signal?.removeEventListener("abort", done);
              wakers = wakers.filter((waker) => waker !== done);
              resolve();
            };
            const timer = setTimeout(done, waitMs);
            signal?.addEventListener("abort", done, { once: true });
            wakers.push(done);
          });
          dials = unsent();
        }
        return dials;
      } finally {
        asking -= 1;
        lastAsked = now();
      }
    },

    accept(id, socket, head) {
      const entry = waiting.get(id);
      if (!entry) return false;
      if (head.length > 0) socket.unshift(head);
      entry.settle(socket);
      return true;
    },

    refuse(id) {
      const entry = waiting.get(id);
      if (!entry) return false;
      entry.settle(null);
      return true;
    },
  };
}

// MARK: where a connection to localhost goes

/** `localhost`, a name under it, `127.x.x.x` or `::1`. */
export function isLoopbackHost(host: string): boolean {
  const name = host.toLowerCase().replace(/^\[(.*)\]$/, "$1").replace(/\.$/, "");
  if (name === "localhost" || name.endsWith(".localhost")) return true;
  if (/^127(\.\d{1,3}){3}$/.test(name)) return true;
  return name === "::1" || name === "0:0:0:0:0:0:0:1";
}

export type LoopbackRoute = (input: { agent: string; host: string; port: number }) => Promise<Duplex | null>;

export function dialTcp(host: string, port: number, timeoutMs = 5_000): Promise<Socket | null> {
  return new Promise((resolve) => {
    const socket = connect({ host: host.replace(/^\[(.*)\]$/, "$1"), port, allowHalfOpen: true });
    const fail = () => {
      socket.destroy();
      resolve(null);
    };
    socket.once("error", fail);
    socket.setTimeout(timeoutMs, fail);
    socket.once("connect", () => {
      socket.off("error", fail);
      socket.setTimeout(0);
      socket.setNoDelay(true);
      resolve(socket);
    });
  });
}

/**
 * Where one of an agent's browser connections goes: its own sandbox's
 * program, then a server from its folders on the Mac, then this computer's
 * port. A port the Mac said no to is not asked about again for a few
 * seconds: a page opens many connections at once.
 */
export function createLoopbackRoute(deps: {
  /** Addresses of the program `agent` runs in its sandbox on `port`, or null. */
  ownProgram: (agent: string, port: number) => Promise<string[] | null>;
  mac: Pick<MacDials, "request">;
  dial?: (host: string, port: number) => Promise<Duplex | null>;
  now?: () => number;
  refusedMs?: number;
}): LoopbackRoute {
  const dial = deps.dial ?? dialTcp;
  const now = deps.now ?? Date.now;
  const refusedMs = deps.refusedMs ?? 3_000;
  const refused = new Map<string, number>();

  return async ({ agent, host, port }) => {
    if (!isLoopbackHost(host)) return dial(host, port);
    const own = await deps.ownProgram(agent, port);
    for (const address of own ?? []) {
      const socket = await dial(address, port);
      if (socket) return socket;
    }
    const key = `${agent}\n${port}`;
    if ((refused.get(key) ?? 0) <= now()) {
      const there = await deps.mac.request({ port, agent });
      if (there) {
        refused.delete(key);
        return there;
      }
      refused.set(key, now() + refusedMs);
    }
    // As before: whatever answers on this computer.
    const name = host.toLowerCase().replace(/^\[(.*)\]$/, "$1");
    const addresses = name === "localhost" || name.endsWith(".localhost") ? ["127.0.0.1", "::1"] : [name];
    for (const address of addresses) {
      const socket = await dial(address, port);
      if (socket) return socket;
    }
    return null;
  };
}

// MARK: which agent's browser is asking

type Process = { pid: number; parent: number; name: string };

async function readText(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return "";
  }
}

/**
 * The inode of the connection from `clientPort` to `serverPort` on this
 * computer, from the kernel's tables (`/proc/net/tcp`, `/proc/net/tcp6`).
 */
export function connectionInode(tables: string[], clientPort: number, serverPort: number): string | null {
  const established = "01";
  for (const table of tables) {
    for (const line of table.split("\n").slice(1)) {
      const fields = line.trim().split(/\s+/);
      if (fields.length < 10 || fields[3] !== established) continue;
      const local = Number.parseInt((fields[1] ?? "").split(":").at(-1) ?? "", 16);
      const remote = Number.parseInt((fields[2] ?? "").split(":").at(-1) ?? "", 16);
      if (local === clientPort && remote === serverPort && fields[9] && fields[9] !== "0") return fields[9];
    }
  }
  return null;
}

/** The profile a Chromium was started with (`--user-data-dir=`), from its arguments. */
export function browserProfileArg(args: string[]): string | null {
  for (const arg of args) {
    if (arg.startsWith("--user-data-dir=")) return arg.slice("--user-data-dir=".length) || null;
  }
  return null;
}

/**
 * Finds the agent whose browser holds a connection to the proxy, or null for
 * anything else. A browser is a process this server started itself (its
 * parent is this process), whose program is the bundled Chromium, and whose
 * profile is a browsing agent's; the connection is its own or one of its
 * children's. A sandboxed command is none of these: its parent is the
 * sandbox, and what it calls itself does not change that.
 *
 * Two things this stands on:
 *
 *  - The server must be allowed to read the browser's program and open files
 *    under /proc, which the kernel refuses for a hidden process, even to its
 *    parent. This server is hidden, and so is every child that inherits its
 *    `LD_PRELOAD` (nodumpable.c). So the browser's launcher starts it without
 *    that, and without the server's environment, whenever it is given the
 *    proxy's address (browser-launcher.sh). Started any other way, a browser
 *    is turned away here.
 *  - Agent commands must run in their sandbox: a command started by this
 *    server directly could start a Chromium of its own, with any profile in
 *    its arguments, and be taken for a browser. server.ts starts the proxy
 *    only then.
 */
export function createBrowserOwners(options: {
  /** The agent browsing with this Chromium and profile, or null. */
  agentFor: (browser: { pid: number; profile: string }) => string | null;
  proc?: string;
  runtimePid?: number;
  /** Where the bundled browsers are (`PLAYWRIGHT_BROWSERS_PATH`). */
  browsersPath?: string;
}): (clientPort: number, serverPort: number) => Promise<string | null> {
  const proc = options.proc ?? "/proc";
  const runtimePid = options.runtimePid ?? process.pid;
  const browsersPath = (options.browsersPath ?? process.env.PLAYWRIGHT_BROWSERS_PATH ?? "/ms-playwright").replace(
    /\/+$/,
    "",
  );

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

  async function holds(pid: number, inode: string): Promise<boolean> {
    let entries: string[] = [];
    try {
      entries = await readdir(join(proc, String(pid), "fd"));
    } catch {
      return false;
    }
    for (const entry of entries) {
      try {
        if ((await readlink(join(proc, String(pid), "fd", entry))) === `socket:[${inode}]`) return true;
      } catch {
        // Closed while we looked.
      }
    }
    return false;
  }

  async function browserAgent(pid: number): Promise<string | null> {
    let program: string;
    try {
      program = await readlink(join(proc, String(pid), "exe"));
    } catch {
      return null;
    }
    if (!program.startsWith(`${browsersPath}/`) || !/\/chrome$/.test(program)) return null;
    const args = (await readText(join(proc, String(pid), "cmdline"))).split("\0").filter(Boolean);
    const profile = browserProfileArg(args);
    return profile ? options.agentFor({ pid, profile }) : null;
  }

  return async (clientPort, serverPort) => {
    const tables = await Promise.all([readText(join(proc, "net/tcp")), readText(join(proc, "net/tcp6"))]);
    const inode = connectionInode(tables, clientPort, serverPort);
    if (!inode) return null;
    const table = await processes();
    const children = new Map<number, number[]>();
    for (const entry of table.values()) children.set(entry.parent, [...(children.get(entry.parent) ?? []), entry.pid]);
    for (const root of children.get(runtimePid) ?? []) {
      const agent = await browserAgent(root);
      if (!agent) continue;
      const family = [root];
      for (let at = 0; at < family.length && family.length < 512; at += 1) {
        family.push(...(children.get(family[at] ?? -1) ?? []));
      }
      for (const pid of family) {
        if (await holds(pid, inode)) return agent;
      }
    }
    return null;
  };
}

// MARK: the proxy

/**
 * A log line for connections the proxy turned away, at most one a minute
 * with a count. A browser that reaches the proxy and is turned away every
 * time means the proxy cannot see the browser's processes (see
 * `createBrowserOwners`), which nothing else would say.
 */
export function refusedBrowserLoopbackLog(
  options: { now?: () => number; everyMs?: number; log?: (line: string) => void } = {},
): (request: { host: string; port: number }) => void {
  const now = options.now ?? Date.now;
  const everyMs = options.everyMs ?? 60_000;
  const log = options.log ?? ((line: string) => console.warn(line));
  let last = Number.NEGATIVE_INFINITY;
  let unsaid = 0;
  return ({ host, port }) => {
    unsaid += 1;
    if (now() - last < everyMs) return;
    last = now();
    log(
      `[browser-loopback] turned away ${unsaid} connection${unsaid === 1 ? "" : "s"} (the last to ${host}:${port}): not from an agent's browser`,
    );
    unsaid = 0;
  };
}

const SOCKS_VERSION = 5;
const NO_AUTH = 0;
const NO_ACCEPTABLE = 0xff;
const CONNECT_COMMAND = 1;
const REPLY_OK = 0;
const REPLY_NOT_ALLOWED = 2;
const REPLY_REFUSED = 5;
const REPLY_COMMAND_UNSUPPORTED = 7;

type Parsed<T> = { value: T; used: number } | "more" | "bad";

/** A SOCKS5 greeting: whether it offers no authentication. */
export function parseGreeting(buffer: Buffer): Parsed<{ noAuth: boolean }> {
  if (buffer.length < 2) return "more";
  if (buffer[0] !== SOCKS_VERSION) return "bad";
  const count = buffer[1] ?? 0;
  if (buffer.length < 2 + count) return "more";
  const methods = [...buffer.subarray(2, 2 + count)];
  return { value: { noAuth: methods.includes(NO_AUTH) }, used: 2 + count };
}

/** A SOCKS5 request: its command, and the host and port it names. */
export function parseRequest(buffer: Buffer): Parsed<{ command: number; host: string; port: number }> {
  if (buffer.length < 5) return "more";
  if (buffer[0] !== SOCKS_VERSION) return "bad";
  const command = buffer[1] ?? 0;
  const type = buffer[3];
  let host: string;
  let at: number;
  if (type === 1) {
    if (buffer.length < 10) return "more";
    host = [...buffer.subarray(4, 8)].join(".");
    at = 8;
  } else if (type === 3) {
    const length = buffer[4] ?? 0;
    if (buffer.length < 5 + length + 2) return "more";
    host = buffer.subarray(5, 5 + length).toString("latin1");
    at = 5 + length;
  } else if (type === 4) {
    if (buffer.length < 22) return "more";
    const groups: string[] = [];
    for (let group = 0; group < 8; group += 1) groups.push(buffer.readUInt16BE(4 + group * 2).toString(16));
    host = groups.join(":").replace(/^(0:){7}1$/, "::1");
    at = 20;
  } else {
    return "bad";
  }
  return { value: { command, host, port: buffer.readUInt16BE(at) }, used: at + 2 };
}

function reply(code: number): Buffer {
  return Buffer.from([SOCKS_VERSION, code, 0, 1, 0, 0, 0, 0, 0, 0]);
}

export type BrowserLoopback = { port: number; close: () => Promise<void> };

/**
 * The proxy the agents' browsers send `localhost` through. Listens on the
 * loopback address only, on a port the system picks.
 */
export async function startBrowserLoopback(options: {
  /** The agent whose browser holds the other end of a connection, or null. */
  owner: (clientPort: number, serverPort: number) => Promise<string | null>;
  route: LoopbackRoute;
  host?: string;
  port?: number;
  /** A connection that was turned away because no agent's browser holds it. */
  onRefused?: (request: { host: string; port: number }) => void;
}): Promise<BrowserLoopback> {
  const server: Server = createServer({ allowHalfOpen: true }, (client) => {
    client.setNoDelay(true);
    client.on("error", () => client.destroy());
    const serverPort = (server.address() as { port: number } | null)?.port ?? 0;
    const owner = options.owner(client.remotePort ?? 0, serverPort).catch(() => null);
    let buffer = Buffer.alloc(0);
    let stage: "greeting" | "request" | "routing" = "greeting";

    const onData = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length > 1024) return void client.destroy();
      if (stage === "greeting") {
        const greeting = parseGreeting(buffer);
        if (greeting === "more") return;
        if (greeting === "bad") return void client.destroy();
        if (!greeting.value.noAuth) return void client.end(Buffer.from([SOCKS_VERSION, NO_ACCEPTABLE]));
        buffer = buffer.subarray(greeting.used);
        stage = "request";
        client.write(Buffer.from([SOCKS_VERSION, NO_AUTH]));
      }
      if (stage === "request") {
        const request = parseRequest(buffer);
        if (request === "more") return;
        if (request === "bad") return void client.destroy();
        stage = "routing";
        client.off("data", onData);
        client.pause();
        const early = buffer.subarray(request.used);
        void carry(request.value, early);
      }
    };

    const carry = async (request: { command: number; host: string; port: number }, early: Buffer) => {
      if (request.command !== CONNECT_COMMAND) return void client.end(reply(REPLY_COMMAND_UNSUPPORTED));
      const agent = await owner;
      if (!agent) {
        options.onRefused?.({ host: request.host, port: request.port });
        return void client.end(reply(REPLY_NOT_ALLOWED));
      }
      const upstream = await options.route({ agent, host: request.host, port: request.port }).catch(() => null);
      if (!upstream) return void client.end(reply(REPLY_REFUSED));
      if (client.destroyed) return void upstream.destroy();
      const close = () => {
        upstream.destroy();
        client.destroy();
      };
      upstream.on("error", close);
      upstream.on("close", close);
      client.on("close", close);
      client.write(reply(REPLY_OK));
      if (early.length > 0) upstream.write(early);
      upstream.pipe(client);
      client.pipe(upstream);
      client.resume();
    };

    client.on("data", onData);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, options.host ?? "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const port = (server.address() as { port: number }).port;
  return {
    port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
