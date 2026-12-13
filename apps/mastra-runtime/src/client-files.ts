// Files in a conversation that happens in another app (the client API,
// docs/client-api.md). The people there have no Agent OS account, so a link
// to one of our pages is no use to them: the control plane turns what an
// agent links under its reply (`file_link`, `html_link`) into a file of that
// reply, which the other app downloads and shows as its own attachment.

type ContextReader = { get?: (key: string) => unknown } | undefined;

/**
 * Set by the control plane on such a turn (`CLIENT_FILES_CONTEXT_KEY` in
 * src/lib/client-api/file-rules.ts), for an agent computer from 0.307.0.
 */
export const CLIENT_FILES_CONTEXT_KEY = "client_files";

/** Does what this turn links reach its readers as a file attached to the reply? */
export function attachesReplyFiles(requestContext: ContextReader): boolean {
  return requestContext?.get?.(CLIENT_FILES_CONTEXT_KEY) === "1";
}

/**
 * What a link made on such a turn is recorded under, in place of the chat
 * platform (`CLIENT_FILES_PLATFORM` in src/lib/client-api/file-rules.ts). The
 * control plane hands a client only links recorded this way, made by the
 * replying agent during the turn: a link from anywhere else on this agent
 * computer never becomes a client's file, whatever button points at it.
 */
export const CLIENT_FILES_PLATFORM = "agentos-client";

/** Pictures an agent may attach there. No SVG: it can carry a script. */
export const REPLY_PICTURE_PATH_RE = /\.(png|jpe?g|webp|gif)$/i;

/** What the agent is told once its file or page is under the reply. */
export const REPLY_FILE_ATTACHED_NOTE =
  "It is attached to your reply as a file: the people in this conversation get it as a download in their own app. Say in your reply what you attached. Don't paste a URL, and don't say who can open it or when it expires.";

/** What `html_link_visibility` answers there: nobody is handed a link, so there is none to open up. */
export const REPLY_FILE_NO_LINK_NOTE =
  "In this conversation a file or page reaches people as an attachment in their own app, not as a link, so there is no link to make public or members-only. If they did not get it, attach it again.";

/** What it is told when the reply already carries as many attachments and buttons as it can. */
export const REPLY_FILE_NOT_ATTACHED_NOTE =
  "It could not be attached: this reply already carries as many files and buttons as it can. Don't paste the URL, which nobody in this conversation can open. Say which file is missing and offer to send it in your next reply.";
