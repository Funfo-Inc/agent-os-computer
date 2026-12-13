/**
 * Dispatched when an agent's stored configuration may have changed: a save in
 * the app, or a tool an agent ran in chat. Listeners re-read what they show of
 * agents: the roster (`useRuntimeAgents`, `useChatRuntimeAgents`), one agent's
 * full row (`useAgentDetail`), and the skill details behind the composer's `$`
 * menu (`useComposerSkills`).
 */
export const AGENT_SAVED_EVENT = "agent-os:agent-saved";

/**
 * Tool ids whose successful completion changes an agent's row or the skill
 * library, so the chat should treat one like a save made in the app.
 *
 * `self_update` is the one `/create-skill` ends on: `skill_upsert` only saves
 * the skill, and the agent then attaches it to itself. Without it here the new
 * skill was missing from the `$` menu until the page was reloaded.
 */
const AGENT_MUTATING_TOOL_NAMES: ReadonlySet<string> = new Set([
  "agent_create",
  "agent_update",
  "agent_share",
  "self_update",
  "skill_upsert",
  "skill_file_edit",
]);

export function isAgentMutatingTool(toolName: string): boolean {
  return AGENT_MUTATING_TOOL_NAMES.has(toolName);
}

export function notifyAgentSaved(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(AGENT_SAVED_EVENT));
}
