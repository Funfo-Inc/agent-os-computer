import {
  artifactAnchorKey,
  type ArtifactAnchorKind,
} from "@/lib/projects/artifact-anchors";

/**
 * The Mastra memory resource each background-run surface stores its thread
 * under.
 *
 * A background run executes in a `chat_sessions` row that has no owner — the
 * conversation belongs to a feed group, a project topic, an artifact's
 * discussion, a task's discussion or an app action, not to a person. The
 * runtime keeps one memory thread per `(threadId, resource)`, so these
 * strings are what the *reader* of a run transcript has to address the
 * runtime with too, not just the writer that started the run
 * (`src/lib/chat/surface-session-access.ts`).
 *
 * They live here, apart from the surfaces that produce them, so the two sides
 * can't drift: a reader that guesses the format renders an empty transcript
 * and no error, which is exactly the failure this module exists to prevent.
 * Pure string helpers — no I/O, importable from anywhere.
 */

/**
 * A resource id is not only a storage key: the agent framework attaches the
 * run's resource to EVERY model call as an `x-resource-id` header (its
 * server-side memory enrichment, which we don't use). A header value has to be
 * a ByteString — every character U+0000–U+00FF — and the check runs while the
 * provider request is being *built*, upstream of any fetch we control. So an
 * out-of-range character doesn't degrade the call, it throws out of the agent
 * loop and fails the whole run before the model is ever reached.
 *
 * Two of the surfaces below embed user-chosen text rather than a uuid: an
 * artifact's ref and an app's path. Artifact refs are slugified with UNICODE
 * `\p{L}\p{N}` (artifact-anchors.ts), so a database table titled `ToDoリスト`
 * mints the ref `todoリスト` — an ordinary thing for a Japanese workspace to
 * own, and on 2026-09-14 enough to make every agent mention in that table's
 * discussion die with `Cannot convert argument to a ByteString…` and no reply.
 *
 * Percent-encoding the out-of-range characters keeps the id unique, stable and
 * reversible, and leaves every ASCII id — which is all of them today except
 * these — byte-for-byte what it was. Applied to the whole id rather than the
 * embedded part so no future surface can reintroduce the bug by interpolating
 * something new.
 *
 * It has to happen HERE, at the single point both sides share, and not at the
 * writer: the runtime refuses a thread whose stored resource differs from the
 * one presented (403, `server.ts`), and the transcript reader addresses the
 * runtime with the same string. Encoding anywhere else would split the two.
 */
function headerSafe(resource: string): string {
  if (!/[^\u0000-\u00FF]/u.test(resource)) return resource;
  return resource.replace(/[^\u0000-\u00FF]/gu, (char) =>
    // `u` iterates by code point, so an astral character encodes whole.
    Array.from(new TextEncoder().encode(char))
      .map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, "0")}`)
      .join(""),
  );
}

export function feedMemoryResource(channelId: string): string {
  return headerSafe(`feed_channel:${channelId}`);
}

export function topicMemoryResource(topicId: string): string {
  return headerSafe(`project_topic:${topicId}`);
}

export function artifactMemoryResource(
  projectId: string,
  kind: ArtifactAnchorKind,
  ref: string,
): string {
  return headerSafe(`project_artifact:${projectId}:${artifactAnchorKey(kind, ref)}`);
}

export function ticketMemoryResource(ticketId: string): string {
  return headerSafe(`task_ticket:${ticketId}`);
}

/** A conversation in a client's chat app (docs/client-api.md), by its `client_conversations` id. */
export function clientConversationMemoryResource(conversationId: string): string {
  return headerSafe(`client_conversation:${conversationId}`);
}

export function appActionMemoryResource(projectId: string, appPath: string): string {
  return headerSafe(`app_action:${projectId}:${appPath}`);
}
