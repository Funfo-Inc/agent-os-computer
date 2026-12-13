import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { connect, createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { after, describe, it } from "node:test";

import {
  browserProfileArg,
  connectionInode,
  createBrowserOwners,
  createLoopbackRoute,
  createMacDials,
  isLoopbackHost,
  parseGreeting,
  parseRequest,
  refusedBrowserLoopbackLog,
  startBrowserLoopback,
} from "./browser-loopback.js";
import { attachPreviewTunnel, macDialId } from "./preview-ports.js";

const HEADER = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode";
const LOOPBACK4 = "0100007F";

function hex(port: number): string {
  return port.toString(16).toUpperCase().padStart(4, "0");
}

function connection(from: number, to: number, inode: number, state = "01"): string {
  return `   0: ${LOOPBACK4}:${hex(from)} ${LOOPBACK4}:${hex(to)} ${state} 00000000:00000000 00:00000000 00000000  1001        0 ${inode} 1 0000000000000000 20 4 30 10 -1`;
}

function listen(server: Server | ReturnType<typeof createHttpServer>): Promise<number> {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
}

function readSome(socket: Duplex, bytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let received = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      received = Buffer.concat([received, chunk]);
      if (received.length >= bytes) {
        socket.off("data", onData);
        resolve(received);
      }
    };
    socket.on("data", onData);
    socket.once("error", reject);
    socket.once("close", () => resolve(received));
  });
}

function socksRequest(host: string, port: number): Buffer {
  const name = Buffer.from(host, "latin1");
  const request = Buffer.alloc(7 + name.length);
  request.set([5, 1, 0, 3, name.length]);
  name.copy(request, 5);
  request.writeUInt16BE(port, 5 + name.length);
  return request;
}

describe("the SOCKS5 messages", () => {
  it("reads a greeting, and waits for the rest of one", () => {
    assert.deepEqual(parseGreeting(Buffer.from([5, 1, 0])), { value: { noAuth: true }, used: 3 });
    assert.deepEqual(parseGreeting(Buffer.from([5, 1, 2])), { value: { noAuth: false }, used: 3 });
    assert.equal(parseGreeting(Buffer.from([5, 2, 0])), "more");
    assert.equal(parseGreeting(Buffer.from([4, 1, 0])), "bad");
  });

  it("reads a request by name, by IPv4 address and by IPv6 address", () => {
    assert.deepEqual(parseRequest(socksRequest("localhost", 3000)), {
      value: { command: 1, host: "localhost", port: 3000 },
      used: 16,
    });
    assert.deepEqual(parseRequest(Buffer.from([5, 1, 0, 1, 127, 0, 0, 1, 0x0b, 0xb8])), {
      value: { command: 1, host: "127.0.0.1", port: 3000 },
      used: 10,
    });
    const six = Buffer.alloc(22);
    six.set([5, 1, 0, 4]);
    six[19] = 1;
    six.writeUInt16BE(5173, 20);
    assert.deepEqual(parseRequest(six), { value: { command: 1, host: "::1", port: 5173 }, used: 22 });
    assert.equal(parseRequest(socksRequest("localhost", 3000).subarray(0, 9)), "more");
    assert.equal(parseRequest(Buffer.from([5, 1, 0, 9, 0, 0, 0])), "bad");
  });
});

describe("isLoopbackHost", () => {
  it("is this computer's own names and addresses only", () => {
    for (const host of ["localhost", "LOCALHOST", "app.localhost", "127.0.0.1", "127.1.2.3", "::1", "[::1]", "localhost."]) {
      assert.equal(isLoopbackHost(host), true, host);
    }
    for (const host of ["example.com", "localhost.example.com", "10.0.0.1", "128.0.0.1", "::2", "169.254.1.1"]) {
      assert.equal(isLoopbackHost(host), false, host);
    }
  });
});

describe("connectionInode", () => {
  it("finds the established connection between two ports", () => {
    const table = [HEADER, connection(40001, 1080, 555), connection(1080, 40001, 556), connection(40002, 1080, 557, "06")].join("\n");
    assert.equal(connectionInode([table, ""], 40001, 1080), "555");
    // The other end, and one that is closing, are not it.
    assert.equal(connectionInode([table], 1080, 40001), "556");
    assert.equal(connectionInode([table], 40002, 1080), null);
    assert.equal(connectionInode([table], 40003, 1080), null);
  });
});

