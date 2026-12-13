import "server-only";

import { createHash } from "node:crypto";

import { deleteObject, listObjects, presignGet, putObject } from "@/lib/r2/client";
import type { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

import type { ClientAuth } from "./auth";
import { webhookTarget } from "./delivery-rules";
import {
  CLIENT_FILE_FETCH_TIMEOUT_MS,
  CLIENT_FILE_HANDOVER_SECONDS,
  CLIENT_FILE_MAX_BYTES,
  CLIENT_FILE_MAX_REDIRECTS,
  CLIENT_MESSAGE_FILES_MAX_BYTES,
  clientFileDay,
  clientFileDayExpired,
  clientFileKey,
  clientFileKeyDay,
  clientFileTenantPrefix,
  clientFileType,
  fileLinkOfReply,
  parseFileId,
  renderFile,
  runtimeTakesClientFiles,
  replyFileLinks,
  storedClientFiles,
  type DeliveryFile,
  type FileLinkRow,
  type PublicFile,
  type ReplyTurn,
  type StoredClientFile,
} from "./file-rules";
import { resolvesPublicly } from "./public-address";
import { CLIENT_FILE_URL_MAX_CHARS, type ClientAttachmentInput } from "./request";

/**
 * Files in a client's conversation, both ways (docs/client-api.md,
 * file-rules.ts): taking the files sent with a message, handing them to the
 * agent computer with a turn, and the files an agent put under its reply.
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

// ---------------------------------------------------------------------------
// In: the files sent with a message

export type TakenFiles = { ok: true; files: StoredClientFile[] } | { ok: false; message: string };

/** Does this agent computer run a version that takes files (file-rules.ts)? */
export async function computerTakesFiles(admin: SupabaseAdmin, tenantId: string): Promise<boolean> {
  const { data } = await admin
    .from("workspace_runtimes")
    .select("runtime_image_ref")
    .eq("tenant_id", tenantId)
    .maybeSingle<{ runtime_image_ref: string | null }>();
  return runtimeTakesClientFiles(data?.runtime_image_ref);
}

const megabytes = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

type Downloaded = { ok: true; bytes: Buffer; contentType: string | null } | { ok: false; reason: string };

/**
 * One file from the client's address. Every hop is held to the rule of the
 * first: https, a named public host, and a name that resolves to public
 * addresses only. The body is read under the cap, whatever its headers said.
 */
async function download(address: string, deadline: number): Promise<Downloaded> {
  let target = webhookTarget(address, { maxLength: CLIENT_FILE_URL_MAX_CHARS });
  for (let hop = 0; hop <= CLIENT_FILE_MAX_REDIRECTS; hop += 1) {
    if (!target) return { ok: false, reason: "its address is not a public https address" };
    // The name lookup counts against the time too: a resolver that hangs must not hold the request.
    const resolved = await Promise.race([
      resolvesPublicly(target.hostname),
      new Promise<"late">((resolve) => setTimeout(() => resolve("late"), Math.max(deadline - Date.now(), 0)).unref?.()),
    ]);
    if (resolved === "late") return { ok: false, reason: "the download took too long" };
    if (!resolved) return { ok: false, reason: "its address does not lead to a public server" };
    const left = deadline - Date.now();
    if (left <= 0) return { ok: false, reason: "the download took too long" };
    let response: Response;
    try {
      response = await fetch(target, {
        redirect: "manual",
        signal: AbortSignal.timeout(Math.min(left, CLIENT_FILE_FETCH_TIMEOUT_MS)),
        headers: { Accept: "*/*" },
      });
    } catch {
      return { ok: false, reason: "the download failed or took too long" };
    }
    if (response.status >= 300 && response.status < 400) {
      const next = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!next) return { ok: false, reason: "its address redirects nowhere" };
      let resolved: string;
      try {
        resolved = new URL(next, target).toString();
      } catch {
        return { ok: false, reason: "its address redirects nowhere" };
      }
      target = webhookTarget(resolved, { maxLength: CLIENT_FILE_URL_MAX_CHARS });
      continue;
    }
    if (response.status !== 200 || !response.body) {
      await response.body?.cancel().catch(() => undefined);
      return { ok: false, reason: `its address answered ${response.status}` };
    }
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > CLIENT_FILE_MAX_BYTES) {
      await response.body.cancel().catch(() => undefined);
      return { ok: false, reason: `it is larger than ${megabytes(CLIENT_FILE_MAX_BYTES)}` };
    }
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > CLIENT_FILE_MAX_BYTES) {
          await response.body.cancel().catch(() => undefined);
          return { ok: false, reason: `it is larger than ${megabytes(CLIENT_FILE_MAX_BYTES)}` };
        }
        chunks.push(Buffer.from(chunk));
      }
    } catch {
      return { ok: false, reason: "the download failed or took too long" };
    }
    if (size === 0) return { ok: false, reason: "it is empty" };
    return { ok: true, bytes: Buffer.concat(chunks), contentType: response.headers.get("content-type") };
  }
  return { ok: false, reason: "its address redirects too many times" };
}

