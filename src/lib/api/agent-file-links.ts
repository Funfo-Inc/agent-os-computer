import "server-only";

import { randomBytes, randomUUID } from "node:crypto";

import { deleteObject, headObject, presignPut } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";

import {
  agentFileLinkExpired,
  agentFileLinkKey,
  agentFileLinkViewPath,
  validAgentFileLinkId,
  type AgentFileLinkReservation,
  type AgentFileLinkVisibility,
  type AgentPublicRequest,
} from "./agent-file-links-core";
import { FILE_LINKS_PER_DAY, PUBLIC_FILE_LINKS_BY_AGENTS_PER_DAY, ceilingWindowStart, overCeiling } from "@/lib/platform-ceilings";

/**
 * Agent file links: an agent turns an HTML page or a downloadable file it
 * wrote into a link every member of its agent computer can open
 * (docs/channels/file-links.md), or anyone once it is public. A file's link
 * stops working after 30 days either way. The runtime has no R2 credentials, so
 * it reserves a row here, PUTs the bytes to the presigned URL, then finalizes;
 * only a finalized (`ready`) row serves.
 */

export type AgentFileLink = Database["public"]["Tables"]["agent_file_links"]["Row"];

export class AgentFileLinkError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Upload window for the presigned PUT. The runtime uploads right away. */
const UPLOAD_EXPIRES_IN_SECONDS = 600;

/**
 * Refuse when this agent computer's agents have made their day's links
 * (platform-ceilings.ts). A link is a page on the app's own domain, of up to
 * 10 MB, and the agent computer could ask for them without end; a public one
 * can be opened by anyone. A member's own "make public" on a link's page is
 * not counted here. A failed count lets the link through.
 */
async function assertUnderLinkCeilings(tenantId: string, makingPublic: boolean): Promise<void> {
  const since = ceilingWindowStart();
  const links = () => supabaseAdmin().from("agent_file_links").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId);
  const [made, madePublic] = await Promise.all([
    links().gt("created_at", since),
    makingPublic
      ? links().eq("visibility", "public").eq("visibility_changed_by", "agent").gt("visibility_changed_at", since)
      : Promise.resolve({ count: 0, error: null }),
  ]);
  if (!made.error && made.count !== null && overCeiling(made.count, FILE_LINKS_PER_DAY)) {
    throw new AgentFileLinkError(
      429,
      `This agent computer has made ${FILE_LINKS_PER_DAY} links in the last 24 hours, which is the limit. Try again later, or send the file another way.`,
    );
  }
  if (makingPublic && !madePublic.error && madePublic.count !== null && overCeiling(madePublic.count, PUBLIC_FILE_LINKS_BY_AGENTS_PER_DAY)) {
    throw new AgentFileLinkError(
      429,
      `Agents on this agent computer have made ${PUBLIC_FILE_LINKS_BY_AGENTS_PER_DAY} links public in the last 24 hours, which is the limit. A member can still make this link public from its page.`,
    );
  }
}

export async function reserveAgentFileLink(input: AgentFileLinkReservation): Promise<{ linkId: string; uploadUrl: string }> {
  await assertUnderLinkCeilings(input.tenantId, input.visibility === "public");
  const linkId = randomBytes(24).toString("base64url");
  const key = agentFileLinkKey(input.tenantId, randomUUID());
  const { error } = await supabaseAdmin().from("agent_file_links").insert({
    tenant_id: input.tenantId,
    link_id: linkId,
    agent_slug: input.agentSlug,
    path: input.path,
    filename: input.filename,
    title: input.title,
    mime_type: input.contentType,
    size_bytes: input.sizeBytes,
    r2_key: key,
    channel_platform: input.channelPlatform,
    ...(input.expiresAt ? { expires_at: input.expiresAt } : {}),
    // Members-only is the default and needs no record; public says who asked.
    ...(input.visibility === "public"
      ? visibilityFields("public", { kind: "agent", request: input.publicRequest })
      : {}),
  });
  if (error) throw new AgentFileLinkError(503, "Could not reserve the link. Try again.");
  const uploadUrl = await presignPut(key, { contentType: input.contentType, expiresIn: UPLOAD_EXPIRES_IN_SECONDS });
  return { linkId, uploadUrl };
}

/** Drop a link whose bytes never arrived intact. The sweep retries a failed delete. */
async function discard(row: Pick<AgentFileLink, "id" | "r2_key">): Promise<void> {
  await supabaseAdmin().from("agent_file_links").delete().eq("id", row.id);
  await deleteObject(row.r2_key).catch(error => {
    console.error("[agent-file-links] Snapshot cleanup failed", { key: row.r2_key, error });
  });
}

