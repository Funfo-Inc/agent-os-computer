/**
 * Limits on the mail an agent computer sends through the platform's own mail
 * account (`send_email` → `POST /api/runtime/email/send`).
 *
 * That mail leaves from the platform's address, to any recipient, with any
 * content, so one agent that is misused or talked into it could send spam or
 * phishing under the platform's name and cost every customer the domain's
 * reputation. There was no limit at all. The send log had no rows when these
 * were chosen (2026-11-14), so they are a ceiling for a tool meant for the odd
 * notification, not a measured quota: an agent that needs to send more should
 * use its own mailbox (the email channel, or a connected mail account).
 */
export const RUNTIME_EMAIL_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Messages one agent computer may send in the window. */
export const RUNTIME_EMAIL_MAX_MESSAGES = 100;
/** Recipients (to + cc + bcc, summed over messages) in the window. */
export const RUNTIME_EMAIL_MAX_RECIPIENTS = 300;

export type RuntimeEmailUsage = { messages: number; recipients: number };

/** Sum the send log's rows for the window. */
export function runtimeEmailUsage(rows: ReadonlyArray<{ recipient_count: number | null }>): RuntimeEmailUsage {
  return {
    messages: rows.length,
    recipients: rows.reduce((sum, row) => sum + Math.max(0, row.recipient_count ?? 0), 0),
  };
}

/**
 * Null when one more message to `recipients` people fits; otherwise the
 * sentence the agent gets back. It names no provider and no internal route:
 * the text lands in the agent's context and from there in front of a person.
 */
export function runtimeEmailLimitError(usage: RuntimeEmailUsage, recipients: number): string | null {
  if (usage.messages + 1 > RUNTIME_EMAIL_MAX_MESSAGES || usage.recipients + recipients > RUNTIME_EMAIL_MAX_RECIPIENTS) {
    return (
      `This agent computer has reached its limit for email sent through Agent OS ` +
      `(${RUNTIME_EMAIL_MAX_MESSAGES} messages or ${RUNTIME_EMAIL_MAX_RECIPIENTS} recipients in 24 hours). ` +
      `Try again later, or send from the agent's own mailbox.`
    );
  }
  return null;
}

/**
 * The bare address in the platform's sender setting (`RESEND_FROM_EMAIL`).
 * The setting holds a whole `From`, `Agent OS <notifications@…>`, because the
 * sign-in, invitation and alert mail send it as it is. An agent's mail puts
 * the agent's own name in front, so it needs the address alone: wrapping the
 * whole setting gave `Sana (Agent OS) <Agent OS <notifications@…>>`, which the
 * mail service refused, so no agent's mail went out. A bare address is used
 * as it is. Null when the setting holds no single valid address.
 */
export function platformSenderAddress(setting: string | null): string | null {
  const value = (setting ?? "").trim();
  const bracketed = /<([^<>]*)>$/.exec(value);
  const address = (bracketed ? bracketed[1] : value).trim();
  return /^[^\s@<>",;:]+@[^\s@<>",;:]+\.[^\s@<>",;:]+$/.test(address) ? address : null;
}

/**
 * The display name in `From`. It is built from an agent's name, which anyone
 * who can edit the agent chooses, and it sits in front of the platform's
 * address: `Support <billing@bank.example>, X` as a name would have made the
 * header read as someone else's address. Anything that can end the name or
 * start an address is dropped.
 */
export function runtimeEmailFromName(agentName: string | null): string {
  const cleaned = (agentName ?? "")
    .replace(/[\u0000-\u001f\u007f<>"\\,;:@[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .trim();
  return cleaned ? `${cleaned} (Agent OS)` : "Agent OS";
}
