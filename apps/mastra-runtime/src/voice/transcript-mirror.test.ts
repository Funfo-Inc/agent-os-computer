import assert from "node:assert/strict";
import { test } from "node:test";

import type { MastraCompositeStore } from "@mastra/core/storage";

import {
  createVoiceTranscriptMirror,
  voiceResourceId,
  voiceThreadTitle,
  type MirrorAnnouncement,
  type VoiceCallInfo,
} from "./transcript-mirror";

// The mirror is what stands between a phone call and total amnesia — these
// tests pin the lazy-thread rule (no empty threads for silent sessions), the
// write ordering, and that persistence failures never escape into the call.

type SavedThread = { id: string; title?: string; resourceId: string; metadata?: Record<string, unknown> };
type SavedMessage = {
  role: string;
  threadId?: string;
  resourceId?: string;
  createdAt: Date;
  content: { parts: Array<{ type: string; text?: string }> };
};

function fakeStorage(overrides?: { saveThread?: () => Promise<never> }) {
  const threads: SavedThread[] = [];
  const messages: SavedMessage[] = [];
  const memoryStore = {
    saveThread:
      overrides?.saveThread ??
      (async ({ thread }: { thread: SavedThread }) => {
        threads.push(thread);
        return thread;
      }),
    saveMessages: async ({ messages: batch }: { messages: SavedMessage[] }) => {
      messages.push(...batch);
      return { messages: batch };
    },
  };
  const storage = { getStore: async () => memoryStore } as unknown as MastraCompositeStore;
  return { storage, threads, messages };
}

/** The mirror's writes ride a promise chain with no timers — drain microtasks. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

const PHONE_INBOUND: VoiceCallInfo = {
  agentSlug: "reception",
  transport: "phone",
  callSid: "CA123",
  direction: "inbound",
  from: "+15550001111",
  to: "+15550002222",
};

test("no thread exists until someone actually says something", async () => {
  const { storage, threads } = fakeStorage();
  const mirror = createVoiceTranscriptMirror({ storage, info: PHONE_INBOUND, announce: async () => {} });
  mirror.record("user", "   ");
  mirror.flush();
  await settle();
  assert.equal(threads.length, 0);
});

test("an injected thread id is the one the thread is created under", async () => {
  // The call's observability trace references the mirror thread by id (see
  // call-trace.ts) — if the mirror minted its own, the trace would point at a
  // thread that never exists.
  const { storage, threads } = fakeStorage();
  const mirror = createVoiceTranscriptMirror({
    storage,
    info: PHONE_INBOUND,
    threadId: "injected-thread",
    announce: async () => {},
  });
  mirror.record("user", "hello");
  await settle();
  assert.equal(threads[0]!.id, "injected-thread");
});

test("first utterance creates the thread, then messages land in order", async () => {
  const { storage, threads, messages } = fakeStorage();
  const mirror = createVoiceTranscriptMirror({ storage, info: PHONE_INBOUND, announce: async () => {} });
  mirror.record("assistant", "Hello, how can I help?");
  mirror.record("user", "I'm calling about my order.");
  await settle();

  assert.equal(threads.length, 1);
  assert.equal(threads[0]!.resourceId, "voice:+15550001111");
  assert.equal(threads[0]!.metadata?.channel_platform, "voice");
  assert.equal(threads[0]!.metadata?.channel_externalThreadId, "CA123");

  assert.deepEqual(
    messages.map((m) => [m.role, m.content.parts[0]?.text]),
    [
      ["assistant", "Hello, how can I help?"],
      ["user", "I'm calling about my order."],
    ],
  );
  assert.equal(messages[0]!.threadId, threads[0]!.id);
  // Same-millisecond utterances must not tie on createdAt — ties render shuffled.
  assert.ok(messages[1]!.createdAt.getTime() > messages[0]!.createdAt.getTime());
});

test("resource and title follow the human side of the call", () => {
  assert.equal(voiceResourceId(PHONE_INBOUND), "voice:+15550001111");
  assert.equal(voiceThreadTitle(PHONE_INBOUND), "📞 +15550001111");

  const outbound: VoiceCallInfo = { ...PHONE_INBOUND, direction: "outbound" };
  assert.equal(voiceResourceId(outbound), "voice:+15550002222");
  assert.equal(voiceThreadTitle(outbound), "📞 → +15550002222");

  const web: VoiceCallInfo = { agentSlug: "reception", transport: "web" };
  assert.equal(voiceResourceId(web), "voice:web");
  assert.equal(voiceThreadTitle(web), "🎙️ Voice chat");

  const anonymous: VoiceCallInfo = { agentSlug: "reception", transport: "phone", direction: "inbound" };
  assert.equal(voiceResourceId(anonymous), "voice:phone");
  assert.equal(voiceThreadTitle(anonymous), "📞 Phone call");
});

test("sidebar announcement is throttled per call, and flush forces a final one", async () => {
  const { storage } = fakeStorage();
  const announced: MirrorAnnouncement[] = [];
  const mirror = createVoiceTranscriptMirror({
    storage,
    info: PHONE_INBOUND,
    announce: async (payload) => {
      announced.push(payload);
    },
  });
  mirror.record("assistant", "one");
  mirror.record("user", "two");
  mirror.record("assistant", "three");
  await settle();
  assert.equal(announced.length, 1, "mid-call bumps are throttled");
  mirror.flush();
  await settle();
  assert.equal(announced.length, 2, "call end forces a final bump");
  assert.equal(announced[0]!.title, "📞 +15550001111");
  assert.equal(announced[0]!.agentSlug, "reception");
});

test("flush without any utterance announces nothing", async () => {
  const { storage } = fakeStorage();
  const announced: MirrorAnnouncement[] = [];
  const mirror = createVoiceTranscriptMirror({
    storage,
    info: PHONE_INBOUND,
    announce: async (payload) => {
      announced.push(payload);
    },
  });
  mirror.flush();
  await settle();
  assert.equal(announced.length, 0);
});

test("a persistence failure is swallowed and stops further writes", async () => {
  const { storage, messages } = fakeStorage({
    saveThread: async () => {
      throw new Error("disk on fire");
    },
  });
  const mirror = createVoiceTranscriptMirror({ storage, info: PHONE_INBOUND, announce: async () => {} });
  mirror.record("user", "hello?");
  await settle();
  mirror.record("user", "still there?");
  mirror.flush();
  await settle();
  assert.equal(messages.length, 0);
});
