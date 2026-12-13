import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { createTool } from "@mastra/core/tools";
import { LocalSandbox } from "@mastra/core/workspace";
import { LibSQLStore } from "@mastra/libsql";
import { Memory } from "@mastra/memory";
import { z } from "zod";

import { agentScopedStorage } from "./agent-scoped-storage.js";
import { FILE_REFS_KEY, loadFileRef, noteFileRead, parseStoredFileRef } from "./file-ref.js";
import { fileRefStorage } from "./file-ref-storage.js";

import { sanitizeWorkspaceSegment, userWorkspacePath, type RuntimeEnv } from "./config.js";
import { stageThreadAttachments } from "./attachment-staging.js";
import { sweepStaleAssessmentThreads } from "./assessment-sweeper.js";
import {
  ASSESSMENT_ALLOW_SIDE_EFFECTS_CONTEXT_KEY,
  ASSESSMENT_MODE_CONTEXT_KEY,
  bindToolToAgentSlug,
  guardToolForAssessment,
  interpretThreadAccessResponse,
  resolveOwnThreadResourceId,
} from "./tools.js";
import {
  authorizeAgentAction,
  authorizeSubagentAttachment,
  decorateAgentOwnership,
  isModelOnlyAgentUpdate,
  stripDerivedAgentFields,
  type AgentOwnershipInfo,
} from "./tools/agent-admin.js";
import {
  authWarningsForMcpClients,
  authWarningsForToolNames,
  connectionChecks,
} from "./tools/auth-requirements.js";
import {
  readSweeperConfig,
  sweepStaleRootSpans,
  type StaleRootLister,
  type StaleRootSpan,
  type SweeperStorage,
} from "./observability-sweeper.js";
import {
  type BatchCreateSpansArgs,
  type MastraCompositeStore,
} from "@mastra/core/storage";
import { SpanType } from "@mastra/core/observability";
// background-runs helpers used by the previous EventedAgent self-test have
// been retired alongside the wrapper. Plain-`Agent` background-run flow is
// exercised in integration via the chat UI; if we add a unit harness later
// it should mock `agent.stream` / `agent.approveToolCall` directly.

// Local equivalent of the production `cd users/<userId>/workspace`
// wrapper. Kept here (not in workspace.ts) so the runtime's public
// surface stays free of utilities that are only needed by tests.
function userCommand(command: string, userId: string): string {
  const safe = sanitizeWorkspaceSegment(userId, "anonymous");
  const quoted = `'${safe.replace(/'/g, `'\\''`)}'`;
  return `mkdir -p users/${quoted}/workspace && cd users/${quoted}/workspace && ${command}`;
}

const AGENT_SLUGS = [
  "leader",
  "newbie-1",
  "newbie-2",
  "newbie-3",
  "newbie-4",
  "newbie-5",
] as const;

async function testWorkspaceIsolation(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "mastra-runtime-"));
  try {
    const seenPaths = new Set<string>();
    for (const agent of AGENT_SLUGS) {
      const alice = userWorkspacePath(root, agent, "alice");
      const bob = userWorkspacePath(root, agent, "bob");
      if (alice === bob) throw new Error(`per-user paths collided for ${agent}`);
      if (seenPaths.has(alice) || seenPaths.has(bob)) {
        throw new Error(`per-agent paths collided around ${agent}`);
      }
      seenPaths.add(alice);
      seenPaths.add(bob);
      if (!alice.endsWith(`/agents/${agent}/users/alice/workspace`)) {
        throw new Error(`unexpected alice path for ${agent}: ${alice}`);
      }

      const sandbox = new LocalSandbox({ workingDirectory: join(root, "agents", agent) });
      await sandbox.start();
      await Promise.all([
        sandbox.executeCommand?.(userCommand(`printf alice-${agent} > marker.txt`, "alice")),
        sandbox.executeCommand?.(userCommand(`printf bob-${agent} > marker.txt`, "bob")),
      ]);

      const [aliceMarker, bobMarker] = await Promise.all([
        readFile(join(alice, "marker.txt"), "utf8"),
        readFile(join(bob, "marker.txt"), "utf8"),
      ]);
      if (aliceMarker !== `alice-${agent}` || bobMarker !== `bob-${agent}`) {
        throw new Error(`workspace write mismatch for ${agent}: ${aliceMarker}/${bobMarker}`);
      }
      await sandbox.stop();
    }
    console.log(`workspace_ok agents=${AGENT_SLUGS.length}`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/**
 * Working memory is scoped per agent per user by a storage wrapper that
 * suffixes the resource-row key (agent-scoped-storage.ts). That rests on an
 * invariant of `@mastra/memory` we do not control: `getResourceById` /
 * `updateResource` are reached only from working-memory code paths, and
 * threads/messages carry `resourceId` as a column instead. If a version bump
 * breaks either half, memory silently merges back into one document per user
 * (or thread ownership starts landing on scoped ids) with no error anywhere.
 *
 * So drive a REAL `Memory` against a real LibSQL store — a fake store would
 * only prove the proxy rewrites what we already know it rewrites, and would
 * stay green through exactly the upgrade this is meant to catch.
 */
async function testAgentScopedWorkingMemory(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "mastra-runtime-wm-scope-"));
  const store = new LibSQLStore({ id: "self-test-wm", url: `file:${root}/mastra.db` });
  try {
    await store.init();
    const composite = store as unknown as MastraCompositeStore;
    const memoryFor = (slug: string) =>
      new Memory({
        storage: agentScopedStorage(composite, slug),
        options: {
          workingMemory: { enabled: true, scope: "resource", template: "# Memory\n- **User**:\n" },
        },
      });

    const resourceId = `wm-user-${randomUUID()}`;
    const threadId = `wm-thread-${randomUUID()}`;
    const alpha = memoryFor("agent-alpha");
    const beta = memoryFor("agent-beta");

    // 1. An agent reads back its own writes.
    await alpha.updateWorkingMemory({
      threadId,
      resourceId,
      workingMemory: "# Memory\n- **User**: alpha's note\n",
    });
    const alphaRead = await alpha.getWorkingMemory({ resourceId, threadId });
    if (!alphaRead?.includes("alpha's note")) {
      throw new Error(`agent-scoped memory: writer could not read its own document (${alphaRead})`);
    }

    // 2. A sibling agent does NOT see it. This is the whole point; it is also
    //    the assertion that fails if injection stops routing through
    //    getResourceById.
    const betaRead = await beta.getWorkingMemory({ resourceId, threadId });
    if (betaRead !== null) {
      throw new Error(`agent-scoped memory: sibling agent read another agent's document (${betaRead})`);
    }

    // 3. Sibling writes don't clobber: each lands on its own row.
    await beta.updateWorkingMemory({
      threadId,
      resourceId,
      workingMemory: "# Memory\n- **User**: beta's note\n",
    });
    const alphaAfter = await alpha.getWorkingMemory({ resourceId, threadId });
    if (!alphaAfter?.includes("alpha's note")) {
      throw new Error(`agent-scoped memory: sibling write clobbered the first agent (${alphaAfter})`);
    }

    // 4. Threads still belong to the BARE resource id — the rewrite must not
    //    leak out of resource-row reads and repartition thread ownership.
    const rawMemory = await store.getStore("memory");
    if (!rawMemory) throw new Error("agent-scoped memory: memory store unavailable");
    const scopedMemory = await agentScopedStorage(composite, "agent-alpha").getStore("memory");
    if (!scopedMemory) throw new Error("agent-scoped memory: scoped memory store unavailable");
    const now = new Date();
    await scopedMemory.saveThread({
      thread: { id: threadId, title: "scope", resourceId, createdAt: now, updatedAt: now },
    });
    const storedThread = await rawMemory.getThreadById({ threadId });
    if (storedThread?.resourceId !== resourceId) {
      throw new Error(
        `agent-scoped memory: thread stored under '${storedThread?.resourceId}', expected the bare '${resourceId}'`,
      );
    }

    // 5. One-time inheritance: an agent with no document of its own reads the
    //    LEGACY shared row (written before this change), and stops inheriting
    //    once it writes. Without this, deploying blanks memory fleet-wide.
    const legacyResource = `wm-legacy-${randomUUID()}`;
    await rawMemory.updateResource({
      resourceId: legacyResource,
      workingMemory: "# Memory\n- **User**: legacy shared note\n",
    });
    const inherited = await alpha.getWorkingMemory({ resourceId: legacyResource, threadId });
    if (!inherited?.includes("legacy shared note")) {
      throw new Error(`agent-scoped memory: legacy document was not inherited (${inherited})`);
    }
    await alpha.updateWorkingMemory({
      threadId,
      resourceId: legacyResource,
      workingMemory: "# Memory\n- **User**: alpha took over\n",
    });
    const afterTakeover = await alpha.getWorkingMemory({ resourceId: legacyResource, threadId });
    if (!afterTakeover?.includes("alpha took over")) {
      throw new Error(`agent-scoped memory: own document did not win over legacy (${afterTakeover})`);
    }
    const legacyRow = await rawMemory.getResourceById({ resourceId: legacyResource });
    if (!legacyRow?.workingMemory?.includes("legacy shared note")) {
      throw new Error("agent-scoped memory: inheritance overwrote the legacy row");
    }
    console.log("agent_scoped_working_memory_ok");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/**
 * A file an agent read is saved as a pointer to the file, not as its bytes
 * (file-ref.ts). That rests on `Memory` saving through
 * `getStore("memory").saveMessages`: true in @mastra/memory 1.36.0, not
 * promised. If an upgrade saves some other way nothing fails, and chats
 * quietly store megabytes again. So save through a REAL `Memory` on a real
 * LibSQL store and look at what landed.
 */
