/**
 * Which Agent OS this agent computer belongs to: Agent OS Cloud, or the Agent
 * OS app on a person's own computer (the local edition, `local/README.md`).
 *
 * Both run this same image, and until 0.321.0 nothing inside it said which
 * one it was. The product map every agent carries (the `agent-os-platform`
 * skill) describes the cloud, so an agent on someone's Mac could offer to
 * invite a teammate, share a Drive folder or connect a phone line, none of which
 * exist there, or say a file "went to cloud storage" when Drive there is a
 * folder on that Mac.
 *
 * The local edition says so with `AGENT_OS_EDITION=local` on the container
 * (`local/up.sh`, and `Stack.swift` in the Mac app). Anything else is the
 * cloud, so a cloud computer needs no new setting and an older local start
 * script only loses the note.
 */
export type AgentOsEdition = "cloud" | "local";

export const EDITION_ENV = "AGENT_OS_EDITION";

export function editionFromEnv(value: string | undefined | null): AgentOsEdition {
  return value?.trim().toLowerCase() === "local" ? "local" : "cloud";
}

/**
 * The line a local edition's agents get in their per-turn
 * `Agent computer context` block. It carries the facts an agent would
 * otherwise get wrong in an ordinary reply, and points at the skill's section
 * for the screens. It names no framework or provider, and says "computer",
 * not "Mac": a local edition also runs under Docker on other machines.
 */
export const LOCAL_EDITION_NOTE =
  "- edition: the Agent OS app on the person's own computer, not Agent OS Cloud. One person uses this agent computer, and everything on it stays on that computer, Drive included: call it Drive, never the cloud or cloud storage. There are no other members, so nothing here can be shared with or sent to teammates, and this agent computer works only while the app is open. Other members, sharing, an agent computer that is always on, and chat apps that need a public address (LINE, Teams, iMessage, email, phone calls) are part of Agent OS Cloud: say so instead of offering them. Before you describe a screen or a setting, read \"On the person's own computer\" in the `agent-os-platform` skill.";

/** The edition's part of the per-turn context, or null where there is nothing to say (the cloud). */
export function editionContext(edition: AgentOsEdition): string | null {
  return edition === "local" ? `Agent computer context:\n${LOCAL_EDITION_NOTE}` : null;
}
