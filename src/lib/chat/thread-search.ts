import {
  AGENT_OS_ASSISTANT_ERROR_MARKER,
  AGENT_OS_SEND_ERROR_MARKER,
  AGENT_OS_STOPPED_RUN_MARKER,
  isQueuedRunMarker,
  parseReasoningPrefix,
} from "@/components/chat/message-transforms";
import {
  CALL_HAND_OFF_TAG,
  PROCESS_FOLLOW_UP_TAG,
  TEMPLATE_BLOCK_TAGS,
  isHiddenTemplateTag,
  isTokenDirectiveTag,
  splitTemplateBlocks,
} from "@/components/chat/slash-command-templates";

/**
 * Find-in-thread over the transcript the browser already has.
 *
 * Deliberately client-side only: it searches the messages currently loaded
 * into the chat view, the same set the user could scroll to. Nothing is
 * fetched, so a hit is always a bubble that exists on screen (or one scroll
 * away) — which is what makes "jump to match" reliable.
 *
 * It matches the DATA rather than the DOM because the message list is
 * virtualized above ~150 messages: the browser's own find (and any
 * `document`-walking search) can only see the handful of bubbles React has
 * mounted, which is exactly backwards for the long conversations this is
 * for. The rendered highlight is painted separately, over whatever rows are
 * mounted at the time.
 */

/**
 * The subset of a CopilotKit message this module reads. Structural on
 * purpose so `Message[]` from the chat view passes without a cast and tests
 * can build rows by hand.
 */
export type SearchableThreadMessage = {
  id: string;
  role?: string;
  content?: unknown;
};

export type ThreadSearchHit = {
  /** `data-message-id` of the rendered bubble — how the view scrolls to it. */
  messageId: string;
  /** Position in the array the view renders; the virtualizer's row index. */
  index: number;
  role: "user" | "assistant";
  /** Occurrences inside this message. Reported for a11y, not navigated. */
  count: number;
};

/**
 * Flatten a message's `content` to the text a reader sees.
 *
 * User messages arrive either as a plain string or as a parts array (when
 * attachments ride along); only the text parts are readable prose.
 */
function flattenContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const out: string[] = [];
  for (const part of content) {
    if (!part || typeof part !== "object") continue;
    const candidate = part as { type?: unknown; text?: unknown };
    if (candidate.type !== "text" || typeof candidate.text !== "string") continue;
    out.push(candidate.text);
  }
  return out.join("\n");
}

/**
 * The text of a message that a search may legitimately match — i.e. what the
 * bubble actually renders.
 *
 * Everything the transcript smuggles through `content` as a sentinel is
 * stripped, because none of it reaches the screen as prose: the
 * stopped/queued markers render as status chips, the error markers render as
 * cards built from their JSON payload, and the reasoning prefix renders in a
 * collapsed "Thinking…" disclosure. Matching them would count hits the user
 * can never see. Same reasoning for the `<agent-mention>` block in a user
 * message: the bubble shows a chip, not the markup.
 *
 * Returns `""` for anything not searchable (tool calls, approvals, system
 * rows, empty bubbles).
 */
export function threadSearchText(message: SearchableThreadMessage): string {
  const role = message.role;
  if (role !== "user" && role !== "assistant") return "";
  const raw = flattenContent(message.content);
  if (raw.trim().length === 0) return "";

  if (role === "assistant") {
    // An assistant row carrying only tool calls has empty content and never
    // reaches here; what's left is prose, possibly behind a marker.
    const body = parseReasoningPrefix(raw).rest.trim();
    if (body.length === 0) return "";
    if (body === AGENT_OS_STOPPED_RUN_MARKER || isQueuedRunMarker(body)) {
      return "";
    }
    if (
      body.startsWith(AGENT_OS_SEND_ERROR_MARKER) ||
      body.startsWith(AGENT_OS_ASSISTANT_ERROR_MARKER)
    ) {
      return "";
    }
    return body;
  }

  // A slash command's canned prompt stays searchable — it's the text the
  // user sent, and the bubble's command pill expands to show it.
  return splitTemplateBlocks(raw, TEMPLATE_BLOCK_TAGS)
    .map((part) =>
      part.kind === "text"
        ? part.text
        : isTokenDirectiveTag(part.id) ||
            part.id === CALL_HAND_OFF_TAG ||
            part.id === PROCESS_FOLLOW_UP_TAG ||
            isHiddenTemplateTag(part.id)
          ? ""
          : part.body,
    )
    .join("\n")
    .trim();
}

/** Non-overlapping occurrences of `needle` in `haystack`; both pre-lowercased. */
export function countOccurrences(haystack: string, needle: string): number {
  if (needle.length === 0) return 0;
  let count = 0;
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) return count;
    count += 1;
    from = at + needle.length;
  }
}

/**
 * Every message matching `query`, in transcript order.
 *
 * A hit is a MESSAGE, not an occurrence: navigation scrolls bubble to
 * bubble, which is the useful granularity in a transcript (and the only one
 * that survives markdown — a source offset doesn't map onto rendered text).
 * Matching is a plain case-insensitive substring; no regex, no tokenizing,
 * so a query behaves the way it does in a browser's find bar.
 */
export function findThreadMatches(
  messages: readonly SearchableThreadMessage[],
  query: string,
): ThreadSearchHit[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return [];
  const hits: ThreadSearchHit[] = [];
  messages.forEach((message, index) => {
    const text = threadSearchText(message);
    if (text.length === 0) return;
    const count = countOccurrences(text.toLowerCase(), needle);
    if (count === 0) return;
    hits.push({
      messageId: message.id,
      index,
      role: message.role === "user" ? "user" : "assistant",
      count,
    });
  });
  return hits;
}
