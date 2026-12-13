import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { promisify } from "node:util";

import { createClient, type Client } from "@libsql/client";
import { DuckDBConnection } from "@mastra/duckdb";

import { codingSessionsOf, noteCodingSession, resetCodingSessionsForTests } from "./coding-sessions.js";
import { rewriteActivityArchiveDay, rewriteRunLogArchiveDay } from "./data-deletion-archives.js";
import {
  REDACTED_TOOL_PAYLOAD,
  normalizeDeletionSelector,
  redactToolPayloads,
  remainingAfterDeletion,
  runDataDeletion,
  type ActivityDb,
  type DeletionDeps,
} from "./data-deletion.js";

const execFileAsync = promisify(execFile);

/**
 * Over the real stores: a LibSQL file shaped like `data/mastra.db`, a DuckDB
 * shaped like `data/observability.duckdb`, and a temp volume. Two agents and
 * two people share them, so every test also proves what must NOT be deleted.
 */

let root: string;
let memoryDb: Client;
let duck: DuckDBConnection;
let deps: DeletionDeps;
let extrasRemoved: string[];
let originalFetch: typeof globalThis.fetch;

const SPAN_DDL = `CREATE TABLE span_events (
  eventType VARCHAR, timestamp TIMESTAMP, traceId VARCHAR, spanId VARCHAR, parentSpanId VARCHAR,
  entityType VARCHAR, entityId VARCHAR, userId VARCHAR, resourceId VARCHAR, runId VARCHAR,
  sessionId VARCHAR, threadId VARCHAR, input JSON, output JSON)`;
const LOG_DDL = `CREATE TABLE log_events (
  timestamp TIMESTAMP, traceId VARCHAR, entityType VARCHAR, entityId VARCHAR,
  rootEntityType VARCHAR, rootEntityId VARCHAR, threadId VARCHAR, message VARCHAR)`;

async function span(input: {
  trace: string;
  span: string;
  entityType: string;
  entityId: string;
  thread?: string;
  user?: string;
  day?: string;
}) {
  const v = (value?: string) => (value ? `'${value}'` : "NULL");
  await duck.execute(
    `INSERT INTO span_events VALUES ('start', TIMESTAMP '${input.day ?? "2026-11-01"} 10:00:00', '${input.trace}',
      '${input.span}', NULL, '${input.entityType}', '${input.entityId}', ${v(input.user)}, ${v(input.user)}, NULL,
      NULL, ${v(input.thread)}, '{"q":1}', '{"a":2}')`,
  );
}

async function thread(id: string, resourceId: string, metadata: Record<string, unknown> = {}) {
  await memoryDb.execute({
    sql: `INSERT INTO mastra_threads (id, resourceId, title, metadata) VALUES (?, ?, 't', ?)`,
    args: [id, resourceId, JSON.stringify(metadata)],
  });
}

async function message(id: string, threadId: string, content: unknown) {
  await memoryDb.execute({
    sql: `INSERT INTO mastra_messages (id, thread_id, content, role) VALUES (?, ?, ?, 'assistant')`,
    args: [id, threadId, JSON.stringify(content)],
  });
}

function toolMessage(toolName: string, result: unknown) {
  const invocation = { state: "result", toolCallId: `call_${toolName}`, toolName, args: { q: "x" }, result };
  return {
    format: 2,
    parts: [{ type: "step-start" }, { type: "tool-invocation", toolInvocation: invocation }, { type: "text", text: "Done." }],
    toolInvocations: [invocation],
    content: "Done.",
  };
}

async function run(runId: string, agentSlug: string, threadId: string, resource: string, log: string) {
  await mkdir(join(root, "data", "background-runs", "progress"), { recursive: true });
  await mkdir(join(root, "data", "background-run-events"), { recursive: true });
  await writeFile(
    join(root, "data", "background-runs", `${runId}.json`),
    JSON.stringify({ version: 2, runId, agentSlug, messages: [], options: { memory: { thread: threadId, resource } } }),
  );
  await writeFile(join(root, "data", "background-run-events", `${runId}.ndjson`), log);
  await writeFile(
    join(root, "data", "background-runs", "progress", `${createHash("sha256").update(runId).digest("hex")}.json`),
    JSON.stringify({ message: "working", updatedAt: 1 }),
  );
}

async function touch(...parts: string[]) {
  const path = join(root, ...parts);
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, "x");
}

async function present(...parts: string[]): Promise<boolean> {
  return stat(join(root, ...parts)).then(
    () => true,
    () => false,
  );
}

async function count(table: string, where = "1=1"): Promise<number> {
  const result = await memoryDb.execute(`SELECT count(*) AS n FROM ${table} WHERE ${where}`);
  return Number(result.rows[0]?.n);
}

async function duckCount(table: string, where = "TRUE"): Promise<number> {
  const rows = await duck.query<{ n: bigint }>(`SELECT count(*) AS n FROM ${table} WHERE ${where}`);
  return Number(rows[0]?.n);
}

