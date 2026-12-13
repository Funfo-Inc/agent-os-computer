/**
 * The 409 body `currentTenant()` returns when the caller belongs to no agent
 * computer at all — a fresh invitee who hasn't accepted yet, or someone whose
 * last one was deleted.
 *
 * The inbox hook matches on it to show an empty list instead of an error card,
 * because that inbox is exactly where a fresh invitee's pending invitation
 * lives (the invite email and the onboarding modal both send them there). The
 * server and the matcher share this module: #800 reworded the server string on
 * its own ("no workspace" → "no agent computer") and every invitee after it
 * saw "Couldn't load notifications" in place of the invitation they needed.
 *
 * Dependency-free so the client hook can import it.
 */
export const NO_AGENT_COMPUTER_ERROR =
  "no agent computer — accept an invitation or create one before using this surface";

export function isNoAgentComputerError(message: string | null | undefined): boolean {
  if (!message) return false;
  const normalized = message.trim().toLowerCase();
  return (
    normalized === NO_AGENT_COMPUTER_ERROR ||
    // `workspaceForRootRedirect()` and pre-#800 deployments phrase it this way.
    normalized.startsWith("no workspace")
  );
}
