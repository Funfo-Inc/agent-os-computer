import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { ChatMessage } from "@/components/shell/types";
import * as transforms from "./message-transforms";
import * as runFold from "@/lib/chat/run-fold";
import * as streamPump from "@/lib/chat/run-stream-pump";
import * as agentEvents from "@/lib/chat/agent-events";
import * as workspaceEvents from "@/lib/chat/workspace-events";

type StreamHook = typeof import("./use-stream-into-agent-bubble").useStreamIntoAgentBubble;
const source = ts.transpileModule(
  readFileSync(new URL("./use-stream-into-agent-bubble.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;

function mount() {
  const modules: Record<string, unknown> = {
    react: { useCallback: (callback: unknown) => callback },
    "@/components/chat/message-transforms": transforms,
    "@/lib/chat/run-fold": runFold,
    "@/lib/chat/run-stream-pump": streamPump,
    "@/lib/chat/agent-events": agentEvents,
    "@/lib/chat/workspace-events": workspaceEvents,
  };
  const exports = {} as { useStreamIntoAgentBubble: StreamHook };
  runInNewContext(source, {
    exports, setTimeout, clearTimeout,
    require(id: string) { assert.ok(id in modules, `Unexpected dependency: ${id}`); return modules[id]; },
  });
  let rows: ChatMessage[] = [{ id: "answer", role: "agent", author: "Agent", body: "", time: "now", status: "streaming", runId: "run" }];
  const completed: string[] = [];
  const stream = exports.useStreamIntoAgentBubble({
    agentNames: ["Agent"],
    updateMessages(update) { rows = update(rows); },
    onRunComplete(id) {
      assert.equal(rows[0].status, "complete", "only mark received after committing the final rows");
      completed.push(id);
    },
  });
  return { stream, completed, get rows() { return rows; } };
}

test("a drained durable stream reports completion after its final commit", async () => {
  const view = mount();
  let close!: () => void;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('data: {"type":"text-delta","payload":{"text":"Checked again."}}\n\n'));
      close = () => controller.close();
    },
  });
  const streaming = view.stream(body, "answer", undefined, { runId: "run" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(view.completed, [], "an open stream is not complete");
  close();
  await streaming;
  assert.equal(view.rows[0].body, "Checked again.");
  assert.deepEqual(view.completed, ["run"]);
});

test("aborted and failed streams remain eligible for history recovery", async () => {
  const aborted = mount();
  const ctrl = new AbortController();
  ctrl.abort();
  await aborted.stream(new ReadableStream(), "answer", ctrl.signal, { runId: "run" });
  assert.deepEqual(aborted.completed, []);

  const failed = mount();
  await assert.rejects(failed.stream(new ReadableStream({
    start(controller) { controller.error(new Error("connection dropped")); },
  }), "answer", undefined, { runId: "run" }), /connection dropped/);
  assert.deepEqual(failed.completed, []);
});

test("a skill saved and attached in chat reports an agent save for each step, a read reports none", async () => {
  const scope = globalThis as { window?: unknown };
  const before = scope.window;
  const target = new EventTarget();
  let saves = 0;
  target.addEventListener(agentEvents.AGENT_SAVED_EVENT, () => { saves += 1; });
  scope.window = target;
  try {
    const view = mount();
    const frame = (value: Record<string, unknown>) => `data: ${JSON.stringify(value)}\n\n`;
    const call = (toolCallId: string, toolName: string) =>
      frame({ type: "tool-call", payload: { toolCallId, toolName, args: {} } });
    const result = (toolCallId: string) =>
      frame({ type: "tool-result", payload: { toolCallId, result: { ok: true } } });
    const send = async (...frames: string[]) => {
      await view.stream(new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(frames.join("")));
          controller.close();
        },
      }), "answer", undefined, { runId: "run" });
    };
    await send(call("read", "self_capabilities"), result("read"));
    assert.equal(saves, 0, "reading its own configuration changes nothing");
    await send(call("save", "skill_upsert"), result("save"));
    assert.equal(saves, 1, "the skill was saved");
    // The step /create-skill ends on: without it the composer kept the old skill list.
    await send(call("attach", "self_update"), result("attach"));
    assert.equal(saves, 2, "the skill was attached to the agent");
  } finally {
    if (before === undefined) delete scope.window;
    else scope.window = before;
  }
});