/** Has this message been taken before? Then its files were, too: a retry downloads nothing. */
async function messageTaken(admin: SupabaseAdmin, computerId: string, conversation: string, messageId: string): Promise<boolean> {
  const { data: found } = await admin
    .from("client_conversations")
    .select("id")
    .eq("client_computer_id", computerId)
    .eq("external_id", conversation)
    .maybeSingle();
  if (!found) return false;
  const { count } = await admin
    .from("client_messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", found.id)
    .eq("external_id", messageId);
  return (count ?? 0) > 0;
}

/**
 * Download the files sent with a message and keep a copy of each, before the
 * message is stored. Any file that cannot be read refuses the whole message:
 * the client hears it at once, and no turn starts on half of what was sent.
 *
 * A file with no address is only named, as before files could be read. So is
 * every file sent to an agent computer too old to take them: nothing is
 * downloaded for it, and its agent is told the files cannot be opened.
 */
export async function takeClientFiles(
  admin: SupabaseAdmin,
  input: {
    tenantId: string;
    computerId: string;
    conversation: string;
    messageId: string;
    attachments: readonly ClientAttachmentInput[];
  },
): Promise<TakenFiles> {
  const named: StoredClientFile[] = input.attachments.map((file) => ({ name: file.name, type: file.type, size: file.size, key: null }));
  if (!input.attachments.some((file) => file.url)) return { ok: true, files: named };
  if (!(await computerTakesFiles(admin, input.tenantId))) return { ok: true, files: named };

  for (const file of input.attachments) {
    if (file.url && file.size !== null && file.size > CLIENT_FILE_MAX_BYTES) {
      return { ok: false, message: `"${file.name}" could not be taken: it is larger than ${megabytes(CLIENT_FILE_MAX_BYTES)}.` };
    }
  }
  if (await messageTaken(admin, input.computerId, input.conversation, input.messageId)) return { ok: true, files: named };

  const message = createHash("sha256")
    .update(`${input.computerId}\n${input.conversation}\n${input.messageId}`)
    .digest("hex")
    .slice(0, 32);
  const day = clientFileDay();
  const deadline = Date.now() + CLIENT_FILE_FETCH_TIMEOUT_MS;
  const downloaded = new Map<number, { bytes: Buffer; type: string }>();
  let total = 0;
  // One after another: the total is known before the next download starts,
  // and a message rarely carries more than a few files.
  for (const [index, file] of input.attachments.entries()) {
    if (!file.url) continue;
    const got = await download(file.url, deadline);
    if (!got.ok) return { ok: false, message: `"${file.name}" could not be taken: ${got.reason}.` };
    total += got.bytes.byteLength;
    if (total > CLIENT_MESSAGE_FILES_MAX_BYTES) {
      return {
        ok: false,
        message: `The files of one message may be ${megabytes(CLIENT_MESSAGE_FILES_MAX_BYTES)} together at most.`,
      };
    }
    downloaded.set(index, { bytes: got.bytes, type: clientFileType(file.type, got.contentType, file.name, got.bytes) });
  }
  // Kept only once every file is here: a refused message leaves no copy behind.
  const files: StoredClientFile[] = [];
  for (const [index, file] of input.attachments.entries()) {
    const got = downloaded.get(index);
    if (!got) {
      files.push(named[index]!);
      continue;
    }
    const key = clientFileKey({ tenantId: input.tenantId, day, message, index, name: file.name });
    await putObject(key, new Uint8Array(got.bytes), { contentType: got.type });
    files.push({ name: file.name, type: got.type, size: got.bytes.byteLength, key });
  }
  return { ok: true, files };
}

/** Is our copy of a file still there to hand over? Not once the sweep may have taken it. */
export function clientFileHandable(file: StoredClientFile, now: number = Date.now()): boolean {
  if (!file.key) return false;
  const day = clientFileKeyDay(file.key);
  return day !== null && !clientFileDayExpired(day, now);
}

/**
 * The files of a turn's messages, as the agent computer gets them: an address
 * of our own copy, made for this delivery. A file with no copy (never sent
 * with an address, or swept after a week) is left out.
 */
export async function deliveryFiles(
  messages: readonly { id: string; attachments?: Json | null }[],
  now: number = Date.now(),
): Promise<Record<string, DeliveryFile[]>> {
  const out: Record<string, DeliveryFile[]> = {};
  for (const message of messages) {
    const files: DeliveryFile[] = [];
    for (const file of storedClientFiles(message.attachments)) {
      if (!file.key || !clientFileHandable(file, now)) continue;
      files.push({
        name: file.name,
        type: file.type,
        size: file.size,
        url: await presignGet(file.key, { expiresIn: CLIENT_FILE_HANDOVER_SECONDS }),
      });
    }
    if (files.length > 0) out[message.id] = files;
  }
  return out;
}

/**
 * Delete the copies that are past their keep, for every agent computer a
 * client reaches. The day is in the key, so nothing is read from the database
 * but the list of those agent computers. The cron's step: a day folder that
 * fails to empty is tried again on the next pass.
 */
