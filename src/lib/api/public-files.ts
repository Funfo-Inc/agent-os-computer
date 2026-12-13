import "server-only";

import { randomBytes, randomUUID } from "node:crypto";
import { deleteObject, headObject, listObjects } from "@/lib/r2/client";
import { loadCloudStorage } from "@/lib/storage/cloud-usage";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import type { TenantRole } from "@/lib/agents/run-access";
import { resolveWorkspaceAccess } from "./workspace-file-access";
import { commitStagedWorkspaceFile, discardStagedWorkspaceFile, stageWorkspaceFile } from "./workspace-file-relay";
import { canPublishFilePath, PUBLIC_FILE_MAX_BYTES, validPublicFileId } from "./public-files-helpers";

export type FilePublication = Database["public"]["Tables"]["workspace_file_publications"]["Row"];
export type FilePublisher = { tenantId: string; userId: string; userEmail: string | null; role: TenantRole };
export type FileSource = { agent: string; path: string };

export class FilePublicationError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function ownedQuery(tenant: FilePublisher, source: FileSource) {
  return supabaseAdmin().from("workspace_file_publications").select("*")
    .eq("tenant_id", tenant.tenantId).eq("owner_user_id", tenant.userId)
    .eq("agent_slug", source.agent).eq("path", source.path);
}

export async function ownedFilePublication(tenant: FilePublisher, source: FileSource): Promise<FilePublication | null> {
  const { data, error } = await ownedQuery(tenant, source).maybeSingle();
  if (error) throw new FilePublicationError(503, "File sharing is temporarily unavailable.");
  return data;
}

/** Only this small projection reaches the client. Never return the R2 key or
 * a signed bucket URL: that would bypass the capability's revocation check. */
export function filePublicationInfo(row: FilePublication | null) {
  return row && { publicId: row.public_id, filename: row.filename, sizeBytes: row.size_bytes, updatedAt: row.updated_at };
}

async function removeSnapshot(key: string): Promise<void> {
  await deleteObject(key).catch(error => {
    // The orphan sweep retries; a revoked row can never serve these bytes.
    console.error("[public-files] Snapshot cleanup failed", { key, error });
  });
}

/** POST creates, PUT replaces only the explicitly selected publication.
 * Every attempt uses a new immutable key. A losing update cannot overwrite a
 * winner, and an in-flight update cannot resurrect a stopped share. */
export async function publishWorkspaceFile(tenant: FilePublisher, source: FileSource, expectedPublicId?: string): Promise<FilePublication> {
  const access = await resolveWorkspaceAccess({ ...tenant, agentSlug: source.agent });
  if (!access.ok) throw new FilePublicationError(access.status, "File not found.");
  if (!canPublishFilePath(source.path, access.segments)) {
    throw new FilePublicationError(403, "Only files in your own file area can be shared publicly.");
  }
  const previous = await ownedFilePublication(tenant, source);
  if (expectedPublicId ? previous?.public_id !== expectedPublicId : Boolean(previous)) {
    throw new FilePublicationError(409, "Sharing changed. Reopen Share and try again.");
  }
  const usage = await loadCloudStorage(tenant.tenantId);
  if (usage.usedBytes === null) throw new FilePublicationError(503, "Cloud storage usage is temporarily unavailable.");

  const staged = await stageWorkspaceFile({
    tenantId: tenant.tenantId, agentSlug: source.agent, filePath: source.path,
    source: { kind: "file", maxBytes: PUBLIC_FILE_MAX_BYTES },
    confinedTo: source.path.split("/").slice(0, 2).join("/"),
  });
  if (!staged.ok) {
    throw new FilePublicationError(staged.status, staged.status === 413
      ? "Public snapshots must be 25 MB or smaller."
      : "Could not read this file. Try again when the agent computer is ready.");
  }
  if (!Number.isSafeInteger(staged.size) || staged.size < 0 || staged.size > PUBLIC_FILE_MAX_BYTES) {
    await discardStagedWorkspaceFile(staged);
    throw new FilePublicationError(413, "Public snapshots must be 25 MB or smaller.");
  }
  // The allowance is the existing soft cloud-storage cap. Replacing a
  // snapshot consumes only the difference; in-flight transfers are temporary.
  if (usage.usedBytes - (previous?.size_bytes ?? 0) + staged.size > usage.capGb * 1024 ** 3) {
    await discardStagedWorkspaceFile(staged);
    throw new FilePublicationError(413, "Not enough cloud storage for this snapshot.");
  }
  const key = `public-files/${tenant.tenantId}/${randomUUID()}`;
  const committed = await commitStagedWorkspaceFile(staged, key);
  if (!committed.ok) {
    await discardStagedWorkspaceFile(staged);
    await removeSnapshot(key);
    throw new FilePublicationError(committed.status, "Could not upload the snapshot. Try again.");
  }
  // The source may grow between stat and upload. Check the committed object's
  // actual size before trusting the receipt for quota or response headers.
  try {
    const stored = await headObject(key);
    if (!stored.exists) throw new Error("snapshot missing");
    // Some successful R2 HEAD responses omit Content-Length. Read the
    // immutable object's listing metadata in that case; never trust the
    // source receipt alone or mistake a missing header for a changed file.
    const storedSize = stored.contentLength ?? (await listObjects({ prefix: key, maxKeys: 1 }))
      .objects.find(object => object.key === key)?.size;
    if (storedSize !== staged.size) throw new Error("size changed");
  } catch {
    await removeSnapshot(key);
    throw new FilePublicationError(409, "The file changed during upload. Try again.");
  }
  const fields = {
    filename: source.path.split("/").pop()!, mime_type: staged.contentType,
    size_bytes: staged.size, r2_key: key, updated_at: new Date().toISOString(),
  };
  const admin = supabaseAdmin();
  const result = previous
    ? await admin.from("workspace_file_publications").update(fields)
      .eq("id", previous.id).eq("tenant_id", tenant.tenantId).eq("owner_user_id", tenant.userId)
      .eq("r2_key", previous.r2_key).select("*").maybeSingle()
    : await admin.from("workspace_file_publications").insert({
      ...fields, tenant_id: tenant.tenantId, owner_user_id: tenant.userId,
      agent_slug: source.agent, path: source.path, public_id: randomBytes(24).toString("base64url"),
    }).select("*").single();
  if (result.error || !result.data) {
    await removeSnapshot(key);
    throw new FilePublicationError(result.error?.code === "23505" || !result.error ? 409 : 503,
      "Sharing changed. Reopen Share and try again.");
  }
  if (previous) await removeSnapshot(previous.r2_key);
  return result.data;
}

