/**
 * The `background_agent_runs.trigger_kind` values that are a member's own chat
 * turn, not work the agent ran by itself. Every chat turn opens a run row, so
 * the table holds both; these are the ones that belong to a chat.
 *
 * - `chat` and `copilotkit`: a message someone sent the agent.
 * - `process_follow_up`: the agent coming back in that person's chat when a
 *   long run finished (src/lib/chat/process-follow-up.ts).
 *
 * An agent's Run history lists everything else (task runs, project
 * discussions, app actions, mentions): a chat turn has its home in that
 * person's chat, a busy agent's chats would bury what it ran by itself, and
 * listing them would show each chat's title to everyone who can run the agent. The Audit overview counts failures by the same split, so
 * a failure it counts as a background run is one Run history shows.
 */
export const FOREGROUND_TRIGGER_KINDS = ["chat", "copilotkit", "process_follow_up"] as const;

export function isForegroundTriggerKind(kind: string | null | undefined): boolean {
  return (FOREGROUND_TRIGGER_KINDS as readonly string[]).includes(kind ?? "");
}
