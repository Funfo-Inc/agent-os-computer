/**
 * A file an agent read is stored as a pointer, end to end: a real `Agent` with
 * core's own file tool, the workspace filesystem agents get, a real `Memory`
 * on a LibSQL file, and the prompt guard, driven by a scripted model that
 * records every prompt it is sent.
 *
 * What this pins that the unit tests cannot: that core still saves through
 * `getStore("memory").saveMessages`, that the bytes it saves are the ones the
 * filesystem noted, that the turn in progress keeps its picture, and that the
 * next turn gets it back from disk. An upgrade that moves any of those goes
 * red here instead of quietly storing megabytes again.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { Agent } from "@mastra/core/agent";
import type { MastraCompositeStore } from "@mastra/core/storage";
import { Workspace } from "@mastra/core/workspace";
import { LibSQLStore } from "@mastra/libsql";
import { Memory } from "@mastra/memory";
import { MockLanguageModelV3 } from "ai/test";

import { ContextBudget } from "./context-budget.js";
import { FILE_REF_NOTE, FILE_REFS_KEY, resetFileReads } from "./file-ref.js";
import { fileRefStorage } from "./file-ref-storage.js";
import { ScopedFilesystem } from "./scoped-filesystem.js";

const SLUG = "reader";
const THREAD = "thread-1";
const USER = "person@example.com";
const CHART = `users/${USER}/workspace/${THREAD}/chart.png`;

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function partsStream(parts: unknown[]): ReadableStream<unknown> {
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
}

/** A PNG by its first bytes and its name, with nothing a compressor could shrink. */
function pictureBytes(size: number): Buffer {
  const bytes = randomBytes(size);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  return bytes;
}

/**
 * Calls the file tool on the turns listed in `readOn`, then answers in text.
 * Keeps every prompt it was sent, as text, so a test can ask what the model saw.
 */