/** Revoke first, then delete bytes. No runtime access is needed, so a member
 * can stop sharing after the original file/agent is gone or access is lost. */
export async function unpublishWorkspaceFile(tenant: FilePublisher, source: FileSource, publicId: string): Promise<void> {
  const { data, error } = await supabaseAdmin().from("workspace_file_publications").delete()
    .eq("tenant_id", tenant.tenantId).eq("owner_user_id", tenant.userId)
    .eq("agent_slug", source.agent).eq("path", source.path).eq("public_id", publicId)
    .select("r2_key").maybeSingle();
  if (error) throw new FilePublicationError(503, "Could not stop sharing. Try again.");
  if (data) await removeSnapshot(data.r2_key);
}

/**
 * A public snapshot of either kind: a member's, from an agent computer
 * (`workspace_file_publications`), or one shared free from a linked Mac
 * (`account_file_shares`, `mac-sharing.ts`), which belongs to an account and
 * no agent computer. The page and the content route treat them alike, except
 * that a free share's HTML is shown only inside the page
 * (`publicFileHeaders`).
 */
export type PublicSharedFile = Pick<FilePublication, "filename" | "mime_type" | "size_bytes" | "updated_at" | "r2_key" | "owner_user_id"> & {
  kind: "member" | "account";
};

export async function publicFileById(publicId: string): Promise<PublicSharedFile | null> {
  if (!validPublicFileId(publicId)) return null;
  const admin = supabaseAdmin();
  const { data, error } = await admin.from("workspace_file_publications").select("*").eq("public_id", publicId).maybeSingle();
  if (error) throw new FilePublicationError(503, "File sharing is temporarily unavailable.");
  // Tenant and publisher membership are foreign keys with ON DELETE CASCADE.
  if (data) return { ...data, kind: "member" };
  const { data: shared, error: sharedError } = await admin.from("account_file_shares").select("*")
    .eq("public_id", publicId).is("taken_down_at", null).maybeSingle();
  if (sharedError) throw new FilePublicationError(503, "File sharing is temporarily unavailable.");
  // The account is a foreign key with ON DELETE CASCADE; a taken-down share stays as a record only.
  return shared ? { ...shared, kind: "account" } : null;
}

/** Resolve attribution only for a publication the page has already loaded.
 * The anonymous view gets a display name, never an email or a user record. */
export async function publicFilePublisherName(file: Pick<FilePublication, "owner_user_id">): Promise<string | null> {
  try {
    const { data, error } = await supabaseAdmin().auth.admin.getUserById(file.owner_user_id);
    if (error || !data.user) return null;
    const meta = data.user.user_metadata ?? {};
    const name = [meta.username, meta.full_name, meta.name, meta.display_name].find(
      (value): value is string => typeof value === "string" && value.trim().length > 0 && !value.includes("@"),
    );
    return name?.trim().slice(0, 200) ?? null;
  } catch {
    // An unavailable profile must not prevent readers from opening the file.
    return null;
  }
}