/** Two agents (`yara`, `ben`) and two people (`u-wei`, `u-mio`). */
const YARA_WEI = { agentSlug: "yara", chatId: "chat-yara-1", userId: "u-wei" };
const BEN_WEI = { agentSlug: "ben", chatId: "chat-ben-1", userId: "u-wei" };
const BEN_MIO = { agentSlug: "ben", chatId: "chat-ben-mio", userId: "u-mio" };

/** The chats with a coding session left, read from the file as a restarted agent computer would. */
function codingSessionChats(): string[] {
  resetCodingSessionsForTests();
  return [YARA_WEI, BEN_WEI, BEN_MIO].filter((owner) => codingSessionsOf(root, owner).length > 0).map((owner) => owner.chatId);
}

async function seed() {
  await thread("chat-yara-1", "u-wei"); // an ordinary web chat: nothing on the row names its agent
  await thread("chat-ben-1", "u-wei");
  await thread("chat-ben-mio", "u-mio");
  await thread("lark-yara", "lark:ou_1", { channel_ownerId: "yara" });
  await thread("test:yara:1", "u-wei", { target_agent_slug: "yara", kind: "agent_assessment" });
  await thread("agent-run-1", "u-wei", { target_agent: "yara", parent_agent: "ben" });
  await thread("agent-run-2", "u-wei", { target_agent: "ben", parent_agent: "yara" }); // ben's work, asked by yara
  await thread("task-yara", "tenant-1"); // found only through its run record
  await message("m1", "chat-yara-1", toolMessage("youtube_comments", { comments: ["nice video"] }));
  await message("m2", "chat-yara-1", toolMessage("web_search", { hits: 3 }));
  await message("m3", "chat-ben-1", toolMessage("youtube_comments", { comments: ["ben saw this"] }));
  await message("m4", "lark-yara", { format: 2, parts: [{ type: "text", text: "hi" }], content: "hi" });
  await message("m5", "task-yara", { format: 2, parts: [{ type: "text", text: "report" }], content: "report" });
  await message("m6", "chat-ben-mio", { format: 2, parts: [{ type: "text", text: "mio" }], content: "mio" });

  for (const id of ["u-wei#agent:yara", "u-wei#agent:ben", "u-mio#agent:ben", "u-wei", "lark:ou_1#agent:yara"]) {
    await memoryDb.execute({ sql: `INSERT INTO mastra_resources (id, workingMemory) VALUES (?, 'notes')`, args: [id] });
  }
  await memoryDb.execute(`INSERT INTO mastra_workflow_snapshot (run_id, resourceId, snapshot) VALUES ('run-yara-task', 'tenant-1', '{}')`);
  await memoryDb.execute(`INSERT INTO mastra_workflow_snapshot (run_id, resourceId, snapshot) VALUES ('run-ben', 'u-wei', '{}')`);
  await memoryDb.execute(`INSERT INTO mastra_experiments (id, metadata) VALUES ('e1', '{"agent_slug":"yara"}'), ('e2', '{"agent_slug":"ben"}')`);

  await run("run-yara-task", "yara", "task-yara", "tenant-1", `{"type":"chunk","payload":"{\\"toolName\\":\\"youtube_videos\\"}"}\n`);
  await run("run-yara-chat", "yara", "chat-yara-1", "u-wei", `{"type":"chunk","toolName":"web_search"}\n`);
  await run("run-ben", "ben", "chat-ben-1", "u-wei", `{"type":"chunk","toolName":"youtube_comments"}\n`);

  await touch("agents", "yara", "users", "wei_funfo", "workspace", "chat-yara-1", "outputs", "a.txt");
  await touch("agents", "yara", "skills", "s.md");
  await touch("agents", "ben", "users", "wei_funfo", "workspace", "chat-ben-1", "outputs", "b.txt");
  await touch("agents", "ben", "users", "mio_funfo", "workspace", "chat-ben-mio", "c.txt");
  await touch("config", "lark-group-markers", "yara", "oc_1.json");
  await touch("config", "lark-group-markers", "ben", "oc_2.json");
  await touch("config", "line-group-log", "yara", "C1.json");
  await touch("config", "line-group-log", "ben", "C2.json");
  await touch("channels", "wechat", "yara.json");

  // Each chat's coding CLI session (coding-sessions.ts).
  resetCodingSessionsForTests();
  const session = (id: string) => ({ cli: "claude" as const, id, directory: "repo", exitCode: 0, stopped: false });
  await noteCodingSession(root, YARA_WEI, session("aaaaaaaa-0000-4000-8000-000000000001"));
  await noteCodingSession(root, BEN_WEI, session("aaaaaaaa-0000-4000-8000-000000000002"));
  await noteCodingSession(root, BEN_MIO, session("aaaaaaaa-0000-4000-8000-000000000003"));

  // yara: a run with a youtube tool call, and one without. ben: one of each too.
  await span({ trace: "t-yara-yt", span: "s1", entityType: "agent", entityId: "yara", thread: "chat-yara-1", user: "u-wei" });
  await span({ trace: "t-yara-yt", span: "s2", entityType: "tool", entityId: "youtube_comments" });
  await span({ trace: "t-yara-plain", span: "s3", entityType: "agent", entityId: "yara", thread: "lark-yara" });
  await span({ trace: "t-ben-yt", span: "s4", entityType: "agent", entityId: "ben", thread: "chat-ben-1", user: "u-wei" });
  await span({ trace: "t-ben-yt", span: "s5", entityType: "tool", entityId: "youtube_comments" });
  await span({ trace: "t-ben-mio", span: "s6", entityType: "agent", entityId: "ben", thread: "chat-ben-mio", user: "u-mio" });
  await duck.execute(
    `INSERT INTO log_events VALUES
      (TIMESTAMP '2026-11-01 10:00:00', 't-yara-yt', 'tool', 'youtube_comments', 'agent', 'yara', NULL, 'in trace'),
      (TIMESTAMP '2026-11-01 10:00:00', NULL, 'agent', 'yara', NULL, NULL, NULL, 'no trace'),
      (TIMESTAMP '2026-11-01 10:00:00', 't-ben-mio', 'agent', 'ben', 'agent', 'ben', 'chat-ben-mio', 'ben')`,
  );
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "data-deletion-test-"));
  await mkdir(join(root, "data"), { recursive: true });
  memoryDb = createClient({ url: `file:${join(root, "data", "mastra.db")}` });
  await memoryDb.execute(`CREATE TABLE mastra_threads (id TEXT PRIMARY KEY, resourceId TEXT, title TEXT, metadata TEXT)`);
  await memoryDb.execute(`CREATE TABLE mastra_messages (id TEXT PRIMARY KEY, thread_id TEXT, content TEXT, role TEXT)`);
  await memoryDb.execute(`CREATE TABLE mastra_resources (id TEXT PRIMARY KEY, workingMemory TEXT)`);
  await memoryDb.execute(`CREATE TABLE mastra_workflow_snapshot (run_id TEXT, resourceId TEXT, snapshot TEXT)`);
  await memoryDb.execute(`CREATE TABLE mastra_experiments (id TEXT PRIMARY KEY, metadata TEXT)`);
  duck = new DuckDBConnection({ path: ":memory:" });
  await duck.execute(SPAN_DDL);
  await duck.execute(LOG_DDL);
  extrasRemoved = [];
  deps = {
    root,
    memoryDb,
    activityDb: duck as unknown as ActivityDb,
    removeAgentExtras: (slug) => void extrasRemoved.push(slug),
  };
  originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    const path = String(url).slice("file://".length);
    if (init?.method === "PUT") {
      const body = init.body as unknown;
      const bytes =
        body instanceof ReadableStream ? Buffer.from(await new Response(body).arrayBuffer()) : Buffer.from(body as Buffer);
      await writeFile(path, bytes);
      return new Response(null, { status: 200 });
    }
    return new Response(new Uint8Array(await readFile(path)), { status: 200 });
  }) as typeof globalThis.fetch;
  await seed();
});

