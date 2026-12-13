import "server-only";

import { serverEnv } from "@/env";
import type { TenantRole } from "@/lib/agents/run-access";
import {
  canReadFilePath,
  resolveWorkspaceAccess,
} from "@/lib/api/workspace-file-access";
import {
  mimeForExtension,
  readAgentWorkspaceFile,
} from "@/lib/api/workspace-file-read";
import {
  commitStagedWorkspaceFile,
  discardStagedWorkspaceFile,
  stageWorkspaceFile,
  workspaceFileRelayEnabled,
  type StagedWorkspaceFile,
} from "@/lib/api/workspace-file-relay";
import { MAX_CHAT_ATTACHMENT_BYTES } from "@/lib/chat/attachment-limits";
import { pickAvailableFilename } from "@/lib/drive/chat-uploads";
import { newDriveObjectLocation } from "@/lib/drive/keys";
import { putObject } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Copy one file out of an agent's workspace into the caller's Drive.
 *
 * Shared by the two user-facing "lift a workspace file into Drive" routes:
 * the composer's "Attach from agent workspace" (`/api/workspace/file/attach`,
 * which lands the copy under `<email>/Chat uploads/<date>/`) and the file
 * preview's "Add to Drive" (`/api/workspace/file/save-to-drive`, where the
 * user picks the destination folder). Both hand this helper an already
 * validated destination folder; it owns everything from there:
 *
 *   1. Access — `resolveWorkspaceAccess` 404s unless the caller may run the
 *      source agent, and scoped members can only lift files from the shared
 *      trees or their own `users/<segment>/` subtree (never another
 *      member's files). Same rule as the preview/download route.
 *   2. Move — the agent computer pushes the bytes to R2 itself, staged under
 *      `relay/` (workspace-file-relay.ts), capped at
 *      MAX_WORKSPACE_FILE_COPY_BYTES. The base64-over-exec read is only the
 *      fallback when that leg fails.
 *   3. Store — a collision-safe filename in the destination, a `pending`
 *      `drive_objects` row, the server-side copy into the Drive key (or the
 *      R2 put on the fallback path), then the flip to `ready`.
 *
 * The copy is a normal Drive object owned by the caller, so sharing it
 * onward is governed by Drive rather than by the source agent's workspace.
 */

/**
 * Ceiling for one copy. Shared with chat attachments so a lifted file can
 * always be attached; also keeps the box-side upload well inside one exec
 * session (~6 MB/s against a ~2 min session cap).
 */
export const MAX_WORKSPACE_FILE_COPY_BYTES = MAX_CHAT_ATTACHMENT_BYTES;

function tooLargeMessage(): string {
  const limitMb = Math.floor(MAX_WORKSPACE_FILE_COPY_BYTES / (1024 * 1024));
  return `file exceeds the ${limitMb} MB limit for copies into Drive`;
}

export type WorkspaceFileCopy = {
  objectId: string;
  parentId: string | null;
  filename: string;
  mimeType: string;
  sizeBytes: number;
};

export type WorkspaceFileCopyResult =
  | { ok: true; copy: WorkspaceFileCopy }
  | { ok: false; status: number; error: string };

export async function copyWorkspaceFileIntoDrive(input: {
  tenant: {
    tenantId: string;
    userId: string;
    userEmail: string | null;
    role: TenantRole;
  };
  agentSlug: string;
  filePath: string;
  /** Destination folder id; `null` lands the copy at the Drive root. */
  parentId: string | null;
}): Promise<WorkspaceFileCopyResult> {
  const { tenant, agentSlug, filePath, parentId } = input;

  const access = await resolveWorkspaceAccess({
    tenantId: tenant.tenantId,
    agentSlug,
    userId: tenant.userId,
    userEmail: tenant.userEmail,
    role: tenant.role,
  });
  if (!access.ok) {
    return { ok: false, status: access.status, error: access.error };
  }
  if (access.scope === "own" && !canReadFilePath(filePath, access.segments)) {
    return {
      ok: false,
      status: 403,
      error: "you can only copy files from your own workspace",
    };
  }

  const filename = filePath.split("/").filter(Boolean).pop() ?? "workspace-file";
  const mimeType = mimeForExtension(filePath);

  // Bytes. Fast path: the agent computer pushes the file to R2 itself (staged
  // under `relay/`, committed into the Drive key once the row exists), so the
  // control plane never holds it. The exec transfer stays as the fallback for
  // when that leg fails — see workspace-file-relay.ts.
  let staged: StagedWorkspaceFile | null = null;
  let legacyBytes: Buffer<ArrayBuffer> | null = null;
  if (workspaceFileRelayEnabled()) {
    const result = await stageWorkspaceFile({
      tenantId: tenant.tenantId,
      agentSlug,
      filePath,
      source: { kind: "file", maxBytes: MAX_WORKSPACE_FILE_COPY_BYTES },
    });
    if (result.ok) {
      staged = result;
    } else if (!result.transport) {
      return {
        ok: false,
        status: result.status,
        error: result.status === 413 ? tooLargeMessage() : result.error,
      };
    } else {
      console.warn(
        `[workspace-file-copy] relay failed for ${agentSlug}:${filePath} (${result.error}); ` +
          "falling back to the exec transfer",
      );
    }
  }
  if (!staged) {
    const file = await readAgentWorkspaceFile(tenant.tenantId, agentSlug, filePath, {
      includeBase64: true,
      maxBytes: MAX_WORKSPACE_FILE_COPY_BYTES,
    });
    if (file.error) {
      if (file.error === "file too large for preview") {
        return { ok: false, status: 413, error: tooLargeMessage() };
      }
      return {
        ok: false,
        status: file.error === "file not found" ? 404 : 400,
        error: file.error,
      };
    }
    legacyBytes = Buffer.from(file.base64 ?? "", "base64");
  }
  const sizeBytes = staged ? staged.size : (legacyBytes?.length ?? 0);

  const env = serverEnv();
  const admin = supabaseAdmin();
  const finalFilename = await pickAvailableFilename(
    tenant.tenantId,
    parentId,
    filename,
  );

  // The key is decided with the id, before the insert (keys.ts says why).
  // This path used to hold the placeholder for the whole copy below, and
  // kept it for good when the copy failed.
  const { id: objectId, key } = newDriveObjectLocation(tenant.tenantId);
  const insert = await admin
    .from("drive_objects")
    .insert({
      id: objectId,
      tenant_id: tenant.tenantId,
      parent_id: parentId,
      kind: "file",
      filename: finalFilename,
      mime_type: mimeType,
      size_bytes: sizeBytes,
      r2_bucket: env.r2Bucket,
      r2_key: key,
      owner_user_id: tenant.userId,
      origin: "user_upload",
      visibility: "tenant",
      status: "pending",
    })
    .select("id, filename")
    .single<{ id: string; filename: string }>();
  if (insert.error || !insert.data) {
    if (staged) await discardStagedWorkspaceFile(staged);
    if (insert.error?.code === "23505") {
      return {
        ok: false,
        status: 409,
        error: "a file with this name already exists in that folder",
      };
    }
    return {
      ok: false,
      status: 500,
      error: insert.error?.message ?? "failed to reserve drive row",
    };
  }

  if (staged) {
    const committed = await commitStagedWorkspaceFile(staged, key);
    if (!committed.ok) {
      // Leave the row pending (same terminal state as an abandoned browser
      // upload — the Drive UI already renders it as incomplete).
      return {
        ok: false,
        status: committed.status,
        error:
          committed.status === 409
            ? committed.error
            : `failed to store the file copy: ${committed.error}`,
      };
    }
  } else {
    if (!legacyBytes) {
      return { ok: false, status: 500, error: "no bytes to store" };
    }
    try {
      await putObject(key, legacyBytes, { contentType: mimeType });
    } catch (error) {
      // Leave the row pending (same terminal state as an abandoned browser
      // upload — the Drive UI already renders it as incomplete).
      const message = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        status: 502,
        error: `failed to store the file copy: ${message}`,
      };
    }
  }

  const { error: readyError } = await admin
    .from("drive_objects")
    .update({ status: "ready" })
    .eq("tenant_id", tenant.tenantId)
    .eq("owner_user_id", tenant.userId)
    .eq("id", objectId);
  if (readyError) {
    return { ok: false, status: 500, error: readyError.message };
  }

  return {
    ok: true,
    copy: {
      objectId,
      parentId,
      filename: insert.data.filename,
      mimeType,
      sizeBytes,
    },
  };
}