describe("browserProfileArg", () => {
  it("reads the profile a Chromium was started with", () => {
    assert.equal(browserProfileArg(["chrome", "--no-sandbox", "--user-data-dir=/home/mastra/agents/cody/.config/browser/profile"]), "/home/mastra/agents/cody/.config/browser/profile");
    assert.equal(browserProfileArg(["chrome", "--user-data-dir="]), null);
    assert.equal(browserProfileArg(["node"]), null);
  });
});

describe("createBrowserOwners", () => {
  const proc = mkdtempSync(join(tmpdir(), "browser-owners-"));
  after(() => rmSync(proc, { recursive: true, force: true }));
  const RUNTIME = 100;
  const PROXY = 1080;
  const CHROME = "/ms-playwright/chromium-1223/chrome-linux64/chrome";
  const CODY = "/home/mastra/agents/cody/.config/browser/profile";

  function process_(pid: number, parent: number, name: string, exe: string, args: string[], sockets: number[]) {
    const dir = join(proc, String(pid));
    mkdirSync(join(dir, "fd"), { recursive: true });
    writeFileSync(join(dir, "stat"), `${pid} (${name}) S ${parent} ${pid} ${pid} 0 -1`);
    writeFileSync(join(dir, "cmdline"), `${args.join("\0")}\0`);
    symlinkSync(exe, join(dir, "exe"));
    sockets.forEach((inode, at) => symlinkSync(`socket:[${inode}]`, join(dir, "fd", String(at + 3))));
  }

  // The runtime; Cody's Chromium and its network process; a sandbox whose
  // command started the same Chromium program with Cody's profile.
  process_(RUNTIME, 1, "node", "/usr/local/bin/node", ["node", "dist/server.js"], []);
  process_(200, RUNTIME, "chrome", CHROME, [CHROME, `--user-data-dir=${CODY}`], []);
  process_(201, 200, "chrome", CHROME, [CHROME, "--type=utility"], [555]);
  process_(300, RUNTIME, "bwrap", "/usr/bin/bwrap", ["bwrap", "--", "sh"], []);
  process_(301, 300, "chrome", CHROME, [CHROME, `--user-data-dir=${CODY}`], [777]);
  mkdirSync(join(proc, "net"), { recursive: true });
  writeFileSync(
    join(proc, "net/tcp"),
    [HEADER, connection(40001, PROXY, 555), connection(40002, PROXY, 777), connection(40003, PROXY, 999)].join("\n"),
  );

  const owners = createBrowserOwners({
    proc,
    runtimePid: RUNTIME,
    browsersPath: "/ms-playwright",
    agentFor: ({ profile }) => (profile === CODY ? "cody" : null),
  });

  it("finds the agent whose Chromium holds the connection", async () => {
    assert.equal(await owners(40001, PROXY), "cody");
  });

  it("does not take a sandboxed command for a browser, whatever it runs and says", async () => {
    assert.equal(await owners(40002, PROXY), null);
  });

  it("knows nobody for a connection no browser holds, or one that is not there", async () => {
    assert.equal(await owners(40003, PROXY), null);
    assert.equal(await owners(40009, PROXY), null);
  });

  it("knows nobody when the profile is no browsing agent's", async () => {
    const strangers = createBrowserOwners({ proc, runtimePid: RUNTIME, browsersPath: "/ms-playwright", agentFor: () => null });
    assert.equal(await strangers(40001, PROXY), null);
  });

  // What the kernel gives of a hidden process (nodumpable.c): its `stat` and
  // arguments, and neither its program nor its open files. A browser started
  // with the server's LD_PRELOAD is one, which is why its launcher drops it
  // (browser-launcher.sh): the first build did not, and every browser was
  // turned away on the real agent computer.
  it("knows nobody for a hidden browser, whose program and open files cannot be read", async () => {
    const hidden = mkdtempSync(join(tmpdir(), "browser-owners-hidden-"));
    try {
      for (const [pid, parent, args] of [
        [RUNTIME, 1, ["node", "dist/server.js"]],
        [200, RUNTIME, [CHROME, `--user-data-dir=${CODY}`]],
        [201, 200, [CHROME, "--type=utility"]],
      ] as const) {
        mkdirSync(join(hidden, String(pid)), { recursive: true });
        writeFileSync(join(hidden, String(pid), "stat"), `${pid} (chrome) S ${parent} ${pid} ${pid} 0 -1`);
        writeFileSync(join(hidden, String(pid), "cmdline"), `${args.join("\0")}\0`);
      }
      mkdirSync(join(hidden, "net"), { recursive: true });
      writeFileSync(join(hidden, "net/tcp"), [HEADER, connection(40001, PROXY, 555)].join("\n"));
      const blind = createBrowserOwners({
        proc: hidden,
        runtimePid: RUNTIME,
        browsersPath: "/ms-playwright",
        agentFor: ({ profile }) => (profile === CODY ? "cody" : null),
      });
      assert.equal(await blind(40001, PROXY), null);
    } finally {
      rmSync(hidden, { recursive: true, force: true });
    }
  });
});

