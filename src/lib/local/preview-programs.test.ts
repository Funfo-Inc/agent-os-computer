import assert from "node:assert/strict";
import test from "node:test";

import {
  addressOnThisComputer,
  loopbackPort,
  memoryText,
  programAddress,
  programChat,
  programFolderName,
  programKey,
  programLabel,
  programsByChat,
  programsForAgent,
  programsForChat,
  programUrl,
  readStopResult,
  runningFor,
  serversForChat,
  stopsInMinutes,
} from "./preview-programs";

test("a program is at localhost on its Mac port, and nowhere without one", () => {
  assert.equal(programAddress({ macPort: 5173 }), "localhost:5173");
  assert.equal(programUrl({ macPort: 5173 }), "http://localhost:5173");
  assert.equal(programAddress({ macPort: null }), null);
  assert.equal(programUrl({ macPort: null }), null);
});

test("a row is named after the tool its command names", () => {
  assert.equal(programLabel({ name: "node", command: "node /home/mastra/agents/cody/app/node_modules/.bin/vite --host" }), "Vite");
  assert.equal(programLabel({ name: "next-server (v1", command: "next-server (v16.0.0)" }), "Next.js");
  assert.equal(programLabel({ name: "python3", command: "python3 -m http.server 8000" }), "Python http.server");
  assert.equal(programLabel({ name: "python3", command: "python3 manage.py runserver" }), "Django");
  assert.equal(programLabel({ name: "node", command: "node node_modules/.bin/next dev -p 3001" }), "Next.js");
});

test("a program nobody named keeps its process name, without the cut-off tail", () => {
  assert.equal(programLabel({ name: "node", command: "node server.js" }), "node");
  assert.equal(programLabel({ name: "my-tool (v2", command: "my-tool" }), "my-tool");
  assert.equal(programLabel({ name: "", command: "" }), "Program");
  // A folder that happens to be called like a tool is not that tool.
  assert.equal(programLabel({ name: "node", command: "node /srv/vite-notes/server.js" }), "node");
});

test("a page the agent's browser shows has an address on this computer too", () => {
  const programs = [
    { port: 5173, macPort: 5173 },
    { port: 3000, macPort: 3001 },
    { port: 8000, macPort: null },
  ];
  // A server an agent runs: the same address here.
  assert.equal(addressOnThisComputer("http://localhost:5173/admin?tab=1#top", programs), "http://localhost:5173/admin?tab=1#top");
  // Its port was taken on this Mac, so it answers on the one the Mac gave it.
  assert.equal(addressOnThisComputer("http://localhost:3000/", programs), "http://localhost:3001/");
  // However the agent wrote "this computer", it is `localhost` here (see `programUrl`).
  assert.equal(addressOnThisComputer("http://127.0.0.1:5173/a", programs), "http://localhost:5173/a");
  // Any other site is the same site everywhere.
  assert.equal(addressOnThisComputer("https://example.com/docs?q=1", programs), "https://example.com/docs?q=1");
});

test("with nothing on this computer to open, there is no address", () => {
  const programs = [{ port: 8000, macPort: null }];
  // No port was free on this Mac.
  assert.equal(addressOnThisComputer("http://localhost:8000/", programs), null);
  // A port inside the agent computer that nothing carries here (the agent's own tools, say).
  assert.equal(addressOnThisComputer("http://localhost:9222/", programs), null);
  assert.equal(addressOnThisComputer("http://localhost/", programs), null);
  // No page, or not a page.
  assert.equal(addressOnThisComputer("", programs), null);
  assert.equal(addressOnThisComputer("about:blank", programs), null);
  assert.equal(addressOnThisComputer("chrome-error://chromewebdata/", programs), null);
});

