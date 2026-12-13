import type { ChatMessage } from "@/components/shell/types";
import { subagentCardCalls } from "@/lib/chat/subagent-cards";

/**
 * The "allow this sign-in on a new site?" card, read out of a
 * `browser_fill_secret` result (docs/security/shared-key-approval.md,
 * "Website sign-ins: allowed sites").
 *
 * The agent computer refuses to type a saved password on a page whose host
 * isn't on the sign-in's allowed sites. In a chat it answers with
 * `site_approval`: which sign-in, the site it was saved for, the host asking
 * now, and a request id. Everything in it comes from the agent computer (the
 * store and the browser), never from the model. The chat draws a card from
 * it (browser-site-allow-card.tsx); only the agent's owner can press Allow,
 * and the answer goes back as the person's next message — two turns, like
 * `ask_user`.
 *
 * Pure parsing and string work, so the card, the conversation shell, the
 * message renderer and the unit test share it.
 */

export const BROWSER_FILL_SECRET_TOOL = "browser_fill_secret";

export type SiteApprovalRequest = {
  requestId: string;
  agentSlug: string;
  /** The sign-in's name, as the agent computer keys it. */
  label: string;
  username: string | null;
  /** The site the sign-in was saved with, as typed. */
  savedSite: string | null;
  /** The host the page asking for the password is on. */
  host: string;
};

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** The card's request in a `browser_fill_secret` result (a string or an object), or null. */
export function siteApprovalFromToolOutput(output: unknown): SiteApprovalRequest | null {
  let value = output;
  if (typeof value === "string") {
    const raw = value.trim();
    if (!raw.startsWith("{") || !raw.includes("site_approval")) return null;
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const approval = (value as { site_approval?: unknown }).site_approval;
  if (!approval || typeof approval !== "object" || Array.isArray(approval)) return null;
  const record = approval as Record<string, unknown>;
  const requestId = text(record.request_id);
  const agentSlug = text(record.agent_slug);
  const label = text(record.label);
  const host = text(record.host);
  if (!requestId || !agentSlug || !label || !host) return null;
  return {
    requestId,
    agentSlug,
    label,
    username: text(record.username),
    savedSite: text(record.saved_site),
    host,
  };
}

/**
 * The request the thread is still waiting on, or null. Walks back from the
 * tail and stops at a user turn (the answer, whatever its shape) or at a
 * `browser_fill_secret` call that asked — a subagent's, inside its hand-over,
 * included. Read off the message list, not off mounted cards: the transcript
 * is virtualized, so a card remounts as it scrolls back into view and must
 * know from the data that it was answered.
 */
export function openTailSiteApprovalId(messages: readonly ChatMessage[]): string | null {
  for (let idx = messages.length - 1; idx >= 0; idx -= 1) {
    const message = messages[idx];
    if (message.role === "human") return null;
    const call = message.toolCall;
    if (!call) continue;
    const nested = subagentCardCalls(call.name, call.output)
      .filter((entry) => entry.toolName === BROWSER_FILL_SECRET_TOOL)
      .map((entry) => siteApprovalFromToolOutput(entry.result))
      .filter((entry): entry is SiteApprovalRequest => entry !== null)
      .at(-1);
    if (nested) return nested.requestId;
    if (call.name !== BROWSER_FILL_SECRET_TOOL) continue;
    const request = siteApprovalFromToolOutput(call.output);
    if (request) return request.requestId;
  }
  return null;
}

/**
 * The person's answer, sent as their next message. The AGENT reads it as
 * plain text; the web chat parses it back into a chip
 * (`parseSiteAllowMessage`), like the sign-in card's confirmation.
 */
export type SiteAllowMessage = { allowed: boolean; label: string; host: string };

const ALLOWED_PREFIX = "[Allowed sign-in ";
const ALLOWED_SUFFIX = ". Take a new browser_snapshot and call browser_fill_secret again.]";
const REFUSED_PREFIX = "[Not allowed: sign-in ";
const REFUSED_SUFFIX = ". Don't type it there; ask how to continue.]";
const ON = " on ";

export function composeSiteAllowMessage(input: SiteAllowMessage): string {
  return input.allowed
    ? `${ALLOWED_PREFIX}${input.label}${ON}${input.host}${ALLOWED_SUFFIX}`
    : `${REFUSED_PREFIX}${input.label}${ON}${input.host}${REFUSED_SUFFIX}`;
}

/** Inverse of `composeSiteAllowMessage`, for rendering only; null for any other message. */
export function parseSiteAllowMessage(content: string): SiteAllowMessage | null {
  const shapes = [
    { allowed: true, prefix: ALLOWED_PREFIX, suffix: ALLOWED_SUFFIX },
    { allowed: false, prefix: REFUSED_PREFIX, suffix: REFUSED_SUFFIX },
  ];
  for (const shape of shapes) {
    if (!content.startsWith(shape.prefix) || !content.endsWith(shape.suffix)) continue;
    const inner = content.slice(shape.prefix.length, content.length - shape.suffix.length);
    // A host never contains " on "; a label may, so split on the LAST one.
    const at = inner.lastIndexOf(ON);
    if (at <= 0) return null;
    const label = inner.slice(0, at).trim();
    const host = inner.slice(at + ON.length).trim();
    if (!label || !host || /\s/.test(host)) return null;
    return { allowed: shape.allowed, label, host };
  }
  return null;
}