describe("createMacDials", () => {
  it("asks for nothing when no Mac app is waiting", async () => {
    const dials = createMacDials();
    assert.equal(dials.listening(), false);
    assert.equal(await dials.request({ port: 3000, agent: "cody" }), null);
  });

  it("hands a waiting Mac app the dial, and the asker the Mac's connection", async () => {
    const dials = createMacDials();
    const polled = dials.next(1_000);
    assert.equal(dials.listening(), true);
    const wanted = dials.request({ port: 3000, agent: "cody" });
    const [dial] = await polled;
    assert.deepEqual(dial, { id: "1", port: 3000, agent: "cody" });
    const { PassThrough } = await import("node:stream");
    const socket = new PassThrough();
    assert.equal(dials.accept("1", socket, Buffer.from("early")), true);
    const got = await wanted;
    assert.equal(got, socket);
    assert.equal((got?.read() as Buffer | null)?.toString(), "early");
    // Once only.
    assert.equal(dials.accept("1", new PassThrough(), Buffer.alloc(0)), false);
  });

  it("answers null when the Mac says no, or says nothing in time", async () => {
    const dials = createMacDials({ dialMs: 50 });
    void dials.next(0);
    const refused = dials.request({ port: 3000, agent: "cody" });
    const [dial] = await dials.next(0);
    assert.equal(dials.refuse(dial?.id ?? ""), true);
    assert.equal(await refused, null);
    const silent = dials.request({ port: 3001, agent: "cody" });
    assert.equal(await silent, null);
    assert.equal(dials.refuse("999"), false);
  });

  it("gives a dial to one wait only, and ends a wait when asked to", async () => {
    const dials = createMacDials({ dialMs: 200 });
    const first = dials.next(1_000);
    const second = dials.next(30);
    void dials.request({ port: 3000, agent: "cody" });
    assert.equal((await first).length + (await second).length, 1);
    const stop = new AbortController();
    const waiting = dials.next(10_000, stop.signal);
    stop.abort();
    assert.deepEqual(await waiting, []);
  });
});

