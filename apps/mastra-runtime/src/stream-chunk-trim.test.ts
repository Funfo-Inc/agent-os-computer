import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { trimRunStreamChunk } from "./stream-chunk-trim.js";

/**
 * Fixture shaped like the 11.8 MB step-finish measured on one agent computer
 * (2026-08-31), miniaturized: cumulative `output.steps`, the raw provider
 * request under `metadata.request`, provider HTTP headers (set-cookie!), and
 * the full conversation under `messages`.
 */
function stepFinishChunk() {
  return {
    type: "step-finish",
    runId: "run-1",
    from: "AGENT",
    payload: {
      messageId: "msg-1",
      stepResult: { reason: "tool-calls", isContinued: true },
      metadata: {
        providerMetadata: { openai: { responseId: "resp_1", serviceTier: "default" } },
        id: "resp_1",
        timestamp: "2026-08-31T15:41:21.000Z",
        modelId: "gpt-5.6-sol",
        headers: { "set-cookie": "__cf_bm=secret", server: "cloudflare" },
        request: { body: JSON.stringify({ messages: ["giant tool reference".repeat(50)] }) },
      },
      output: {
        usage: { inputTokens: 90000, outputTokens: 400 },
        steps: [{ big: "x".repeat(500) }, { big: "y".repeat(500) }],
      },
      messages: { all: [{ role: "user", content: "long history" }], nonUser: [] },
      response: {
        id: "resp_1",
        modelId: "gpt-5.6-sol",
        messages: [{ role: "assistant", content: "step text" }],
        uiMessages: [{ parts: [] }],
      },
    },
  };
}

