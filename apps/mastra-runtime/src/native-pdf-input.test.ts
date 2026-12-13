import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { Agent } from "@mastra/core/agent";
import type { ProcessAPIErrorArgs, ProcessLLMRequestArgs } from "@mastra/core/processors";
import { RequestContext } from "@mastra/core/request-context";
import { createTool } from "@mastra/core/tools";
import { LibSQLStore } from "@mastra/libsql";
import { Memory } from "@mastra/memory";
import { APICallError } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { z } from "zod";

import type { RawAttachmentRecord } from "./attachment-staging.js";
import { NativePdfInput, NATIVE_PDF_MAX_BYTES, NATIVE_PDF_MAX_TEXT_BYTES, inspectNativePdf } from "./native-pdf-input.js";
import { buildVisionPdf } from "./test-fixtures/vision.js";
import { resolveWorkspaceIdentity } from "./workspace-scope.js";

const roots: string[] = [];
after(async () => { await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))); });

async function setup(inspect?: (bytes: Buffer) => Promise<{ pages: number; textBytes: number }>, model = "codex/gpt-6.1-terra") {
  const root = await mkdtemp(join(tmpdir(), "native-pdf-"));
  roots.push(root);
  const context = new RequestContext();
  context.set("user_email", "alice@example.com");
  context.set("session_id", "thread-1");
  const identity = resolveWorkspaceIdentity(context)!;
  const agentRoot = join(root, "agents", "reader");
  const attachments: RawAttachmentRecord[] = [];
  context.set("attachments", attachments);
  const processor = new NativePdfInput({ root, slug: "reader", model, inspect });
  const add = async (id: string, bytes = buildVisionPdf(), current = true) => {
    const path = join("users", identity.workspaceUser, "workspace", identity.threadId, "attachments", id, "invoice.pdf");
    await mkdir(dirname(join(agentRoot, path)), { recursive: true });
    await writeFile(join(agentRoot, path), bytes);
    const attachment = { drive_object_id: id, filename: "invoice.pdf", mime_type: "application/pdf", current_turn: current,
      staged_path: path, download_url: "https://expired.invalid/private.pdf", size_bytes: bytes.length };
    attachments.push(attachment);
    return attachment;
  };
  return { root, agentRoot, context, processor, attachments, add };
}

function args(context: RequestContext, state: Record<string, unknown> = {}, stepNumber = 0): ProcessLLMRequestArgs {
  return {
    prompt: [{ role: "user", content: [{ type: "text", text: "Read the invoice. drive_object_id: one" }] }],
    requestContext: context, state, stepNumber, steps: [], retryCount: 0,
    model: { provider: "openai.responses", modelId: "gpt-6.1-terra" } as ProcessLLMRequestArgs["model"],
    abort: () => { throw new Error("unexpected abort"); },
  } as ProcessLLMRequestArgs;
}
function fileCount(prompt: ProcessLLMRequestArgs["prompt"] | undefined): number {
  return (prompt ?? []).reduce((count, message) => count + (Array.isArray(message.content)
    ? message.content.filter((part) => part.type === "file").length : 0), 0);
}
const small = async () => ({ pages: 1, textBytes: 20 });

test("current PDF bytes are request-only, reused across steps, and never fetched by URL", async () => {
  let inspections = 0;
  const t = await setup(async () => { inspections++; return small(); });
  await t.add("one");
  await t.add("old", buildVisionPdf(), false);
  const state = {};
  const first = args(t.context, state);
  const before = structuredClone(first.prompt);
  const result = await t.processor.processLLMRequest(first);
  assert.equal(fileCount(result?.prompt), 1);
  assert.deepEqual(first.prompt, before, "source messages must not be mutated");
  assert.doesNotMatch(JSON.stringify(result), /expired\.invalid/);
  const second = await t.processor.processLLMRequest(args(t.context, state, 1));
  assert.equal(fileCount(second?.prompt), 1);
  assert.equal(inspections, 1, "reuse only within this request");
  t.attachments[0]!.current_turn = false;
  assert.equal(await t.processor.processLLMRequest(args(t.context)), undefined, "next turn does not resend PDFs");
});

test("other providers, custom GPT ids, channel turns, and unmarked old files stay on tools", async () => {
  for (const model of ["anthropic/claude-opus-5-5", "openai/custom-model"]) {
    const t = await setup(small, model);
    await t.add("one");
    assert.equal(await t.processor.processLLMRequest(args(t.context)), undefined);
  }
  const t = await setup(small);
  await t.add("one");
  t.context.set("channel", { platform: "lark" });
  assert.equal(await t.processor.processLLMRequest(args(t.context)), undefined);
  t.context.delete("channel");
  const switched = args(t.context);
  switched.model = { provider: "anthropic.messages", modelId: "claude-opus-5-5" } as ProcessLLMRequestArgs["model"];
  assert.equal(await t.processor.processLLMRequest(switched), undefined, "quota fallback rechecks the serving model");
  delete t.attachments[0]!.current_turn;
  assert.equal(await t.processor.processLLMRequest(args(t.context)), undefined);
});

