import type { LocalProviderState } from "./providers";

/**
 * Specialists the Mac app adds by itself, from what is on the Mac.
 *
 * The owner's rule (2026-11-24): a Mac that has a coding tool starts with the
 * agent that runs it. Claude Code Cody for Claude Code, Codex Ada for Codex,
 * whichever model the person chooses for their agents.
 *
 * "Has" differs in one way, because the two get their sign-in differently
 * (docs/coding-tool-sign-in.md):
 *
 * - Cody runs Claude Code on the agent computer, which keeps a sign-in of its
 *   own. The Mac's Claude Code sign-in is not used, so installed is enough, in
 *   any state: signed out, or not answering, is still a person who uses Claude
 *   Code. Being added is not being ready: the person connects Claude once on
 *   Cody's chat page before its first job.
 * - Ada's `codex` runs on the sign-in of the Codex on the Mac, with nothing to
 *   connect. So the Mac has to be signed in to a ChatGPT plan there, or Ada
 *   would be introduced as an agent that cannot work yet. A person who signs
 *   in later adds Ada from Talent, or by choosing the plan for their agents
 *   (`codex-specialist-auto-enable.ts`).
 */
export const CODY_TEMPLATE_SLUG = "claude-code";
export const ADA_TEMPLATE_SLUG = "codex";

export function macCallsForCody(claudeCode: { state: LocalProviderState } | null | undefined): boolean {
  return Boolean(claudeCode) && claudeCode!.state !== "not-installed";
}

export function macCallsForAda(codex: { state: LocalProviderState } | null | undefined): boolean {
  return codex?.state === "plan";
}

/** What the welcome is told about a specialist it asked for. */
export type StarterSpecialistAnswer =
  | { status: "installing" | "already"; slug: string }
  | { status: "skipped"; reason: string }
  | { status: "failed"; error: string };

/** Whether the welcome can introduce it: it is there, or it is on its way. */
export function starterIsOnTheWay(answer: StarterSpecialistAnswer | null | undefined): boolean {
  if (!answer) return false;
  if (answer.status === "installing" || answer.status === "already") return true;
  // Someone else's click is already adding it.
  return answer.status === "skipped" && answer.reason === "install-in-flight";
}
