// What each channel sender recently wrote to each agent, so a tool can check
// that a request really came from the person and not from text the agent
// read somewhere (a web page, a file, another agent's reply).
//
// The first user is `html_link` / `html_link_visibility` (docs/channels/file-links.md):
// making a page public needs "user-specific instructions", so the agent must
// quote the sender's own words asking for it, and the quote must appear in
// what that sender wrote to this agent within the last hour. A prompt
// injection can make the model call the tool, but it can't put the words in
// the sender's mouth.
//
// Noted by the channel handlers as each message comes in (channel-mirror.ts,
// channels.ts `agentosHandlers`), before hydration or group context add text
// around the person's words. In-memory and bounded: after a restart the agent
// simply asks the sender to say it again.

const WINDOW_MS = 60 * 60 * 1000;
const PER_SENDER = 20;
const MAX_SENDERS = 1000;
/** A quote shorter than this proves nothing ("ok", "はい"). */
export const MIN_QUOTE_CHARS = 3;

type Said = { text: string; at: number };
const recent = new Map<string, Said[]>();

function keyFor(agentSlug: string, platform: string, senderId: string): string {
  return `${agentSlug}\u0000${platform}\u0000${senderId}`;
}

/**
 * Comparable form: width and case folded, quotes and whitespace dropped, so a
 * model quoting 「公開して」 or "Make it public." still matches what was typed.
 */
export function normalizeWords(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s"'`“”‘’「」『』《》〈〉()（）[\]【】]+/gu, "")
    .replace(/[.,!?。、！？…]+$/u, "");
}

export function noteSenderWords(input: {
  agentSlug: string;
  platform: string;
  senderId: string | null | undefined;
  text: string | null | undefined;
  at?: number;
}): void {
  const senderId = input.senderId?.trim();
  const text = input.text?.trim();
  if (!senderId || !text) return;
  const at = input.at ?? Date.now();
  const key = keyFor(input.agentSlug, input.platform, senderId);
  const list = (recent.get(key) ?? []).filter((said) => at - said.at <= WINDOW_MS);
  list.push({ text: normalizeWords(text.slice(0, 4000)), at });
  // Re-insert so the most recently active sender is the last to be evicted.
  recent.delete(key);
  recent.set(key, list.slice(-PER_SENDER));
  if (recent.size > MAX_SENDERS) {
    const oldest = recent.keys().next().value;
    if (oldest !== undefined) recent.delete(oldest);
  }
}

export type SenderSaidResult = "yes" | "too_short" | "not_found";

/** Whether `quote` is in something this sender wrote to this agent within the last hour. */
export function senderSaid(input: {
  agentSlug: string;
  platform: string;
  senderId: string | null | undefined;
  quote: string;
  now?: number;
}): SenderSaidResult {
  const quote = normalizeWords(input.quote);
  if ([...quote].length < MIN_QUOTE_CHARS) return "too_short";
  const senderId = input.senderId?.trim();
  if (!senderId) return "not_found";
  const now = input.now ?? Date.now();
  const list = recent.get(keyFor(input.agentSlug, input.platform, senderId)) ?? [];
  return list.some((said) => now - said.at <= WINDOW_MS && said.text.includes(quote)) ? "yes" : "not_found";
}

/** Test seam. */
export function resetSenderWordsForTests(): void {
  recent.clear();
}