test("byte, page and extracted-text budgets are aggregate across files", async () => {
  const t = await setup(async () => ({ pages: 6, textBytes: 20 }));
  await t.add("one"); await t.add("two");
  assert.equal(fileCount((await t.processor.processLLMRequest(args(t.context)))?.prompt), 1);
  const text = await setup(async () => ({ pages: 1, textBytes: NATIVE_PDF_MAX_TEXT_BYTES / 2 + 1 }));
  await text.add("one"); await text.add("two");
  assert.equal(fileCount((await text.processor.processLLMRequest(args(text.context)))?.prompt), 1);
  const bytes = await setup(small);
  const large = Buffer.alloc(NATIVE_PDF_MAX_BYTES / 2 + 1, 32);
  large.write("%PDF-1.4");
  await bytes.add("one", large); await bytes.add("two", large);
  assert.equal(fileCount((await bytes.processor.processLLMRequest(args(bytes.context)))?.prompt), 1);
  const over = await setup(() => { throw new Error("must not inspect oversized file"); });
  await over.add("large", Buffer.alloc(NATIVE_PDF_MAX_BYTES + 1));
  assert.equal(await over.processor.processLLMRequest(args(over.context)), undefined);
});

test("missing, malformed, and uninspectable files preserve the file-tool path", async () => {
  const t = await setup(small);
  const att = await t.add("one", Buffer.from("not a PDF"));
  assert.equal(await t.processor.processLLMRequest(args(t.context)), undefined);
  await rm(join(t.agentRoot, att.staged_path));
  assert.equal(await t.processor.processLLMRequest(args(t.context)), undefined);
  const unavailable = await setup(async () => { throw new Error("pdfinfo ENOENT"); });
  await unavailable.add("one");
  assert.equal(await unavailable.processor.processLLMRequest(args(unavailable.context)), undefined);
});

test("a current manifest cannot point outside its own attachment bucket, including symlinks", async () => {
  const t = await setup(small);
  const own = await t.add("one");
  const other = await t.add("other", buildVisionPdf("PRIVATE"), false);
  const original = own.staged_path;
  own.staged_path = other.staged_path;
  assert.equal(await t.processor.processLLMRequest(args(t.context)), undefined);
  own.staged_path = original;
  await rm(join(t.agentRoot, original));
  await symlink(join(t.agentRoot, other.staged_path), join(t.agentRoot, original));
  assert.equal(await t.processor.processLLMRequest(args(t.context)), undefined);
  own.staged_path = "../../outside.pdf";
  assert.equal(await t.processor.processLLMRequest(args(t.context)), undefined);
});

test("PDF-specific API rejection retries once without PDF bytes; unrelated errors do not", async () => {
  const t = await setup(small);
  await t.add("one");
  const state = {};
  await t.processor.processLLMRequest(args(t.context, state));
  const errorArgs = (message: string) => ({ state, error: { statusCode: 400, message } }) as ProcessAPIErrorArgs;
  assert.equal(t.processor.processAPIError(errorArgs("Invalid tool-call ID")), undefined);
  assert.deepEqual(t.processor.processAPIError(errorArgs("Invalid input_file PDF")), { retry: true });
  const fallback = await t.processor.processLLMRequest(args(t.context, state));
  assert.equal(fileCount(fallback?.prompt), 0);
  assert.match(JSON.stringify(fallback), /staged paths and file\/OCR tools/);
  assert.equal(t.processor.processAPIError(errorArgs("Invalid input_file PDF")), undefined);
});

let hasPoppler = false;
try { execFileSync("pdfinfo", ["-v"], { stdio: "ignore" }); hasPoppler = true; } catch {}
test("real Poppler accepts normal/blank PDFs and rejects too many pages or inflated text", { skip: !hasPoppler }, async () => {
  assert.deepEqual(await inspectNativePdf(buildVisionPdf("PDF_PROBE_OK")), { pages: 1, textBytes: 15 });
  assert.equal((await inspectNativePdf(buildVisionPdf(""))).pages, 1);
  await assert.rejects(inspectNativePdf(buildVisionPdf("x", 11)));
  await assert.rejects(inspectNativePdf(Buffer.from("%PDF-1.4\nbroken")));
  await assert.rejects(inspectNativePdf(buildVisionPdf("x".repeat(NATIVE_PDF_MAX_TEXT_BYTES), 2)));
});