describe("createLoopbackRoute", () => {
  const fake = (name: string) => ({ name }) as unknown as Duplex;

  it("takes the agent's own sandboxed program first, then the Mac, then this computer", async () => {
    const dialed: string[] = [];
    const asked: string[] = [];
    let ownPorts = [5173];
    let macPorts = [3000];
    const route = createLoopbackRoute({
      ownProgram: async (agent, port) => (agent === "cody" && ownPorts.includes(port) ? ["127.0.0.1"] : null),
      mac: {
        request: async ({ port, agent }) => {
          asked.push(`${agent}:${port}`);
          return macPorts.includes(port) ? fake(`mac:${port}`) : null;
        },
      },
      dial: async (host, port) => {
        dialed.push(`${host}:${port}`);
        return fake(`here:${host}:${port}`);
      },
    });
    assert.deepEqual(await route({ agent: "cody", host: "localhost", port: 5173 }), fake("here:127.0.0.1:5173"));
    assert.deepEqual(await route({ agent: "cody", host: "localhost", port: 3000 }), fake("mac:3000"));
    assert.deepEqual(await route({ agent: "cody", host: "127.0.0.1", port: 8080 }), fake("here:127.0.0.1:8080"));
    assert.deepEqual(asked, ["cody:3000", "cody:8080"]);
    // Another agent's program is not this agent's: the Mac is asked first.
    ownPorts = [];
    macPorts = [];
    assert.deepEqual(await route({ agent: "ada", host: "localhost", port: 5173 }), fake("here:127.0.0.1:5173"));
    assert.deepEqual(asked.at(-1), "ada:5173");
  });

  it("does not ask the Mac again for a few seconds after a no", async () => {
    let now = 1_000;
    let asked = 0;
    const route = createLoopbackRoute({
      ownProgram: async () => null,
      mac: {
        request: async () => {
          asked += 1;
          return null;
        },
      },
      dial: async () => fake("here"),
      now: () => now,
      refusedMs: 3_000,
    });
    await route({ agent: "cody", host: "localhost", port: 3000 });
    await route({ agent: "cody", host: "localhost", port: 3000 });
    assert.equal(asked, 1);
    now += 3_001;
    await route({ agent: "cody", host: "localhost", port: 3000 });
    assert.equal(asked, 2);
  });

  it("reaches any other host directly, never through the Mac", async () => {
    let asked = 0;
    const route = createLoopbackRoute({
      ownProgram: async () => null,
      mac: {
        request: async () => {
          asked += 1;
          return null;
        },
      },
      dial: async (host, port) => fake(`${host}:${port}`),
    });
    assert.deepEqual(await route({ agent: "cody", host: "169.254.1.1", port: 80 }), fake("169.254.1.1:80"));
    assert.equal(asked, 0);
  });

  it("tries both loopback addresses for localhost", async () => {
    const dialed: string[] = [];
    const route = createLoopbackRoute({
      ownProgram: async () => null,
      mac: { request: async () => null },
      dial: async (host, port) => {
        dialed.push(`${host}:${port}`);
        return host === "::1" ? fake("six") : null;
      },
    });
    assert.deepEqual(await route({ agent: "cody", host: "localhost", port: 5173 }), fake("six"));
    assert.deepEqual(dialed, ["127.0.0.1:5173", "::1:5173"]);
  });
});

describe("startBrowserLoopback", () => {
  const echo = createServer((socket) => socket.pipe(socket));
  const echoing = listen(echo);
  const closers: (() => Promise<void>)[] = [];
  after(async () => {
    echo.close();
    for (const close of closers) await close();
  });

  async function proxy(owner: string | null) {
    const echoPort = await echoing;
    const loopback = await startBrowserLoopback({
      owner: async () => owner,
      route: async ({ host, port }) =>
        host === "localhost" && port === 3000
          ? await new Promise<Socket>((resolve) => {
              const socket: Socket = connect({ host: "127.0.0.1", port: echoPort }, () => resolve(socket));
            })
          : null,
    });
    closers.push(loopback.close);
    return loopback.port;
  }

  async function talk(port: number, request: Buffer, send?: string): Promise<{ reply: number; echoed: string }> {
    const socket = connect({ host: "127.0.0.1", port });
    await new Promise((resolve) => socket.once("connect", resolve));
    socket.write(Buffer.from([5, 1, 0]));
    const hello = await readSome(socket, 2);
    assert.deepEqual([...hello], [5, 0]);
    // The request and the first bytes of the exchange in one write, as a browser may send them.
    socket.write(send ? Buffer.concat([request, Buffer.from(send)]) : request);
    const answer = await readSome(socket, 10 + (send?.length ?? 0));
    socket.destroy();
    return { reply: answer[1] ?? -1, echoed: answer.subarray(10).toString() };
  }

  it("carries an agent's browser to where the route says", async () => {
    const port = await proxy("cody");
    assert.deepEqual(await talk(port, socksRequest("localhost", 3000), "GET / HTTP/1.1\r\n\r\n"), {
      reply: 0,
      echoed: "GET / HTTP/1.1\r\n\r\n",
    });
  });

  it("refuses where the route has nothing", async () => {
    const port = await proxy("cody");
    assert.equal((await talk(port, socksRequest("localhost", 3001))).reply, 5);
  });

  it("refuses anyone who is not an agent's browser", async () => {
    const port = await proxy(null);
    assert.equal((await talk(port, socksRequest("localhost", 3000))).reply, 2);
  });

  it("says whom it turned away, and nothing for a browser it carried", async () => {
    const turnedAway: string[] = [];
    const echoPort = await echoing;
    const start = async (owner: string | null) => {
      const loopback = await startBrowserLoopback({
        owner: async () => owner,
        route: async () =>
          await new Promise<Socket>((resolve) => {
            const socket: Socket = connect({ host: "127.0.0.1", port: echoPort }, () => resolve(socket));
          }),
        onRefused: ({ host, port }) => turnedAway.push(`${host}:${port}`),
      });
      closers.push(loopback.close);
      return loopback.port;
    };
    assert.equal((await talk(await start("cody"), socksRequest("localhost", 3000))).reply, 0);
    assert.deepEqual(turnedAway, []);
    assert.equal((await talk(await start(null), socksRequest("localhost", 3000))).reply, 2);
    assert.deepEqual(turnedAway, ["localhost:3000"]);
  });
});

