// Friendly copy for run-level errors posted to messaging channels.
//
// When a channel run dies, @mastra/core posts the raw error to the chat as
// "❌ Error: <message>" — and for a provider outage that message is the raw
// stream-error JSON envelope (`{"type":"error","error":{"code":
// "server_is_overloaded",…}}`), which is meaningless and alarming to the
// person in the chat. Two distinct core paths produce these posts:
//
//   1. The message-handler catch and the tool-approval action catch consult
//      the per-adapter `formatError` hook (`formatChannelError`, wired into
//      every adapter config in channels.ts). The hook sees only the error, so
//      it keeps core's shape and leaves the rewrite to path 2, which every
//      post reaches: the Chat SDK's `thread.post` is `adapter.postMessage`
//      (or `postChannelMessage` on Slack, Teams and Discord) with the thread id.
//   2. The thread-subscription stream consumer (`editOrPost`) renders `error`
//      chunks with a HARDCODED "❌ Error: <display>" post and never consults
//      `formatError` — covered by `patchChannelErrorPosts`, which wraps the
//      adapter's `postMessage` / `postChannelMessage` (the single funnel for
//      `sdkThread.post`, the same seam channel-ack patches) and rewrites those
//      strings on the way out. This is the path the overload errors actually
//      arrive on.
//
// Rewrites are deliberately conservative: only messages carrying a clear
// refusal signature get the plain refusal, only those carrying a clear
// model-availability signature (overloaded / service unavailable / rate
// limited) get the "retry or switch model" copy, only a connection that
// dropped under the run (undici's bare "terminated", a closed socket) gets the
// "send it again" copy, and only parseable provider JSON envelopes get
// de-JSON-ified down to their human sentence; anything
// else passes through untouched — an agent's own prose that happens to start
// with "❌ Error:" is not worth mangling, and core logs the full raw error
// before posting, so nothing is lost for debugging.
//
// The copy is in the reader's language. A thread's language is remembered
// when its message comes in (`rememberThreadLocale`: an HQ turn's known
// locale, otherwise the person's words — channel-mirror.ts, channels.ts), and
// the rewrite looks it up by the thread id the post names. A Lark live card
// shows the same copy in the card's own language instead (live-card.ts).

import { extractErrorEnvelope } from "./model-stream-error.js";
import { type PromptLocale, normalizePromptLocale, textLocale } from "./prompt-locale.js";

/** Core's error-post prefix — both paths above emit exactly this. */
const ERROR_PREFIX = "❌ Error: ";

/**
 * Signatures of "the model can't take the request right now" — capacity and
 * throttling, not caller mistakes. Matches provider wire codes
 * (`server_is_overloaded`, `service_unavailable_error`, `rate_limit_error`),
 * the SDK's bare `Overloaded` message, the human sentences the envelopes
 * carry, and the distinctive 529 overload status. Deliberately NOT matching
 * bare 429/503 numbers or "try again later" — too easy to collide with an
 * agent narrating some other system's failure. `overloaded` is a bare
 * substring on purpose: `\b` would miss `server_is_overloaded` (underscore
 * is a word character).
 */
const MODEL_AVAILABILITY_PATTERN =
  /overloaded|service[ _-]?unavailable|rate[ _-]?limit|too[ _-]?many[ _-]?requests|\b529\b/i;

/** What the chat sees instead of the raw envelope, in each language a reader can have. */
export const MODEL_OVERLOADED_NOTICE: Record<PromptLocale, string> = {
  en:
    "❌ The AI model behind this agent is temporarily overloaded and couldn't reply. " +
    "Please wait a moment and resend your message — if this keeps happening, " +
    "switch this agent to a different model.",
  ja:
    "❌ このエージェントの AI モデルが一時的に混み合っていて、返信できませんでした。" +
    "少し待ってからもう一度送信してください。続く場合は、このエージェントのモデルを別のものに変更してください。",
  "zh-CN":
    "❌ 此智能体使用的 AI 模型暂时繁忙，无法回复。" +
    "请稍候再重新发送消息；如果持续出现，请为此智能体更换其他模型。",
};

/**
 * Signatures of "the provider won't process this message", which no wait or
 * other model is going to settle: provider wire codes (`cyber_policy`,
 * `content_policy_violation`, `content_filter`) and the sentences they carry.
 * Matched on the raw text, so an envelope cut short still counts.
 */