test("a server on the Mac from an agent's folder is that agent's browser's alone, at the same address", () => {
  const programs = [
    { port: 5173, macPort: 5173, agentSlug: "ben" },
    { port: 3000, macPort: 3000, agentSlug: "cody", onMac: true },
    { port: 4000, macPort: 4000, agentSlug: "ada", onMac: true },
  ];
  // Every program in the agent computer, and only Cody's own folders' servers on the Mac.
  assert.deepEqual(
    programsForAgent(programs, "cody").map((program) => program.port),
    [5173, 3000],
  );
  assert.deepEqual(
    programsForAgent(programs, "ben").map((program) => program.port),
    [5173],
  );
  // Cody's browser at localhost:3000 is the Mac's localhost:3000.
  assert.equal(addressOnThisComputer("http://localhost:3000/login", programsForAgent(programs, "cody")), "http://localhost:3000/login");
  assert.equal(addressOnThisComputer("http://localhost:3000/login", programsForAgent(programs, "ben")), null);
});

test("how long a server has been running, in the parts a person reads", () => {
  const start = 1_796_300_000_000;
  const minute = 60_000;
  assert.deepEqual(runningFor(start, start + 20_000), { days: 0, hours: 0, minutes: 0 }, "just started");
  assert.deepEqual(runningFor(start, start + 47 * minute), { days: 0, hours: 0, minutes: 47 });
  assert.deepEqual(runningFor(start, start + 135 * minute), { days: 0, hours: 2, minutes: 15 });
  assert.deepEqual(runningFor(start, start + (3 * 24 * 60 + 61) * minute), { days: 3, hours: 1, minutes: 1 });
  // Two clocks a moment apart: never a negative time.
  assert.deepEqual(runningFor(start + 5_000, start), { days: 0, hours: 0, minutes: 0 });
});

test("a server whose start is not known says nothing about how long", () => {
  assert.equal(runningFor(null, 1_796_300_000_000), null);
  assert.equal(runningFor(undefined, 1_796_300_000_000), null);
  assert.equal(runningFor(0, 1_796_300_000_000), null);
  assert.equal(runningFor(Number.NaN, 1_796_300_000_000), null);
});

test("the same port inside the agent computer and on the Mac are two rows", () => {
  assert.equal(programKey({ port: 3000 }), "3000-vm");
  assert.equal(programKey({ port: 3000, onMac: true }), "3000-mac");
});

const CHAT = "0e59402d-217f-49d0-aee2-35254ff858c2";
const OTHER_CHAT = "3b04b7a3-27b4-4c5a-b2ba-e59aab3000c0";

test("a program in the agent computer belongs to the chat whose folder it runs in", () => {
  const home = "/home/mastra/agents/cody/users/wei_example.com/workspace";
  assert.equal(programChat({ cwd: `${home}/${CHAT}`, agentSlug: "cody" }), CHAT);
  assert.equal(programChat({ cwd: `${home}/${CHAT.toUpperCase()}/site`, agentSlug: "cody" }), CHAT);
  // Another agent's folder, a folder that is no chat's, or none at all: no chat.
  assert.equal(programChat({ cwd: `${home}/${CHAT}`, agentSlug: "ada" }), null);
  assert.equal(programChat({ cwd: "/home/mastra/agents/cody/app", agentSlug: "cody" }), null);
  assert.equal(programChat({ cwd: `${home}/${CHAT}x/site`, agentSlug: "cody" }), null);
  assert.equal(programChat({ cwd: null, agentSlug: "cody" }), null);
});

test("a server on the Mac belongs to the chat the Mac app read from its run, never to its folder", () => {
  assert.equal(programChat({ onMac: true, cwd: "/Users/me/site", agentSlug: "cody", threadId: CHAT.toUpperCase() }), CHAT);
  assert.equal(programChat({ onMac: true, cwd: "/Users/me/site", agentSlug: "cody" }), null);
  assert.equal(programChat({ onMac: true, cwd: "/Users/me/site", agentSlug: "cody", threadId: "not-a-chat" }), null);
  // A Mac folder that looks like a chat's folder in the agent computer is still the Mac's.
  assert.equal(
    programChat({ onMac: true, cwd: `/Users/me/agents/cody/users/x/workspace/${CHAT}`, agentSlug: "cody" }),
    null,
  );
});