afterEach(async () => {
  globalThis.fetch = originalFetch;
  memoryDb.close();
  await duck.close();
  await rm(root, { recursive: true, force: true });
});

describe("selector", () => {
  it("refuses an empty selector, which would mean everything", () => {
    assert.equal(normalizeDeletionSelector({}).ok, false);
    assert.equal(normalizeDeletionSelector({ toolPrefixes: ["youtube_"] }).ok, false);
    assert.equal(normalizeDeletionSelector({ threadIds: [] }).ok, false);
    assert.equal(normalizeDeletionSelector(null).ok, false);
  });

  it("refuses slugs and prefixes that could reach outside their place", () => {
    assert.equal(normalizeDeletionSelector({ agentSlug: "../ben" }).ok, false);
    assert.equal(normalizeDeletionSelector({ wsUsers: [".."] }).ok, false, "would name every agent's folder");
    assert.equal(normalizeDeletionSelector({ wsUsers: ["."] }).ok, false, "would name every person's folder");
    assert.equal(normalizeDeletionSelector({ agentSlug: "yara", toolPrefixes: ["y"] }).ok, false);
    assert.equal(normalizeDeletionSelector({ agentSlug: "yara", toolPrefixes: ["you%"] }).ok, false);
    const ok = normalizeDeletionSelector({ agentSlug: "yara", threadIds: ["a", "a", " b "], toolPrefixes: ["youtube_"] });
    assert.deepEqual(ok.ok && ok.selector, { agentSlug: "yara", threadIds: ["a", "b"], toolPrefixes: ["youtube_"] });
  });
});