const MODEL_REFUSAL_PATTERN =
  /cyber_policy|content[ _-]?policy|content[ _-]?filter|usage[ _-]?polic|flagged (?:for|as)\b|for safety reasons/i;

/**
 * What the chat sees when the provider refuses a message. The person may be a
 * member of the public on an agent's public address, and the provider's own
 * sentence is written for an API customer: it can name the vendor and link to its
 * account settings (OpenAI's `cyber_policy` tells the reader to "apply for Daybreak
 * access"). So no provider words and no code, unlike the overload notice. No ❌
 * either: nothing broke. The rewording is for the honest question that got flagged.
 */
export const MODEL_REFUSED_NOTICE: Record<PromptLocale, string> = {
  en: "Sorry, I can't help with that request. If this seems wrong, please try rewording your message.",
  ja: "申し訳ありませんが、そのご依頼にはお応えできません。お心当たりがない場合は、言い方を変えてもう一度お送りください。",
  "zh-CN": "抱歉，我无法处理这个请求。如果你觉得有误，请换一种说法重新发送。",
};

/**
 * An agent held back from a shared key (shared-key-policy.ts). The person in the
 * chat may be a member of the public, so nothing about keys or settings: the one
 * who can fix it is whoever runs the agent, and they see the full reason in the app.
 */
const SHARED_KEY_DENIED_PATTERN = /isn't approved to use this agent computer's shared/;

export const AGENT_UNAVAILABLE_NOTICE: Record<PromptLocale, string> = {
  en: "❌ This agent can't reply right now. Please let the person who runs it know.",
  ja: "❌ このエージェントは現在返信できません。管理している方にお知らせください。",
  "zh-CN": "❌ 此智能体暂时无法回复。请告知管理它的人。",
};

/**
 * Signatures of a connection that dropped under the run: undici's bare
 * `terminated` (a response body cut short) and `fetch failed`, which are the
 * whole message, and the socket errors that name themselves. The reader got
 * "❌ Error: terminated" (2026-12-08, a Lark card).
 */
const CONNECTION_DROPPED_PATTERN =
  /^(?:terminated|fetch failed)$|other side closed|socket hang up|\bECONNRESET\b|\bUND_ERR_SOCKET\b/i;

/** What the chat sees instead: what happened, and the one thing that helps. */
export const CONNECTION_DROPPED_NOTICE: Record<PromptLocale, string> = {
  en: "❌ A connection dropped while the agent was replying, so the reply couldn't be finished. Please send your message again.",
  ja: "❌ 返信の途中で接続が切れたため、返信を完了できませんでした。お手数ですが、もう一度送信してください。",
  "zh-CN": "❌ 回复过程中连接中断，未能完成回复。请重新发送消息。",
};

/** A provider refusing the message itself: no second attempt will get a different answer. */
export function isModelRefusal(raw: string): boolean {
  return MODEL_REFUSAL_PATTERN.test(raw);
}

/**
 * A failure a second attempt would meet again: the provider refusing the
 * message, or the agent held back from a shared key. A platform that runs a
 * failed turn again (lark-turn-failure.ts) leaves these as they are.
 */
export function isLastingFailure(raw: string): boolean {
  return MODEL_REFUSAL_PATTERN.test(raw) || SHARED_KEY_DENIED_PATTERN.test(raw);
}

/** Which language each thread reads in, by `platform:threadId`. Bounded, per process. */
const threadLocales = new Map<string, PromptLocale>();
const THREAD_LOCALE_CAP = 2000;

function threadKey(platform: string, threadId: string): string {
  return `${platform}:${threadId}`;
}

/**
 * Remember the language of a thread from its latest inbound message: `known`
 * when the run was told it (an HQ turn's locale), else the language `text`
 * is written in. Nothing to go by leaves the thread as it was, so a photo
 * sent alone doesn't turn a Japanese thread English.
 */
export function rememberThreadLocale(
  platform: string,
  threadId: string,
  text: string | null | undefined,
  known?: unknown,
): void {
  const locale = normalizePromptLocale(known) ?? (text?.trim() ? textLocale(text) : null);
  if (!locale) return;
  if (threadLocales.size >= THREAD_LOCALE_CAP) threadLocales.clear();
  threadLocales.set(threadKey(platform, threadId), locale);
}