test("Mastra preserves PDF across tool steps but saves only references and omits it next turn", async () => {
  const t = await setup(small);
  await t.add("one");
  const storage = new LibSQLStore({ id: "pdf-history", url: ":memory:" });
  const memory = new Memory({ storage, options: { lastMessages: 20, semanticRecall: false, generateTitle: false } });
  const prompts: unknown[] = [];
  const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
  const model = new MockLanguageModelV3({
    provider: "openai.responses",
    modelId: "gpt-6.1-terra",
    doStream: async (options) => {
      prompts.push(options.prompt);
      const first = prompts.length === 1;
      return { stream: new ReadableStream({ start(controller) {
        controller.enqueue({ type: "stream-start", warnings: [] });
        if (first) {
          controller.enqueue({ type: "tool-call", toolCallId: "check", toolName: "check", input: "{}" });
        } else {
          controller.enqueue({ type: "text-start", id: "reply" });
          controller.enqueue({ type: "text-delta", id: "reply", delta: "Invoice read." });
          controller.enqueue({ type: "text-end", id: "reply" });
        }
        controller.enqueue({ type: "finish", finishReason: { unified: first ? "tool-calls" : "stop", raw: first ? "tool_calls" : "stop" }, usage });
        controller.close();
      } }) };
    },
  });
  const agent = new Agent({ id: "reader", name: "Reader", instructions: "Read PDFs.", model: model as never,
    memory, errorProcessorDefaults: false, errorProcessors: [t.processor],
    tools: { check: createTool({ id: "check", description: "Check.", inputSchema: z.object({}), execute: async () => ({ ok: true }) }) },
  });
  const options = { requestContext: t.context, memory: { thread: "thread-1", resource: "alice" } };
  const turn = await agent.stream("Read invoice.pdf, drive_object_id: one", options);
  await turn.consumeStream();
  assert.equal(prompts.length, 2);
  assert.equal(fileCount(prompts[0] as ProcessLLMRequestArgs["prompt"]), 1);
  assert.equal(fileCount(prompts[1] as ProcessLLMRequestArgs["prompt"]), 1);
  const stored = await memory.recall({ threadId: "thread-1", resourceId: "alice" });
  const saved = JSON.stringify(stored.messages);
  assert.match(saved, /drive_object_id: one/);
  assert.doesNotMatch(saved, /"type":"file"|Current-turn PDF content|expired\.invalid|application\/pdf/);
  t.attachments[0]!.current_turn = false;
  const followup = await agent.stream("What was that invoice about?", options);
  await followup.consumeStream();
  assert.equal(fileCount(prompts[2] as ProcessLLMRequestArgs["prompt"]), 0);
  await storage.close();
});

test("Mastra retries a rejected PDF on the same chat model with file-tool guidance", async () => {
  const t = await setup(small);
  await t.add("one");
  const seen: ProcessLLMRequestArgs["prompt"][] = [];
  const model = new MockLanguageModelV3({
    provider: "openai.responses", modelId: "gpt-6.1-terra",
    doStream: async (options) => {
      seen.push(options.prompt as ProcessLLMRequestArgs["prompt"]);
      if (seen.length === 1) throw new APICallError({ message: "Invalid input_file PDF", statusCode: 400,
        url: "https://example.invalid/responses", requestBodyValues: {}, isRetryable: false });
      return { stream: new ReadableStream({ start(controller) {
        controller.enqueue({ type: "stream-start", warnings: [] });
        controller.enqueue({ type: "text-start", id: "reply" });
        controller.enqueue({ type: "text-delta", id: "reply", delta: "Use the file tools." });
        controller.enqueue({ type: "text-end", id: "reply" });
        controller.enqueue({ type: "finish", finishReason: { unified: "stop", raw: "stop" },
          usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } } });
        controller.close();
      } }) };
    },
  });
  const agent = new Agent({ id: "reader", name: "Reader", instructions: "Read.", model: model as never,
    errorProcessorDefaults: false, errorProcessors: [t.processor] });
  const run = await agent.stream("Read invoice.pdf", { requestContext: t.context });
  await run.consumeStream();
  assert.equal(await run.text, "Use the file tools.");
  assert.equal(seen.length, 2);
  assert.equal(fileCount(seen[0]), 1);
  assert.equal(fileCount(seen[1]), 0);
  assert.match(JSON.stringify(seen[1]), /Direct PDF reading was unavailable/);
});
