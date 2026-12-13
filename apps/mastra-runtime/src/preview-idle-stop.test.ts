import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createPreviewIdleStop, programChatFolder, type Busy } from "./preview-idle-stop.js";
import type { PreviewPort } from "./preview-ports.js";

const ROOT = "/home/mastra";
const CHAT = "0f8c2a3e-1b2c-4d5e-8f90-123456789abc";
const MINUTE = 60_000;
const IDLE: Busy = { agents: new Set(), chats: new Set() };

function program(overrides: Partial<PreviewPort> = {}): PreviewPort {
  return {
    port: 5173,
    hosts: ["127.0.0.1"],
    pid: 40,
    name: "node",
    command: "node node_modules/.bin/vite",
    cwd: `${ROOT}/agents/cody/users/wei/workspace/${CHAT}/app`,
    agentSlug: "cody",
    startedAt: 1_000,
    connections: 0,
    memoryBytes: 150 * 1024 * 1024,
    codingRun: false,
    startedFrom: "command",
    ...overrides,
  };
}

/** A computer whose programs the test sets, and which records what was stopped. */
function computer(initial: PreviewPort[]) {
  let programs = initial;
  const stopped: { port: number; agentSlug: string | null }[] = [];
  return {
    set: (next: PreviewPort[]) => {
      programs = next;
    },
    stopped,
    ports: {
      list: async () => programs,
      stop: async (port: number, agentSlug?: string | null) => {
        const found = programs.find((entry) => entry.port === port);
        if (!found || (agentSlug && found.agentSlug !== agentSlug)) return [];
        stopped.push({ port, agentSlug: agentSlug ?? null });
        programs = programs.filter((entry) => entry.pid !== found.pid);
        return [found.pid];
      },
    },
  };
}

function clock(start = 10_000_000) {
  let at = start;
  return { now: () => at, pass: (ms: number) => void (at += ms) };
}

describe("programChatFolder", () => {
  it("names the web chat whose folder the program runs in", () => {
    assert.equal(programChatFolder(`${ROOT}/agents/cody/users/wei/workspace/${CHAT}`, "cody"), CHAT);
    assert.equal(programChatFolder(`${ROOT}/agents/cody/users/wei/workspace/${CHAT}/site/app`, "cody"), CHAT);
  });

  it("names none for another agent's folder, a folder not named after a chat, or no folder", () => {
    assert.equal(programChatFolder(`${ROOT}/agents/cody/users/wei/workspace/${CHAT}`, "ada"), null);
    assert.equal(programChatFolder(`${ROOT}/agents/cody/users/lark-ou_1/workspace/my-site`, "cody"), null, "a DM's work folder");
    assert.equal(programChatFolder(`${ROOT}/agents/cody/app`, "cody"), null);
    assert.equal(programChatFolder(null, "cody"), null);
  });
});