/** The language a thread reads in, or English for one never seen. */
export function threadLocale(platform: string, threadId: string): PromptLocale {
  return threadLocales.get(threadKey(platform, threadId)) ?? "en";
}

/**
 * Turn a raw run-level error message into what the chat should read, in
 * `locale`, or null to keep the original post. A provider's refusal becomes
 * `MODEL_REFUSED_NOTICE`; availability-class errors become
 * `MODEL_OVERLOADED_NOTICE` (with the wire code appended so a screenshot is
 * still diagnosable); a dropped connection becomes `CONNECTION_DROPPED_NOTICE`;
 * other parseable envelopes are reduced to their human sentence; everything
 * else is left alone. Exported for tests.
 */
export function humanizeChannelError(raw: string, locale: PromptLocale = "en"): string | null {
  if (SHARED_KEY_DENIED_PATTERN.test(raw)) return AGENT_UNAVAILABLE_NOTICE[locale];
  if (MODEL_REFUSAL_PATTERN.test(raw)) return MODEL_REFUSED_NOTICE[locale];
  const envelope = extractErrorEnvelope(raw);
  if (MODEL_AVAILABILITY_PATTERN.test(raw)) {
    const notice = MODEL_OVERLOADED_NOTICE[locale];
    return envelope?.code ? `${notice} (reason: ${envelope.code})` : notice;
  }
  if (CONNECTION_DROPPED_PATTERN.test(raw.trim())) return CONNECTION_DROPPED_NOTICE[locale];
  if (envelope?.message) return `${ERROR_PREFIX}${envelope.message}`;
  return null;
}

/**
 * `ChannelAdapterConfig.formatError` implementation — the core paths that
 * consult the hook (path 1 above). It has the error and nothing else, not the
 * thread, so it keeps core's own shape and lets the post funnel below do the
 * rewrite in the thread's language.
 */
export function formatChannelError(error: Error): string {
  return `${ERROR_PREFIX}${error.message}`;
}

export type ChannelErrorPostOptions = {
  /**
   * Asked before an error post goes out, with the thread and the raw error
   * (core's prefix removed). True means the platform dealt with the failure
   * itself and the chat reads nothing: a public LINE account retries the turn
   * and, if that fails too, notes it in the conversation (line-turn-failure.ts).
   */
  intercept?: (threadId: string, rawError: string) => boolean;
};

/**
 * Wrap `adapter.postMessage` (and `postChannelMessage`, which the Chat SDK
 * prefers when an adapter has it) so "❌ Error: …" posts from either path get
 * the friendly copy, in the thread's language. Patches the instance in place,
 * like channel-ack's outbound patch — if a future adapter drops both methods
 * this degrades to raw errors reaching the chat rather than breaking the
 * channel. Exported for tests.
 */
export function patchChannelErrorPosts<A>(adapter: A, platform: string, options: ChannelErrorPostOptions = {}): A {
  type Post = (threadId: string, message: unknown, ...rest: unknown[]) => Promise<unknown>;
  const target = adapter as { postMessage?: Post; postChannelMessage?: Post };
  let patched = 0;
  for (const method of ["postMessage", "postChannelMessage"] as const) {
    const original = target[method];
    if (typeof original !== "function") continue;
    patched += 1;
    target[method] = async (threadId: string, message: unknown, ...rest: unknown[]) => {
      let outbound = message;
      if (typeof message === "string" && message.startsWith(ERROR_PREFIX)) {
        const raw = message.slice(ERROR_PREFIX.length);
        let handled = false;
        try {
          handled = options.intercept?.(threadId, raw) === true;
        } catch (err) {
          // A hook that throws must not cost the chat its error line.
          console.warn(`[channels] ${platform} error-post hook failed:`, err instanceof Error ? err.message : err);
        }
        // Nothing is sent; core keeps the id only to edit the post later.
        if (handled) return { id: `${platform}-unsent-${Date.now()}`, raw: {}, threadId };
        const friendly = humanizeChannelError(raw, threadLocale(platform, threadId));
        if (friendly) outbound = friendly;
      }
      return original.call(adapter, threadId, outbound, ...rest);
    };
  }
  if (patched === 0) {
    console.error(
      `[channels] ${platform} adapter has no postMessage; raw run errors will reach the chat unrewritten`,
    );
  }
  return adapter;
}