/**
 * Confirm the uploaded bytes match the reservation, then make the link live.
 * Idempotent: finalizing a ready link returns its path again.
 */
export async function finalizeAgentFileLink(tenantId: string, linkId: string): Promise<{ viewPath: string; expiresAt?: string }> {
  if (!validAgentFileLinkId(linkId)) throw new AgentFileLinkError(400, "Invalid link.");
  const admin = supabaseAdmin();
  const { data: row, error } = await admin.from("agent_file_links")
    .select("*")
    .eq("tenant_id", tenantId).eq("link_id", linkId).maybeSingle();
  if (error) throw new AgentFileLinkError(503, "Could not finalize the link. Try again.");
  if (!row) throw new AgentFileLinkError(404, "Link not found.");
  const finalized = { viewPath: agentFileLinkViewPath(linkId), ...(row.expires_at ? { expiresAt: row.expires_at } : {}) };
  if (row.status === "ready") return finalized;
  const stored = await headObject(row.r2_key).catch(() => null);
  if (!stored) throw new AgentFileLinkError(503, "Could not check the upload. Try again.");
  // A missing Content-Length is not proof of the right size; R2 normally sends it.
  if (!stored.exists || stored.contentLength !== row.size_bytes) {
    await discard(row);
    throw new AgentFileLinkError(409, "The upload did not match the file. Create the link again.");
  }
  const { error: updateError } = await admin.from("agent_file_links")
    .update({ status: "ready", ready_at: new Date().toISOString() })
    .eq("id", row.id);
  if (updateError) throw new AgentFileLinkError(503, "Could not finalize the link. Try again.");
  return finalized;
}

/** Who changed a link's visibility: the agent on a sender's request, or a member from the page. */
export type VisibilityActor =
  | { kind: "agent"; request: AgentPublicRequest | null }
  | { kind: "member"; userId: string };

/** The columns a visibility (re)set writes. A members-only link keeps no request. */
function visibilityFields(visibility: AgentFileLinkVisibility, actor: VisibilityActor) {
  const request = actor.kind === "agent" && visibility === "public" ? actor.request : null;
  return {
    visibility,
    visibility_changed_at: new Date().toISOString(),
    visibility_changed_by: actor.kind,
    visibility_changed_by_user_id: actor.kind === "member" ? actor.userId : null,
    public_request: request?.quote ?? null,
    public_requested_by: request?.senderId ?? null,
  };
}

/** The facts the runtime needs to decide whether this agent, in this turn, may change a link. */
export async function lookupAgentFileLink(tenantId: string, linkId: string) {
  if (!validAgentFileLinkId(linkId)) return null;
  const { data, error } = await supabaseAdmin().from("agent_file_links")
    .select("agent_slug, path, visibility, status, expires_at")
    .eq("tenant_id", tenantId).eq("link_id", linkId).maybeSingle();
  if (error) throw new AgentFileLinkError(503, "Links are temporarily unavailable.");
  return data && data.status === "ready"
    ? {
        agentSlug: data.agent_slug, path: data.path, visibility: data.visibility as AgentFileLinkVisibility, viewPath: agentFileLinkViewPath(linkId),
        ...(data.expires_at ? { expiresAt: data.expires_at } : {}),
      }
    : null;
}

/** Make a ready link members-only or public. Same URL either way. */
export async function setAgentFileLinkVisibility(input: {
  tenantId: string;
  linkId: string;
  visibility: AgentFileLinkVisibility;
  actor: VisibilityActor;
}): Promise<{ visibility: AgentFileLinkVisibility; viewPath: string }> {
  if (!validAgentFileLinkId(input.linkId)) throw new AgentFileLinkError(404, "Link not found.");
  if (input.actor.kind === "agent" && input.visibility === "public" && !input.actor.request) {
    throw new AgentFileLinkError(400, "A public link needs the sender's request.");
  }
  if (input.visibility === "public") {
    if (input.actor.kind === "agent") await assertUnderLinkCeilings(input.tenantId, true);
    const { data: current, error: readError } = await supabaseAdmin().from("agent_file_links")
      .select("expires_at").eq("tenant_id", input.tenantId).eq("link_id", input.linkId).maybeSingle();
    if (readError) throw new AgentFileLinkError(503, "Could not change who can open the link. Try again.");
    if (agentFileLinkExpired(current?.expires_at)) throw new AgentFileLinkError(410, "This link has expired. Make a new one.");
  }
  const { data, error } = await supabaseAdmin().from("agent_file_links")
    .update(visibilityFields(input.visibility, input.actor))
    .eq("tenant_id", input.tenantId).eq("link_id", input.linkId).eq("status", "ready")
    .select("visibility").maybeSingle();
  if (error) throw new AgentFileLinkError(503, "Could not change who can open the link. Try again.");
  if (!data) throw new AgentFileLinkError(404, "Link not found.");
  return { visibility: input.visibility, viewPath: agentFileLinkViewPath(input.linkId) };
}