describe("trimRunStreamChunk", () => {
  it("strips the four bulk carriers from a step-finish and records what went", () => {
    const chunk = stepFinishChunk();
    const out = trimRunStreamChunk(chunk) as typeof chunk & {
      payload: { funfoTrimmed: Record<string, number> };
    };

    assert.notEqual(out, chunk, "a trimmed chunk is a new object");
    const payload = out.payload as Record<string, unknown>;
    const metadata = payload.metadata as Record<string, unknown>;
    assert.equal(metadata.request, undefined);
    assert.equal(metadata.headers, undefined);
    const output = payload.output as Record<string, unknown>;
    assert.deepEqual(output.steps, []);
    assert.equal(payload.messages, undefined);
    const response = payload.response as Record<string, unknown>;
    assert.equal(response.messages, undefined);
    assert.equal(response.uiMessages, undefined);

    // What step frames uniquely carry survives.
    assert.deepEqual(payload.stepResult, { reason: "tool-calls", isContinued: true });
    assert.equal(metadata.modelId, "gpt-5.6-sol");
    assert.deepEqual(metadata.providerMetadata, {
      openai: { responseId: "resp_1", serviceTier: "default" },
    });
    assert.deepEqual(output.usage, { inputTokens: 90000, outputTokens: 400 });
    assert.equal(response.modelId, "gpt-5.6-sol");

    // The marker says what was removed and how big it was.
    const notes = out.payload.funfoTrimmed;
    assert.equal(notes.steps, 2);
    assert.ok((notes.stepsChars ?? 0) > 1000);
    assert.ok((notes["metadata.requestChars"] ?? 0) > 100);
    assert.ok((notes["metadata.headersChars"] ?? 0) > 10);
    assert.ok((notes.messagesChars ?? 0) > 10);
    assert.ok((notes["response.messagesChars"] ?? 0) > 10);

    // The serialized frame no longer carries the dropped fields at all.
    const serialized = JSON.stringify(out);
    assert.ok(!serialized.includes("set-cookie"));
    assert.ok(!serialized.includes("giant tool reference"));
    assert.ok(!serialized.includes("long history"));
  });

  it("never mutates the original chunk — Mastra may share its sub-objects", () => {
    const chunk = stepFinishChunk();
    const before = JSON.stringify(chunk);
    trimRunStreamChunk(chunk);
    assert.equal(JSON.stringify(chunk), before);
  });

  it("passes consumed frame types through by reference", () => {
    for (const chunk of [
      { type: "text-delta", payload: { text: "hi" } },
      { type: "tool-result", payload: { result: { rows: ["big but legitimate"] } } },
      { type: "tool-call-approval", payload: { toolName: "x", args: {} } },
      { type: "status", status: "running" },
    ]) {
      assert.equal(trimRunStreamChunk(chunk), chunk, `${chunk.type} must not be touched`);
    }
  });

  it("trims a step-start's request body too", () => {
    const chunk = {
      type: "step-start",
      payload: {
        messageId: "msg-1",
        metadata: { request: { body: "a".repeat(1000) }, modelId: "gpt-5.6-sol" },
      },
    };
    const out = trimRunStreamChunk(chunk) as { payload: Record<string, unknown> };
    const metadata = out.payload.metadata as Record<string, unknown>;
    assert.equal(metadata.request, undefined);
    assert.equal(metadata.modelId, "gpt-5.6-sol");
  });

  it("empties the request a step-start carries at the top of its payload", () => {
    // The shape core 1.75 emits: `{ request, warnings, messageId, startedAt }`.
    const picture = "A".repeat(4000);
    const chunk = {
      type: "step-start",
      runId: "run-1",
      from: "AGENT",
      payload: {
        request: {
          body: {
            model: "gpt-6.1-sol",
            input: [{ type: "function_call_output", output: [{ type: "input_image", image_url: picture }] }],
          },
        },
        warnings: [],
        messageId: "msg-1",
        startedAt: 1794469491908,
      },
    };
    const out = trimRunStreamChunk(chunk) as {
      payload: Record<string, unknown> & { funfoTrimmed: Record<string, number> };
    };

    assert.deepEqual(out.payload.request, {});
    assert.equal(out.payload.messageId, "msg-1");
    assert.equal(out.payload.startedAt, 1794469491908);
    assert.deepEqual(out.payload.warnings, []);
    assert.ok((out.payload.funfoTrimmed.requestChars ?? 0) >= 4000);
    assert.ok(!JSON.stringify(out).includes(picture));
    // The request core is about to send is not touched.
    assert.equal(chunk.payload.request.body.input[0]?.output[0]?.image_url, picture);
  });

  it("leaves a step-start with no request by reference", () => {
    const empty = { type: "step-start", payload: { request: {}, warnings: [], messageId: "m" } };
    assert.equal(trimRunStreamChunk(empty), empty);
  });

  it("sizes what it removed without serializing it", () => {
    // A value JSON.stringify refuses still gets a size, because nothing is serialized.
    const loop: Record<string, unknown> = { body: "x".repeat(500) };
    loop.self = loop;
    const out = trimRunStreamChunk({ type: "step-start", payload: { request: loop } }) as {
      payload: { funfoTrimmed: Record<string, number> };
    };
    assert.ok((out.payload.funfoTrimmed.requestChars ?? 0) >= 500);
  });

  it("empties the cumulative steps replay on the terminal finish frame", () => {
    const chunk = {
      type: "finish",
      payload: {
        output: { usage: { totalTokens: 12345 }, steps: [{ a: 1 }, { b: 2 }, { c: 3 }] },
      },
    };
    const out = trimRunStreamChunk(chunk) as { payload: { output: Record<string, unknown> } };
    assert.deepEqual(out.payload.output.steps, []);
    assert.deepEqual(out.payload.output.usage, { totalTokens: 12345 });
  });

  it("returns step frames with nothing to trim by reference", () => {
    for (const chunk of [
      { type: "step-finish", payload: { stepResult: { reason: "stop" }, output: { steps: [] } } },
      { type: "step-start", payload: { messageId: "m" } },
      { type: "finish" }, // no payload at all
      "not an object",
      null,
      { type: 42 },
    ]) {
      assert.equal(trimRunStreamChunk(chunk), chunk);
    }
  });
});

/** `bytes` of file content as base64, not all one character. */
function base64Of(bytes: number): string {
  const buffer = Buffer.alloc(bytes);
  for (let index = 0; index < bytes; index += 1) buffer[index] = (index * 31 + 7) % 251;
  return buffer.toString("base64");
}

/**
 * A `tool-result` for a picture `mastra_workspace_read_file` read, as measured
 * on the incident's log: the bytes in the result, and again in the copy core
 * keeps for the model.
 */
