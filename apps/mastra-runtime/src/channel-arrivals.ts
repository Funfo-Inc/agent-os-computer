// When each inbound channel message reached this agent computer.
//
// The channel pipeline hands the agent a `channel` requestContext with the
// sender and the message id, but nothing about WHEN the message arrived, and
// nothing else in the prompt carries a clock. An agent that has to record a
// submission time (the 入金報告 collector's 報告時間, "the Lark send time of the
// first report message") could only guess: one run wrote the UTC run time as
// if it were JST, the next left the field empty and the record went to Base
// without it. The handler wrapper in channel-mirror.ts notes the arrival here
// as the message comes in, and the prompt builder (agents.ts) reads it back by
// message id to render a `received_at` line into the channel context block.
//
// In-memory and bounded on purpose. The lookup happens seconds after the note,
// in the very run the message queued, so a few hundred entries cover any burst
// a runtime sees, and a restart loses nothing that matters: the prompt builder
// falls back to "now", which is within seconds of the arrival anyway.

const MAX_ENTRIES = 1000;

const arrivals = new Map<string, number>();

function keyFor(platform: string, messageId: string): string {
  return `${platform}:${messageId}`;
}

/** Record that `messageId` on `platform` arrived at `at` (ms since epoch). */
export function noteChannelMessageArrival(
  platform: string,
  messageId: string,
  at: number = Date.now(),
): void {
  const key = keyFor(platform, messageId);
  // Re-insert so a redelivered message moves to the newest end.
  arrivals.delete(key);
  arrivals.set(key, at);
  if (arrivals.size > MAX_ENTRIES) {
    const oldest = arrivals.keys().next().value;
    if (oldest !== undefined) arrivals.delete(oldest);
  }
}

/** The noted arrival of `messageId`, or null when it was never noted (or aged out). */
export function channelMessageArrivalAt(
  platform: string,
  messageId: string | null | undefined,
): number | null {
  if (!messageId) return null;
  return arrivals.get(keyFor(platform, messageId)) ?? null;
}

// Which group messages @-mentioned this agent. The model can't always tell:
// Lark strips the bot's own name from a plain-text message, so
// 「@bot @Wei さん @Lin さん …」 reaches it as a note to two people, and core's
// channel prompt tells it to stay silent when people talk to each other
// (2026-11-04: a store's message got an empty reply and no card). Same lifetime
// as an arrival: a restart loses the note, and the turn runs as it did before.
const mentions = new Set<string>();

/** Record that this group message @-mentioned the agent. */
export function noteChannelMention(platform: string, messageId: string): void {
  const key = keyFor(platform, messageId);
  mentions.delete(key);
  mentions.add(key);
  if (mentions.size > MAX_ENTRIES) {
    const oldest = mentions.values().next().value;
    if (oldest !== undefined) mentions.delete(oldest);
  }
}

/** Whether `messageId` was noted as @-mentioning the agent. */
export function channelMessageMentionedAgent(
  platform: string,
  messageId: string | null | undefined,
): boolean {
  return Boolean(messageId) && mentions.has(keyFor(platform, messageId as string));
}

/** Test seam. */
export function resetChannelMessageArrivalsForTests(): void {
  arrivals.clear();
  mentions.clear();
}