test("a chat's programs are listed under it in port order, and a program of no chat under none", () => {
  const byChat = programsByChat([
    { port: 5173, threadId: CHAT },
    { port: 3000, threadId: null },
    { port: 3001, threadId: CHAT },
    { port: 8000, threadId: OTHER_CHAT },
  ]);
  assert.deepEqual([...byChat.keys()].sort(), [CHAT, OTHER_CHAT].sort());
  assert.deepEqual(byChat.get(CHAT)?.map((program) => program.port), [3001, 5173]);
  assert.deepEqual(byChat.get(OTHER_CHAT)?.map((program) => program.port), [8000]);
});


test("serversForChat puts this chat's servers first, each group in port order", () => {
  const programs = [
    { port: 3091, threadId: null },
    { port: 5173, threadId: CHAT.toUpperCase() },
    { port: 3001, threadId: OTHER_CHAT },
    { port: 4000, threadId: CHAT },
  ];
  const { thisChat, others } = serversForChat(programs, CHAT);
  assert.deepEqual(thisChat.map((program) => program.port), [4000, 5173]);
  assert.deepEqual(others.map((program) => program.port), [3001, 3091]);
});

test("serversForChat keeps everything in one group when the chat started none, or there is no chat", () => {
  const programs = [{ port: 3091, threadId: null }, { port: 3001, threadId: OTHER_CHAT }];
  assert.deepEqual(serversForChat(programs, CHAT).thisChat, []);
  assert.deepEqual(serversForChat(programs, CHAT).others.map((program) => program.port), [3001, 3091]);
  assert.deepEqual(serversForChat(programs, null).others.map((program) => program.port), [3001, 3091]);
});

test("loopbackPort reads the port of a page on this computer only", () => {
  assert.equal(loopbackPort("http://localhost:3091/app"), 3091);
  assert.equal(loopbackPort("http://127.0.0.1:5173"), 5173);
  assert.equal(loopbackPort("http://[::1]:8000/"), 8000);
  assert.equal(loopbackPort("http://localhost/"), 80);
  assert.equal(loopbackPort("https://example.com:3091/"), null);
  assert.equal(loopbackPort("about:blank"), null);
  assert.equal(loopbackPort(""), null);
});

test("programFolderName names the folder of a server on the Mac, never a chat folder in the agent computer", () => {
  assert.equal(programFolderName({ onMac: true, cwd: "/Users/me/Dev/acme-app-dark-mode" }), "acme-app-dark-mode");
  assert.equal(programFolderName({ onMac: true, cwd: "/Users/me/Dev/site/" }), "site");
  assert.equal(programFolderName({ onMac: true, cwd: null }), null);
  assert.equal(programFolderName({ onMac: false, cwd: `/home/mastra/agents/cody/users/u/workspace/${CHAT}` }), null);
});

test("Stop's answer says stopped only when the Mac app said so, and why when it did not", () => {
  assert.deepEqual(readStopResult({ stopped: true }), { stopped: true });
  assert.deepEqual(readStopResult({ stopped: false }), { stopped: false });
  assert.deepEqual(readStopResult({ stopped: false, reason: "restarted" }), { stopped: false, reason: "restarted" });
  assert.deepEqual(readStopResult({ stopped: false, reason: "running" }), { stopped: false, reason: "running" });
  assert.deepEqual(readStopResult({ stopped: false, reason: "supervised", label: "local.agentos.preview.site-3418" }), {
    stopped: false,
    reason: "supervised",
    label: "local.agentos.preview.site-3418",
  });
  // A Mac app from before this, and an answer that is no answer.
  assert.deepEqual(readStopResult({ stopped: true, reason: "restarted", label: "a.job" }), { stopped: true });
  for (const said of [null, undefined, "stopped", 1, [], {}, { stopped: "true" }, { stopped: 1 }]) {
    assert.deepEqual(readStopResult(said), { stopped: false });
  }
});

