/**
 * Who may open a file through the attachment preview
 * (`/api/chat/attachments/<id>/preview`). Pure: the lookups live in
 * `attachment-preview-access.ts`.
 *
 * The preview used to ask one thing: is the caller a member of the file's
 * agent computer. A file's id was therefore enough for any member, an embed
 * account included, to open it, and it kept working after a conversation or a
 * folder stopped being shared. Ids are random, so it took a leaked one; a
 * leaked id is exactly what an access rule is for.
 *
 * A preview is now tied to where the file is shown. In order, cheapest first:
 *
 *  1. `owner`         the file is the caller's own.
 *  2. `agent`         an agent received or made it, and the caller can use
 *                     that agent: what its channel and run conversations
 *                     already show (`belongsToConversation` in the messages
 *                     route).
 *  3. `conversation`  it is attached to a conversation the caller can open.
 *  4. `drive`         Drive sharing lets the caller read it.
 *  5. `project`       it is a picture or a video, and the caller is in a
 *                     Project with its owner, or with the agent that made or
 *                     received it. A Page embeds those by id (`drive:<id>`,
 *                     `video:<id>`) and its body lives on the agent computer,
 *                     so the Page itself is not read here: the Projects they
 *                     share stand in for it.
 *  6. `post`          its owner, or the agent that made it, posted it in a
 *                     group, a Project discussion or a ticket the caller can
 *                     see. Someone else typing the id into a message does not
 *                     count: that would turn any group into a way around the
 *                     rule.
 *
 * A personal onboarding file stays its owner's alone (rule 1 only).
 */

export type PreviewFile = {
  id: string;
  ownerUserId: string | null;
  ownerAgentId: string | null;
  origin: string | null;
  mimeType: string | null;
  /** A personal onboarding file: never shown to anyone but its owner. */
  onboarding: boolean;
};

export type PreviewReason = "owner" | "agent" | "conversation" | "drive" | "project" | "post";

/** The lookups, each asked only when the cheaper ones before it said no. */
export type PreviewProbes = {
  canUseItsAgent(): Promise<boolean>;
  inConversationCallerCanOpen(): Promise<boolean>;
  driveShared(): Promise<boolean>;
  inProjectWithOwnerOrAgent(): Promise<boolean>;
  postedWhereCallerCanSee(): Promise<boolean>;
};

/** Pictures and videos are what a Project Page embeds by Drive id. */
export function isPageMedia(mimeType: string | null): boolean {
  const type = (mimeType ?? "").toLowerCase();
  return type.startsWith("image/") || type.startsWith("video/");
}

/**
 * Whether a file with an agent on it follows that agent's audience.
 *
 * Media a chat channel delivered always does: it belongs to the agent's
 * channel conversations, whoever was picked to own the Drive row. A file the
 * agent made does only when it belongs to the agent's own owner: one made in
 * another member's conversation with a shared agent is that member's, not
 * something everyone who can use the agent may open.
 */
export function followsItsAgent(file: PreviewFile, agentOwnerUserId: string | null): boolean {
  if (!file.ownerAgentId) return false;
  if (file.origin === "channel_inbound") return true;
  return Boolean(file.ownerUserId) && file.ownerUserId === agentOwnerUserId;
}

/** Whether a message naming the file was written by the one entitled to share it. */
export function postedByItsOwner(
  post: { authorId: string | null; agentId: string | null },
  file: PreviewFile,
): boolean {
  if (post.authorId && file.ownerUserId && post.authorId === file.ownerUserId) return true;
  return Boolean(post.agentId) && Boolean(file.ownerAgentId) && post.agentId === file.ownerAgentId;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The `LIKE` pattern that finds a message carrying the file's token
 * (`<file:<id>|name>`, lib/discussion/file-tokens.ts). Null for anything that
 * is not a plain id, so nothing but hex and hyphens ever reaches the pattern.
 */
export function fileTokenLikePattern(objectId: string): string | null {
  const id = objectId.toLowerCase();
  return UUID_RE.test(id) ? `%<file:${id}%` : null;
}

export async function previewReason(
  file: PreviewFile,
  callerUserId: string,
  probes: PreviewProbes,
): Promise<PreviewReason | null> {
  if (file.ownerUserId && file.ownerUserId === callerUserId) return "owner";
  if (file.onboarding) return null;
  if (file.ownerAgentId && (await probes.canUseItsAgent())) return "agent";
  if (await probes.inConversationCallerCanOpen()) return "conversation";
  if (await probes.driveShared()) return "drive";
  if (isPageMedia(file.mimeType) && (file.ownerUserId || file.ownerAgentId) && (await probes.inProjectWithOwnerOrAgent())) {
    return "project";
  }
  if (await probes.postedWhereCallerCanSee()) return "post";
  return null;
}
