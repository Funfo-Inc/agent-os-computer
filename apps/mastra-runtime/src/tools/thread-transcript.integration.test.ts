/**
 * What `agent_thread_fetch` reads, against the real message store: a real
 * `Agent` with one tool that works and one that throws, a real `Memory` on a
 * LibSQL file, and the same `recall` the messages route calls.
 *
 * What this pins that the unit tests cannot:
 *
 * - how core STORES a tool that threw. The transcript reads the failure off
 *   the stored call; if an upgrade stores it another way, every failed call
 *   goes back to reading as `running` and a review of past chats finds no
 *   failures, with no type error anywhere;
 * - that the store still filters by date and still pages newest first, which
 *   is what `from` / `to` and `has_more` promise.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { Agent } from "@mastra/core/agent";
import { createTool } from "@mastra/core/tools";
import { LibSQLStore } from "@mastra/libsql";
import { Memory } from "@mastra/memory";
import { MockLanguageModelV3 } from "ai/test";
import { z } from "zod";

import { normalizeThreadMessages, parseThreadWindow, threadWindowFilter } from "./thread-transcript.js";

const SLUG = "poster";
const USER = "person@example.com";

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

/** Looks something up, tries to post it, then says the post failed. */
function scriptedModel() {
  let step = 0;
  return new MockLanguageModelV3({
    doStream: async () => {
      step += 1;
      const head = [
        { type: "stream-start", warnings: [] },
        { type: "response-metadata", id: `r${step}`, modelId: "mock", timestamp: new Date() },
      ];
      const call = (toolName: string, input: unknown) => [
        ...head,
        { type: "tool-call", toolCallId: `call-${step}`, toolName, input: JSON.stringify(input) },
        { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage },
      ];
      const parts =
        step === 1
          ? call("lookup", { query: "opening hours" })
          : step === 2
            ? call("post", { text: "We open at 10." })
            : [
                ...head,
                { type: "text-start", id: "t" },
                { type: "text-delta", id: "t", delta: "I could not post it." },
                { type: "text-end", id: "t" },
                { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
              ];
      return { stream: partsStream(parts) } as never;
    },
  } as never);
}

type Recall = (args: Record<string, unknown>) => Promise<Record<string, unknown>>;

describe("a stored chat, read back the way agent_thread_fetch reads it", () => {
  let root: string;
  let memory: Memory;
  let recall: Recall;

  /** The window as the messages route hands it to `recall`: its dates parsed. */
  const windowFilter = (from?: string, to?: string) => {
    const window = parseThreadWindow("agent_thread_fetch", from, to);
    assert.ok(window);
    const { dateRange } = JSON.parse(threadWindowFilter(window)) as {
      dateRange: { start?: string; end?: string; endExclusive?: boolean };
    };
    return {
      dateRange: {
        ...(dateRange.start ? { start: new Date(dateRange.start) } : {}),
        ...(dateRange.end ? { end: new Date(dateRange.end) } : {}),
        ...(dateRange.endExclusive ? { endExclusive: true } : {}),
      },
    };
  };

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "mastra-runtime-thread-transcript-"));
    await mkdir(join(root, "data"), { recursive: true });
    const store = new LibSQLStore({ id: "thread-transcript-test", url: `file:${root}/data/mastra.db` });
    await store.init();
    memory = new Memory({ storage: store as never, options: { lastMessages: 30 } });
    recall = ((args) => memory.recall(args as never)) as Recall;
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("reads a tool that threw as failed, with its reason, and the one that worked as ok", async () => {
    const thread = "thread-failure";
    const agent = new Agent({
      id: SLUG,
      name: SLUG,
      instructions: "Look it up, then post it.",
      model: scriptedModel() as never,
      memory,
      tools: {
        lookup: createTool({
          id: "lookup",
          description: "Look something up.",
          inputSchema: z.object({ query: z.string() }),
          execute: async () => ({ answer: "10:00" }),
        }),
        post: createTool({
          id: "post",
          description: "Post a message.",
          inputSchema: z.object({ text: z.string() }),
          execute: async () => {
            throw new Error("post failed (HTTP 403): duplicate content");
          },
        }),
      },
    });
    const result = await agent.stream([{ role: "user", content: "Post our opening hours." }], {
      memory: { thread, resource: USER },
    } as never);
    for await (const _chunk of result.fullStream as AsyncIterable<unknown>) {
      // Drained so the turn runs to its end and is saved.
    }

    const body = await recall({ threadId: thread, resourceId: USER, perPage: 50, page: 0 });
    const full = normalizeThreadMessages({ ...body, uiMessages: null });
    const calls = full.flatMap((message) => message.tool_calls ?? []);
    assert.deepEqual(calls.map((call) => [call.name, call.status]), [
      ["lookup", "ok"],
      ["post", "err"],
    ]);
    assert.deepEqual(calls[0]!.result, { answer: "10:00" });
    assert.match(calls[1]!.error ?? "", /post failed \(HTTP 403\): duplicate content/);
    assert.deepEqual(calls[1]!.args, { text: "We open at 10." });

    // The review's view: what was said, which tools ran, which failed and why.
    const summary = normalizeThreadMessages({ ...body, uiMessages: null }, "summary");
    assert.deepEqual(
      summary.map((message) => [message.role, message.text]),
      full.map((message) => [message.role, message.text]),
    );
    assert.ok(summary.some((message) => message.role === "assistant" && message.text === "I could not post it."));
    const brief = summary.flatMap((message) => message.tool_calls ?? []);
    assert.deepEqual(brief.map((call) => Object.keys(call).sort()), [
      ["name", "status", "tool_call_id"],
      ["error", "name", "status", "tool_call_id"],
    ]);
    assert.match(brief[1]!.error ?? "", /duplicate content/);
  });

  it("returns only a window's messages, newest page first, and says when more remain", async () => {
    const thread = "thread-window";
    await memory.saveThread({
      thread: { id: thread, resourceId: USER, title: "A long chat", createdAt: new Date(), updatedAt: new Date() },
    } as never);
    // One message an hour through 27 November, Tokyo time: 00:00, 01:00, … 23:00,
    // with one the evening before and one the morning after.
    const at = (iso: string, text: string, n: number) => ({
      id: `msg-${String(n).padStart(2, "0")}`,
      threadId: thread,
      resourceId: USER,
      role: n % 2 === 0 ? "user" : "assistant",
      createdAt: new Date(iso),
      content: { format: 2, parts: [{ type: "text", text }] },
    });
    const messages = [
      at("2026-11-26T23:00:00+09:00", "the evening before", 0),
      ...Array.from({ length: 24 }, (_, hour) =>
        at(`2026-11-27T${String(hour).padStart(2, "0")}:00:00+09:00`, `hour ${hour}`, hour + 1),
      ),
      at("2026-11-28T00:00:00+09:00", "the next midnight", 25),
    ];
    await memory.saveMessages({ messages } as never);

    const texts = (body: Record<string, unknown>) =>
      normalizeThreadMessages({ ...body, uiMessages: null }).map((message) => message.text);

    // No window: page 0 is the NEWEST messages, in time order.
    const newest = await recall({ threadId: thread, resourceId: USER, perPage: 3, page: 0 });
    assert.deepEqual(texts(newest), ["hour 22", "hour 23", "the next midnight"]);
    assert.equal(newest.hasMore, true);
    assert.equal(newest.total, 26);

    // One day, 00:00 to the next 00:00: the evening before and the next midnight stay out.
    const day = windowFilter("2026-11-27T00:00:00+09:00", "2026-11-28T00:00:00+09:00");
    const all = await recall({ threadId: thread, resourceId: USER, perPage: 50, page: 0, filter: day });
    assert.equal(texts(all).length, 24);
    assert.equal(texts(all)[0], "hour 0");
    assert.equal(texts(all)[23], "hour 23");
    assert.equal(all.hasMore, false);
    assert.equal(all.total, 24);

    // The same day in pages of ten: newest first, then further back, nothing twice.
    const pages = [];
    for (let page = 0; page < 3; page += 1) {
      pages.push(await recall({ threadId: thread, resourceId: USER, perPage: 10, page, filter: day }));
    }
    assert.deepEqual(texts(pages[0]!), Array.from({ length: 10 }, (_, i) => `hour ${14 + i}`));
    assert.deepEqual(texts(pages[1]!), Array.from({ length: 10 }, (_, i) => `hour ${4 + i}`));
    assert.deepEqual(texts(pages[2]!), ["hour 0", "hour 1", "hour 2", "hour 3"]);
    assert.deepEqual(pages.map((page) => page.hasMore), [true, true, false]);

    // "The past hour" has a start and no end.
    const lastHour = await recall({
      threadId: thread,
      resourceId: USER,
      perPage: 50,
      page: 0,
      filter: windowFilter("2026-11-27T23:00:00+09:00"),
    });
    assert.deepEqual(texts(lastHour), ["hour 23", "the next midnight"]);

    // A window with nothing in it is an empty list, not an error.
    const quiet = await recall({
      threadId: thread,
      resourceId: USER,
      perPage: 50,
      page: 0,
      filter: windowFilter("2026-12-01T00:00:00+09:00", "2026-12-02T00:00:00+09:00"),
    });
    assert.deepEqual(texts(quiet), []);
    assert.equal(quiet.hasMore, false);
  });
});
