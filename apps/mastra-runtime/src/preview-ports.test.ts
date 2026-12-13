import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { connect, createServer, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import {
  attachPreviewTunnel,
  createPreviewPorts,
  inCodingRun,
  parseBootTime,
  parseEstablished,
  parseListening,
  parseResidentBytes,
  parseStat,
  sandboxAgentSlug,
  sandboxPurpose,
  stopTargets,
  tunnelPort,
  type PreviewPort,
} from "./preview-ports.js";

const ROOT = "/home/mastra";
const HEADER = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode";

function row(address: string, port: number, state: string, inode: number, remote = "00000000:0000"): string {
  const hexPort = port.toString(16).toUpperCase().padStart(4, "0");
  return `   0: ${address}:${hexPort} ${remote} ${state} 00000000:00000000 00:00000000 00000000  1000        0 ${inode} 1 0000000000000000 100 0 0 10 0`;
}

/** The far end of a connection, as the kernel's table writes it. */
function to(address: string, port: number): string {
  return `${address}:${port.toString(16).toUpperCase().padStart(4, "0")}`;
}

const ANY4 = "00000000";
const LOOPBACK4 = "0100007F";
const ANY6 = "0".repeat(32);
const LOOPBACK6 = "00000000000000000000000001000000";

describe("parseListening", () => {
  it("reads the port and where to connect, and skips sockets that are not listening", () => {
    const table = [HEADER, row(LOOPBACK4, 5173, "0A", 200), row(ANY4, 8080, "0A", 300), row("0A00020F", 44321, "01", 301)].join("\n");
    assert.deepEqual(parseListening(table, 4), [
      { port: 5173, host: "127.0.0.1", inode: "200" },
      { port: 8080, host: "127.0.0.1", inode: "300" },
    ]);
  });

  it("keeps an address that is neither loopback nor every address", () => {
    assert.deepEqual(parseListening([HEADER, row("0540A8C0", 9000, "0A", 7)].join("\n"), 4), [
      { port: 9000, host: "192.168.64.5", inode: "7" },
    ]);
  });

  it("reads IPv6 loopback and every address", () => {
    const table = [HEADER, row(LOOPBACK6, 5173, "0A", 201), row(ANY6, 3001, "0A", 400)].join("\n");
    assert.deepEqual(parseListening(table, 6), [
      { port: 5173, host: "::1", inode: "201" },
      { port: 3001, host: "::", inode: "400" },
    ]);
  });
});

describe("parseEstablished", () => {
  it("counts the open connections to each port, on the server's end only", () => {
    const four = [
      HEADER,
      row(LOOPBACK4, 5173, "0A", 200),
      // A browser's connection to 5173: the server's end, and the browser's (its own port is one the kernel picked).
      row(LOOPBACK4, 5173, "01", 210, to(LOOPBACK4, 51000)),
      row(LOOPBACK4, 51000, "01", 211, to(LOOPBACK4, 5173)),
      // A second one, and one the browser has closed (CLOSE_WAIT) or that is closing (TIME_WAIT): not open.
      row(LOOPBACK4, 5173, "01", 212, to(LOOPBACK4, 51001)),
      row(LOOPBACK4, 5173, "08", 213, to(LOOPBACK4, 51002)),
      row(LOOPBACK4, 5173, "06", 0, to(LOOPBACK4, 51003)),
    ].join("\n");
    const six = [HEADER, row(LOOPBACK6, 3001, "01", 401, to(LOOPBACK6, 52000))].join("\n");
    const open = parseEstablished([four, six]);
    assert.equal(open.get(5173), 2);
    assert.equal(open.get(3001), 1);
    assert.equal(open.get(51000), 1, "the browser's end is counted under its own port, which nothing listens on");
    assert.equal(open.get(8080), undefined);
  });
});

describe("parseResidentBytes", () => {
  it("reads the resident memory in bytes", () => {
    assert.equal(parseResidentBytes("Name:\tnode\nVmPeak:\t 900000 kB\nVmRSS:\t  123456 kB\nThreads:\t11\n"), 123456 * 1024);
    assert.equal(parseResidentBytes("Name:\tkthreadd\nState:\tS\n"), null, "a kernel thread has none");
    assert.equal(parseResidentBytes(""), null);
  });
});

describe("sandboxPurpose", () => {
  it("reads what the sandbox runs, before the command only", () => {
    assert.equal(sandboxPurpose(["bwrap", "--setenv", "AGENT_OS_SANDBOX", "command", "--", "sh", "-c", "x"]), "command");
    assert.equal(sandboxPurpose(["bwrap", "--setenv", "AGENT_OS_SANDBOX", "terminal", "--", "sh", "-c", "x"]), "terminal");
    assert.equal(sandboxPurpose(["bwrap", "--", "sh", "-c", "x", "--setenv", "AGENT_OS_SANDBOX", "command"]), null, "said by the command");
    assert.equal(sandboxPurpose(["bwrap", "--setenv", "AGENT_OS_SANDBOX", "root", "--", "x"]), null);
    assert.equal(sandboxPurpose(["bwrap", "--", "node", "mcp-server.js"]), null, "an MCP server's sandbox");
  });
});

describe("inCodingRun", () => {
  const tree = (rows: [pid: number, parent: number, name: string][]) =>
    new Map(rows.map(([pid, parent, name]) => [pid, { pid, parent, name }]));

  it("is a coding tool itself, or runs under one inside its sandbox", () => {
    const table = tree([
      [10, 1, "node"],
      [11, 10, "claude"],
      [20, 11, "bwrap"],
      [21, 20, "bwrap"],
      [30, 21, "claude"],
      [31, 30, "sh"],
      [32, 31, "node"],
      [40, 21, "sh"],
      [41, 40, "node"],
    ]);
    assert.equal(inCodingRun(32, table), true, "a server Claude Code started");
    assert.equal(inCodingRun(30, table), true, "Claude Code listening itself");
    assert.equal(inCodingRun(41, table), false, "another command's server");
    assert.equal(inCodingRun(20, table), false, "not past the sandbox");
  });
});

describe("parseStat", () => {
  it("finds the parent after a name with spaces and brackets", () => {
    assert.deepEqual(parseStat("41 (next-server (v1) S 30 41 20 0 -1"), { parent: 30, name: "next-server (v1", start: null });
    assert.equal(parseStat("garbage"), null);
  });

  it("reads when the process started, the 22nd field", () => {
    const line = "41 (node) S 30 41 20 0 -1 4194304 100 0 0 0 5 2 0 0 20 0 11 0 12345 1000000 500 18446744073709551615";
    assert.deepEqual(parseStat(line), { parent: 30, name: "node", start: 12345 });
  });
});

describe("parseBootTime", () => {
  it("reads when the computer came up", () => {
    assert.equal(parseBootTime("cpu  1 2 3\nctxt 99\nbtime 1796300000\nprocesses 5\n"), 1796300000);
    assert.equal(parseBootTime("cpu  1 2 3\n"), null);
    assert.equal(parseBootTime(""), null);
  });
});

describe("sandboxAgentSlug", () => {
  it("reads the agent from the folder the sandbox binds", () => {
    const args = ["bwrap", "--unshare-pid", "--tmpfs", ROOT, "--bind", `${ROOT}/agents/cody`, `${ROOT}/agents/cody`, "--", "sh", "-c", "x"];
    assert.equal(sandboxAgentSlug(args, ROOT), "cody");
    assert.equal(sandboxAgentSlug(["bwrap", "--dir", `${ROOT}/agents/lin`], `${ROOT}/`), "lin");
  });

  it("does not take a folder inside an agent's, or another volume's", () => {
    assert.equal(sandboxAgentSlug(["bwrap", "--bind", `${ROOT}/agents/cody/users/a`, "x"], ROOT), null);
    assert.equal(sandboxAgentSlug(["bwrap", "--bind", "/srv/agents/cody", "x"], ROOT), null);
  });
});

describe("stopTargets", () => {
  const tree = (rows: [pid: number, parent: number, name: string][]) =>
    new Map(rows.map(([pid, parent, name]) => [pid, { pid, parent, name }]));

  it("ends nothing above a process that has no sandbox over it", () => {
    const table = tree([
      [1, 0, "tini"],
      [10, 1, "node"],
      [11, 10, "node"],
    ]);
    assert.deepEqual(stopTargets(11, table), [11]);
  });

  it("stops at the sandbox, and does not climb past a process with other children", () => {
    const table = tree([
      [20, 1, "bwrap"],
      [21, 20, "bwrap"],
      [30, 21, "node"],
      [31, 30, "sh"],
      [32, 31, "node"],
      [33, 30, "sh"],
    ]);
    // The command (30) runs the server through a shell (31) and something else (33).
    assert.deepEqual(stopTargets(32, table), [32, 31]);
  });

  it("never ends a coding tool for a server it started, even while that is all it runs", () => {
    for (const tool of ["claude", "codex"]) {
      const table = tree([
        [20, 1, "bwrap"],
        [21, 20, "bwrap"],
        [30, 21, tool],
        [31, 30, "sh"],
        [32, 31, "node"],
      ]);
      assert.deepEqual(stopTargets(32, table), [32, 31], tool);
    }
  });
});

describe("tunnelPort", () => {
  it("takes a port on this computer and nothing else", () => {
    assert.equal(tunnelPort("127.0.0.1:5173"), 5173);
    assert.equal(tunnelPort("localhost:3000"), 3000);
    assert.equal(tunnelPort("10.0.0.1:80"), null);
    assert.equal(tunnelPort("127.0.0.1:0"), null);
    assert.equal(tunnelPort("127.0.0.1:70000"), null);
    assert.equal(tunnelPort("example.com:443"), null);
    assert.equal(tunnelPort(undefined), null);
  });
});

/** A folder shaped like /proc: the kernel's two tables and a few processes. */
function fakeProc(): string {
  const proc = mkdtempSync(join(tmpdir(), "preview-ports-"));
  mkdirSync(join(proc, "net"));
  writeFileSync(
    join(proc, "net/tcp"),
    [
      HEADER,
      // The database: another container's, so no process here holds it.
      row(ANY4, 5432, "0A", 100),
      row(LOOPBACK4, 5173, "0A", 200),
      // This server's own port.
      row(ANY4, 8080, "0A", 300),
      row(LOOPBACK4, 4000, "0A", 500),
      // The browser's two connections to Vite (5173), and Vite's own end of each.
      row(LOOPBACK4, 5173, "01", 210, to(LOOPBACK4, 51000)),
      row(LOOPBACK4, 51000, "01", 211, to(LOOPBACK4, 5173)),
      row(LOOPBACK4, 5173, "01", 212, to(LOOPBACK4, 51001)),
      row(LOOPBACK4, 51001, "01", 213, to(LOOPBACK4, 5173)),
      // The person's terminal runs a server, and Claude Code runs one in a coding run.
      row(LOOPBACK4, 8000, "0A", 600),
      row(LOOPBACK4, 9000, "0A", 700),
    ].join("\n"),
  );
  writeFileSync(join(proc, "net/tcp6"), [HEADER, row(LOOPBACK6, 5173, "0A", 201), row(ANY6, 3001, "0A", 400)].join("\n"));
  // The computer came up at 1796300000 s; a process's start is in hundredths of a second after that.
  writeFileSync(join(proc, "stat"), "cpu  1 2 3 4\nbtime 1796300000\nprocesses 99\n");
  const processes: {
    pid: number;
    parent: number;
    name: string;
    args: string[];
    sockets?: number[];
    cwd?: string;
    start?: number;
    /** Resident memory, in kB. */
    rss?: number;
  }[] = [
    { pid: 1, parent: 0, name: "tini", args: ["tini"] },
    { pid: 10, parent: 1, name: "node", args: ["node", "dist/server.js"], sockets: [300] },
    {
      pid: 20,
      parent: 10,
      name: "bwrap",
      args: [
        "bwrap", "--tmpfs", ROOT, "--bind", `${ROOT}/agents/cody`, `${ROOT}/agents/cody`,
        "--setenv", "AGENT_OS_SANDBOX", "command", "--", "sh", "-c", "npm run dev",
      ],
    },
    { pid: 21, parent: 20, name: "bwrap", args: ["bwrap"] },
    { pid: 30, parent: 21, name: "sh", args: ["sh", "-c", "npm run dev"], rss: 1_000 },
    {
      pid: 40,
      parent: 30,
      name: "node",
      args: ["node", "node_modules/.bin/vite"],
      sockets: [200, 201],
      cwd: `${ROOT}/agents/cody/app`,
      start: 12_345,
      rss: 150_000,
    },
    { pid: 41, parent: 30, name: "next-server (v1", args: ["next-server"], sockets: [400], cwd: `${ROOT}/agents/cody/site`, rss: 900_000 },
    // A worker that shares its parent's socket.
    { pid: 42, parent: 41, name: "node", args: ["node", "worker.js"], sockets: [400], rss: 100_000 },
    // A second sandbox whose whole command is one server: sh → pnpm → next dev → the server and its worker.
    {
      pid: 50,
      parent: 10,
      name: "bwrap",
      args: ["bwrap", "--tmpfs", ROOT, "--bind", `${ROOT}/agents/ada`, `${ROOT}/agents/ada`, "--", "sh", "-c", "pnpm dev"],
    },
    { pid: 51, parent: 50, name: "bwrap", args: ["bwrap"] },
    { pid: 60, parent: 51, name: "sh", args: ["sh", "-c", "pnpm dev"] },
    { pid: 61, parent: 60, name: "node", args: ["node", "pnpm", "dev"] },
    { pid: 62, parent: 61, name: "node", args: ["node", "next", "dev"] },
    { pid: 63, parent: 62, name: "next-server (v1", args: ["next-server"], sockets: [500], start: 500 },
    { pid: 64, parent: 63, name: "node", args: ["node", "worker.js"] },
    // The person's terminal: a shell in a sandbox marked as theirs, running a static server.
    {
      pid: 70,
      parent: 10,
      name: "bwrap",
      args: ["bwrap", "--bind", `${ROOT}/agents/cody`, `${ROOT}/agents/cody`, "--setenv", "AGENT_OS_SANDBOX", "terminal", "--", "sh", "-c", "pty"],
    },
    { pid: 71, parent: 70, name: "bwrap", args: ["bwrap"] },
    { pid: 72, parent: 71, name: "bash", args: ["bash"] },
    { pid: 73, parent: 72, name: "python3", args: ["python3", "-m", "http.server", "8000"], sockets: [600] },
    // A coding run: Claude Code started a server.
    {
      pid: 80,
      parent: 10,
      name: "bwrap",
      args: ["bwrap", "--bind", `${ROOT}/agents/cody`, `${ROOT}/agents/cody`, "--setenv", "AGENT_OS_SANDBOX", "command", "--", "sh", "-c", "claude -p"],
    },
    { pid: 81, parent: 80, name: "bwrap", args: ["bwrap"] },
    { pid: 82, parent: 81, name: "claude", args: ["claude", "-p"] },
    { pid: 83, parent: 82, name: "node", args: ["node", "server.js"], sockets: [700] },
  ];
  for (const entry of processes) {
    const dir = join(proc, String(entry.pid));
    mkdirSync(join(dir, "fd"), { recursive: true });
    const tail = entry.start === undefined ? "" : ` 0 0 0 0 0 0 0 0 0 20 0 1 0 ${entry.start} 1000 10`;
    writeFileSync(join(dir, "stat"), `${entry.pid} (${entry.name}) S ${entry.parent} ${entry.pid} 1 0 -1${tail}`);
    writeFileSync(join(dir, "cmdline"), `${entry.args.join("\0")}\0`);
    symlinkSync("/dev/null", join(dir, "fd/0"));
    (entry.sockets ?? []).forEach((inode, at) => symlinkSync(`socket:[${inode}]`, join(dir, `fd/${at + 3}`)));
    if (entry.cwd) symlinkSync(entry.cwd, join(dir, "cwd"));
    if (entry.rss !== undefined) writeFileSync(join(dir, "status"), `Name:\t${entry.name}\nVmRSS:\t${entry.rss} kB\n`);
  }
  return proc;
}

describe("createPreviewPorts", () => {
  const proc = fakeProc();
  after(() => rmSync(proc, { recursive: true, force: true }));

  it("lists only the ports a program inside an agent's sandbox holds", async () => {
    const ports = await createPreviewPorts({ root: ROOT, proc }).list();
    assert.deepEqual(
      ports.map((entry) => entry.port),
      [3001, 4000, 5173, 8000, 9000],
    );
  });

  it("says whose each one is, and where to connect", async () => {
    const ports = createPreviewPorts({ root: ROOT, proc });
    assert.deepEqual(await ports.find(5173), {
      port: 5173,
      hosts: ["127.0.0.1", "::1"],
      pid: 40,
      name: "node",
      command: "node node_modules/.bin/vite",
      cwd: `${ROOT}/agents/cody/app`,
      agentSlug: "cody",
      // 123.45 s after the computer came up.
      startedAt: 1796300123450,
      // The browser's two connections.
      connections: 2,
      // Vite alone: `sh` (30) runs Next.js too, so Stop would not end it.
      memoryBytes: 150_000 * 1024,
      codingRun: false,
      startedFrom: "command",
    } satisfies PreviewPort);
    // A socket on every IPv6 address: the server, not its worker, and IPv4 first.
    const next = await ports.find(3001);
    assert.equal(next?.pid, 41);
    assert.deepEqual(next?.hosts, ["127.0.0.1", "::1"]);
    assert.equal(next?.startedAt, null, "the kernel's line was cut short: no time, not a wrong one");
    assert.equal(next?.connections, 0);
    assert.equal(next?.memoryBytes, 1_000_000 * 1024, "the server and its worker");
    assert.equal(await ports.find(5432), null);
    assert.equal(await ports.find(8080), null);
  });

  it("says what started each one's sandbox, and whether a coding run is going on", async () => {
    const ports = createPreviewPorts({ root: ROOT, proc });
    const terminal = await ports.find(8000);
    assert.equal(terminal?.startedFrom, "terminal");
    assert.equal(terminal?.codingRun, false);
    assert.equal(terminal?.memoryBytes, null, "the kernel did not say");
    const coding = await ports.find(9000);
    assert.equal(coding?.startedFrom, "command");
    assert.equal(coding?.codingRun, true);
    assert.equal((await ports.find(4000))?.startedFrom, null, "a sandbox from before the mark");
  });

  it("stops a server and its workers, and leaves the rest of a command that does other things", async () => {
    const ended: string[] = [];
    const ports = createPreviewPorts({ root: ROOT, proc, graceMs: 5, kill: (pid, signal) => void ended.push(`${signal} ${pid}`) });
    // `sh` (30) also runs Vite (40): only the server on 3001 and its worker go.
    assert.deepEqual(await ports.stop(3001), [42, 41]);
    assert.deepEqual(ended, ["SIGTERM 42", "SIGTERM 41"]);
    // Still there a moment later (this folder never changes): made to stop.
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.deepEqual(ended, ["SIGTERM 42", "SIGTERM 41", "SIGKILL 42", "SIGKILL 41"]);
  });

  it("stops the whole command when the command is only the server", async () => {
    const ended: number[] = [];
    const ports = createPreviewPorts({ root: ROOT, proc, graceMs: 60_000, kill: (pid) => void ended.push(pid) });
    assert.deepEqual(await ports.stop(4000, "ada"), [64, 63, 62, 61, 60]);
    assert.deepEqual(ended, [64, 63, 62, 61, 60], "deepest first, and never the sandbox's own processes");
  });

  it("stops nothing that is not an agent's program, or not the agent's it was asked for", async () => {
    const ended: number[] = [];
    const ports = createPreviewPorts({ root: ROOT, proc, kill: (pid) => void ended.push(pid) });
    assert.deepEqual(await ports.stop(5432), [], "the database");
    assert.deepEqual(await ports.stop(8080), [], "this server");
    assert.deepEqual(await ports.stop(9999), [], "nothing listens there");
    assert.deepEqual(await ports.stop(4000, "cody"), [], "Ada's server, asked for as Cody's");
    assert.deepEqual(ended, []);
  });

  it("goes on when a process is already gone", async () => {
    const ports = createPreviewPorts({
      root: ROOT,
      proc,
      graceMs: 60_000,
      kill: () => {
        throw new Error("ESRCH");
      },
    });
    assert.deepEqual(await ports.stop(5173), [40]);
  });

  it("answers with an empty list where there is no /proc", async () => {
    assert.deepEqual(await createPreviewPorts({ root: ROOT, proc: join(proc, "missing") }).list(), []);
  });
});

function listen(server: Server | ReturnType<typeof createHttpServer>): Promise<number> {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
}

/** Send one CONNECT and return the status line, and what the far end sent back to `send`. */
function throughTunnel(tunnel: number, target: string, secret: string, send?: string): Promise<{ status: string; echoed: string }> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port: tunnel });
    let received = Buffer.alloc(0);
    let status = "";
    socket.on("error", reject);
    socket.on("connect", () => {
      socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\nAuthorization: Bearer ${secret}\r\n\r\n`);
    });
    socket.on("data", (chunk) => {
      received = Buffer.concat([received, chunk]);
      const end = received.indexOf("\r\n\r\n");
      if (!status && end >= 0) {
        status = received.subarray(0, received.indexOf("\r\n")).toString();
        received = received.subarray(end + 4);
        if (!status.includes(" 200 ") || !send) {
          socket.destroy();
          resolve({ status, echoed: "" });
          return;
        }
        socket.write(send);
      }
      if (status && send && received.length >= send.length) {
        socket.destroy();
        resolve({ status, echoed: received.toString() });
      }
    });
    socket.on("close", () => resolve({ status, echoed: received.toString() }));
  });
}

describe("attachPreviewTunnel", () => {
  const SECRET = "s3cr3t-of-this-computer";
  const echo = createServer((socket) => socket.pipe(socket));
  const http = createHttpServer();
  let program = 0;
  attachPreviewTunnel(http, {
    gatewaySecret: SECRET,
    ports: {
      find: async (port) =>
        port === program
          ? {
              port,
              hosts: ["127.0.0.1"],
              pid: 1,
              name: "echo",
              command: "echo",
              cwd: null,
              agentSlug: "cody",
              startedAt: null,
              connections: 0,
              memoryBytes: null,
              codingRun: false,
              startedFrom: "command",
            }
          : null,
    },
  });
  after(() => {
    echo.close();
    http.close();
  });

  it("carries bytes both ways to a program an agent is running", async () => {
    program = await listen(echo);
    const tunnel = await listen(http);
    const answer = await throughTunnel(tunnel, `127.0.0.1:${program}`, SECRET, "ping");
    assert.match(answer.status, /^HTTP\/1\.1 200 /);
    assert.equal(answer.echoed, "ping");
  });

  it("refuses without the secret, for a port no agent's program holds, and for another machine", async () => {
    const tunnel = (http.address() as AddressInfo).port;
    assert.match((await throughTunnel(tunnel, `127.0.0.1:${program}`, "wrong")).status, / 401 /);
    assert.match((await throughTunnel(tunnel, "127.0.0.1:5432", SECRET)).status, / 404 /);
    assert.match((await throughTunnel(tunnel, "10.0.0.1:80", SECRET)).status, / 400 /);
  });
});