test("Stop's answer keeps no reason it does not know, and no label that is not a job's", () => {
  assert.deepEqual(readStopResult({ stopped: false, reason: "busy" }), { stopped: false });
  assert.deepEqual(readStopResult({ stopped: false, reason: 3 }), { stopped: false });
  // A label only says which job keeps a server running.
  assert.deepEqual(readStopResult({ stopped: false, reason: "restarted", label: "a.job" }), { stopped: false, reason: "restarted" });
  assert.deepEqual(readStopResult({ stopped: false, label: "a.job" }), { stopped: false });
  // It goes into a command the person copies into Terminal: nothing a shell would read as more than a name.
  for (const label of ["a job", "a;rm -rf ~", "$(id)", "`id`", "a|b", "a&b", "a>b", "'a'", '"a"', "-a", ".a", "", "a\nb", "a".repeat(129), 7]) {
    assert.deepEqual(readStopResult({ stopped: false, reason: "supervised", label }), { stopped: false, reason: "supervised" }, String(label));
  }
  assert.equal(readStopResult({ stopped: false, reason: "supervised", label: "a".repeat(128) }).label, "a".repeat(128));
  assert.equal(readStopResult({ stopped: false, reason: "supervised", label: "application.com.apple.Terminal.1152921500311879941" }).label, "application.com.apple.Terminal.1152921500311879941");
});

test("memory reads as a person says it", () => {
  assert.equal(memoryText(850 * 1024 * 1024), "850 MB");
  assert.equal(memoryText(1.25 * 1024 * 1024 * 1024), "1.3 GB");
  assert.equal(memoryText(999.6 * 1024 * 1024), "1.0 GB", "no 1000 MB");
  assert.equal(memoryText(200 * 1024), "1 MB", "never 0 MB");
  assert.equal(memoryText(null), null);
  assert.equal(memoryText(undefined), null);
  assert.equal(memoryText(0), null);
});

test("a server stops in whole minutes, counted up", () => {
  const now = 1_000_000;
  assert.equal(stopsInMinutes(now + 23 * 60_000, now), 23);
  assert.equal(stopsInMinutes(now + 22 * 60_000 + 1, now), 23);
  assert.equal(stopsInMinutes(now + 10_000, now), 1, "within a minute");
  assert.equal(stopsInMinutes(now - 10_000, now), 1, "a look away from being stopped");
  assert.equal(stopsInMinutes(null, now), null, "in use, or never stopped that way");
  assert.equal(stopsInMinutes(undefined, now), null, "an older agent computer");
});

test("in the cloud a chat lists its agent's servers that its person may see", () => {
  const chat = "0f8c2a3e-1b2c-4d5e-8f90-123456789abc";
  const shared = "1f8c2a3e-1b2c-4d5e-8f90-123456789abc";
  const hidden = "2f8c2a3e-1b2c-4d5e-8f90-123456789abc";
  const server = (port: number, cwd: string | null, threadId: string | null, agentSlug = "cody") => ({ port, cwd, threadId, agentSlug });
  const programs = [
    server(3000, `/home/mastra/agents/cody/users/wei/workspace/${chat}`, chat),
    server(3001, `/home/mastra/agents/cody/users/aki/workspace/${shared}`, shared),
    server(3002, `/home/mastra/agents/cody/users/aki/workspace/${hidden}`, hidden),
    server(3003, "/home/mastra/agents/cody/site", null),
    server(3004, "/home/mastra/agents/cody/users/lark-ou_1/workspace/site", null),
    server(3005, `/home/mastra/agents/ada/users/wei/workspace/${chat}`, chat, "ada"),
    server(3006, null, null),
  ];
  assert.deepEqual(
    programsForChat(programs, { agentSlug: "cody", threadId: chat.toUpperCase(), openChats: new Set([shared]) }).map((p) => p.port),
    [3000, 3001, 3003, 3006],
  );
});
