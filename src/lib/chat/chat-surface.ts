/**
 * Where a chat turn was sent from, when that is not the chat page itself.
 *
 * `POST /api/chat` stamps it on the turn's run row
 * (`background_agent_runs.metadata.surface`), and
 * `GET /api/chat/sessions/latest` reads it back, so a surface that hosts a
 * private chat finds its own conversation again after a reload — the
 * Projects home's Project Manager dock keeps its history the way a project
 * page's discussion does, apart from the person's other chats with that agent.
 * The Tasks page's New task opens the same dock on its own surface.
 *
 * Pure: shared by the routes and the dock.
 */
export const CHAT_SURFACES = ["projects-dock", "tasks-dock", "specialist-setup"] as const;

export type ChatSurface = (typeof CHAT_SURFACES)[number];

export function parseChatSurface(value: unknown): ChatSurface | null {
  return typeof value === "string" && (CHAT_SURFACES as readonly string[]).includes(value)
    ? (value as ChatSurface)
    : null;
}
