/**
 * Maximum size of a single chat attachment.
 *
 * Enforced in two places that must agree: the chat composer UI (which blocks the file before it ever leaves the browser) and the
 * `POST /api/chat/attachments` route (the server-side 413 guard). This is a
 * plain constant — no `server-only`/`use client` — so both the client
 * composers and the route handler import the same value.
 *
 * Kept in lockstep with the runtime's staging threshold (`MAX_STAGE_BYTES` in
 * `apps/mastra-runtime/src/attachment-staging.ts`): anything a user can upload
 * must also be small enough to stage into the workspace and read, otherwise
 * the agent hits the confusing "too large and not staged" path. When you bump
 * one, bump the other.
 */
export const MAX_CHAT_ATTACHMENT_BYTES = 150 * 1024 * 1024;

/**
 * Max files a single chat turn can carry.
 *
 * Enforced in the composer (`useComposerAttachments` rejects an over-limit
 * drop/pick outright) and re-asserted server-side in `parseAttachmentIds`
 * (`src/lib/chat/attachments.ts`) as a runaway-client backstop. Both import
 * this constant so the ceiling can't drift.
 */
export const MAX_CHAT_ATTACHMENTS = 15;

/**
 * What the chat composer accepts as an attachment. Shared by the
 * composer file filter and the hidden file input's `accept` attribute so
 * the OS picker and drag-drop agree on the same set.
 */
export const CHAT_ATTACHMENT_ACCEPT = [
  "image/*",
  "application/pdf",
  "text/plain",
  "text/csv",
  "text/markdown",
  // HTML is read as text by the agent (text/* is inlined server-side). Some
  // browsers report an empty MIME for `.html`/`.htm`, so list the extensions
  // too — same belt-and-suspenders matching as `.zip` below.
  "text/html",
  ".html",
  ".htm",
  "application/json",
  "application/xml",
  // Zip: the agent's sandbox can `unzip` these from the staged workspace path.
  // The `.zip` extension is the reliable matcher — browsers report the MIME
  // inconsistently (`application/zip` on macOS, `application/x-zip-compressed`
  // on Windows, often empty), so we list the common MIME variants.
  ".zip",
  "application/zip",
  "application/x-zip-compressed",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/msword",
  "application/vnd.ms-excel",
  "application/vnd.ms-powerpoint",
  // Recordings, for meeting minutes and voice memos: the agent transcribes the
  // staged file with `transcribe_meeting` / `transcribe_audio`. Extensions too,
  // because browsers report audio MIME types inconsistently (`audio/x-m4a`,
  // `audio/mp4`, or nothing for `.m4a`).
  "audio/*",
  ".m4a",
  ".mp3",
  ".wav",
  ".aac",
  ".ogg",
  ".opus",
  ".flac",
  ".weba",
  // Video, for the agents that post or edit clips (YouTube, X, LinkedIn) and
  // for recorded meetings: staged like any file, and `transcribe_meeting`
  // reads mp4 / mov too. Extensions for browsers that report no MIME.
  "video/*",
  ".mp4",
  ".mov",
  ".m4v",
  ".webm",
].join(",");
