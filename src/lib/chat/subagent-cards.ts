/**
 * Cards a SUBAGENT asked for, read out of its parent's delegation result.
 *
 * An agent with subagents (`subagent_slugs`) hands work over with a Mastra
 * delegation tool named `agent-<slug>` (Sam → `agent-browser-10e49508` for
 * Browser Ben). The subagent's own tool calls never reach the chat as calls:
 * Mastra streams them inside the parent's call as wrapped `tool-output`
 * chunks, which the stream parser drops, and the parent's saved message holds
 * only the `agent-<slug>` call. So when the subagent called a card tool
 * (`browser_request_signin`, `ask_user`…), the tool told it "the card is now
 * showing" and nobody ever saw a card.
 *
 * The delegation result does keep every call the subagent made, though:
 * `{ text, subAgentThreadId, subAgentResourceId, subAgentToolResults: [{
 * toolName, toolCallId, args, result }] }`. Each card already reads only its
 * call's args and result — which agent to save a sign-in for, which question
 * to answer, whose browser to open comes from `agent_slug` / the persisted id
 * in the result — so the chat draws them from there, under the delegation
 * call, live and after a reload alike. What the person does in the card goes
 * back as their next message, to the parent, which hands the work over again.
 *
 * Pure parsing, no React, so the renderer, the activity grouping and the unit
 * test share it.
 */

/** Card tools a person has to act on, drawn when a subagent called them. */
export const SUBAGENT_CARD_TOOLS: ReadonlySet<string> = new Set([
  "browser_request_signin",
  "browser_request_takeover",
  "ask_user",
  "request_connection",
  "request_channel",
  // Only a call that asks the owner to allow a new site is a card
  // (`site_approval` in its result, lib/connections/browser-site-allow.ts);
  // an ordinary fill is not.
  "browser_fill_secret",
]);

/** Is this call one the person has to act on? Every call of a card tool is, but a fill only when it asks. */
function asksThePerson(toolName: string, result: unknown): boolean {
  if (toolName !== "browser_fill_secret") return true;
  let value = result;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return false;
    }
  }
  return isRecord(value) && isRecord(value.site_approval);
}

export type SubagentCardCall = {
  toolName: string;
  toolCallId: string;
  /** The call's args, as the card's `parameters`. */
  parameters: Record<string, unknown>;
  /** The call's result as a JSON string, as a card's `result` prop expects. */
  result: string | undefined;
};

/** Mastra's subagent delegation tools: `agent-<slug>` (never `agent_run`, which is ours). */
export function isSubagentDelegationTool(name: string): boolean {
  return name.startsWith("agent-") && name.length > "agent-".length;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The card calls inside one `agent-<slug>` result, in the order the subagent
 * made them. Empty for any other tool, a result still streaming, or a
 * subagent that asked for nothing.
 */
export function subagentCardCalls(name: string, result: unknown): SubagentCardCall[] {
  if (!isSubagentDelegationTool(name)) return [];
  let value: unknown = result;
  if (typeof value === "string") {
    const text = value.trim();
    if (!text.startsWith("{") || !text.includes("subAgentToolResults")) return [];
    try {
      value = JSON.parse(text);
    } catch {
      return [];
    }
  }
  if (!isRecord(value) || !Array.isArray(value.subAgentToolResults)) return [];
  const calls: SubagentCardCall[] = [];
  for (const entry of value.subAgentToolResults) {
    if (!isRecord(entry)) continue;
    const toolName = typeof entry.toolName === "string" ? entry.toolName : "";
    const toolCallId = typeof entry.toolCallId === "string" ? entry.toolCallId : "";
    if (!SUBAGENT_CARD_TOOLS.has(toolName) || !toolCallId || entry.isError === true) continue;
    const raw = entry.result;
    if (!asksThePerson(toolName, raw)) continue;
    calls.push({
      toolName,
      toolCallId,
      parameters: isRecord(entry.args) ? entry.args : {},
      result: raw === undefined || raw === null ? undefined : typeof raw === "string" ? raw : JSON.stringify(raw),
    });
  }
  return calls;
}