describe("deleting an agent", () => {
  it("removes everything the agent left and nothing of the other agent", async () => {
    // The control plane supplies the web chat; the rest is found on the volume.
    const selector = { agentSlug: "yara", threadIds: ["chat-yara-1"] };

    const plan = await runDataDeletion(deps, selector, "plan");
    assert.deepEqual(
      [...plan.threadIds].sort(),
      ["agent-run-1", "chat-yara-1", "lark-yara", "task-yara", "test:yara:1"],
    );
    assert.deepEqual([...plan.runIds].sort(), ["run-yara-chat", "run-yara-task"]);
    assert.equal(await count("mastra_threads"), 8, "a plan changes nothing");

    const report = await runDataDeletion(deps, selector, "purge");
    assert.deepEqual(report.errors, []);
    assert.deepEqual(remainingAfterDeletion(report), {});

    assert.equal(await count("mastra_threads"), 3);
    assert.equal(await count("mastra_threads", "id = 'agent-run-2'"), 1, "work another agent did for it stays that agent's");
    assert.equal(await count("mastra_messages"), 2);
    assert.deepEqual(
      (await memoryDb.execute("SELECT id FROM mastra_resources ORDER BY id")).rows.map((row) => row.id),
      ["u-mio#agent:ben", "u-wei", "u-wei#agent:ben"],
    );
    assert.equal(await count("mastra_workflow_snapshot"), 1);
    assert.equal(await count("mastra_experiments"), 1);

    assert.equal(await present("agents", "yara"), false);
    assert.equal(await present("config", "lark-group-markers", "yara"), false);
    assert.equal(await present("config", "line-group-log", "yara"), false);
    assert.equal(await present("config", "line-group-log", "ben", "C2.json"), true);
    assert.equal(await present("channels", "wechat", "yara.json"), false);
    assert.deepEqual(codingSessionChats(), ["chat-ben-1", "chat-ben-mio"]);
    assert.equal(await present("agents", "ben", "users", "wei_funfo", "workspace", "chat-ben-1", "outputs", "b.txt"), true);
    assert.equal(await present("config", "lark-group-markers", "ben", "oc_2.json"), true);
    assert.deepEqual(extrasRemoved, ["yara"]);

    assert.deepEqual((await readdir(join(root, "data", "background-run-events"))).sort(), ["run-ben.ndjson"]);
    assert.deepEqual(
      (await readdir(join(root, "data", "background-runs"))).filter((name) => name.endsWith(".json")),
      ["run-ben.json"],
    );
    assert.equal((await readdir(join(root, "data", "background-runs", "progress"))).length, 1);

    assert.equal(await duckCount("span_events", "traceId LIKE 't-yara%'"), 0);
    assert.equal(await duckCount("span_events"), 3, "ben's traces stay, tool span included");
    assert.equal(await duckCount("log_events"), 1);

    // A retry finds nothing left to do, and the verifying plan agrees.
    const again = await runDataDeletion(deps, { agentSlug: "yara", threadIds: plan.threadIds, runIds: plan.runIds }, "purge");
    assert.deepEqual(again.errors, []);
    assert.ok(Object.values(again.stores).every((store) => store.removed === 0));
    const verify = await runDataDeletion(deps, { agentSlug: "yara", threadIds: plan.threadIds, runIds: plan.runIds }, "plan");
    assert.deepEqual(remainingAfterDeletion(verify), {});
  });

  it("with only recorded ids (the slug was reused) leaves the slug's own stores alone", async () => {
    const report = await runDataDeletion(deps, { threadIds: ["chat-yara-1", "lark-yara"], runIds: ["run-yara-chat"] }, "purge");
    assert.deepEqual(report.errors, []);
    assert.equal(await count("mastra_threads", "id IN ('chat-yara-1','lark-yara')"), 0);
    assert.equal(await present("agents", "yara", "skills", "s.md"), true, "the new agent's folder is untouched");
    assert.equal(await present("agents", "yara", "users", "wei_funfo", "workspace", "chat-yara-1"), false);
    assert.equal(await count("mastra_resources", "id = 'u-wei#agent:yara'"), 1);
    assert.equal(await count("mastra_threads", "id = 'task-yara'"), 1);
    assert.deepEqual(codingSessionChats(), ["chat-ben-1", "chat-ben-mio"]);
  });

  it("reports a store that fails and still clears the others", async () => {
    const broken: DeletionDeps = {
      ...deps,
      activityDb: {
        query: async () => {
          throw new Error("duckdb is locked");
        },
        execute: async () => undefined,
      },
    };
    const report = await runDataDeletion(broken, { agentSlug: "yara", threadIds: ["chat-yara-1"] }, "purge");
    assert.match(report.errors.join("\n"), /activity_records: duckdb is locked/, "a store that cannot be read is not 'empty'");
    assert.equal(await count("mastra_threads", "id = 'chat-yara-1'"), 0, "memory was still cleared");
    assert.equal(await present("agents", "yara"), false);

    const verify = await runDataDeletion(broken, { agentSlug: "yara", threadIds: ["chat-yara-1"] }, "plan");
    assert.match(verify.errors.join("\n"), /activity_records/, "and the check cannot pass on it either");
  });

  it("waits for a run that is still going", async () => {
    const path = join(root, "data", "background-runs", "run-yara-task.json");
    const record = JSON.parse(await readFile(path, "utf8"));
    await writeFile(path, JSON.stringify({ ...record, status: "running", updatedAt: new Date().toISOString() }));
    await assert.rejects(runDataDeletion(deps, { agentSlug: "yara" }, "purge"), /1 runs in scope are still in progress/);
    assert.equal(await count("mastra_threads", "id = 'task-yara'"), 1, "nothing was deleted");
    // A record nobody has touched for hours is a leftover, not a run.
    await writeFile(path, JSON.stringify({ ...record, status: "running", updatedAt: "2026-01-01T00:00:00.000Z" }));
    const report = await runDataDeletion(deps, { agentSlug: "yara" }, "purge");
    assert.deepEqual(report.errors, []);
  });

  it("deletes activity spans last, so a retry can still find the traces", async () => {
    let failLogs = true;
    const flaky: DeletionDeps = {
      ...deps,
      activityDb: {
        query: (sql: string, params?: unknown[]) => duck.query(sql, params as never),
        execute: async (sql: string) => {
          if (failLogs && sql.startsWith("DELETE FROM log_events")) throw new Error("disk full");
          return duck.execute(sql);
        },
      } as ActivityDb,
    };
    const first = await runDataDeletion(flaky, { threadIds: ["chat-yara-1"] }, "purge");
    assert.match(first.errors.join("\n"), /disk full/);
    assert.equal(await duckCount("span_events", "traceId = 't-yara-yt'"), 2, "the spans are still there to find the trace by");
    failLogs = false;
    const second = await runDataDeletion(flaky, { threadIds: ["chat-yara-1"] }, "purge");
    assert.deepEqual(second.errors, []);
    assert.equal(await duckCount("log_events", "traceId = 't-yara-yt'"), 0);
    assert.equal(await duckCount("span_events", "traceId = 't-yara-yt'"), 0);
  });
});

