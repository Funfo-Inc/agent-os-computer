// Persist voice-call transcripts as ordinary chat threads.
//
// A realtime voice session never runs the agent pipeline — audio goes straight
// to the realtime API — so unlike channel messages nothing creates a memory
// thread or saves a message. Without this module a call leaves no record at
// all: the transcript streams to the browser panel and evaporates.
//
// The shape mirrors channel-mirror.ts on purpose: utterances land in a Mastra
// memory thread (so the normal messages route hydrates them), and the thread
// is announced to the control plane's `/api/runtime/channel-threads` so it
// shows up in the web sidebar as a read-only conversation. Everything here
// logs and swallows — transcript persistence must never break a live call.
//
// The thread is created lazily on the FIRST utterance, not on call start: web
// sessions are opened freely (the panel connects before anyone speaks, probes
// open sessions with no audio at all) and a thread per silent session would
// litter the sidebar with empty calls.

import { randomUUID } from "node:crypto";

import type { MastraCompositeStore } from "@mastra/core/storage";

import { loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";

export type VoiceCallInfo = {
  agentSlug: string;
  transport: "phone" | "web";
  /** Twilio call SID; keys the thread metadata so a call maps to one thread. */
  callSid?: string | null;
  direction?: "inbound" | "outbound";
  /** E.164 numbers from the webhook form, when the transport knows them. */
  from?: string;
  to?: string;
};

export type VoiceTranscriptMirror = {
  /** Append one completed utterance. Synchronous; writes are queued behind it. */
  record(role: "user" | "assistant", text: string): void;
  /** Call ended: push a final (unthrottled) sidebar bump. */
  flush(): void;
};

/** last_message_at bumps are throttled per thread, like channel-mirror. */
const MIRROR_THROTTLE_MS = 30_000;

type MirrorDeps = {
  storage: MastraCompositeStore;
  info: VoiceCallInfo;
  /**
   * Thread id to mirror into, minted by the caller when the call's trace needs
   * to reference the same thread (see call-trace.ts). Defaults to a fresh id.
   */
  threadId?: string;
  /** Test seam; defaults to the control-plane POST. */
  announce?: (payload: MirrorAnnouncement) => Promise<void>;
};

export type MirrorAnnouncement = {
  threadId: string;
  resourceId: string;
  agentSlug: string;
  title: string;
};

/**
 * The human side of the call, as a stable per-caller memory resource — the
 * same person calling twice lands on the same resource, giving the agent's
 * resource-scoped working memory continuity across calls. Browser sessions
 * carry no user identity (the voice token is agent-scoped), so they share one
 * per-workspace resource.
 */
export function voiceResourceId(info: VoiceCallInfo): string {
  if (info.transport === "web") return "voice:web";
  const peer = info.direction === "outbound" ? info.to : info.from;
  return peer ? `voice:${peer}` : "voice:phone";
}

/** Sidebar label: who was on the line, with direction for outbound calls. */
export function voiceThreadTitle(info: VoiceCallInfo): string {
  if (info.transport === "web") return "🎙️ Voice chat";
  const peer = info.direction === "outbound" ? info.to : info.from;
  if (!peer) return "📞 Phone call";
  return info.direction === "outbound" ? `📞 → ${peer}` : `📞 ${peer}`;
}

export function createVoiceTranscriptMirror(deps: MirrorDeps): VoiceTranscriptMirror {
  const { storage, info } = deps;
  const threadId = deps.threadId ?? randomUUID();
  const resourceId = voiceResourceId(info);
  const title = voiceThreadTitle(info);
  const label = `voice-mirror ${info.transport} ${info.callSid ?? threadId}`;

  // All storage writes ride one promise chain: thread creation strictly
  // precedes the first message, and messages keep utterance order.
  let queue: Promise<void> = Promise.resolve();
  let threadCreated = false;
  let dead = false;
  let lastAnnouncedAt = 0;
  // listMessages orders by createdAt; two utterances can complete in the same
  // millisecond (assistant reply right behind the user turn), so nudge equal
  // stamps forward rather than letting them tie and render shuffled.
  let lastStampMs = 0;

  const announce = deps.announce ?? announceToControlPlane;

  function enqueue(step: () => Promise<void>): void {
    queue = queue
      .then(step)
      .catch((err) => {
        // One failure poisons nothing but this call's mirror: mark it dead so
        // later utterances stop retrying against a broken store mid-call.
        dead = true;
        console.warn(`[${label}] transcript persistence failed:`, err instanceof Error ? err.message : err);
      });
  }

  function announceMaybe(force: boolean): void {
    const now = Date.now();
    if (!force && now - lastAnnouncedAt < MIRROR_THROTTLE_MS) return;
    lastAnnouncedAt = now;
    void announce({ threadId, resourceId, agentSlug: info.agentSlug, title }).catch((err) => {
      console.warn(`[${label}] sidebar mirror failed:`, err instanceof Error ? err.message : err);
      lastAnnouncedAt = 0; // let the next utterance retry instead of waiting out the throttle
    });
  }

  return {
    record(role, text) {
      const trimmed = text.trim();
      if (!trimmed || dead) return;
      enqueue(async () => {
        if (dead) return;
        const memoryStore = await storage.getStore("memory");
        if (!memoryStore) throw new Error("memory storage is not initialized");
        if (!threadCreated) {
          const now = new Date();
          await memoryStore.saveThread({
            thread: {
              id: threadId,
              title,
              resourceId,
              createdAt: now,
              updatedAt: now,
              metadata: {
                channel_platform: "voice",
                channel_externalThreadId: info.callSid ?? threadId,
                voice_transport: info.transport,
                ...(info.direction ? { voice_direction: info.direction } : {}),
                ...(info.from ? { voice_from: info.from } : {}),
                ...(info.to ? { voice_to: info.to } : {}),
              },
            },
          });
          threadCreated = true;
        }
        lastStampMs = Math.max(Date.now(), lastStampMs + 1);
        await memoryStore.saveMessages({
          messages: [
            {
              id: randomUUID(),
              role,
              threadId,
              resourceId,
              createdAt: new Date(lastStampMs),
              type: "text",
              content: { format: 2, parts: [{ type: "text", text: trimmed }], content: trimmed },
            },
          ],
        });
        announceMaybe(false);
      });
    },
    flush() {
      enqueue(async () => {
        if (threadCreated) announceMaybe(true);
      });
    },
  };
}

async function announceToControlPlane(payload: MirrorAnnouncement): Promise<void> {
  const env = loadEnv();
  if (!env.agentOsApiUrl) return;
  const response = await callAgentOsApi(
    `${env.agentOsApiUrl}/api/runtime/channel-threads`,
    env.gatewaySecret,
    {
      tenantId: env.tenantId,
      agentSlug: payload.agentSlug,
      threadId: payload.threadId,
      platform: "voice",
      resourceId: payload.resourceId,
      title: payload.title,
    },
  );
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`channel-threads HTTP ${response.status}: ${text.slice(0, 200)}`);
  }
}