function readPictureResult(bytes: number) {
  const data = base64Of(bytes);
  const header = `pages/page-01.png (${bytes} bytes, image/png)`;
  return {
    type: "tool-result",
    runId: "run-1",
    from: "AGENT",
    payload: {
      args: { path: "pages/page-01.png" },
      toolCallId: "call_1",
      toolName: "mastra_workspace_read_file",
      result: { __workspaceMedia: true, text: header, mediaType: "image/png", data },
      providerMetadata: {
        openai: { itemId: "fc_1" },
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
    traceId: "t1",
  };
}

describe("trimRunStreamChunk and the files tools return", () => {
  it("takes a picture's bytes out of a tool result, both copies, and keeps everything else", () => {
    const chunk = readPictureResult(2_000_000);
    const written = JSON.stringify(chunk).length;

    const trimmed = trimRunStreamChunk(chunk) as ReturnType<typeof readPictureResult> & {
      payload: { funfoTrimmed: Record<string, number> };
    };

    assert.ok(written > 5_000_000);
    assert.ok(JSON.stringify(trimmed).length < 1500, `still ${JSON.stringify(trimmed).length} characters`);
    assert.equal(trimmed.payload.toolCallId, "call_1");
    assert.equal(trimmed.payload.toolName, "mastra_workspace_read_file");
    assert.deepEqual(trimmed.payload.args, { path: "pages/page-01.png" });
    // The line that names the file stays, in the result and in the model's copy.
    assert.equal(trimmed.payload.result.text, "pages/page-01.png (2000000 bytes, image/png)");
    assert.equal(trimmed.payload.result.mediaType, "image/png");
    assert.equal(trimmed.payload.result.data, "[file contents not shown: 1.9 MB]");
    assert.equal(trimmed.payload.providerMetadata.openai.itemId, "fc_1");
    assert.equal(trimmed.payload.providerMetadata.mastra.modelOutput.value[1]!.data, "[file contents not shown: 1.9 MB]");
    assert.equal(trimmed.payload.funfoTrimmed.inlineBinaryCount, 2);
    assert.equal(trimmed.payload.funfoTrimmed.inlineBinaryChars, chunk.payload.result.data.length * 2);
  });

  it("does not change the chunk it was given", () => {
    const chunk = readPictureResult(200_000);
    const before = JSON.stringify(chunk);
    trimRunStreamChunk(chunk);
    assert.equal(JSON.stringify(chunk), before);
  });

  it("keeps a screenshot that fell back to inline, minus the copy for the model", () => {
    // `browser_screenshot` when the upload to storage failed: the chat draws it from `base64`.
    const base64 = base64Of(300_000);
    const chunk = {
      type: "tool-result",
      payload: {
        toolCallId: "call_2",
        toolName: "browser_screenshot",
        result: { base64, url: "https://example.com", title: "Example" },
        providerMetadata: { mastra: { modelOutput: { type: "content", value: [{ type: "media", data: base64 }] } } },
      },
    };

    const trimmed = trimRunStreamChunk(chunk) as typeof chunk;

    assert.equal(trimmed.payload.result.base64, base64);
    assert.ok(trimmed.payload.providerMetadata.mastra.modelOutput.value[0]!.data.startsWith("[file contents not shown"));
  });

  it("leaves a long text result as it was written", () => {
    const rows = Array.from({ length: 20_000 }, (_, id) => `row ${id}: 請求書 no. ${id * 7}`).join("\n");
    const chunk = { type: "tool-result", payload: { toolCallId: "c", toolName: "exec", result: { stdout: rows } } };
    assert.ok(rows.length > 300_000);
    assert.equal(trimRunStreamChunk(chunk), chunk);
  });

  it("takes file bytes out of a tool call's arguments and an approval's too", () => {
    const content = base64Of(500_000);
    for (const type of ["tool-call", "tool-call-approval"]) {
      const chunk = { type, payload: { toolCallId: "c", toolName: "file_write", args: { path: "a.bin", content } } };
      const trimmed = trimRunStreamChunk(chunk) as typeof chunk;
      assert.equal(trimmed.payload.toolName, "file_write");
      assert.equal(trimmed.payload.args.path, "a.bin");
      assert.ok(trimmed.payload.args.content.startsWith("[file contents not shown"), type);
    }
  });
});
