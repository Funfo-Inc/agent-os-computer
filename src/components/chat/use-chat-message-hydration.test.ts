import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { ChatConversation } from "@/components/shell/types";
import * as transforms from "./message-transforms";
import * as rejoinSwap from "@/lib/chat/rejoin-swap";
import * as transcript from "@/lib/chat/transcript-compose";
import * as attachmentDisplay from "@/lib/chat/attachment-display";
import * as templates from "./slash-command-templates";
import * as unavailable from "@/lib/runtime/unavailable";

type HydrationHook = typeof import("./use-chat-message-hydration").useChatMessageHydration;
type Update<T> = T | ((previous: T) => T);
const changedEvent = "agent-os:runtime-sleep-changed";
const source = ts.transpileModule(
  readFileSync(new URL("./use-chat-message-hydration.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;

function conversation(id = "thread-a"): ChatConversation {
  return {
    id, kind: "dm", origin: "native", title: "Chat", preview: "", participants: [], agents: ["Agent"],
    updatedAt: "now", unread: false, mention: false, needsApproval: false, saved: false,
    priority: "normal", messages: [], persisted: true,
  };
}

// Run the real hook with deterministic effect/state scheduling and real transcript
// transforms. No DOM is needed to exercise the request, retry, and abort lifecycle.
function mount(
  apiFetch: Parameters<HydrationHook>[0]["apiFetch"],
  initial = conversation(),
  liveRunIdRef = { current: null as string | null },
) {
  const slots: { value?: unknown; deps?: readonly unknown[]; cleanup?: () => void }[] = [];
  const events = new EventTarget();
  let cursor = 0;
  let dirty = true;
  let effects: (() => void)[] = [];
  let conversations = [initial];
  let activeId = initial.id;
  let streaming = Boolean(liveRunIdRef.current);
  let result: ReturnType<HydrationHook>;
  function memo(factory: () => unknown, deps: readonly unknown[]) {
    const slot = slots[cursor++] ??= {};
    if (!slot.deps || deps.some((value, i) => !Object.is(value, slot.deps![i]))) {
      slot.value = factory();
      slot.deps = deps;
    }
    return slot.value;
  }
  const react = {
    useState(initialValue: unknown) {
      const index = cursor++;
      const slot = slots[index] ??= { value: typeof initialValue === "function" ? initialValue() : initialValue };
      return [slot.value, (update: Update<unknown>) => {
        const next = typeof update === "function" ? update(slot.value) : update;
        if (!Object.is(next, slot.value)) { slot.value = next; dirty = true; }
      }];
    },
    useRef(value: unknown) { return memo(() => ({ current: value }), []); },
    useMemo: memo,
    useCallback(callback: unknown, deps: readonly unknown[]) { return memo(() => callback, deps); },
    useEffect(effect: () => (() => void) | void, deps: readonly unknown[]) {
      const slot = slots[cursor++] ??= {};
      if (!slot.deps || deps.some((value, i) => !Object.is(value, slot.deps![i]))) {
        slot.deps = deps;
        effects.push(() => { slot.cleanup?.(); slot.cleanup = effect() || undefined; });
      }
    },
  };
  const translate = (text: string) => text;
  const modules: Record<string, unknown> = {
    react,
    "@/components/chat/message-transforms": transforms,
    "@/lib/chat/rejoin-swap": rejoinSwap,
    "@/lib/chat/transcript-compose": transcript,
    "@/lib/chat/attachment-display": attachmentDisplay,
    "@/components/chat/runtime-sleep-context": { RUNTIME_SLEEP_CHANGED_EVENT: changedEvent },
    "@/components/chat/slash-command-templates": templates,
    "@/lib/i18n": { useT: () => translate },
    "@/lib/runtime/unavailable": unavailable,
  };
  const exports = {} as { useChatMessageHydration: HydrationHook };
  runInNewContext(source, {
    exports, Error, AbortController, setTimeout, window: events,
    require(id: string) { assert.ok(id in modules, `Unexpected dependency: ${id}`); return modules[id]; },
  });
  const setConversations = (update: Update<ChatConversation[]>) => {
    conversations = typeof update === "function" ? update(conversations) : update;
    dirty = true;
  };
  return {
    get result() { return result; },
    get conversation() { return conversations.find((c) => c.id === activeId)!; },
    ready() { events.dispatchEvent(new Event(changedEvent)); },
    select(next: ChatConversation) { conversations.push(next); activeId = next.id; dirty = true; },
    finishStream() {
      liveRunIdRef.current = null;
      streaming = false;
      conversations = conversations.map((c) => ({
        ...c, messages: c.messages.map((m) => m.status === "streaming" ? { ...m, status: "complete" } : m),
      }));
      dirty = true;
    },
    async flush() {
      for (let pass = 0; pass < 20; pass++) {
        if (dirty) {
          dirty = false;
          cursor = 0;
          effects = [];
          result = exports.useChatMessageHydration({ apiFetch, conversation: this.conversation, setConversations, liveRunIdRef, streaming });
          effects.forEach((effect) => effect());
        }
        await new Promise<void>((resolve) => setImmediate(resolve));
        if (!dirty) return;
      }
      assert.fail("Hook did not settle");
    },
    unmount() { slots.forEach((slot) => slot.cleanup?.()); },
  };
}

const bootResponse = () => new Response("503 no healthy upstream", { status: 503 });
const loadedResponse = () => Response.json({ messages: [{
  id: "stored-answer", role: "assistant", content: "Welcome back", status: "complete", created_at: "2026-10-19T12:00:00Z",
}] });

for (const { status, attachRefresh } of [
  { status: "streaming", attachRefresh: false },
  { status: "complete", attachRefresh: false },
  { status: "complete", attachRefresh: true },
] as const) {
  test(`terminal history waits for the local SSE tail (${status} text row, attach refresh: ${attachRefresh})`, async (t) => {
    const initial = conversation();
    initial.messages = [
      { id: "local-user", role: "human", author: "You", body: "Check again", time: "10:00" },
      { id: "local-answer", role: "agent", author: "Agent", body: "Checked again.", time: "10:01", status, runId: "local-run" },
    ];
    let calls = 0;
    const view = mount(async () => {
      calls++;
      return Response.json({ activeRun: null, messages: [
        { id: "stored-user", role: "user", content: "Check again", status: "complete", created_at: "2026-10-31T10:00:00Z" },
        { id: "stored-answer", role: "assistant", content: "Checked again.", status: "complete", created_at: "2026-10-31T10:01:00Z" },
      ] });
    }, initial, { current: "local-run" });
    t.after(() => view.unmount());
    await view.flush();
    assert.equal(calls, 1);
    assert.deepEqual(view.conversation.messages.map((m) => m.id), ["local-user", "local-answer"],
      "history must not append its saved copy alongside the live answer");
    view.finishStream();
    if (attachRefresh) view.result.rehydrateSession(initial.id);
    await view.flush();
    assert.equal(calls, 2, "one fresh read after the transport settles");
    assert.deepEqual(view.conversation.messages.map((m) => m.id), ["stored-user", "stored-answer"]);
  });
}

test("leaving a thread discards its deferred completion refresh", async (t) => {
  const initial = conversation();
  initial.messages = [{ id: "local-answer", role: "agent", author: "Agent", body: "Answer", time: "now", status: "streaming", runId: "run-a" }];
  const requested: string[] = [];
  const view = mount(async (path) => {
    requested.push(String(path));
    return loadedResponse();
  }, initial, { current: "run-a" });
  t.after(() => view.unmount());
  await view.flush();
  view.finishStream();
  view.select(conversation("thread-b"));
  await view.flush();
  assert.equal(requested.filter((path) => path.includes("thread-a")).length, 1);
  assert.equal(view.conversation.messages[0].id, "stored-answer");
});

test("rehydration reconciles user text after history normalizes blank lines", async (t) => {
  const initial = conversation();
  initial.messages = [
    { id: "start_thread-a", role: "human", author: "You", body: "Please check this.\n\n\nDetails follow.", time: "10:00" },
    { id: "local-answer", role: "agent", author: "Agent", body: "Checked.", time: "10:01", status: "complete" },
  ];
  const view = mount(async () => Response.json({ messages: [
    { id: "stored-user", role: "user", content: "Please check this.\n\nDetails follow.", status: "complete", created_at: "2026-10-28T10:00:00Z" },
    { id: "stored-answer", role: "assistant", content: "Checked.", status: "complete", created_at: "2026-10-28T10:01:00Z" },
  ] }), initial);
  t.after(() => view.unmount());
  await view.flush();
  assert.deepEqual(view.conversation.messages.map((message) => message.id), ["stored-user", "stored-answer"]);
});

test("a new send stays below history without re-appending earlier user bubbles", async (t) => {
  const initial = conversation();
  initial.messages = [
    { id: "start_thread-a", role: "human", author: "You", body: "First request\n\n\nDetails", time: "10:00" },
    { id: "first-answer", role: "agent", author: "Agent", body: "First answer", time: "10:01", status: "complete" },
    { id: "m_1_u", role: "human", author: "You", body: "Second request\n\n\n\nDetails", time: "10:02" },
    { id: "second-answer", role: "agent", author: "Agent", body: "Second answer", time: "10:03", status: "complete" },
    { id: "m_2_u", role: "human", author: "You", body: "A new follow-up", time: "10:04" },
    { id: "m_2_a", role: "agent", author: "Agent", body: "Working", time: "10:04", status: "streaming", runId: "live-run" },
  ];
  const view = mount(async () => Response.json({
    messages: [
      { id: "stored-user-1", role: "user", content: "First request\n\nDetails", status: "complete", created_at: "2026-10-28T10:00:00Z" },
      { id: "stored-answer-1", role: "assistant", content: "First answer", status: "complete", created_at: "2026-10-28T10:01:00Z" },
      { id: "stored-user-2", role: "user", content: "Second request\n\nDetails", status: "complete", created_at: "2026-10-28T10:02:00Z" },
      { id: "stored-answer-2", role: "assistant", content: "Second answer", status: "complete", created_at: "2026-10-28T10:03:00Z" },
    ],
    activeRun: { id: "live-run", userMessageId: null },
  }), initial);
  t.after(() => view.unmount());
  await view.flush();
  assert.deepEqual(view.conversation.messages.map((message) => message.id), [
    "stored-user-1", "stored-answer-1", "stored-user-2", "stored-answer-2", "m_2_u", "m_2_a",
  ]);
});

test("startup stays outside the transcript and readiness automatically loads history", async (t) => {
  let calls = 0;
  const view = mount(async () => ++calls === 1 ? bootResponse() : loadedResponse());
  t.after(() => view.unmount());
  await view.flush();
  assert.equal(view.result.waitingForComputer, true);
  assert.equal(view.result.showHydrationSkeleton, false);
  assert.equal(view.conversation.messages.length, 0);
  view.ready();
  await view.flush();
  assert.equal(calls, 2);
  assert.equal(view.result.waitingForComputer, false);
  assert.equal(view.conversation.messages.length, 1);
  assert.equal(view.conversation.messages[0].body, "Welcome back");
});

test("a boot response preserves an existing conversation without covering it", async (t) => {
  const initial = conversation();
  initial.messages = [{ id: "cached", role: "agent", author: "Agent", body: "Already visible", time: "now", status: "complete" }];
  const view = mount(async () => bootResponse(), initial);
  t.after(() => view.unmount());
  await view.flush();
  assert.equal(view.result.waitingForComputer, false);
  assert.equal(view.conversation.messages[0].body, "Already visible");
  assert.equal(view.conversation.messages.length, 1);
});

test("real failures still show an error instead of an endless startup state", async (t) => {
  const view = mount(async () => new Response("Unexpected server error", { status: 500 }));
  t.after(() => view.unmount());
  await view.flush();
  assert.equal(view.result.waitingForComputer, false);
  assert.equal(view.conversation.messages[0].status, "error");
  assert.match(view.conversation.messages[0].body, /Couldn't load this thread's messages/);
});

test("an aborted previous thread cannot replace the new thread's loading state", async (t) => {
  const resolvers: ((response: Response) => void)[] = [];
  const view = mount(() => new Promise<Response>((resolve) => resolvers.push(resolve)));
  t.after(() => view.unmount());
  await view.flush();
  view.select(conversation("thread-b"));
  await view.flush();
  resolvers[0](bootResponse());
  await view.flush();
  assert.equal(view.result.waitingForComputer, false);
  assert.equal(view.result.showHydrationSkeleton, true);
  resolvers[1](loadedResponse());
  await view.flush();
  assert.equal(view.result.waitingForComputer, false);
  assert.equal(view.conversation.messages[0].body, "Welcome back");
});

test("an off-page shared thread keeps its authorized title and viewer role even before it has messages", async t => {
  const initial = { ...conversation("older-shared"), title: "New chat", persisted: false, fromDeepLink: true, isOwner: true };
  const paths: string[] = [];
  const view = mount(async input => {
    paths.push(String(input));
    return Response.json({ messages: [], role: "viewer", personalSession: { title: "Saved title", isOwner: false } });
  }, initial);
  t.after(() => view.unmount());
  await view.flush();
  assert.equal(paths.length, 1);
  assert.match(paths[0], /older-shared\/messages\?.*sessionInfo=1/);
  assert.equal(view.conversation.title, "Saved title");
  assert.equal(view.conversation.persisted, true);
  assert.equal(view.conversation.fromDeepLink, false);
  assert.equal(view.conversation.isOwner, false);
  assert.equal(view.conversation.isShared, true);
});
