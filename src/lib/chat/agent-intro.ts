/**
 * The Talent pool's Chat lands on the agent page with `?intro=1`. If the
 * person has no prior conversation with the agent, the page pins the visible
 * Self introduction command in the composer. It never sends automatically.
 * The same command is available from the slash menu in any conversation.
 */

/** Query param the Talent pool adds to the agent's chat URL. */
export const AGENT_INTRO_PARAM = "intro";

/** English canonical prompt, translated alongside the other slash commands. */
export const AGENT_INTRO_INSTRUCTION =
  "Introduce yourself in a few short sentences: your name, what you do, and two or three concrete things I can ask you for. Explain any setup still needed before you can help, such as a sign-in, a connection, or details you need from me, and guide me through the first step. If everything is ready, ask what I'd like to start with. Follow any relevant introduction or setup guidance in your instructions. Reply in the language this message is written in.";

/** Only prefill for a runner who has no conversation with this agent yet. */
export function needsAgentIntro(input: { canRun: boolean; hasConversation: boolean }): boolean {
  return input.canRun && !input.hasConversation;
}
