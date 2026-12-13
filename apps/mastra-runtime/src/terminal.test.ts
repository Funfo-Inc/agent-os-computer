import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { WebSocket, WebSocketServer } from "ws";

import { createTerminals, PTY_HELPER, terminalSize, terminalStartFolder, type TerminalRequest } from "./terminal.js";

// The real helper, with a plain `sh` and no sandbox: what is tested here is
// the terminal device and the bytes around it, which are the same inside one.
function startPlainShell(request: TerminalRequest) {
  return spawn("python3", ["-c", PTY_HELPER], {
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: tmpdir(),
      TERM: "xterm-256color",
      PS1: "ready$ ",
      AGENT_OS_PTY_SHELL: "/bin/sh",
      AGENT_OS_PTY_ROWS: String(request.rows),
      AGENT_OS_PTY_COLS: String(request.cols),
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
}

const REQUEST: TerminalRequest = { agentSlug: "cody", user: "owner", thread: null, cols: 100, rows: 40 };

/** One window on a terminal: what it was told, and everything it was shown. */
type Window = {
  socket: WebSocket;
  told: Record<string, unknown>[];
  shown: () => string;
  type: (text: string) => void;
  /** Resolves once what was shown matches, or rejects after a few seconds. */
  sees: (pattern: RegExp) => Promise<string>;
  hears: (type: string) => Promise<Record<string, unknown>>;
};

function openWindow(port: number): Promise<Window> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}`);
    const told: Record<string, unknown>[] = [];
    let shown = "";
    const waiters = new Set<() => void>();
    socket.on("message", (data, isBinary) => {
      if (isBinary) shown += data.toString();
      else told.push(JSON.parse(data.toString()) as Record<string, unknown>);
      for (const waiter of waiters) waiter();
    });
    const until = <T>(look: () => T | undefined, what: string) =>
      new Promise<T>((done, fail) => {
        const timer = setTimeout(() => {
          waiters.delete(check);
          fail(new Error(`never saw ${what}; shown so far: ${JSON.stringify(shown)}; told: ${JSON.stringify(told)}`));
        }, 8_000);
        const check = () => {
          const found = look();
          if (found === undefined) return;
          clearTimeout(timer);
          waiters.delete(check);
          done(found);
        };
        waiters.add(check);
        check();
      });
    socket.on("error", reject);
    socket.on("open", () =>
      resolve({
        socket,
        told,
        shown: () => shown,
        type: (text) => socket.send(Buffer.from(text), { binary: true }),
        sees: (pattern) => until(() => (pattern.test(shown) ? shown : undefined), String(pattern)),
        hears: (type) => until(() => told.find((message) => message.type === type), `a "${type}" message`),
      }),
    );
  });
}

describe("terminalSize", () => {
  it("takes a sensible number and nothing else", () => {
    assert.equal(terminalSize("120", 80), 120);
    assert.equal(terminalSize(40, 24), 40);
    assert.equal(terminalSize("0", 80), 80);
    assert.equal(terminalSize("99999", 80), 80);
    assert.equal(terminalSize("wide", 80), 80);
    assert.equal(terminalSize(null, 24), 24);
  });
});

describe("terminalStartFolder", () => {
  const root = mkdtempSync(join(tmpdir(), "terminal-folder-"));
  after(() => rmSync(root, { recursive: true, force: true }));

  it("starts in the conversation's folder, else the person's, else the agent's", () => {
    assert.equal(terminalStartFolder(root, "owner", "thread-1"), root);
    mkdirSync(join(root, "users/owner/workspace"), { recursive: true });
    assert.equal(terminalStartFolder(root, "owner", "thread-1"), join(root, "users/owner/workspace"));
    mkdirSync(join(root, "users/owner/workspace/thread-1"));
    assert.equal(terminalStartFolder(root, "owner", "thread-1"), join(root, "users/owner/workspace/thread-1"));
    assert.equal(terminalStartFolder(root, "owner", null), join(root, "users/owner/workspace"));
    // A name that would climb out of the folder is only ever a name.
    assert.equal(terminalStartFolder(root, "owner", "../../.."), join(root, "users/owner/workspace"));
  });
});

describe("createTerminals", { skip: process.platform === "win32" }, () => {
  const terminals = createTerminals({ start: startPlainShell, maxShells: 2 });
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  let next: TerminalRequest = REQUEST;
  server.on("connection", (socket) => terminals.attach(socket, next));
  const port = () => (server.address() as AddressInfo).port;
  before(() => new Promise<void>((resolve) => server.once("listening", () => resolve())));
  after(() => {
    terminals.endAll();
    for (const client of server.clients) client.terminate();
    server.close();
  });

  it("runs what is typed in a real terminal of the size asked for", async () => {
    const window = await openWindow(port());
    assert.deepEqual(await window.hears("ready"), { type: "ready", fresh: true });
    await window.sees(/ready\$ /);
    window.type("echo sum-$((40 + 2))\n");
    await window.sees(/sum-42/);
    // `stty size` reads the terminal device: rows, then columns.
    window.type("stty size\n");
    await window.sees(/40 100/);
    window.socket.send(JSON.stringify({ type: "resize", cols: 132, rows: 50 }));
    window.type("stty size\n");
    await window.sees(/50 132/);
    // Ctrl-C reaches what is running, not the shell.
    window.type("sleep 30\n");
    window.type("\u0003");
    window.type("echo after-$((1 + 1))\n");
    await window.sees(/after-2/);
    window.socket.close();
  });

  it("keeps the shell while nobody looks, and shows a new window what it missed", async () => {
    const first = await openWindow(port());
    assert.equal((await first.hears("ready")).fresh, false);
    first.type("KEPT=still-here\n");
    first.type("echo marker-$((2 + 3))\n");
    await first.sees(/marker-5/);
    first.socket.close();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(terminals.count(), 1);

    const second = await openWindow(port());
    assert.deepEqual(await second.hears("ready"), { type: "ready", fresh: false });
    await second.sees(/marker-5/);
    second.type("echo $KEPT\n");
    await second.sees(/still-here\r?\n/);
    second.socket.close();
  });

  it("says when the shell ends, and starts a new one for the next window", async () => {
    const window = await openWindow(port());
    await window.hears("ready");
    window.type("exit 7\n");
    assert.deepEqual(await window.hears("exit"), { type: "exit", code: 7 });
    window.socket.close();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(terminals.count(), 0);

    const again = await openWindow(port());
    assert.deepEqual(await again.hears("ready"), { type: "ready", fresh: true });
    again.socket.close();
  });

  it("ends the shell left alone longest when every place is taken", async () => {
    // One shell (cody's) is running from the test above, and nobody is looking at it.
    next = { ...REQUEST, agentSlug: "ada" };
    const ada = await openWindow(port());
    await ada.hears("ready");
    assert.equal(terminals.count(), 2);
    next = { ...REQUEST, agentSlug: "lin" };
    const lin = await openWindow(port());
    assert.deepEqual(await lin.hears("ready"), { type: "ready", fresh: true });
    assert.equal(terminals.count(), 2);
    // Both places are being looked at now: a third has nowhere to go.
    next = { ...REQUEST, agentSlug: "ben" };
    const ben = await openWindow(port());
    assert.equal((await ben.hears("error")).type, "error");
    for (const window of [ada, lin, ben]) window.socket.close();
    next = REQUEST;
  });

  it("says why when a shell cannot start", async () => {
    const refusing = createTerminals({
      start: () => {
        throw new Error("The command sandbox is not running on this agent computer, so no terminal can open.");
      },
    });
    const other = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    await new Promise<void>((resolve) => other.once("listening", () => resolve()));
    other.on("connection", (socket) => refusing.attach(socket, REQUEST));
    const window = await openWindow((other.address() as AddressInfo).port);
    assert.match(String((await window.hears("error")).error), /command sandbox is not running/);
    refusing.endAll();
    other.close();
  });
});