function scriptedModel(readOn: Set<number>) {
  const prompts: string[] = [];
  let turn = 0;
  let readThisTurn = false;
  const model = new MockLanguageModelV3({
    doStream: async (options: { prompt: unknown }) => {
      prompts.push(JSON.stringify(options.prompt));
      const head = [
        { type: "stream-start", warnings: [] },
        { type: "response-metadata", id: `r${prompts.length}`, modelId: "mock", timestamp: new Date() },
      ];
      const read = readOn.has(turn) && !readThisTurn;
      if (read) readThisTurn = true;
      const parts = read
        ? [
            ...head,
            {
              type: "tool-call",
              toolCallId: `call-${prompts.length}`,
              toolName: "mastra_workspace_read_file",
              input: JSON.stringify({ path: CHART }),
            },
            { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage },
          ]
        : [
            ...head,
            { type: "text-start", id: "t" },
            { type: "text-delta", id: "t", delta: "Sales rose." },
            { type: "text-end", id: "t" },
            { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
          ];
      return { stream: partsStream(parts) } as never;
    },
  } as never);
  return {
    model,
    prompts,
    nextTurn: () => {
      turn += 1;
      readThisTurn = false;
    },
  };
}

type OutputEntry = { type: string; text?: string; data?: string };

/**
 * What each tool result in a prompt hands the model. Only `output` is sent to a
 * provider: core also carries its stored copy along under `providerOptions.mastra`,
 * which no provider reads.
 */
function toolOutputs(prompt: string): OutputEntry[] {
  const messages = JSON.parse(prompt) as Array<{ role: string; content: unknown }>;
  return messages
    .filter((message) => message.role === "tool")
    .flatMap((message) => message.content as Array<{ type: string; output?: { value?: unknown } }>)
    .filter((part) => part.type === "tool-result" && Array.isArray(part.output?.value))
    .flatMap((part) => part.output!.value as OutputEntry[]);
}

describe("a file an agent read, from the tool call to the next turn", () => {
  let root: string;
  let store: LibSQLStore;
  let chartPath: string;
  const chart = pictureBytes(300 * 1024);
  const chartBase64 = chart.toString("base64");
  const script = scriptedModel(new Set([0]));
  let agent: Agent;

  const ask = async (text: string) => {
    const result = await agent.stream([{ role: "user", content: text }], {
      memory: { thread: THREAD, resource: USER },
    } as never);
    for await (const _chunk of result.fullStream as AsyncIterable<unknown>) {
      // Drained so the turn runs to its end and is saved.
    }
    script.nextTurn();
  };

  /** Every stored message of the thread, as one JSON string. */
  const storedThread = async (): Promise<string> => {
    const memoryStore = (await (store as unknown as MastraCompositeStore).getStore("memory")) as unknown as {
      listMessages: (args: { threadId: string; perPage: false }) => Promise<{ messages: unknown[] }>;
    };
    const { messages } = await memoryStore.listMessages({ threadId: THREAD, perPage: false });
    return JSON.stringify(messages);
  };

  before(async () => {
    resetFileReads();
    root = await mkdtemp(join(tmpdir(), "mastra-runtime-file-ref-"));
    const agentRoot = join(root, "agents", SLUG);
    chartPath = join(agentRoot, CHART);
    await mkdir(join(chartPath, ".."), { recursive: true });
    await mkdir(join(root, "data"), { recursive: true });
    await writeFile(chartPath, chart);

    store = new LibSQLStore({ id: "file-ref-test", url: `file:${root}/data/mastra.db` });
    await store.init();

    agent = new Agent({
      id: SLUG,
      name: SLUG,
      instructions: "Read the chart when asked.",
      model: script.model as never,
      memory: new Memory({
        storage: fileRefStorage(store as unknown as MastraCompositeStore, root),
        options: { lastMessages: 30 },
      }),
      workspace: new Workspace({
        id: `workspace-${SLUG}`,
        name: `${SLUG} workspace`,
        filesystem: new ScopedFilesystem(
          { id: `${SLUG}-fs`, basePath: agentRoot, contained: true },
          { root, agentSlug: SLUG, record: async () => undefined },
          null,
        ),
      }),
      inputProcessors: [
        new ContextBudget({
          budget: 500_000,
          model: "mock",
          appOrigin: null,
          groupTurn: false,
          filesRoot: root,
        }),
      ],
    });
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("shows the model the picture in the turn that read it", async () => {
    await ask("what does the chart show?");

    // Two requests: the one that asked for the file, and the one after it.
    assert.equal(script.prompts.length, 2);
    assert.deepEqual(toolOutputs(script.prompts[0]!), []);
    const sent = toolOutputs(script.prompts[1]!);
    assert.ok(sent.some((entry) => entry.data === chartBase64), "the step after the read was sent the picture");
  });

  it("saves the tool call with a pointer to the file and none of its bytes", async () => {
    const stored = await storedThread();

    assert.ok(stored.includes("mastra_workspace_read_file"), "the tool call is in the stored thread");
    assert.ok(!stored.includes(chartBase64.slice(0, 4096)), "no part of the picture is stored");
    // The whole thread is a few KB where it was 800 KB (the picture, twice).
    assert.ok(stored.length < 20_000, `stored thread is ${stored.length} characters`);

    const messages = JSON.parse(stored) as Array<{ content: { parts: Array<Record<string, unknown>> } }>;
    const call = messages
      .flatMap((message) => message.content.parts)
      .find((part) => part.type === "tool-invocation") as {
      toolInvocation: { result: { data: string; text: string } };
      providerMetadata: { mastra: Record<string, unknown> };
    };
    const info = await stat(chartPath);
    assert.deepEqual((call.providerMetadata.mastra[FILE_REFS_KEY] as unknown[]).length, 1);
    const ref = (call.providerMetadata.mastra[FILE_REFS_KEY] as Array<Record<string, unknown>>)[0]!;
    assert.equal(ref.path, `agents/${SLUG}/${CHART}`);
    assert.equal(ref.size, chart.length);
    assert.equal(ref.mtimeMs, info.mtimeMs);
    assert.equal(ref.mediaType, "image/png");
    assert.equal(ref.entry, 1);
    // What a person sees in the tool card, and what the model reads until the file is loaded back.
    assert.match(call.toolInvocation.result.data, /^\[file contents not shown: /);
    assert.ok(call.toolInvocation.result.text.startsWith(CHART));
    assert.ok(stored.includes(FILE_REF_NOTE));
  });

  it("gives the picture back to the model on the next turn, from the file", async () => {
    await ask("and the y-axis?");

    const sent = toolOutputs(script.prompts.at(-1)!);
    assert.ok(sent.some((entry) => entry.data === chartBase64), "the follow-up was sent the picture");
    assert.ok(!sent.some((entry) => entry.text === FILE_REF_NOTE));
  });

  it("control: saved through the plain store, the same turn keeps the picture twice", async () => {
    const plainRoot = await mkdtemp(join(tmpdir(), "mastra-runtime-file-ref-plain-"));
    try {
      const agentRoot = join(plainRoot, "agents", SLUG);
      await mkdir(join(agentRoot, CHART, ".."), { recursive: true });
      await mkdir(join(plainRoot, "data"), { recursive: true });
      await writeFile(join(agentRoot, CHART), chart);
      const plainStore = new LibSQLStore({ id: "file-ref-plain", url: `file:${plainRoot}/data/mastra.db` });
      await plainStore.init();
      const plainScript = scriptedModel(new Set([0]));
      const plain = new Agent({
        id: SLUG,
        name: SLUG,
        instructions: "Read the chart when asked.",
        model: plainScript.model as never,
        memory: new Memory({ storage: plainStore as unknown as MastraCompositeStore, options: { lastMessages: 30 } }),
        workspace: new Workspace({
          id: `workspace-${SLUG}-plain`,
          name: `${SLUG} workspace`,
          filesystem: new ScopedFilesystem(
            { id: `${SLUG}-plain-fs`, basePath: agentRoot, contained: true },
            { root: plainRoot, agentSlug: SLUG, record: async () => undefined },
            null,
          ),
        }),
      });
      const result = await plain.stream([{ role: "user", content: "what does the chart show?" }], {
        memory: { thread: THREAD, resource: USER },
      } as never);
      for await (const _chunk of result.fullStream as AsyncIterable<unknown>) {
        // Drained so the turn is saved.
      }

      const memoryStore = (await (plainStore as unknown as MastraCompositeStore).getStore("memory")) as unknown as {
        listMessages: (args: { threadId: string; perPage: false }) => Promise<{ messages: unknown[] }>;
      };
      const stored = JSON.stringify((await memoryStore.listMessages({ threadId: THREAD, perPage: false })).messages);
      assert.equal(stored.split(chartBase64).length - 1, 2, "the result and the model's copy");
      assert.ok(stored.length > 2 * chartBase64.length);
    } finally {
      await rm(plainRoot, { recursive: true, force: true });
    }
  });

  it("does not load a file that changed: the model reads the note instead", async () => {
    await writeFile(chartPath, pictureBytes(300 * 1024));

    await ask("what about the legend?");

    const prompt = script.prompts.at(-1)!;
    const sent = toolOutputs(prompt);
    assert.ok(!prompt.includes(chartBase64.slice(0, 4096)), "the old picture is nowhere in the request");
    assert.ok(!sent.some((entry) => entry.data !== undefined), "and no other bytes stand in for it");
    assert.ok(sent.some((entry) => entry.text === FILE_REF_NOTE), "the model is told to open the file again");
    assert.ok(sent.some((entry) => entry.text?.startsWith(CHART)), "and the tool's line still names it");
  });
});