export async function sweepClientFiles(admin: SupabaseAdmin, now: number = Date.now()): Promise<number> {
  const { data, error } = await admin.from("api_client_computers").select("tenant_id").not("tenant_id", "is", null);
  if (error) {
    // The app was deployed before the client API's tables: nothing to sweep.
    if (error.code === "PGRST205" || error.code === "42P01") return 0;
    throw new Error(`client computers: ${error.message}`);
  }
  let deleted = 0;
  const tenants = new Set((data ?? []).map((row) => row.tenant_id).filter((id): id is string => typeof id === "string"));
  for (const tenantId of tenants) {
    const prefix = clientFileTenantPrefix(tenantId);
    let token: string | null | undefined;
    do {
      const page = await listObjects({ prefix, continuationToken: token, maxKeys: 1000 });
      for (const object of page.objects) {
        const day = object.key.slice(prefix.length).split("/")[0] ?? "";
        if (!clientFileDayExpired(day, now)) continue;
        await deleteObject(object.key);
        deleted += 1;
      }
      token = page.isTruncated ? page.nextContinuationToken : null;
    } while (token);
  }
  return deleted;
}

// ---------------------------------------------------------------------------
// Out: the files under a reply

const LINK_COLUMNS =
  "link_id, tenant_id, agent_slug, channel_platform, created_at, filename, title, mime_type, size_bytes, status, expires_at, r2_key";

/**
 * The files under a turn's replies, by reply id: the file links among a
 * reply's buttons that the replying agent made during that turn, on a turn in
 * a client's conversation (`fileLinkOfReply`), and that are still there to
 * download. One read for all of them.
 */
export async function loadReplyFiles(
  admin: SupabaseAdmin,
  input: {
    tenantId: string;
    turn: ReplyTurn;
    replies: readonly { id: string; card: Json | null }[];
    ownOrigins: readonly string[];
    origin: string;
  },
): Promise<Map<string, PublicFile[]>> {
  const perReply = input.replies.map((reply) => ({ id: reply.id, links: replyFileLinks(reply.card, input.ownOrigins) }));
  const ids = [...new Set(perReply.flatMap((reply) => reply.links.map((link) => link.linkId)))];
  const out = new Map<string, PublicFile[]>();
  if (ids.length === 0) return out;
  const { data, error } = await admin.from("agent_file_links").select(LINK_COLUMNS).eq("tenant_id", input.tenantId).in("link_id", ids);
  if (error) throw new Error(`file links: ${error.message}`);
  const rows = new Map(((data ?? []) as FileLinkRow[]).filter((row) => fileLinkOfReply(row, input.turn)).map((row) => [row.link_id, row]));
  for (const reply of perReply) {
    const files = reply.links.flatMap((link) => {
      const row = rows.get(link.linkId);
      return row ? [renderFile({ messageId: reply.id, row, label: link.label, origin: input.origin })] : [];
    });
    if (files.length > 0) out.set(reply.id, files);
  }
  return out;
}

export type ClientFileDownload = { key: string; name: string; contentType: string; size: number };

/**
 * One reply file a client asks to download: where its bytes are. Only a file
 * that is under a reply in one of the client's own conversations: the reply
 * in the id is checked against the key, the link against that reply's
 * buttons, and the link itself against the reply's turn (`fileLinkOfReply`).
 */
export async function clientFileDownload(
  admin: SupabaseAdmin,
  auth: ClientAuth,
  fileId: string,
  ownOrigins: readonly string[],
): Promise<ClientFileDownload | null> {
  const parsed = parseFileId(fileId);
  if (!parsed) return null;
  const { data: message } = await admin
    .from("client_messages")
    .select("id, tenant_id, conversation_id, agent_id, turn_id, card")
    .eq("id", parsed.messageId)
    .maybeSingle();
  if (!message?.agent_id || !message.turn_id) return null;
  const { data: conversation } = await admin
    .from("client_conversations")
    .select("client_computer_id")
    .eq("id", message.conversation_id)
    .maybeSingle();
  if (!conversation) return null;
  const { data: computer } = await admin
    .from("api_client_computers")
    .select("id")
    .eq("id", conversation.client_computer_id)
    .eq("client_id", auth.clientId)
    .eq("mode", auth.mode)
    .maybeSingle();
  if (!computer) return null;
  if (!replyFileLinks(message.card, ownOrigins).some((link) => link.linkId === parsed.linkId)) return null;
  const { data: turn } = await admin
    .from("agent_turns")
    .select("agent_slug, created_at")
    .eq("id", message.turn_id)
    .eq("tenant_id", message.tenant_id)
    .maybeSingle();
  if (!turn) return null;
  const { data: row } = await admin
    .from("agent_file_links")
    .select(LINK_COLUMNS)
    .eq("tenant_id", message.tenant_id)
    .eq("link_id", parsed.linkId)
    .maybeSingle<FileLinkRow>();
  if (!row || !fileLinkOfReply(row, { agentSlug: turn.agent_slug, startedAt: turn.created_at })) return null;
  return { key: row.r2_key, name: row.filename, contentType: row.mime_type, size: row.size_bytes };
}