describe("refusedBrowserLoopbackLog", () => {
  it("writes one line a minute, with how many it turned away since the last", () => {
    let now = 1_000_000;
    const lines: string[] = [];
    const refused = refusedBrowserLoopbackLog({ now: () => now, log: (line) => lines.push(line) });
    refused({ host: "localhost", port: 3000 });
    refused({ host: "localhost", port: 3000 });
    refused({ host: "127.0.0.1", port: 5173 });
    assert.deepEqual(lines, [
      "[browser-loopback] turned away 1 connection (the last to localhost:3000): not from an agent's browser",
    ]);
    now += 60_000;
    refused({ host: "localhost", port: 8080 });
    assert.equal(lines.length, 2);
    assert.equal(
      lines[1],
      "[browser-loopback] turned away 3 connections (the last to localhost:8080): not from an agent's browser",
    );
  });
});

describe("the Mac's way back in (CONNECT mac-dial)", () => {
  const SECRET = "s3cr3t-of-this-computer";
  const http = createHttpServer();
  const dials = createMacDials();
  attachPreviewTunnel(http, { gatewaySecret: SECRET, ports: { find: async () => null }, dials });
  after(() => http.close());

  it("reads only its own form of target", () => {
    assert.equal(macDialId("mac-dial:12"), "12");
    assert.equal(macDialId("mac-dial:x"), null);
    assert.equal(macDialId("127.0.0.1:3000"), null);
  });

  async function asMac(port: number, id: string, secret: string, early = ""): Promise<Socket> {
    const socket = connect({ host: "127.0.0.1", port });
    await new Promise((resolve) => socket.once("connect", resolve));
    socket.write(`CONNECT mac-dial:${id} HTTP/1.1\r\nHost: mac-dial:${id}\r\nAuthorization: Bearer ${secret}\r\n\r\n${early}`);
    return socket;
  }

  it("hands the Mac's connection to the browser that asked, bytes both ways", async () => {
    const port = await listen(http);
    const polled = dials.next(1_000);
    const wanted = dials.request({ port: 3000, agent: "cody" });
    const [dial] = await polled;
    const mac = await asMac(port, dial?.id ?? "", SECRET, "from the mac");
    const status = (await readSome(mac, 19)).toString();
    assert.match(status, /^HTTP\/1\.1 200 /);
    const browser = await wanted;
    assert.ok(browser);
    assert.equal((await readSome(browser, 12)).toString(), "from the mac");
    browser.write("from the browser");
    assert.equal((await readSome(mac, 16)).toString(), "from the browser");
    mac.destroy();
    browser.destroy();
  });

  it("refuses without the secret, and closes one nobody waits for", async () => {
    const port = (http.address() as AddressInfo).port;
    const wrong = await asMac(port, "1", "wrong");
    assert.match((await readSome(wrong, 12)).toString(), / 401 /);
    const late = await asMac(port, "404", SECRET);
    const answer = await readSome(late, 1_000);
    assert.match(answer.toString(), /^HTTP\/1\.1 200 /);
    // ...and then nothing more: the connection is closed.
    assert.equal(late.destroyed || late.readableEnded, true);
  });
});
