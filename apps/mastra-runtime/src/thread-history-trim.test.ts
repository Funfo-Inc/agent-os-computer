import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Mastra } from "@mastra/core";
import { Agent } from "@mastra/core/agent";
import type { MastraDBMessage } from "@mastra/core/memory";
import { MastraServer, type HonoApp } from "@mastra/hono";
import { LibSQLStore } from "@mastra/libsql";
import { Memory } from "@mastra/memory";
import { MockLanguageModelV3 } from "ai/test";
import { Hono } from "hono";

import {
  HISTORY_DRAWN_PICTURES,
  historyWithoutToolFileBytes,
  threadHistoryWithoutToolFileBytes,
} from "./thread-history-trim.js";

/** `bytes` of file content as base64, not all one character. */
function base64Of(bytes: number, seed = 7): string {
  const buffer = Buffer.alloc(bytes);
  for (let index = 0; index < bytes; index += 1) buffer[index] = (index * 31 + seed) % 251;
  return buffer.toString("base64");
}

const NOT_SHOWN = "[file contents not shown";

/**
 * A finished `mastra_workspace_read_file` call on a picture, as core stores it:
 * the bytes in the result, and again in the copy kept for the model.
 */
function readPicturePart(id: string, bytes: number) {
  const data = base64Of(bytes);
  const header = `pages/${id}.png (${bytes} bytes, image/png)`;
  return {
    type: "tool-invocation" as const,
    toolInvocation: {
      state: "result" as const,
      toolCallId: `call_${id}`,
      toolName: "mastra_workspace_read_file",
      args: { path: `pages/${id}.png` },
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
  };
}

/** A screenshot whose upload failed: the chat draws it from `base64`. */
function screenshotPart(id: string, bytes: number) {
  return {
    type: "tool-invocation" as const,
    toolInvocation: {
      state: "result" as const,
      toolCallId: `shot_${id}`,
      toolName: "browser_screenshot",
      args: {},
      result: { base64: base64Of(bytes, id.length), url: "https://example.com", title: id },
    },
  };
}

function stored(id: string, role: "user" | "assistant", parts: unknown[]) {
  return {
    id,
    role,
    threadId: "t1",
    resourceId: "r1",
    createdAt: new Date("2026-11-12T08:53:00Z"),
    content: { format: 2, parts },
  };
}

describe("historyWithoutToolFileBytes", () => {
  it("takes the pictures tools read out of a page of history, and keeps what names them", () => {
    // The incident, in miniature: one message, sixteen pages, each stored twice.
    const pages = Array.from({ length: 16 }, (_, index) => readPicturePart(`p${index + 1}`, 300_000));
    const body = {
      messages: [
        stored("m1", "user", [{ type: "text", text: "read the receipt pages" }]),
        stored("m2", "assistant", [...pages, { type: "text", text: "I have read all sixteen." }]),
      ],
      total: 2,
      page: 0,
      perPage: 200,
      hasMore: false,
    };
    const before = JSON.stringify(body);

    const trimmed = historyWithoutToolFileBytes(body) as typeof body;
    const after = JSON.stringify(trimmed);

    assert.ok(before.length > 12_000_000, `the page was ${before.length} characters`);
    assert.ok(after.length < 12_000, `the answer is ${after.length} characters`);
    assert.equal(JSON.stringify(body), before, "the stored messages are not changed");
    assert.equal(trimmed.total, 2);
    assert.equal(trimmed.messages[0], body.messages[0], "a message with no tool call is passed as it is");
    const parts = trimmed.messages[1]!.content.parts as ReturnType<typeof readPicturePart>[];
    assert.equal(parts.length, 17);
    for (const [index, part] of parts.slice(0, 16).entries()) {
      const call = part.toolInvocation;
      assert.equal(call.toolCallId, `call_p${index + 1}`);
      assert.deepEqual(call.args, { path: `pages/p${index + 1}.png` });
      assert.equal(call.result.text, `pages/p${index + 1}.png (300000 bytes, image/png)`);
      assert.ok(call.result.data.startsWith(NOT_SHOWN));
      assert.ok(String(part.providerMetadata.mastra.modelOutput.value[1]!.data).startsWith(NOT_SHOWN));
    }
    assert.deepEqual(parts[16], { type: "text", text: "I have read all sixteen." });
  });

  it("leaves a picture a person attached exactly as it is", () => {
    const attached = `data:image/jpeg;base64,${base64Of(2_000_000)}`;
    const body = {
      messages: [
        stored("m1", "user", [
          { type: "file", mimeType: "image/jpeg", data: attached },
          { type: "text", text: "what is this?" },
        ]),
        stored("m2", "assistant", [readPicturePart("p1", 300_000)]),
      ],
    };

    const trimmed = historyWithoutToolFileBytes(body) as typeof body;

    assert.equal(trimmed.messages[0], body.messages[0]);
    assert.equal((trimmed.messages[0]!.content.parts[0] as { data: string }).data, attached);
  });

  it("returns the same response when no tool call holds a file", () => {
    const body = {
      messages: [
        stored("m1", "user", [{ type: "text", text: "hello" }]),
        stored("m2", "assistant", [
          {
            type: "tool-invocation",
            toolInvocation: { state: "result", toolCallId: "c1", toolName: "exec", args: {}, result: { stdout: "ok" } },
          },
          { type: "text", text: "done" },
        ]),
      ],
      uiMessages: null,
    };
    assert.equal(historyWithoutToolFileBytes(body), body);
    assert.equal(historyWithoutToolFileBytes(null), null);
    assert.equal(historyWithoutToolFileBytes("not a response"), "not a response");
  });

  it("keeps a screenshot that fell back to inline, up to a few per answer", () => {
    const shots = Array.from({ length: HISTORY_DRAWN_PICTURES + 2 }, (_, index) => screenshotPart(`s${index}`, 700_000));
    const body = { messages: [stored("m1", "assistant", shots)] };

    const trimmed = historyWithoutToolFileBytes(body) as typeof body;

    const kept = (trimmed.messages[0]!.content.parts as ReturnType<typeof screenshotPart>[]).map(
      (part) => !part.toolInvocation.result.base64.startsWith(NOT_SHOWN),
    );
    assert.equal(kept.filter(Boolean).length, HISTORY_DRAWN_PICTURES);
    assert.deepEqual(kept.slice(0, HISTORY_DRAWN_PICTURES), Array(HISTORY_DRAWN_PICTURES).fill(true));
  });

  it("does not keep a screenshot too large to be one, or any other tool's small picture", () => {
    const body = {
      messages: [stored("m1", "assistant", [screenshotPart("huge", 3_000_000), readPicturePart("small", 80_000)])],
    };

    const trimmed = historyWithoutToolFileBytes(body) as typeof body;

    const [shot, read] = trimmed.messages[0]!.content.parts as [
      ReturnType<typeof screenshotPart>,
      ReturnType<typeof readPicturePart>,
    ];
    assert.ok(shot.toolInvocation.result.base64.startsWith(NOT_SHOWN));
    assert.ok(read.toolInvocation.result.data.startsWith(NOT_SHOWN));
  });

  it("trims every shape a message comes in", () => {
    const data = base64Of(200_000);
    const body = {
      messages: [
        // A stored message that also keeps its calls in a list of their own.
        {
          id: "m1",
          role: "assistant",
          content: {
            format: 2,
            parts: [readPicturePart("p1", 200_000)],
            toolInvocations: [readPicturePart("p1", 200_000).toolInvocation],
          },
        },
        // A model message: content is the list of parts.
        {
          id: "m2",
          role: "tool",
          content: [{ type: "tool-result", toolCallId: "c2", toolName: "mastra_workspace_read_file", result: { data } }],
        },
      ],
      uiMessages: [
        {
          id: "m1",
          role: "assistant",
          parts: [
            {
              type: "tool-mastra_workspace_read_file",
              toolCallId: "call_p1",
              state: "output-available",
              input: { path: "pages/p1.png" },
              output: { __workspaceMedia: true, text: "pages/p1.png", mediaType: "image/png", data },
              callProviderMetadata: { mastra: { modelOutput: { value: [{ type: "media", data }] } } },
            },
            { type: "text", text: "read" },
          ],
        },
        // An older UI message.
        { id: "m3", role: "assistant", content: "", toolInvocations: [{ toolName: "x", state: "result", result: { data } }] },
      ],
    };

    const after = JSON.stringify(historyWithoutToolFileBytes(body));

    assert.ok(JSON.stringify(body).length > 1_800_000);
    assert.ok(after.length < 3000, `the answer is ${after.length} characters`);
    assert.ok(!after.includes(data.slice(0, 200)));
    assert.equal(after.split(NOT_SHOWN).length - 1, 7, "all seven copies were replaced");
  });
});

describe("the thread-messages route", () => {
  it("trims what a handler answers with, before it is serialized", async () => {
    const body = { messages: [stored("m1", "assistant", [readPicturePart("p1", 400_000)])] };
    const app = new Hono();
    app.use("/api/memory/threads/:threadId/messages", threadHistoryWithoutToolFileBytes);
    app.get("/api/memory/threads/:threadId/messages", (c) => c.json(body));
    app.post("/api/memory/threads/:threadId/messages", (c) => c.json(body));

    const read = await app.request("/api/memory/threads/t1/messages");
    const text = await read.text();
    assert.equal(read.status, 200);
    assert.equal(read.headers.get("content-type"), "application/json");
    assert.ok(text.length < 2000, `the answer is ${text.length} characters`);
    assert.ok(text.includes("pages/p1.png (400000 bytes, image/png)"));

    // Only reads are trimmed.
    const write = await app.request("/api/memory/threads/t1/messages", { method: "POST" });
    assert.ok((await write.text()).length > 1_000_000);
  });

  it("trims Mastra's own answer for a thread that holds pictures a tool read", async () => {
    // The real route, through the real adapter: if a later version stops
    // answering through `c.json`, the bytes come back and this fails.
    const storage = new LibSQLStore({ id: "thread-history-trim-test", url: ":memory:" });
    const memory = new Memory({ storage });
    const agent = new Agent({
      id: "momo",
      name: "momo",
      instructions: "test",
      model: new MockLanguageModelV3({}) as never,
      memory,
    });
    const mastra = new Mastra({ agents: { momo: agent }, storage, logger: false });
    const now = new Date();
    await memory.saveThread({
      thread: { id: "t1", resourceId: "r1", title: "pages", createdAt: now, updatedAt: now },
    });
    const pages = Array.from({ length: 4 }, (_, index) => readPicturePart(`p${index + 1}`, 500_000));
    await memory.saveMessages({
      messages: [
        { ...stored("m1", "user", [{ type: "text", text: "read the pages" }]), createdAt: new Date(now.getTime() + 1) },
        { ...stored("m2", "assistant", [...pages, { type: "text", text: "read all four" }]), createdAt: new Date(now.getTime() + 2) },
      ] as unknown as MastraDBMessage[],
    });

    const app = new Hono();
    app.use("/api/memory/threads/:threadId/messages", threadHistoryWithoutToolFileBytes);
    await new MastraServer({
      app: app as unknown as HonoApp,
      mastra,
      customRouteAuthConfig: new Map(),
    }).init();

    const response = await app.request("/api/memory/threads/t1/messages?agentId=momo&resourceId=r1&perPage=200&page=0");
    const text = await response.text();

    assert.equal(response.status, 200, text.slice(0, 300));
    const answer = JSON.parse(text) as { messages: Array<{ id: string }> };
    assert.deepEqual(answer.messages.map((message) => message.id).sort(), ["m1", "m2"]);
    // Four pages of 500,000 bytes are 667,000 characters each, stored twice, and listed again as UI messages.
    assert.ok(text.length < 20_000, `the answer is ${text.length} characters`);
    for (const id of ["p1", "p2", "p3", "p4"]) assert.ok(text.includes(`pages/${id}.png (500000 bytes, image/png)`));
    assert.ok(text.includes(NOT_SHOWN));
    assert.ok(text.includes("read all four"));

    // What memory holds is untouched: the model still gets the pictures from it.
    const kept = await memory.recall({ threadId: "t1", resourceId: "r1" });
    assert.ok(JSON.stringify(kept.messages).length > 5_000_000);
  });
});
