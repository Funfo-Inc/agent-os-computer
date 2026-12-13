// Reading one of a chat's attachments from the copy staged on disk
// (attachment-staging.ts: `users/<user>/workspace/<thread>/attachments/<id>/<file>`).
//
// Shared by the steps that hand a model a file's bytes at the provider
// boundary: PDFs (native-pdf-input.ts) and, in the local edition, pictures
// (local-attachment-bytes.ts). The manifest entry names a path, and a path is
// only read when it lands inside that entry's own bucket for this person and
// this chat, also after symlinks are followed. A path into another person's or
// another chat's files is never read.

import { open } from "node:fs/promises";
import { join, relative, sep } from "node:path";

import type { RawAttachmentRecord } from "./attachment-staging.js";
import { sanitizeWorkspaceSegment } from "./config.js";
import { landingPath, resolveContainedWorkspacePath } from "./tools/common.js";
import { runInWorkspaceScope, workspaceScopeFor } from "./workspace-scope.js";

type ContextReader = Parameters<typeof workspaceScopeFor>[0];

export type StagedRead =
  | { ok: true; bytes: Buffer }
  /** `size` is set when the file is there but larger than `maxBytes`. */
  | { ok: false; size?: number };

export async function readStagedAttachment(input: {
  /** `<data root>/agents/<slug>`. */
  agentRoot: string;
  identity: { workspaceUser: string; threadId: string };
  requestContext: ContextReader;
  attachment: Pick<RawAttachmentRecord, "drive_object_id" | "staged_path">;
  maxBytes: number;
}): Promise<StagedRead> {
  const { agentRoot, identity, requestContext, attachment, maxBytes } = input;
  if (!attachment.staged_path || !identity.threadId) return { ok: false };
  const bucket = join("users", identity.workspaceUser, "workspace", identity.threadId,
    "attachments", sanitizeWorkspaceSegment(attachment.drive_object_id, "unknown"));
  try {
    const path = runInWorkspaceScope(workspaceScopeFor(requestContext), () =>
      resolveContainedWorkspacePath(agentRoot, attachment.staged_path!));
    const landed = relative(join(landingPath(agentRoot), bucket), landingPath(path));
    if (!landed || landed.startsWith(`..${sep}`) || landed === ".." || landed.startsWith(sep)) return { ok: false };
    const file = await open(path, "r");
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size <= 0) return { ok: false };
      if (info.size > maxBytes) return { ok: false, size: info.size };
      // Bounded read also handles a file growing after stat.
      const buffer = Buffer.alloc(Math.min(info.size + 1, maxBytes + 1));
      let count = 0;
      while (count < buffer.length) {
        const read = await file.read(buffer, count, buffer.length - count, count);
        if (!read.bytesRead) break;
        count += read.bytesRead;
      }
      if (count !== info.size) return { ok: false };
      return { ok: true, bytes: buffer.subarray(0, count) };
    } finally {
      await file.close();
    }
  } catch {
    // Not staged, staged elsewhere, or unreadable.
    return { ok: false };
  }
}
