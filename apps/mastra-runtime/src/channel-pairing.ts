// DM pairing gate for publicly reachable channels (LINE, iMessage).
//
// A LINE Official Account is friendable by anyone and an iMessage line is
// textable by anyone — unlike Lark/Slack/Teams, where the platform workspace
// bounds who can reach the bot. So those channels default to `paired`: only
// senders linked to an agent computer member get agent replies. The link is
// created by sending a 6-digit code (minted in the web app) to the agent; the
// control plane owns link state, the runtime only asks.
//
// This module wraps the channel handlers (channel-mirror.ts) with that gate:
//   * `open` policy         → pass every message through.
//   * linked sender         → pass through (cached: 5 min positive / 30 s
//                             negative, so a fresh pairing applies quickly).
//   * unlinked + 6-digit    → claim against the control plane; confirm or
//                             reject in-chat; the agent never sees the code.
//   * unlinked + anything   → pairing prompt; the agent is NOT invoked (no
//                             token spend for strangers).
//
// The cache is module-level (keyed platform+agent+sender) so it survives the
// `reloadAgents()` rebuilds that recreate gate instances.

import type { ChannelHandler, ChannelHandlers } from "@mastra/core/channels";

const CODE_RE = /^\d{6}$/;
const LINKED_TTL_MS = 5 * 60 * 1000;
const UNLINKED_TTL_MS = 30 * 1000;

// A code is six digits and anyone who can message the account can try one, so
// wrong tries are counted: per sender, and per agent across all senders (one
// person can message from many accounts). Past either limit a code is not
// checked at all until the window has passed. A code lives ten minutes and
// exists only while a member is pairing, so twenty tries a window leaves a
// guesser with nothing to work with, while someone mistyping their own code
// has four more goes. Kept in memory: a restart forgives the count, which
// costs a guesser nothing they can use.
const ATTEMPT_WINDOW_MS = 10 * 60 * 1000;
const MAX_WRONG_CODES_PER_SENDER = 5;
const MAX_WRONG_CODES_PER_AGENT = 20;
const TOO_MANY_TRIES =
  "Too many wrong codes. Wait ten minutes, then get a fresh code from the agent's Channels tab and try again.";

const wrongCodes = new Map<string, number[]>();

/** Wrong tries under `key` still inside the window (and forget the rest). */
function recentWrongCodes(key: string, at: number): number {
  const kept = (wrongCodes.get(key) ?? []).filter((time) => at - time < ATTEMPT_WINDOW_MS);
  if (kept.length) wrongCodes.set(key, kept);
  else wrongCodes.delete(key);
  return kept.length;
}

function noteWrongCode(key: string, at: number): void {
  wrongCodes.set(key, [...(wrongCodes.get(key) ?? []), at]);
}

type HandlerThread = Parameters<ChannelHandler>[0];
type HandlerMessage = Parameters<ChannelHandler>[1];

export type ChannelDmPolicy = "paired" | "open";

/** Control-plane link state for one channel, keyed by the platform's sender id. */
export type ChannelPairingClient = {
  isLinked(senderId: string): Promise<boolean>;
  claim(
    code: string,
    senderId: string,
    senderDisplayName: string | null,
  ): Promise<{ ok: boolean; displayName: string | null }>;
};

export type ChannelPairingCopy = {
  /** Reply to an unlinked sender's ordinary message. */
  pairingPrompt: string;
  /** Reply to a code that didn't claim. */
  codeInvalid: string;
};

type LinkCacheEntry = { linked: boolean; checkedAt: number };

// Survives reloads; entries are tiny and DM senders are few.
const linkCache = new Map<string, LinkCacheEntry>();

/** Test hook: clear the module-level link cache. */
export function clearChannelLinkCache(): void {
  linkCache.clear();
  wrongCodes.clear();
}

/**
 * Wrap channel handlers with the pairing gate. Returns the handlers unchanged
 * for `open` policy so the wrapper costs nothing where it isn't wanted.
 */
export function withChannelPairingGate(
  handlers: ChannelHandlers,
  options: {
    platform: string;
    agentSlug: string;
    dmPolicy: ChannelDmPolicy;
    client: ChannelPairingClient;
    copy: ChannelPairingCopy;
    /** Test hook: clock override. */
    now?: () => number;
  },
): ChannelHandlers {
  if (options.dmPolicy === "open") return handlers;
  const { client, copy } = options;
  const now = options.now ?? Date.now;

  const cacheKey = (senderId: string) => `${options.platform}:${options.agentSlug}:${senderId}`;

  const isLinkedCached = async (senderId: string): Promise<boolean> => {
    const key = cacheKey(senderId);
    const cached = linkCache.get(key);
    if (cached) {
      const ttl = cached.linked ? LINKED_TTL_MS : UNLINKED_TTL_MS;
      if (now() - cached.checkedAt < ttl) return cached.linked;
    }
    const linked = await client.isLinked(senderId).catch(() => cached?.linked ?? false);
    linkCache.set(key, { linked, checkedAt: now() });
    return linked;
  };

  const gate =
    (inner: ChannelHandler | undefined): ChannelHandler =>
    async (thread: HandlerThread, message: HandlerMessage, defaultHandler, ctx) => {
      const runInner = async () => {
        if (inner) await inner(thread, message, defaultHandler, ctx);
        else await defaultHandler(thread, message);
      };

      const senderId = message.author?.userId;
      if (!senderId) return; // unidentifiable sender — nothing to pair against

      if (await isLinkedCached(senderId)) {
        await runInner();
        return;
      }

      const code = message.text?.trim() ?? "";
      if (CODE_RE.test(code)) {
        const senderKey = `sender:${cacheKey(senderId)}`;
        const agentKey = `agent:${options.platform}:${options.agentSlug}`;
        if (
          recentWrongCodes(senderKey, now()) >= MAX_WRONG_CODES_PER_SENDER ||
          recentWrongCodes(agentKey, now()) >= MAX_WRONG_CODES_PER_AGENT
        ) {
          await thread.post(TOO_MANY_TRIES);
          return;
        }
        // A failed call is not a wrong code: only an answer counts.
        const result = await client
          .claim(code, senderId, message.author.fullName || null)
          .catch(() => null);
        if (!result) {
          await thread.post(copy.codeInvalid);
          return;
        }
        if (!result.ok) {
          noteWrongCode(senderKey, now());
          noteWrongCode(agentKey, now());
        }
        if (result.ok) {
          linkCache.set(cacheKey(senderId), { linked: true, checkedAt: now() });
          await thread.post(
            result.displayName
              ? `Linked to ${result.displayName}. You can talk to me here now.`
              : "Linked. You can talk to me here now.",
          );
        } else {
          await thread.post(copy.codeInvalid);
        }
        return; // a code message is never an agent prompt, even when it fails
      }

      await thread.post(copy.pairingPrompt);
    };

  // `false` means "handler disabled" in the ChannelHandlers contract — keep
  // it disabled rather than gating a resurrected default pipeline.
  const wrapEntry = (entry: ChannelHandlers["onDirectMessage"]) =>
    entry === false ? false : gate(entry);

  return {
    ...handlers,
    onDirectMessage: wrapEntry(handlers.onDirectMessage),
    onMention: wrapEntry(handlers.onMention),
    onSubscribedMessage: wrapEntry(handlers.onSubscribedMessage),
  };
}