describe("deleting a person's data", () => {
  it("removes their conversations, memory, folders and activity across agents", async () => {
    const report = await runDataDeletion(deps, { userIds: ["u-mio"], wsUsers: ["mio@funfo"] }, "purge");
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.threadIds, ["chat-ben-mio"]);
    assert.equal(await count("mastra_threads", "id = 'chat-ben-mio'"), 0);
    assert.equal(await count("mastra_resources", "id LIKE 'u-mio%'"), 0);
    assert.equal(await count("mastra_resources", "id LIKE 'u-wei%'"), 3);
    assert.equal(await present("agents", "ben", "users", "mio_funfo"), false);
    assert.equal(await present("agents", "ben", "users", "wei_funfo"), true);
    assert.deepEqual(codingSessionChats(), ["chat-yara-1", "chat-ben-1"]);
    assert.equal(await duckCount("span_events", "traceId = 't-ben-mio'"), 0);
    assert.equal(await duckCount("log_events", "message = 'ben'"), 0);
    assert.equal(await duckCount("span_events"), 5);
  });
});

describe("removing a connection's data (redact)", () => {
  it("rewrites both copies of a matching tool call and leaves other tools alone", () => {
    const result = redactToolPayloads(toolMessage("youtube_comments", { comments: ["x"] }), ["youtube_"]);
    assert.ok(result);
    const content = result.content as {
      parts: Array<{ toolInvocation?: Record<string, unknown>; text?: string }>;
      toolInvocations: Array<Record<string, unknown>>;
    };
    assert.deepEqual(content.parts[1]?.toolInvocation?.result, REDACTED_TOOL_PAYLOAD);
    assert.deepEqual(content.parts[1]?.toolInvocation?.args, REDACTED_TOOL_PAYLOAD);
    assert.deepEqual(content.toolInvocations[0]?.result, REDACTED_TOOL_PAYLOAD);
    assert.equal(content.parts[2]?.text, "Done.", "what the agent wrote stays");
    assert.equal(redactToolPayloads(toolMessage("web_search", {}), ["youtube_"]), null);
    assert.equal(redactToolPayloads(result.content, ["youtube_"]), null, "already redacted: nothing to do");

    const sdk = { parts: [{ type: "tool-youtube_videos", input: { a: 1 }, output: { b: 2 } }] };
    const sdkResult = redactToolPayloads(sdk, ["youtube_"]);
    assert.deepEqual((sdkResult?.content as typeof sdk).parts[0]?.output, REDACTED_TOOL_PAYLOAD);
  });

  it("clears the tool's data from one agent's conversations, activity and run logs only", async () => {
    const selector = { agentSlug: "yara", threadIds: ["chat-yara-1"], toolPrefixes: ["youtube_"] };
    const plan = await runDataDeletion(deps, selector, "plan");
    assert.equal(plan.stores.tool_payloads?.found, 1);
    assert.equal(await count("mastra_messages", `content LIKE '%nice video%'`), 1, "a plan changes nothing");

    const report = await runDataDeletion(deps, selector, "redact");
    assert.deepEqual(report.errors, []);
    assert.equal(report.stores.tool_payloads?.removed, 1);

    assert.equal(await count("mastra_messages", `content LIKE '%nice video%'`), 0);
    assert.equal(await count("mastra_messages", `content LIKE '%"hits":3%'`), 1, "another tool's result stays");
    assert.equal(await count("mastra_messages", `content LIKE '%ben saw this%'`), 1, "another agent's stays");
    assert.equal(await count("mastra_threads"), 8, "no conversation is deleted");
    assert.equal(await present("agents", "yara", "skills", "s.md"), true);

    assert.equal(await duckCount("span_events", "traceId = 't-yara-yt'"), 0);
    assert.equal(await duckCount("span_events", "traceId = 't-yara-plain'"), 1, "a run without the tool keeps its record");
    assert.equal(await duckCount("span_events", "traceId = 't-ben-yt'"), 2);
    assert.equal(await duckCount("log_events", "message = 'no trace'"), 1);

    const logs = (await readdir(join(root, "data", "background-run-events"))).sort();
    assert.deepEqual(logs, ["run-ben.ndjson", "run-yara-chat.ndjson"], "only the log that recorded the tool goes");
    assert.equal(await present("data", "background-runs", "run-yara-task.json"), true, "the run's record stays");

    const verify = await runDataDeletion(deps, selector, "plan");
    assert.deepEqual(remainingAfterDeletion(verify), {});
  });

  it("with a cutoff, removes only what is older", async () => {
    await memoryDb.execute(`ALTER TABLE mastra_messages ADD COLUMN createdAt TEXT`);
    await memoryDb.execute(`UPDATE mastra_messages SET createdAt = '2026-10-01T00:00:00.000Z'`);
    await message("m-new", "chat-yara-1", toolMessage("youtube_comments", { comments: ["fresh comment"] }));
    await memoryDb.execute(`UPDATE mastra_messages SET createdAt = '2026-11-09T00:00:00.000Z' WHERE id = 'm-new'`);
    // An older store kept epoch milliseconds.
    await message("m-old-ms", "chat-yara-1", toolMessage("youtube_videos", { title: "old video" }));
    await memoryDb.execute(`UPDATE mastra_messages SET createdAt = ${Date.parse("2026-09-01T00:00:00Z")} WHERE id = 'm-old-ms'`);
    // A recent trace of the same agent and tool, next to the seeded one from 2026-11-01.
    await span({ trace: "t-yara-new", span: "n1", entityType: "agent", entityId: "yara", thread: "chat-yara-1", day: "2026-11-09" });
    await span({ trace: "t-yara-new", span: "n2", entityType: "tool", entityId: "youtube_comments", day: "2026-11-09" });

    const selector = { agentSlug: "yara", threadIds: ["chat-yara-1"], toolPrefixes: ["youtube_"], before: "2026-11-05T00:00:00.000Z" };
    const report = await runDataDeletion(deps, selector, "redact");
    assert.deepEqual(report.errors, []);
    assert.equal(report.stores.tool_payloads?.removed, 2);
    assert.equal(await count("mastra_messages", `content LIKE '%nice video%'`), 0, "older than the cutoff: gone");
    assert.equal(await count("mastra_messages", `content LIKE '%old video%'`), 0, "an epoch-millisecond time is read too");
    assert.equal(await count("mastra_messages", `content LIKE '%fresh comment%'`), 1, "newer than the cutoff: kept");
    assert.equal(await duckCount("span_events", "traceId = 't-yara-yt'"), 0);
    assert.equal(await duckCount("span_events", "traceId = 't-yara-new'"), 2, "a recent run keeps its record");
    // The run logs were all written just now, so none is older than the cutoff.
    assert.equal((await readdir(join(root, "data", "background-run-events"))).length, 3);

    const verify = await runDataDeletion(deps, selector, "plan");
    assert.deepEqual(remainingAfterDeletion(verify), {}, "nothing older than the cutoff is left");
  });

  it("refuses a cutoff it cannot apply", async () => {
    // This store's messages have no time on them.
    const report = await runDataDeletion(
      deps,
      { agentSlug: "yara", threadIds: ["chat-yara-1"], toolPrefixes: ["youtube_"], before: "2026-11-05T00:00:00.000Z" },
      "redact",
    );
    assert.match(report.errors.join("\n"), /age cannot be told/);
    assert.equal(await count("mastra_messages", `content LIKE '%nice video%'`), 1);
    assert.equal(normalizeDeletionSelector({ agentSlug: "yara", before: "2026-11-05T00:00:00.000Z" }).ok, false, "a cutoff is for a redact");
    assert.equal(normalizeDeletionSelector({ agentSlug: "yara", toolPrefixes: ["youtube_"], before: "soon" }).ok, false);
  });

  it("needs tool prefixes", async () => {
    await assert.rejects(runDataDeletion(deps, { agentSlug: "yara" }, "redact"), /toolPrefixes/);
  });

  it("never follows a tool's traces outside the scope", async () => {
    // A selector that names no agent, conversation or run for the activity
    // store (only a folder) must not fall back to "every trace of the tool".
    const report = await runDataDeletion(deps, { wsUsers: ["nobody"], toolPrefixes: ["youtube_"] }, "redact");
    assert.deepEqual(report.errors, []);
    assert.equal(await duckCount("span_events"), 6);
  });
});