export type FileLinkAccess =
  | {
      kind: "ok";
      link: AgentFileLink;
      /** The viewer is a member of the agent computer, so they see its name and may change sharing. */
      member: boolean;
      agentName: string | null;
      computerName: string | null;
    }
  | { kind: "not_found" }
  /** Members-only and nobody is signed in: send them to sign in. */
  | { kind: "sign_in" }
  | { kind: "forbidden" }
  /** A file link past its 30 days. Only someone allowed to open it learns this. */
  | { kind: "expired" };

async function isMember(tenantId: string, userId: string | null): Promise<boolean> {
  if (!userId) return false;
  const { data, error } = await supabaseAdmin().from("tenant_members")
    .select("user_id").eq("tenant_id", tenantId).eq("user_id", userId).maybeSingle();
  if (error) throw new AgentFileLinkError(503, "Links are temporarily unavailable.");
  return Boolean(data);
}

/**
 * The link, if this viewer may open it: it is ready, and either public or
 * they are a member of the agent computer that made it. Read on every
 * request, so leaving the agent computer, or a link going back to
 * members-only, takes effect at once.
 */
export async function fileLinkAccess(linkId: string, userId: string | null): Promise<FileLinkAccess> {
  if (!validAgentFileLinkId(linkId)) return { kind: "not_found" };
  const admin = supabaseAdmin();
  const { data: link, error } = await admin.from("agent_file_links")
    .select("*").eq("link_id", linkId).eq("status", "ready").maybeSingle();
  if (error) throw new AgentFileLinkError(503, "Links are temporarily unavailable.");
  if (!link) return { kind: "not_found" };
  const member = await isMember(link.tenant_id, userId);
  if (!member && link.visibility !== "public") return userId ? { kind: "forbidden" } : { kind: "sign_in" };
  if (agentFileLinkExpired(link.expires_at)) return { kind: "expired" };
  // Names are decoration: a failed lookup must not keep anyone from the page.
  // Outsiders on a public page see the agent's name, never the agent computer's.
  const [agent, tenant] = await Promise.all([
    admin.from("agents").select("name").eq("tenant_id", link.tenant_id).eq("slug", link.agent_slug).maybeSingle(),
    member ? admin.from("tenants").select("name").eq("id", link.tenant_id).maybeSingle() : null,
  ]).catch(() => [null, null] as const);
  return {
    kind: "ok", link, member,
    agentName: agent?.data?.name ?? null,
    computerName: tenant?.data?.name ?? null,
  };
}

/** A member changes who can open a link from the page. Any member may: they can all see it. */
export async function memberSetFileLinkVisibility(linkId: string, userId: string, visibility: AgentFileLinkVisibility) {
  const access = await fileLinkAccess(linkId, userId);
  if (access.kind !== "ok" || !access.member) throw new AgentFileLinkError(404, "Link not found.");
  return setAgentFileLinkVisibility({
    tenantId: access.link.tenant_id, linkId, visibility, actor: { kind: "member", userId },
  });
}

/**
 * Which stored snapshots must stay. An expired link's bytes go, so "expires"
 * means the file is really gone from cloud storage; its row stays so the link
 * can still say it expired instead of looking like it never existed.
 */
export async function liveFileLinkKeys(keys: string[], now = Date.now()): Promise<Set<string>> {
  const { data, error } = await supabaseAdmin().from("agent_file_links").select("*").in("r2_key", keys);
  if (error) throw error;
  return new Set((data ?? []).filter(row => !agentFileLinkExpired(row.expires_at, now)).map(row => row.r2_key));
}

/** Pending rows older than a day never finished uploading; drop them so the sweep reclaims their bytes. */
export async function expireStalePendingFileLinks(now = Date.now()): Promise<number> {
  const cutoff = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabaseAdmin().from("agent_file_links")
    .delete().eq("status", "pending").lt("created_at", cutoff).select("id");
  if (error) throw error;
  return data?.length ?? 0;
}