async function testFileRefStorage(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "mastra-runtime-file-ref-"));
  const store = new LibSQLStore({ id: "self-test-file-ref", url: `file:${root}/mastra.db` });
  try {
    await store.init();
    const composite = store as unknown as MastraCompositeStore;
    const memory = new Memory({ storage: fileRefStorage(composite, root), options: { lastMessages: 10 } });

    const bytes = randomBytes(96 * 1024);
    const data = bytes.toString("base64");
    const filePath = join(root, "page.png");
    await writeFile(filePath, bytes);
    // What the workspace filesystem does after the file tool's base64 read.
    await noteFileRead(filePath, data);

    const resourceId = `file-ref-user-${randomUUID()}`;
    const threadId = `file-ref-thread-${randomUUID()}`;
    const now = new Date();
    const rawMemory = await store.getStore("memory");
    if (!rawMemory) throw new Error("file-ref: memory store unavailable");
    await rawMemory.saveThread({
      thread: { id: threadId, title: "file-ref", resourceId, createdAt: now, updatedAt: now },
    });
    const header = `page.png (${bytes.length} bytes, image/png)`;
    await memory.saveMessages({
      messages: [
        {
          id: randomUUID(),
          role: "assistant",
          threadId,
          resourceId,
          createdAt: now,
          content: {
            format: 2,
            parts: [
              {
                type: "tool-invocation",
                toolInvocation: {
                  state: "result",
                  toolCallId: "call_file_ref",
                  toolName: "mastra_workspace_read_file",
                  args: { path: "page.png" },
                  result: { __workspaceMedia: true, text: header, mediaType: "image/png", data },
                },
                providerMetadata: {
                  mastra: {
                    modelOutput: {
                      type: "content",
                      value: [
                        { type: "text", text: header },
                        { type: "media", data, mediaType: "image/png" },
                      ],
                    },
                  },
                },
              },
            ],
          },
        },
      ] as never,
    });

    const { messages } = await rawMemory.listMessages({ threadId, perPage: false });
    const stored = JSON.stringify(messages);
    if (stored.includes(data.slice(0, 1024))) {
      throw new Error(
        "file-ref: Memory saved a file's bytes with the message. It no longer saves through getStore(\"memory\").saveMessages, so file-ref-storage.ts is not being applied",
      );
    }
    const part = (messages[0]?.content as { parts?: Array<{ providerMetadata?: { mastra?: Record<string, unknown> } }> })
      ?.parts?.[0];
    const refs = part?.providerMetadata?.mastra?.[FILE_REFS_KEY];
    const ref = Array.isArray(refs) ? parseStoredFileRef(refs[0]) : null;
    if (!ref) throw new Error(`file-ref: the saved tool call has no pointer (${stored.slice(0, 300)})`);
    if ((await loadFileRef(root, ref)) !== data) {
      throw new Error("file-ref: the pointer did not load the file's bytes back");
    }
    console.log("file_ref_storage_ok");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function testLibsqlRoundtrip(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "mastra-runtime-libsql-"));
  const dbUrl = `file:${root}/mastra.db`;
  const store = new LibSQLStore({ id: "self-test", url: dbUrl });

  try {
    await store.init();
    const memory = await store.getStore("memory");
    if (!memory) throw new Error("memory store unavailable on LibSQLStore");

    const threadId = `self-test-${randomUUID()}`;
    const resourceId = `self-test-resource-${randomUUID()}`;
    const now = new Date();
    await memory.saveThread({
      thread: {
        id: threadId,
        title: "self-test",
        resourceId,
        createdAt: now,
        updatedAt: now,
        metadata: { source: "self-test" },
      },
    });
    const fetched = await memory.getThreadById({ threadId });
    if (!fetched || fetched.id !== threadId) {
      throw new Error(`thread roundtrip failed: ${JSON.stringify(fetched)}`);
    }
    await memory.deleteThread({ threadId });
    console.log(`libsql_ok url=${dbUrl}`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/**
 * Exercise the attachment-staging module against a local HTTP server so the
 * runtime fails loudly if a Mastra/Node change breaks streaming, idempotency,
 * or the skip-reason path for oversized files.
 *
 * Covers:
 *   - Raw download lands under the per-thread `attachments/<id>/<filename>` path.
 *   - Calling stage twice is idempotent (no re-fetch, file mtime stable).
 *   - Office-mime attachments stage the raw bytes like any other file.
 */
async function testAttachmentStaging(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "mastra-runtime-staging-"));
  const slug = "leader";
  const { server, port, hits } = await startFixtureServer({
    "/plain.txt": {
      body: Buffer.from("hello world"),
      contentType: "text/plain",
    },
    "/spreadsheet.xlsx": {
      body: Buffer.from("PK\u0003\u0004fake-xlsx"),
      contentType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    },
  });
  try {
    const env: RuntimeEnv = {
      tenantId: "self-test",
      root,
      port: 0,
      gatewaySecret: "self-test",
      defaultModel: "openai/gpt-5.6-luna",
      sandboxIsolation: "none",
      auditIngestUrl: null,
    } as RuntimeEnv;
    const userId = "alice@example.com";
    const threadId = `t-${randomUUID()}`;

    const plain = {
      drive_object_id: randomUUID(),
      filename: "notes.txt",
      mime_type: "text/plain",
      size_bytes: 11,
      download_url: `http://127.0.0.1:${port}/plain.txt`,
      current_turn: true,
    };
    const sheet = {
      drive_object_id: randomUUID(),
      filename: "report.xlsx",
      mime_type:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      size_bytes: 16,
      download_url: `http://127.0.0.1:${port}/spreadsheet.xlsx`,
      current_turn: true,
    };

    const first = await stageThreadAttachments({
      env,
      slug,
      userIdentifier: userId,
      threadId,
      attachments: [plain, sheet],
    });
    if (first.length !== 2) {
      throw new Error(`expected 2 staged attachments, got ${first.length}`);
    }
    const stagedPlain = first[0];
    const stagedSheet = first[1];
    if (!stagedPlain || !stagedSheet) {
      throw new Error(`missing staged entries: ${JSON.stringify(first)}`);
    }
    if (!stagedPlain.staged_path || !stagedPlain.staged_path.includes("notes.txt")) {
      throw new Error(`plain.txt missing staged_path: ${stagedPlain.staged_path ?? "(none)"}`);
    }
    const rawPlainAbs = join(root, "agents", slug, stagedPlain.staged_path);
    const rawPlainBytes = await readFile(rawPlainAbs, "utf8");
    if (rawPlainBytes !== "hello world") {
      throw new Error(`unexpected plain.txt contents: ${rawPlainBytes}`);
    }
    if (!stagedSheet.staged_path || !stagedSheet.staged_path.endsWith("report.xlsx")) {
      throw new Error(`report.xlsx missing staged_path: ${stagedSheet.staged_path ?? "(none)"}`);
    }
    const initialHits = { ...hits };
    const initialMtime = (await stat(rawPlainAbs)).mtimeMs;

    // Second call must skip the download because the raw file already exists.
    const second = await stageThreadAttachments({
      env,
      slug,
      userIdentifier: userId,
      threadId,
      attachments: [plain, sheet],
    });
    if (second.length !== 2) {
      throw new Error(`idempotent stage returned ${second.length} entries`);
    }
    const newMtime = (await stat(rawPlainAbs)).mtimeMs;
    if (newMtime !== initialMtime) {
      throw new Error(`expected staged file to be untouched on idempotent stage`);
    }
    if (hits["/plain.txt"] !== initialHits["/plain.txt"]) {
      throw new Error(
        `idempotent stage re-fetched plain.txt (${initialHits["/plain.txt"]} -> ${hits["/plain.txt"]})`,
      );
    }

    // Bootstrap subfolders should exist.
    for (const subdir of ["attachments", "outputs"]) {
      const path = join(
        root,
        "agents",
        slug,
        "users",
        sanitizeWorkspaceSegment(userId, "anonymous"),
        "workspace",
        sanitizeWorkspaceSegment(threadId, ""),
        subdir,
      );
      const s = await stat(path);
      if (!s.isDirectory()) {
        throw new Error(`expected ${subdir} to be a directory, was something else`);
      }
    }

    // Too-large attachments should be skipped with a diagnostic and no fetch.
    const tooBig = {
      drive_object_id: randomUUID(),
      filename: "huge.bin",
      mime_type: "application/octet-stream",
      size_bytes: 100 * 1024 * 1024,
      download_url: `http://127.0.0.1:${port}/should-not-be-fetched`,
      current_turn: true,
    };
    const tooBigResult = await stageThreadAttachments({
      env,
      slug,
      userIdentifier: userId,
      threadId,
      attachments: [tooBig],
    });
    if (tooBigResult[0]?.staged_skipped_reason !== "too_large") {
      throw new Error(
        `expected too_large skip reason, got ${JSON.stringify(tooBigResult[0])}`,
      );
    }
    if (hits["/should-not-be-fetched"]) {
      throw new Error("too_large attachment should not have triggered a fetch");
    }

    console.log(
      `staging_ok plain=${stagedPlain.staged_path} sheet=${stagedSheet.staged_path}`,
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
}

/**
 * End-to-end sweep test against an in-memory fake storage. We do NOT spin
 * up a real DuckDB store here — the sweeper's contract is "listTraces +
 * batchCreateSpans" and exercising that contract with a tight fake is far
 * faster than booting DuckDB just to verify threshold math. DuckDB
 * integration is covered indirectly by typechecking against the real
 * `ObservabilityStorage` interface.
 *
 * The fake records what `batchCreateSpans` was called with and serves
 * `listTraces` results conditioned on the `startedAt.end` filter, so we
 * can assert:
 *   1. Spans older than the threshold get an abandoned end-event with the
 *      right error id + message.
 *   2. Spans younger than the threshold are untouched.
 *   3. `readSweeperConfig` honours env overrides and rejects nonsense.
 */
async function testObservabilitySweeper(): Promise<void> {
  // --- config parsing -----------------------------------------------------
  const def = readSweeperConfig({});
  if (!def.enabled) throw new Error("sweeper should default to enabled");
  if (def.thresholdMs !== 24 * 60 * 60_000) {
    throw new Error(`unexpected default threshold ${def.thresholdMs}`);
  }
  const opt = readSweeperConfig({
    MASTRA_OBSERVABILITY_SWEEPER_ENABLED: "0",
    MASTRA_OBSERVABILITY_SWEEPER_MS: "60000",
    MASTRA_OBSERVABILITY_SWEEPER_THRESHOLD_MS: "120000",
    MASTRA_OBSERVABILITY_SWEEPER_BATCH: "25",
  });
  if (opt.enabled) throw new Error("sweeper should respect ENABLED=0");
  if (opt.intervalMs !== 60_000 || opt.thresholdMs !== 120_000 || opt.batch !== 25) {
    throw new Error(`env override parse failed: ${JSON.stringify(opt)}`);
  }
  const guarded = readSweeperConfig({
    // 1000ms is below the 30_000 floor — should fall back to default.
    MASTRA_OBSERVABILITY_SWEEPER_MS: "1000",
    // "abc" is not a number — should fall back.
    MASTRA_OBSERVABILITY_SWEEPER_THRESHOLD_MS: "abc",
  });
  if (guarded.intervalMs !== 30 * 60_000) {
    throw new Error(`env floor not enforced: intervalMs=${guarded.intervalMs}`);
  }
  if (guarded.thresholdMs !== 24 * 60 * 60_000) {
    throw new Error(`env NaN not rejected: thresholdMs=${guarded.thresholdMs}`);
  }

  // --- sweep behaviour ----------------------------------------------------
  const now = new Date("2026-05-21T05:00:00.000Z");
  const oneHourAgo = new Date(now.getTime() - 60 * 60_000);
  const fiveMinutesAgo = new Date(now.getTime() - 5 * 60_000);
  // The cohort row shape. Far smaller than the old `listTraces` span because
  // the sweeper's query no longer drags payload columns along — status and the
  // age filter now live in SQL (covered against real DuckDB in
  // observability-sweeper.test.ts), so the fake only supplies what gets
  // written back.
  type FakeSpan = StaleRootSpan;
  const makeSpan = (
    traceId: string,
    spanId: string,
    name: string,
    startedAt: Date,
  ): FakeSpan => ({
    traceId,
    spanId,
    name,
    spanType: SpanType.AGENT_RUN,
    isEvent: false,
    startedAt,
  });
  const staleSpans: FakeSpan[] = [
    makeSpan("trace-stale-1", "span-stale-1", "leader.generate", oneHourAgo),
    makeSpan("trace-stale-2", "span-stale-2", "newbie-1.generate", oneHourAgo),
  ];
  const freshSpans: FakeSpan[] = [
    makeSpan("trace-fresh-1", "span-fresh-1", "leader.generate", fiveMinutesAgo),
  ];

  const calls: {
    listStaleRoots: { cutoff: Date; limit: number }[];
    batchCreateSpans: BatchCreateSpansArgs[];
  } = { listStaleRoots: [], batchCreateSpans: [] };
  const fakeStorage: SweeperStorage = {
    async batchCreateSpans(args) {
      calls.batchCreateSpans.push(args);
    },
  };
  const fakeLister: StaleRootLister = async (args) => {
    calls.listStaleRoots.push(args);
    // Mirror what the SQL does with the cutoff so the threshold maths stays
    // covered here even though the filtering itself moved into the query.
    return [...staleSpans, ...freshSpans].filter(
      (span) => span.startedAt.getTime() <= args.cutoff.getTime(),
    );
  };

  const result = await sweepStaleRootSpans({
    listStaleRoots: fakeLister,
    storage: fakeStorage,
    now,
    thresholdMs: 30 * 60_000,
    batch: 100,
    // A process older than every span here, so the threshold alone decides.
    processStartedAt: new Date(0),
  });
  if (result.scanned !== 2 || result.closed !== 2) {
    throw new Error(`sweeper miscounted: ${JSON.stringify(result)}`);
  }
  if (calls.listStaleRoots.length !== 1) {
    throw new Error(`expected 1 cohort query, got ${calls.listStaleRoots.length}`);
  }
  if (calls.listStaleRoots[0]?.limit !== 100) {
    throw new Error(`sweeper should bound the cohort in SQL: ${JSON.stringify(calls.listStaleRoots[0])}`);
  }
  if (calls.batchCreateSpans.length !== 1) {
    throw new Error(`expected 1 batchCreateSpans call, got ${calls.batchCreateSpans.length}`);
  }
  const records = calls.batchCreateSpans[0]!.records;
  if (records.length !== 2) {
    throw new Error(`expected 2 abandoned-end records, got ${records.length}`);
  }
  for (const record of records) {
    if (!record.endedAt) throw new Error(`sweeper record missing endedAt`);
    if (!record.error || typeof record.error !== "object") {
      throw new Error(`sweeper record missing error: ${JSON.stringify(record)}`);
    }
    const error = record.error as { id?: string; message?: string };
    if (error.id !== "ABANDONED") {
      throw new Error(`sweeper error id wrong: ${error.id}`);
    }
    if (!error.message || !error.message.startsWith("abandoned:")) {
      throw new Error(`sweeper error message wrong: ${error.message}`);
    }
    if (record.traceId === "trace-fresh-1") {
      throw new Error("sweeper closed a fresh span — threshold math broken");
    }
  }

  // --- empty result path --------------------------------------------------
  const emptyCalls: { batchCreateSpans: BatchCreateSpansArgs[] } = { batchCreateSpans: [] };
  const emptyFake: SweeperStorage = {
    async batchCreateSpans(args) {
      emptyCalls.batchCreateSpans.push(args);
    },
  };
  const emptyResult = await sweepStaleRootSpans({
    listStaleRoots: async () => [],
    storage: emptyFake,
    now,
    thresholdMs: 30 * 60_000,
    batch: 100,
    // A process older than every span here, so the threshold alone decides.
    processStartedAt: new Date(0),
  });
  if (emptyResult.scanned !== 0 || emptyResult.closed !== 0) {
    throw new Error(`empty sweep should be a no-op: ${JSON.stringify(emptyResult)}`);
  }
  if (emptyCalls.batchCreateSpans.length !== 0) {
    throw new Error(`empty sweep should not call batchCreateSpans`);
  }

  // --- custom error message override --------------------------------------
  const overrideCalls: { batchCreateSpans: BatchCreateSpansArgs[] } = { batchCreateSpans: [] };
  const overrideFake: SweeperStorage = {
    async batchCreateSpans(args) {
      overrideCalls.batchCreateSpans.push(args);
    },
  };
  await sweepStaleRootSpans({
    listStaleRoots: async () => staleSpans.slice(0, 1),
    storage: overrideFake,
    now,
    thresholdMs: 30 * 60_000,
    batch: 100,
    // A process older than every span here, so the threshold alone decides.
    processStartedAt: new Date(0),
    errorMessage: "abandoned: custom reason",
  });
  const overrideError = overrideCalls.batchCreateSpans[0]?.records[0]?.error as
    | { message?: string }
    | undefined;
  if (overrideError?.message !== "abandoned: custom reason") {
    throw new Error(`custom error message not applied: ${overrideError?.message}`);
  }
}


// Security regression: agent memory tools (agent_thread_fetch / agent_assessment)
// must scope reads/writes to the calling user. A caller-supplied resource_id that
// differs from the authenticated user must be refused, and a missing user must
// fail closed — otherwise any member could read/pollute another member's threads
// (the Mastra memory route only checks the resourceId *passed in the request*).
async function testOwnThreadResourceGate(): Promise<void> {
  const caller = "user-a";

  // Default (no override) → caller's own id.
  if (resolveOwnThreadResourceId("agent_thread_fetch", caller) !== caller) {
    throw new Error("resource gate: default did not resolve to caller");
  }
  // Explicit self override → allowed.
  if (resolveOwnThreadResourceId("agent_thread_fetch", caller, caller) !== caller) {
    throw new Error("resource gate: explicit self override rejected");
  }
  // Whitespace-only override is treated as absent → caller.
  if (resolveOwnThreadResourceId("agent_thread_fetch", caller, "   ") !== caller) {
    throw new Error("resource gate: blank override not ignored");
  }
  // Foreign override → refuse.
  let refusedForeign = false;
  try {
    resolveOwnThreadResourceId("agent_thread_fetch", caller, "user-b");
  } catch {
    refusedForeign = true;
  }
  if (!refusedForeign) {
    throw new Error("resource gate: foreign resource_id override was NOT refused");
  }
  // No authenticated user → fail closed, even if a resource_id is supplied.
  for (const missing of [undefined, null, "  "]) {
    let failedClosed = false;
    try {
      resolveOwnThreadResourceId("agent_assessment", missing, "user-b");
    } catch {
      failedClosed = true;
    }
    if (!failedClosed) {
      throw new Error(
        `resource gate: missing caller (${JSON.stringify(missing)}) did not fail closed`,
      );
    }
  }

  // A thread's memory resource may now come back as something other than the
  // caller's id — a channel mirror lives under `line:<id>`, a background run
  // under its surface. That widening is only safe because the value is DERIVED
  // by the control plane from (threadId, tenantId, caller) and never taken from
  // the model, so the two properties to hold here are: an explicit denial must
  // refuse rather than fall through, and anything that isn't a well-formed
  // grant must degrade to the caller's own scope.
  let refusedDenied = false;
  try {
    interpretThreadAccessResponse("agent_thread_fetch", 403, { error: "denied" }, caller);
  } catch {
    refusedDenied = true;
  }
  if (!refusedDenied) {
    throw new Error("resource gate: a 403 from the control plane did not refuse");
  }
  for (const [status, body] of [
    [404, { error: "session not found" }],
    [500, { error: "boom" }],
    [200, { ok: true }],
    [200, null],
  ] as const) {
    const scope = interpretThreadAccessResponse("agent_thread_fetch", status, body, caller);
    if (scope.resourceId !== caller) {
      throw new Error(
        `resource gate: status ${status} adopted "${scope.resourceId}" instead of the caller's scope`,
      );
    }
  }
  const granted = interpretThreadAccessResponse(
    "agent_thread_fetch",
    200,
    { ok: true, resourceId: "line:U123", agentSlug: "bob", channelPlatform: "line" },
    caller,
  );
  if (granted.resourceId !== "line:U123" || granted.channelPlatform !== "line") {
    throw new Error("resource gate: a granted channel resource was not adopted");
  }
}

// Auth-aware creation (docs/plans/admin-agent-workspace-management.md Part B):
// `auth_warnings` must flag attached tools whose credentials are missing —
// and stay silent when everything is in place. Pure branches only; the MCP
// lane injects a fake token mint.
async function testAuthWarnings(): Promise<void> {
  const none = () => false;
  const has = (present: string[]) => (key: string) => present.includes(key);

  // Missing runtime secret ⇒ warning naming the exact key.
  const missingBrave = authWarningsForToolNames(["brave_web_search"], none);
  if (missingBrave.length !== 1 || !missingBrave[0]?.includes("BRAVE_SEARCH_API_KEY")) {
    throw new Error(`auth warnings: missing Brave key not flagged: ${JSON.stringify(missingBrave)}`);
  }
  // Secret present ⇒ no warning.
  if (authWarningsForToolNames(["brave_web_search"], has(["BRAVE_SEARCH_API_KEY"])).length !== 0) {
    throw new Error("auth warnings: present Brave key still flagged");
  }
  // Any-of key groups: the Gemini alternate satisfies the requirement.
  if (
    authWarningsForToolNames(["gemini_url_context"], has(["GOOGLE_GENERATIVE_AI_API_KEY"])).length !== 0
  ) {
    throw new Error("auth warnings: Gemini alternate key not accepted");
  }
  // Two tools sharing one missing key group ⇒ ONE deduped warning naming both.
  const dedup = authWarningsForToolNames(["gpt_ocr", "zengin_ocr"], none);
  if (dedup.length !== 1 || !dedup[0]?.includes("gpt_ocr") || !dedup[0]?.includes("zengin_ocr")) {
    throw new Error(`auth warnings: shared key group not deduped: ${JSON.stringify(dedup)}`);
  }
  // A per-member OAuth tool without its in-chat auth flow ⇒ warning naming the flow tools.
  const gbpBare = authWarningsForToolNames(["gbp_list_reviews"], none);
  if (!gbpBare.some((w) => w.includes("gbp_auth_setup"))) {
    throw new Error(`auth warnings: bare gbp tool did not flag the auth flow: ${JSON.stringify(gbpBare)}`);
  }
  // Complete GBP set ⇒ no flow warning.
  const gbpFull = authWarningsForToolNames(
    ["gbp_list_reviews", "gbp_auth_setup", "gbp_auth_confirm", "show_qr"],
    none,
  );
  if (gbpFull.some((w) => w.includes("without its authorization flow"))) {
    throw new Error(`auth warnings: complete gbp set still flagged: ${JSON.stringify(gbpFull)}`);
  }
  // Lark standing note surfaces once; freee no longer has a standing note (its
  // per-agent connection is LIVE-checked via connectionChecks instead).
  const notes = authWarningsForToolNames(["freee_receipt_upload", "lark_auth_setup", "lark_auth_confirm"], none);
  if (notes.filter((w) => w.includes("freee")).length !== 0 || notes.filter((w) => w.includes("Lark integration")).length !== 1) {
    throw new Error(`auth warnings: standing notes wrong: ${JSON.stringify(notes)}`);
  }
  // Live-check derivation: one check per lane, deduped across tools, with
  // the exact token-mint path the tools call at run time — gws included
  // (docs/plans/connection-lanes.md Phase 3).
  const checks = connectionChecks([
    "gbp_list_reviews",
    "gbp_reply_review",
    "freee_receipt_upload",
    "gws_pull_token",
    "data_table",
  ]);
  const gbpCheck = checks.find((c) => c.lane === "gbp");
  const freeeCheck = checks.find((c) => c.lane === "freee");
  const gwsCheck = checks.find((c) => c.lane === "gws");
  if (
    checks.length !== 3 ||
    gbpCheck?.tokenPath !== "/api/runtime/gbp/token" ||
    gbpCheck.toolIds.length !== 2 ||
    gbpCheck.label !== "Google Business Profile" ||
    freeeCheck?.tokenPath !== "/api/runtime/freee/token" ||
    freeeCheck.toolIds.length !== 1 ||
    gwsCheck?.tokenPath !== "/api/runtime/gws/token" ||
    gwsCheck.label !== "Google Workspace"
  ) {
    throw new Error(`auth warnings: connectionChecks wrong: ${JSON.stringify(checks)}`);
  }
  // Lanes without a token path (lark, funfo-pos) stay note-only, and
  // requirement-free tools derive nothing.
  if (connectionChecks(["data_table", "lark_auth_setup", "funfo_pos_daily_sales"]).length !== 0) {
    throw new Error("auth warnings: connectionChecks flagged non-probeable lanes");
  }
  // No-requirement tools ⇒ silent.
  if (authWarningsForToolNames(["data_table", "drive_upload", "write_todos"], none).length !== 0) {
    throw new Error("auth warnings: requirement-free tools flagged");
  }

  // MCP lane: pending/disconnected mint ⇒ warning; healthy mint ⇒ none;
  // non-oauth servers never mint.
  const clients = [
    {
      id: "mcp-a",
      name: "Linear",
      servers: { linear: { auth: { kind: "oauth", ref: "ref-a" } } },
    },
    { id: "mcp-b", name: "Static", servers: { static: {} } },
  ];
  let minted = 0;
  const pending = await authWarningsForMcpClients(["mcp-a", "mcp-b"], clients, async () => {
    minted += 1;
    throw new Error("consent pending");
  });
  if (pending.length !== 1 || !pending[0]?.includes("Linear") || minted !== 1) {
    throw new Error(`auth warnings: pending MCP client not flagged once: ${JSON.stringify(pending)} (mints=${minted})`);
  }
  const healthy = await authWarningsForMcpClients(["mcp-a"], clients, async () => {});
  if (healthy.length !== 0) {
    throw new Error(`auth warnings: healthy MCP client flagged: ${JSON.stringify(healthy)}`);
  }
  // Attached id with no stored client (stale attach) ⇒ silent here (the editor
  // validates ids on write; this check only covers auth state).
  const stale = await authWarningsForMcpClients(["mcp-gone"], clients, async () => {
    throw new Error("must not mint");
  });
  if (stale.length !== 0) {
    throw new Error(`auth warnings: stale MCP id flagged: ${JSON.stringify(stale)}`);
  }
}

// Per-agent tool binding (docs/plans/per-agent-auth.md): resolveToolsByName
// binds agent-scoped tools (gbp_*, freee_receipt_upload) at agent-build time,
// so their execute sees `agent_slug` in the requestContext — on every path
// (chat, channels, delegated subagent runs) — without disturbing other keys
// or other context fields. Unbound singletons must stay untouched.
async function testAgentSlugBinding(): Promise<void> {
  const seen: { agentSlug?: unknown; userId?: unknown; writer?: unknown } = {};
  const probe = createTool({
    id: "probe_tool",
    description: "records what its execution context looks like",
    inputSchema: z.object({}),
    execute: async (_input, context) => {
      const rc = (context as { requestContext?: { get?: (k: string) => unknown } } | undefined)
        ?.requestContext;
      seen.agentSlug = rc?.get?.("agent_slug");
      seen.userId = rc?.get?.("user_id");
      seen.writer = (context as { writer?: unknown } | undefined)?.writer;
      return {};
    },
  });

  const bound = bindToolToAgentSlug(probe, "reviews-agent");
  const rc = new Map<string, unknown>([["user_id", "user-1"]]);
  await bound.execute?.({}, { requestContext: rc, writer: "w" } as never);
  if (seen.agentSlug !== "reviews-agent" || seen.userId !== "user-1" || seen.writer !== "w") {
    throw new Error(`slug binding: wrapped context wrong: ${JSON.stringify(seen)}`);
  }

  // No requestContext at all — the binding still supplies the slug.
  seen.agentSlug = undefined;
  await bound.execute?.({}, {} as never);
  if (seen.agentSlug !== "reviews-agent") {
    throw new Error("slug binding: missing requestContext lost the agent slug");
  }

  // The shared singleton stays unbound.
  seen.agentSlug = "sentinel";
  await probe.execute?.({}, { requestContext: rc } as never);
  if (seen.agentSlug !== undefined) {
    throw new Error("slug binding: unbound singleton leaked an agent slug");
  }

  // The input hook is bound too: Mastra calls it with the tool call's id
  // before any approval, and with no request context.
  const announced: { slug?: unknown; toolCallId?: unknown } = {};
  const hooked = createTool({
    id: "slug-binding-input-probe",
    description: "probe",
    inputSchema: z.object({}),
    onInputAvailable: async (options: unknown) => {
      const o = options as { agent_slug?: unknown; toolCallId?: unknown };
      announced.slug = o.agent_slug;
      announced.toolCallId = o.toolCallId;
    },
    execute: async () => ({}),
  });
  const hook = bindToolToAgentSlug(hooked, "reviews-agent").onInputAvailable as unknown as (
    options: unknown,
  ) => Promise<void>;
  await hook({ toolCallId: "call-1", input: {} });
  if (announced.slug !== "reviews-agent" || announced.toolCallId !== "call-1") {
    throw new Error(`slug binding: input hook options wrong: ${JSON.stringify(announced)}`);
  }
}

// Assessment side-effect guard: a tool wrapped by guardToolForAssessment must
// refuse when the request context carries the agent_assessment marker (the
// hidden test thread), run normally on real lanes (no marker), and run when
// the assessor explicitly lifted the block (allow_side_effects). Without this,
// a "test" prompt can send a real email / LINE push / public review reply, or
// file an ask_user inbox question pointing at a thread the user can never open.
async function testAssessmentSideEffectGuard(): Promise<void> {
  const calls = { count: 0 };
  // Read through a call so TS control-flow narrowing can't pin the value
  // across the awaited executes that mutate it.
  const ranTimes = (): number => calls.count;
  const probe = createTool({
    id: "probe_side_effect",
    description: "records whether it executed",
    inputSchema: z.object({}),
    execute: async () => {
      calls.count += 1;
      return {};
    },
  });
  const guarded = guardToolForAssessment(probe, "probe_side_effect");

  // Real lane (no assessment marker) → executes.
  await guarded.execute?.({}, { requestContext: new Map() } as never);
  if (ranTimes() !== 1) throw new Error("assessment guard: blocked a real (non-assessment) run");

  // Assessment lane → refuses, and the error names the tool.
  let blocked: unknown = null;
  try {
    await guarded.execute?.(
      {},
      { requestContext: new Map([[ASSESSMENT_MODE_CONTEXT_KEY, true]]) } as never,
    );
  } catch (err) {
    blocked = err;
  }
  if (ranTimes() !== 1 || !(blocked instanceof Error) || !blocked.message.includes("probe_side_effect")) {
    throw new Error("assessment guard: assessment-mode call was not refused with a named error");
  }

  // Assessment lane with the explicit override → executes.
  await guarded.execute?.(
    {},
    {
      requestContext: new Map<string, unknown>([
        [ASSESSMENT_MODE_CONTEXT_KEY, true],
        [ASSESSMENT_ALLOW_SIDE_EFFECTS_CONTEXT_KEY, true],
      ]),
    } as never,
  );
  if (ranTimes() !== 2) throw new Error("assessment guard: allow_side_effects did not lift the block");

  // Marker must be the boolean true — a spoofed truthy string stays blocked.
  let spoofBlocked = false;
  try {
    await guarded.execute?.(
      {},
      {
        requestContext: new Map<string, unknown>([
          [ASSESSMENT_MODE_CONTEXT_KEY, true],
          [ASSESSMENT_ALLOW_SIDE_EFFECTS_CONTEXT_KEY, "true"],
        ]),
      } as never,
    );
  } catch {
    spoofBlocked = true;
  }
  if (!spoofBlocked) throw new Error("assessment guard: non-boolean override lifted the block");

  // The unguarded singleton stays untouched.
  await probe.execute?.(
    {},
    { requestContext: new Map([[ASSESSMENT_MODE_CONTEXT_KEY, true]]) } as never,
  );
  if (ranTimes() !== 3) throw new Error("assessment guard: wrapping mutated the shared singleton");
}

// Assessment-thread TTL sweeper: threads past the TTL are deleted along with
// their per-thread workspace directory (when the metadata carries the
// workspace coordinates); fresh threads and other users' files stay. Hidden
// test threads have no UI, so this sweeper is the only thing that ever
// reclaims them.
async function testAssessmentSweeper(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "mastra-runtime-assess-sweep-"));
  try {
    const now = new Date("2026-07-23T00:00:00Z");
    const dayMs = 24 * 60 * 60_000;
    const staleThreadId = "test:target:stale";
    const segment = sanitizeWorkspaceSegment("alice@example.com", "anonymous");
    const staleDir = join(
      userWorkspacePath(root, "target", segment),
      sanitizeWorkspaceSegment(staleThreadId, ""),
    );
    const freshDir = join(
      userWorkspacePath(root, "target", segment),
      sanitizeWorkspaceSegment("test:target:fresh", ""),
    );
    const { mkdir, writeFile } = await import("node:fs/promises");
    await mkdir(staleDir, { recursive: true });
    await writeFile(join(staleDir, "residue.txt"), "old");
    await mkdir(freshDir, { recursive: true });
    await writeFile(join(freshDir, "current.txt"), "new");

    const mkThread = (id: string, ageDays: number, metadata: Record<string, unknown>) => ({
      id,
      resourceId: "user-1",
      createdAt: new Date(now.getTime() - ageDays * dayMs),
      updatedAt: new Date(now.getTime() - ageDays * dayMs),
      metadata: { kind: "agent_assessment", ...metadata },
    });
    const deleted: string[] = [];
    const storage = {
      listThreads: async () => ({
        threads: [
          mkThread(staleThreadId, 30, {
            target_agent_slug: "target",
            workspace_segment: segment,
          }),
          // Stale but pre-dates the workspace stamp — still deleted, no crash.
          mkThread("test:target:legacy", 30, {}),
          mkThread("test:target:fresh", 1, {
            target_agent_slug: "target",
            workspace_segment: segment,
          }),
        ],
      }),
      deleteThread: async ({ threadId }: { threadId: string }) => {
        deleted.push(threadId);
      },
    };

    const result = await sweepStaleAssessmentThreads({
      storage,
      root,
      now,
      ttlMs: 14 * dayMs,
    });
    if (result.scanned !== 3 || result.deleted !== 2) {
      throw new Error(`assessment sweeper: expected 2/3 deleted, got ${JSON.stringify(result)}`);
    }
    if (!deleted.includes(staleThreadId) || !deleted.includes("test:target:legacy")) {
      throw new Error(`assessment sweeper: wrong threads deleted: ${deleted.join(", ")}`);
    }
    if (deleted.includes("test:target:fresh")) {
      throw new Error("assessment sweeper: deleted a thread inside the TTL");
    }
    const dirGone = await stat(staleDir).then(
      () => false,
      () => true,
    );
    const freshKept = await stat(join(freshDir, "current.txt")).then(
      () => true,
      () => false,
    );
    if (!dirGone) throw new Error("assessment sweeper: stale workspace dir survived");
    if (!freshKept) throw new Error("assessment sweeper: fresh workspace dir was removed");
    console.log("assessment_sweeper_ok deleted=2");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

// Security regression: agent_update/agent_get/agent_list must scope by the
// acting user's role + ownership (control-plane acting-scope). A member must
// never edit an agent they don't own (e.g. the workspace 管理者) or read
// another member's private config.
async function testAgentActionGate(): Promise<void> {
  const all = { all: true } as const;
  const member = {
    all: false as const,
    editable: new Set(["mine"]),
    readable: new Set(["mine", "public-helper"]),
  };

  // Owner/admin scope: everything allowed.
  if (authorizeAgentAction("agent_update", all, "administrator", "edit") !== null) {
    throw new Error("agent gate: all-scope edit denied");
  }
  // Member edits own agent → allowed.
  if (authorizeAgentAction("agent_update", member, "mine", "edit") !== null) {
    throw new Error("agent gate: member edit of own agent denied");
  }
  // Member edits the 管理者 / a foreign agent → refused.
  for (const target of ["administrator", "someone-elses"]) {
    if (authorizeAgentAction("agent_update", member, target, "edit") === null) {
      throw new Error(`agent gate: member edit of '${target}' was NOT refused`);
    }
  }
  // Member reads a workspace-public agent → allowed; readable ≠ editable.
  if (authorizeAgentAction("agent_get", member, "public-helper", "read") !== null) {
    throw new Error("agent gate: member read of public agent denied");
  }
  if (authorizeAgentAction("agent_update", member, "public-helper", "edit") === null) {
    throw new Error("agent gate: member edit of public (unowned) agent was NOT refused");
  }
  // Member reads another member's private agent → refused.
  if (authorizeAgentAction("agent_get", member, "someone-elses", "read") === null) {
    throw new Error("agent gate: member read of foreign private agent was NOT refused");
  }

  // An owner/admin may read everything but must NOT rewrite another member's
  // private agent: it can hold that member's own connected accounts, and its
  // scheduled runs fire unattended, so editing it is a way to act as them.
  // This is the half the UI has always enforced and chat did not — and the
  // holder of the capability here is a model reading untrusted channels.
  const admin = {
    all: true as const,
    uneditable: new Set(["someone-elses"]),
    meta: new Map([
      [
        "someone-elses",
        {
          ownerUserId: "alice",
          ownerName: "Alice",
          runVisibility: "private" as const,
          owned: false,
          granted: false,
        },
      ],
    ]),
  };
  const adminDenial = authorizeAgentAction("agent_update", admin, "someone-elses", "edit");
  if (adminDenial === null) {
    throw new Error("agent gate: admin edit of a member's private agent was NOT refused");
  }
  // The refusal must name the owner and the way out, or the model just retries.
  if (!adminDenial.includes("Alice") || !adminDenial.includes("ask its owner") || adminDenial.includes("take ownership")) {
    throw new Error(`agent gate: admin denial lacks owner/next step: ${adminDenial}`);
  }
  if (authorizeAgentAction("agent_get", admin, "someone-elses", "read") !== null) {
    throw new Error("agent gate: admin READ of a private agent was refused (config is shared)");
  }
  if (authorizeAgentAction("agent_update", admin, "workspace-helper", "edit") !== null) {
    throw new Error("agent gate: admin edit of an agent computer-shared agent was refused");
  }
  // Nor may an owner/admin READ another member's private agent that wasn't
  // shared with them — its prompt and connections are that member's. The model
  // stays the one field they may still set.
  const adminUnread = { ...admin, unreadable: new Set(["someone-elses"]) };
  const readDenial = authorizeAgentAction("agent_get", adminUnread, "someone-elses", "read");
  if (readDenial === null || !readDenial.includes("Ask the owner")) {
    throw new Error(`agent gate: admin READ of an unshared private agent was not refused: ${readDenial}`);
  }
  if (authorizeAgentAction("agent_update", adminUnread, "someone-elses", "edit") === null) {
    throw new Error("agent gate: admin edit of an unreadable private agent was NOT refused");
  }
  if (authorizeAgentAction("agent_update", adminUnread, "someone-elses", "model") !== null) {
    throw new Error("agent gate: admin model change on an unreadable private agent was refused");
  }
  if (authorizeAgentAction("agent_get", adminUnread, "workspace-helper", "read") !== null) {
    throw new Error("agent gate: admin READ of an agent computer-shared agent was refused");
  }
  // A control plane that predates the carve-out sends no uneditableSlugs —
  // the old blanket behaviour, not a crash.
  if (authorizeAgentAction("agent_update", all, "someone-elses", "edit") !== null) {
    throw new Error("agent gate: all-scope without uneditable should stay permissive");
  }
  // The model is the one field an owner/admin may set on a member's private
  // agent — and the denial for a fuller edit must say so, or the model gives up.
  if (authorizeAgentAction("agent_update", admin, "someone-elses", "model") !== null) {
    throw new Error("agent gate: admin model change on a member's private agent was refused");
  }
  if (!adminDenial.includes("only slug and model")) {
    throw new Error(`agent gate: admin denial doesn't point at the model-only path: ${adminDenial}`);
  }
  // Members get no widening: a model change is an ordinary edit for them.
  if (authorizeAgentAction("agent_update", member, "mine", "model") !== null) {
    throw new Error("agent gate: member model change on own agent refused");
  }
  for (const target of ["administrator", "someone-elses", "public-helper"]) {
    if (authorizeAgentAction("agent_update", member, target, "model") === null) {
      throw new Error(`agent gate: member model change on '${target}' was NOT refused`);
    }
  }
  const adminView = decorateAgentOwnership({ slug: "someone-elses" }, admin);
  if (adminView.can_edit !== false || adminView.can_change_model !== true) {
    throw new Error(`agent gate: admin view of a member's private agent: ${JSON.stringify(adminView)}`);
  }

  // Only a call that changes the model and nothing else is the "model" action.
  const modelOnly: Array<[Record<string, unknown>, boolean]> = [
    [{ slug: "x", model: "codex/gpt-5.6-terra" }, true],
    [{ model: "codex/gpt-5.6-terra", changeMessage: "move to the subscription" }, true],
    // Values the tool documents as "no change" don't count.
    [{ model: "codex/gpt-5.6-terra", clear_tool_names: false, profileHtml: null, instructions: undefined }, true],
    [{ slug: "x" }, false],
    [{ model: "  " }, false],
    [{ model: "codex/gpt-5.6-terra", instructions: "Do something else." }, false],
    [{ model: "codex/gpt-5.6-terra", tool_names: ["execute_command"] }, false],
    [{ model: "codex/gpt-5.6-terra", clear_skill_names: true }, false],
    [{ model: "codex/gpt-5.6-terra", run_visibility: "public" }, false],
    [{ model: "codex/gpt-5.6-terra", profileHtml: "<p>hi</p>" }, false],
    [{ model: "codex/gpt-5.6-terra", description: null }, false],
  ];
  for (const [input, expected] of modelOnly) {
    if (isModelOnlyAgentUpdate(input) !== expected) {
      throw new Error(`agent gate: isModelOnlyAgentUpdate(${JSON.stringify(input)}) should be ${expected}`);
    }
  }
}

// Security regression: delegation is a RUN, so subagent_slugs additions follow
// run access — a member must not attach the 管理者 or another member's private
// agent, and an owner/admin must not attach a member's private agent either.
// Slugs already on the agent stay saveable so an inherited roster isn't a
// dead end.
function testSubagentAttachmentGate(): void {
  const member = {
    all: false as const,
    editable: new Set(["mine"]),
    readable: new Set(["mine", "public-helper"]),
  };

  if (authorizeSubagentAttachment("agent_update", member, "u1", ["public-helper"], []) !== null) {
    throw new Error("subagent gate: member attach of a public agent denied");
  }
  for (const target of ["administrator", "someone-elses"]) {
    if (authorizeSubagentAttachment("agent_update", member, "u1", [target], []) === null) {
      throw new Error(`subagent gate: member attach of '${target}' was NOT refused`);
    }
    // …unless it is already attached: removals and unrelated edits must pass.
    if (authorizeSubagentAttachment("agent_update", member, "u1", [target], [target]) !== null) {
      throw new Error(`subagent gate: already-attached '${target}' was refused`);
    }
  }

  // Owner/admin scope: decided by the control plane's per-agent metadata.
  const adminScope = {
    all: true as const,
    meta: new Map<string, AgentOwnershipInfo>([
      ["theirs", { ownerUserId: "u2", ownerName: "Aki", runVisibility: "private", owned: false, granted: false }],
      ["shared", { ownerUserId: "u2", ownerName: "Aki", runVisibility: "public", owned: false, granted: false }],
      ["granted", {
        ownerUserId: "u2",
        ownerName: "Aki",
        runVisibility: "private",
        owned: false,
        granted: false,
        grantedMembers: [{ userId: "u1", name: "Wei" }],
      }],
    ]),
  };
  if (authorizeSubagentAttachment("agent_update", adminScope, "u1", ["theirs"], []) === null) {
    throw new Error("subagent gate: admin attach of a member's private agent was NOT refused");
  }
  if (authorizeSubagentAttachment("agent_update", adminScope, "u1", ["shared"], []) !== null) {
    throw new Error("subagent gate: admin attach of a public agent denied");
  }
  if (authorizeSubagentAttachment("agent_update", adminScope, "u1", ["granted"], []) !== null) {
    throw new Error("subagent gate: admin attach of an agent granted to them denied");
  }
  // No metadata at all (pre-metadata control plane / agent with no row yet): not
  // decidable here — the control plane's PATCH guard stays the authority.
  if (authorizeSubagentAttachment("agent_update", { all: true }, "u1", ["anything"], []) !== null) {
    throw new Error("subagent gate: undecidable attach was refused instead of deferred");
  }
}

// Ownership decoration: the runtime editor store has no ownership data, so
// agent_list/agent_get attach the control plane's acting-scope metadata. A
// scope without metadata (pre-metadata control plane / standalone runtime)
// must add NO fields; a known agent gets its owner + visibility; an agent
// missing from the metadata (no control-plane row yet) gets explicit
// nulls, never a guess.
function testAgentOwnershipDecoration(): void {
  const bare = decorateAgentOwnership({ slug: "a" }, { all: true });
  if ("owner_user_id" in bare || "run_visibility" in bare) {
    throw new Error("ownership decoration: fields invented without control-plane metadata");
  }

  const meta = new Map<string, AgentOwnershipInfo>([
    [
      "mine",
      { ownerUserId: "u1", ownerName: "Wei", runVisibility: "private", owned: true, granted: false },
    ],
    [
      "public-helper",
      { ownerUserId: "u2", ownerName: "Aki", runVisibility: "public", owned: false, granted: false },
    ],
  ]);
  const member = {
    all: false as const,
    editable: new Set(["mine"]),
    readable: new Set(["mine", "public-helper"]),
    meta,
  };

  const own = decorateAgentOwnership({ slug: "mine" }, member);
  if (
    own.owner_user_id !== "u1" ||
    own.owner_name !== "Wei" ||
    own.run_visibility !== "private" ||
    own.is_owner !== true ||
    own.can_edit !== true
  ) {
    throw new Error("ownership decoration: own agent metadata not attached");
  }

  const shared = decorateAgentOwnership({ slug: "public-helper" }, member);
  if (shared.run_visibility !== "public" || shared.is_owner !== false || shared.can_edit !== false) {
    throw new Error("ownership decoration: public agent must be readable-not-editable for a member");
  }

  const withGrants = new Map<string, AgentOwnershipInfo>([
    [
      "mine",
      {
        ownerUserId: "u1",
        ownerName: "Wei",
        runVisibility: "private",
        owned: true,
        granted: false,
        grantedMembers: [{ userId: "u2", name: "Aki" }],
      },
    ],
  ]);
  const got = decorateAgentOwnership(
    { slug: "mine" },
    { all: true, meta: withGrants },
    { includeGrants: true },
  );
  if (got.granted_members?.[0]?.user_id !== "u2" || got.granted_members[0].name !== "Aki") {
    throw new Error("ownership decoration: granted_members not exposed on includeGrants");
  }
  const listShape = decorateAgentOwnership({ slug: "mine" }, { all: true, meta: withGrants });
  if ("granted_members" in listShape) {
    throw new Error("ownership decoration: grant list must stay off agent_list payloads");
  }

  const unstamped = decorateAgentOwnership({ slug: "unstamped" }, { all: true, meta });
  if (
    unstamped.owner_user_id !== null ||
    unstamped.owner_name !== null ||
    unstamped.run_visibility !== null ||
    unstamped.is_owner !== false ||
    unstamped.can_edit !== true
  ) {
    throw new Error("ownership decoration: unknown agent must decorate to explicit nulls (admin still edits)");
  }

  // can_edit must agree with the gate for an admin too: everything except
  // another member's private agent, which the model is told up front so it
  // proposes taking ownership instead of attempting a save that will throw.
  const adminScope = {
    all: true as const,
    uneditable: new Set(["public-helper"]),
    meta,
  };
  if (decorateAgentOwnership({ slug: "mine" }, adminScope).can_edit !== true) {
    throw new Error("ownership decoration: admin can_edit must stay true for editable agents");
  }
  if (decorateAgentOwnership({ slug: "public-helper" }, adminScope).can_edit !== false) {
    throw new Error("ownership decoration: admin can_edit must be false for an uneditable agent");
  }
}

// Payload slimming: agent tool results must not re-ship derived text — the
// composed systemPrompt (which embeds instructions + the shared comms rules),
// the per-agent copy of those rules, the slug-duplicate id, and the version
// bookkeeping. Editable fields and unknown future editor fields must survive
// untouched.
function testAgentPayloadSlimming(): void {
  const slim = stripDerivedAgentFields({
    slug: "a",
    instructions: "keep me",
    status: "published",
    activeVersionId: "v1",
    someFutureField: "keep me too",
    id: "a",
    systemPrompt: "rules + instructions re-concatenated",
    communicationRules: "multi-KB shared boilerplate",
    publishedVersionId: "v1",
    activeVersionNumber: 2,
    publishedVersionNumber: 2,
    activeVersionCreatedAt: "2026-01-01",
    publishedVersionCreatedAt: "2026-01-01",
  });
  const dropped = [
    "systemPrompt",
    "communicationRules",
    "id",
    "publishedVersionId",
    "activeVersionNumber",
    "publishedVersionNumber",
    "activeVersionCreatedAt",
    "publishedVersionCreatedAt",
  ];
  for (const field of dropped) {
    if (field in slim) throw new Error(`payload slimming: derived field '${field}' survived`);
  }
  if (
    slim.instructions !== "keep me" ||
    slim.activeVersionId !== "v1" ||
    slim.someFutureField !== "keep me too"
  ) {
    throw new Error("payload slimming: kept fields were altered");
  }
}

await testWorkspaceIsolation();
await testLibsqlRoundtrip();
await testAgentScopedWorkingMemory();
await testFileRefStorage();
await testAttachmentStaging();
await testObservabilitySweeper();
await testOwnThreadResourceGate();
await testAuthWarnings();
await testAgentSlugBinding();
await testAssessmentSideEffectGuard();
await testAssessmentSweeper();
await testAgentActionGate();
testSubagentAttachmentGate();
testAgentOwnershipDecoration();
testAgentPayloadSlimming();
console.log("SELF_TEST_OK");

async function startFixtureServer(
  fixtures: Record<string, { body: Buffer; contentType: string }>,
): Promise<{ server: Server; port: number; hits: Record<string, number> }> {
  const hits: Record<string, number> = {};
  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    hits[path] = (hits[path] ?? 0) + 1;
    const fixture = fixtures[path];
    if (!fixture) {
      res.statusCode = 404;
      res.end("not found");
      return;
    }
    res.setHeader("content-type", fixture.contentType);
    res.setHeader("content-length", String(fixture.body.length));
    res.end(fixture.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return { server, port: address.port, hits };
}