describe("archives", () => {
  it("rewrites a day's activity archives without the scope, whole traces at a time", async () => {
    const spans = join(root, "spans.parquet");
    const logs = join(root, "logs.parquet");
    await duck.execute(`COPY span_events TO '${spans}' (FORMAT parquet)`);
    await duck.execute(`COPY log_events TO '${logs}' (FORMAT parquet)`);
    const files = [
      { domain: "spans", getUrl: `file://${spans}`, putUrl: `file://${spans}` },
      { domain: "logs", getUrl: `file://${logs}`, putUrl: `file://${logs}` },
    ];

    const { files: results, traceIds } = await rewriteActivityArchiveDay(duck as unknown as ActivityDb, {
      files,
      scope: { agentSlug: "yara", threadIds: ["chat-yara-1"] },
    });
    assert.deepEqual(
      results.map((r) => [r.domain, r.rowsBefore, r.rowsAfter, r.changed, r.empty]),
      [
        ["logs", 3, 1, true, false],
        ["spans", 6, 3, true, false],
      ],
      "the spans file is rewritten last: it is how a retry finds the traces",
    );
    assert.deepEqual([...traceIds].sort(), ["t-yara-plain", "t-yara-yt"]);
    const left = await duck.query<{ traceId: string }>(`SELECT DISTINCT traceId FROM read_parquet('${spans}') ORDER BY 1`);
    assert.deepEqual(left.map((row) => row.traceId), ["t-ben-mio", "t-ben-yt"]);

    const again = await rewriteActivityArchiveDay(duck as unknown as ActivityDb, {
      files,
      scope: { agentSlug: "yara", threadIds: ["chat-yara-1"] },
    });
    assert.ok(again.files.every((r) => !r.changed), "a clean file is not uploaded again");

    const emptied = await rewriteActivityArchiveDay(duck as unknown as ActivityDb, {
      files: files.slice(0, 1),
      scope: { agentSlug: "ben" },
    });
    assert.deepEqual([emptied.files[0]?.rowsAfter, emptied.files[0]?.empty], [0, true]);
    // The emptied file was uploaded with no rows, so the data is gone even if
    // the caller fails to delete the object; asked again, it says "empty" again.
    assert.equal(Number((await duck.query<{ n: bigint }>(`SELECT count(*) AS n FROM read_parquet('${spans}')`))[0]?.n), 0);
    const asked = await rewriteActivityArchiveDay(duck as unknown as ActivityDb, { files: files.slice(0, 1), scope: { agentSlug: "ben" } });
    assert.deepEqual([asked.files[0]?.changed, asked.files[0]?.empty], [true, true]);
  });

  it("with tool prefixes drops only the traces that called the tool", async () => {
    const spans = join(root, "spans.parquet");
    await duck.execute(`COPY span_events TO '${spans}' (FORMAT parquet)`);
    const { files: results } = await rewriteActivityArchiveDay(duck as unknown as ActivityDb, {
      files: [{ domain: "spans", getUrl: `file://${spans}`, putUrl: `file://${spans}` }],
      scope: { agentSlug: "yara" },
      toolPrefixes: ["youtube_"],
    });
    assert.deepEqual([results[0]?.rowsBefore, results[0]?.rowsAfter], [6, 4]);

    const unscoped = await rewriteActivityArchiveDay(duck as unknown as ActivityDb, {
      files: [{ domain: "spans", getUrl: `file://${spans}`, putUrl: `file://${spans}` }],
      scope: {},
      toolPrefixes: ["youtube_"],
    });
    assert.equal(unscoped.files[0]?.changed, false, "a tool prefix with no scope touches nothing");
    const left = await duck.query<{ traceId: string }>(`SELECT DISTINCT traceId FROM read_parquet('${spans}') ORDER BY 1`);
    assert.deepEqual(left.map((row) => row.traceId), ["t-ben-mio", "t-ben-yt", "t-yara-plain"]);
  });

  it("removes the tail of a run that crossed midnight from the next day's file", async () => {
    // Day 2 holds only the end event of yara's trace: no agent, no thread, just the trace id.
    const day2 = join(root, "spans-day2.parquet");
    await duck.execute(
      `COPY (SELECT 'end' AS eventType, TIMESTAMP '2026-11-02 00:00:05' AS timestamp, 't-yara-yt' AS traceId, 's1' AS spanId,
                    NULL::VARCHAR AS entityType, NULL::VARCHAR AS entityId, NULL::VARCHAR AS threadId
             UNION ALL
             SELECT 'start', TIMESTAMP '2026-11-02 09:00:00', 't-ben-day2', 's9', 'agent', 'ben', 'chat-ben-1')
       TO '${day2}' (FORMAT parquet)`,
    );
    const file = { domain: "spans", getUrl: `file://${day2}`, putUrl: `file://${day2}` };
    const alone = await rewriteActivityArchiveDay(duck as unknown as ActivityDb, { files: [file], scope: { agentSlug: "yara" } });
    assert.equal(alone.files[0]?.changed, false, "on its own the day shows nothing of yara's");

    const carried = await rewriteActivityArchiveDay(duck as unknown as ActivityDb, {
      files: [file],
      scope: { agentSlug: "yara" },
      traceIds: ["t-yara-yt", "t-gone-long-ago"],
    });
    assert.deepEqual([carried.files[0]?.rowsBefore, carried.files[0]?.rowsAfter], [2, 1]);
    assert.deepEqual(carried.traceIds, ["t-yara-yt"], "only traces that really ran today are handed on");
  });

  it("rewrites a day's run-log archive without the named runs, and never beyond them", async () => {
    const dir = join(root, "data", "background-run-events");
    const archive = join(root, "logs.tar.gz");
    await execFileAsync("tar", ["-czf", archive, "-C", dir, "run-yara-task.ndjson", "run-yara-chat.ndjson", "run-ben.ndjson"]);
    const urls = { getUrl: `file://${archive}`, putUrl: `file://${archive}` };
    const listed = async () => (await execFileAsync("tar", ["-tzf", archive])).stdout.trim().split("\n").sort();

    // A connection's data: of yara's runs, only the log that recorded the tool.
    // ben's log recorded the same tool and is not yara's: it stays.
    const byTool = await rewriteRunLogArchiveDay({ ...urls, runIds: ["run-yara-task", "run-yara-chat"], toolPrefixes: ["youtube_"] });
    assert.deepEqual([byTool.filesBefore, byTool.filesAfter, byTool.changed], [3, 2, true]);
    assert.deepEqual(await listed(), ["run-ben.ndjson", "run-yara-chat.ndjson"]);

    // An agent's deletion: every one of its runs.
    const result = await rewriteRunLogArchiveDay({ ...urls, runIds: ["run-yara-chat"] });
    assert.deepEqual([result.filesBefore, result.filesAfter, result.changed, result.empty], [2, 1, true, false]);
    assert.deepEqual(await listed(), ["run-ben.ndjson"]);

    const clean = await rewriteRunLogArchiveDay({ ...urls, runIds: ["nobody"] });
    assert.equal(clean.changed, false);

    await assert.rejects(rewriteRunLogArchiveDay({ ...urls, toolPrefixes: ["youtube_"] }), /runIds required/);

    const last = await rewriteRunLogArchiveDay({ ...urls, runIds: ["run-ben"] });
    assert.deepEqual([last.filesAfter, last.empty], [0, true]);
  });

  it("treats an archive whose file is gone as empty, so its manifest row can go", async () => {
    globalThis.fetch = (async () => new Response(null, { status: 404 })) as typeof globalThis.fetch;
    const logs = await rewriteRunLogArchiveDay({ getUrl: "file:///nope", putUrl: "file:///nope", runIds: ["r"] });
    assert.deepEqual([logs.changed, logs.empty], [true, true]);
    const activity = await rewriteActivityArchiveDay(duck as unknown as ActivityDb, {
      files: [{ domain: "spans", getUrl: "file:///nope", putUrl: "file:///nope" }],
      scope: { agentSlug: "yara" },
    });
    assert.deepEqual([activity.files[0]?.changed, activity.files[0]?.empty], [true, true]);
  });
});

describe("TikTok posting form markers", () => {
  it("connection deletion removes only the selected agent's markers and verifies removal", async () => {
    const name = "00000000-0000-4000-8000-000000000001.json";
    for (const slug of ["tia", "other"]) {
      await mkdir(join(root, "agents", slug, "tiktok-post-forms"), { recursive: true });
      await writeFile(join(root, "agents", slug, "tiktok-post-forms", name), JSON.stringify({ status: "complete", result: { publishId: "one" } }));
    }
    const selector = { agentSlug: "tia", toolPrefixes: ["tiktok_"] };
    const plan = await runDataDeletion(deps, selector, "plan");
    assert.equal(plan.stores.tiktok_post_forms?.found, 1);
    const deleted = await runDataDeletion(deps, selector, "redact");
    assert.deepEqual(deleted.stores.tiktok_post_forms, { found: 1, removed: 1 });
    const checked = await runDataDeletion(deps, selector, "plan");
    assert.equal(checked.stores.tiktok_post_forms?.found ?? 0, 0);
    assert.ok((await readFile(join(root, "agents", "other", "tiktok-post-forms", name), "utf8")).includes("one"));
  });
});