describe("createPreviewIdleStop", () => {
  it("stops a server once nothing has used it for an hour, and not a minute before", async () => {
    const box = computer([program()]);
    const time = clock();
    const lines: string[] = [];
    const idle = createPreviewIdleStop({ ports: box.ports, busy: () => IDLE, now: time.now, log: (line) => lines.push(line) });
    await idle.look();
    time.pass(59 * MINUTE);
    assert.deepEqual(await idle.look(), []);
    time.pass(MINUTE);
    const stopped = await idle.look();
    assert.deepEqual(stopped.map((entry) => entry.port), [5173]);
    assert.deepEqual(box.stopped, [{ port: 5173, agentSlug: "cody" }]);
    assert.match(lines[0] ?? "", /port 5173 \(cody\): unused for 60 min/);
  });

  it("starts the clock again whenever a connection is open to it", async () => {
    const box = computer([program()]);
    const time = clock();
    const idle = createPreviewIdleStop({ ports: box.ports, busy: () => IDLE, now: time.now });
    await idle.look();
    time.pass(50 * MINUTE);
    box.set([program({ connections: 1 })]);
    await idle.look();
    box.set([program()]);
    time.pass(59 * MINUTE);
    await idle.look();
    assert.deepEqual(box.stopped, [], "used 59 minutes ago");
    time.pass(MINUTE);
    await idle.look();
    assert.deepEqual(box.stopped, [{ port: 5173, agentSlug: "cody" }]);
  });

  it("keeps a server while its chat has a run going, and not for another chat's run", async () => {
    const box = computer([program()]);
    const time = clock();
    let busy: Busy = { agents: new Set(["cody"]), chats: new Set([`cody/${CHAT}`]) };
    const idle = createPreviewIdleStop({ ports: box.ports, busy: () => busy, now: time.now });
    await idle.look();
    time.pass(2 * 60 * MINUTE);
    await idle.look();
    assert.deepEqual(box.stopped, [], "its chat is running");
    busy = { agents: new Set(["cody"]), chats: new Set(["cody/another-chat"]) };
    time.pass(60 * MINUTE);
    await idle.look();
    assert.deepEqual(box.stopped, [{ port: 5173, agentSlug: "cody" }], "another chat's run does not keep it");
  });

  it("keeps a server in no chat's folder while its agent has any run going", async () => {
    const box = computer([program({ cwd: `${ROOT}/agents/cody/app` })]);
    const time = clock();
    let busy: Busy = { agents: new Set(["cody"]), chats: new Set() };
    const idle = createPreviewIdleStop({ ports: box.ports, busy: () => busy, now: time.now });
    await idle.look();
    time.pass(90 * MINUTE);
    await idle.look();
    assert.deepEqual(box.stopped, []);
    busy = IDLE;
    time.pass(60 * MINUTE);
    await idle.look();
    assert.deepEqual(box.stopped, [{ port: 5173, agentSlug: "cody" }]);
  });

  it("never stops a coding run, the person's terminal, or what an MCP server or a sign-in listens on", async () => {
    const box = computer([
      program({ port: 9000, pid: 83, codingRun: true }),
      program({ port: 8000, pid: 73, startedFrom: "terminal" }),
      program({ port: 7000, pid: 90, startedFrom: null }),
    ]);
    const time = clock();
    const idle = createPreviewIdleStop({ ports: box.ports, busy: () => IDLE, now: time.now });
    await idle.look();
    time.pass(24 * 60 * MINUTE);
    await idle.look();
    assert.deepEqual(box.stopped, []);
    assert.deepEqual(
      idle.annotate(await box.ports.list()).map((entry) => entry.idleStopAt),
      [null, null, null],
    );
  });

  it("counts a program on two ports as one: used if either is", async () => {
    const box = computer([program({ port: 3000, pid: 41 }), program({ port: 3001, pid: 41, connections: 1 })]);
    const time = clock();
    const idle = createPreviewIdleStop({ ports: box.ports, busy: () => IDLE, now: time.now });
    await idle.look();
    time.pass(2 * 60 * MINUTE);
    await idle.look();
    assert.deepEqual(box.stopped, []);
    assert.deepEqual(idle.annotate(await box.ports.list()).map((entry) => entry.idleStopAt), [null, null]);
  });

  it("gives a server started again its own clock", async () => {
    const box = computer([program()]);
    const time = clock();
    const idle = createPreviewIdleStop({ ports: box.ports, busy: () => IDLE, now: time.now });
    await idle.look();
    time.pass(45 * MINUTE);
    // Stopped by hand and started again on the same port: a new process.
    box.set([program({ pid: 77, startedAt: 2_000 })]);
    await idle.look();
    time.pass(45 * MINUTE);
    await idle.look();
    assert.deepEqual(box.stopped, [], "the new one has been up 45 minutes");
  });

  it("says when each server will stop if nothing uses it first", async () => {
    const box = computer([program(), program({ port: 4000, pid: 63, connections: 1 })]);
    const time = clock();
    const idle = createPreviewIdleStop({ ports: box.ports, busy: () => IDLE, now: time.now });
    // Before the first look: an hour from now.
    assert.equal(idle.annotate(await box.ports.list())[0]?.idleStopAt, time.now() + 60 * MINUTE);
    await idle.look();
    const started = time.now();
    time.pass(20 * MINUTE);
    const [vite, next] = idle.annotate(await box.ports.list());
    assert.equal(vite?.idleStopAt, started + 60 * MINUTE);
    assert.equal(next?.idleStopAt, null, "in use");
  });

  it("forgets what has gone, and starts its clock afresh if it comes back", async () => {
    const box = computer([program()]);
    const time = clock();
    const idle = createPreviewIdleStop({ ports: box.ports, busy: () => IDLE, now: time.now });
    await idle.look();
    box.set([]);
    time.pass(30 * MINUTE);
    await idle.look();
    box.set([program()]);
    time.pass(30 * MINUTE);
    await idle.look();
    time.pass(59 * MINUTE);
    await idle.look();
    assert.deepEqual(box.stopped, []);
  });
});
