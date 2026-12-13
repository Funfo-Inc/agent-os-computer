// Which of an agent's tools a realtime VOICE session is allowed to call.
//
// This exists because the realtime lane does not run our streaming pipeline.
// In an ordinary turn, a tool declaring `requireApproval` suspends the run and
// the user approves it from a card. A realtime session has no pipeline and no
// card: whatever tool list we hand the model, it invokes directly the moment it
// decides to. So the gate cannot travel with the tool — it has to be applied
// HERE, by not offering the tool at all.
//
// Failing closed matters more than usual on this lane. On a phone call there is
// no transcript to review afterwards, no undo, and often no second person; an
// irreversible action that "just happened" is the worst possible outcome. So
// the rule is deny-by-default for anything we cannot prove is safe, and the
// model is told (in the session instructions) to ask the user to finish the
// action in the web app instead.

/** The shape we need off a tool; deliberately structural so tests need no Mastra. */
export type VoiceToolLike = {
  description?: string;
  requireApproval?: unknown;
  execute?: unknown;
  /** Set by Mastra's execution-time conversion when a tool declares a suspend schema. */
  hasSuspendSchema?: unknown;
};

/**
 * Tool ids a voice session may never call regardless of approval metadata.
 *
 * `requireApproval` catches the tools that declare it (today `phone_call`; no
 * built-in workspace tool does since workspace.ts removed the delete and
 * execute_command gates), but two other categories are unsafe on this lane for
 * reasons the metadata does not express:
 *
 *   - **Tools whose whole purpose is a suspend/resume round trip.** `ask_user`
 *     and the Lark auth confirm step park a run waiting for a UI interaction
 *     that a caller on a phone cannot perform. They would hang the call.
 *   - **Externally visible side effects.** A misheard word on a noisy line
 *     should not be able to send mail or push a message to a customer. These
 *     are exactly the tools `agent_assessment` already blocks for the same
 *     "a mistake here is visible to someone else" reason (see tools.ts).
 */
export const VOICE_BLOCKED_TOOL_IDS: ReadonlySet<string> = new Set([
  // Suspend/resume shapes — nothing on a call can resolve them.
  "ask_user",
  "lark_auth_confirm",
  // The in-chat connect and channel-setup cards are UI interactions a caller
  // on a phone cannot perform — same reasoning as ask_user.
  "request_connection",
  "request_channel",
  "talent_offer",
  // Externally visible writes.
  "send_email",
  "line_notify",
  "line_rich_menu",
  "freee_receipt_upload",
  "gbp_reply_review",
  "gbp_post",
  "gbp_update_listing",
  "gbp_add_photo",
  "gbp_delete",
  // Core's generic channel tools, which arrive with the execution roster on
  // channel-bound agents. They act on a chat message resolved from the channel
  // request context — which a voice call does not carry — and a reaction that
  // did resolve would be a write someone else sees. Both reasons to withhold.
  "add_reaction",
  "remove_reaction",
]);

export type VoiceToolDecision = {
  /** Tools the session may offer the model. */
  allowed: Record<string, VoiceToolLike>;
  /** Tool ids withheld, for the log and for the session instructions. */
  withheld: string[];
};

/**
 * True when a tool must not be exposed to a realtime voice session.
 *
 * `requireApproval` is truthy-checked rather than compared to `true` because
 * core also accepts a FUNCTION (`requireApproval: async ({...}) => boolean`) —
 * a conditional gate. We cannot evaluate that predicate here without the call's
 * arguments, and "sometimes needs approval" is not a safe thing to hand a lane
 * that cannot approve, so any declaration at all withholds the tool.
 */
export function isBlockedForVoice(toolId: string, tool: VoiceToolLike | undefined): boolean {
  if (VOICE_BLOCKED_TOOL_IDS.has(toolId)) return true;
  if (tool?.requireApproval != null && tool.requireApproval !== false) return true;
  // Execution-time conversion stamps `hasSuspendSchema` on any tool that can
  // suspend. Suspension parks the run waiting for a resume that no one on a
  // phone can deliver — the same reason `ask_user` is on the id deny-list,
  // caught here for tools we do not know by name.
  if (tool?.hasSuspendSchema) return true;
  return false;
}

/**
 * Split an agent's tool roster into what a voice session may call and what it
 * may not. Tools with no `execute` are dropped as well — the realtime API would
 * emit a function call we could never answer, leaving the model waiting mid-call.
 */
export function selectVoiceTools(
  tools: Record<string, VoiceToolLike | undefined> | undefined,
): VoiceToolDecision {
  const allowed: Record<string, VoiceToolLike> = {};
  const withheld: string[] = [];
  for (const [id, tool] of Object.entries(tools ?? {})) {
    if (!tool) continue;
    if (isBlockedForVoice(id, tool)) {
      withheld.push(id);
      continue;
    }
    if (typeof tool.execute !== "function") {
      withheld.push(id);
      continue;
    }
    allowed[id] = tool;
  }
  return { allowed, withheld: withheld.sort() };
}

/**
 * The sentence appended to a voice session's instructions so the model knows
 * why a capability it normally has is missing, and what to say instead. Without
 * this it improvises — usually by claiming it did the thing.
 */
export function withheldToolsInstruction(withheld: string[]): string {
  if (withheld.length === 0) return "";
  return [
    `\n\nOn this voice call the following tools are unavailable: ${withheld.join(", ")}.`,
    "They need a confirmation step that cannot be shown during a call.",
    "If the user asks for one of them, say plainly that you can't complete that action over voice",
    "and that they should finish it from the Agent OS app. Never claim you have done it.",
  ].join(" ");
}
