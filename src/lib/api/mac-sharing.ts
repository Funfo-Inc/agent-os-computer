import "server-only";

import { randomUUID } from "node:crypto";

import type { MacCloudProfile } from "@/lib/mac-cloud-profile";
import { deleteObject, headObject, presignPut } from "@/lib/r2/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { mimeForExtension } from "./workspace-file-read";
import {
  ACCOUNT_SHARE_CAP_BYTES,
  ACCOUNT_SHARE_MAX_BYTES,
  ACCOUNT_SHARES_PER_DAY,
  MAC_LINK_MAX_CODES,
  MAC_LINK_POLL_INTERVAL_SECONDS,
  MAC_LINK_REQUEST_TTL_SECONDS,
  MAC_LINK_REQUESTS_PER_ADDRESS,
  MAC_LINK_REQUESTS_PER_TEN_MINUTES,
  accountShareKey,
  bearerToken,
  cleanMacName,
  cleanShareFilename,
  hashSecret,
  isAccountShareKeyFor,
  isProgramFilename,
  newPublicShareId,
  newSecret,
  newUserCode,
  overAccountAllowance,
  validMacId,
  validShareSource,
} from "./mac-sharing-helpers";
import { validPublicFileId } from "./public-files-helpers";
import { accountShareUrl } from "./share-origin";

/**
 * Free sharing from the Mac app (2026-12-07). The Mac links to an Agent OS
 * Cloud account once, the way a TV signs in: it asks for a code, opens the
 * cloud's `/auth/mac?code=…` page in its window, and asks until the person
 * approves. Approving gives the Mac a token for this account only, which can
 * do nothing but manage this Mac's public snapshots. The snapshots belong to
 * the account (`account_file_shares`), not to an agent computer, and the
 * public page `/p/files/<id>` serves both kinds: free shares on the share
 * domain (`PUBLIC_SHARE_ORIGIN`, share-origin.ts), members' on ours.
 *
 * Accounts made here are free accounts: an agent computer is still created
 * only from the invite-only allowlist (`canCreateWorkspace`).
 */

export class MacSharingError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

type AccountShare = Database["public"]["Tables"]["account_file_shares"]["Row"];
type LinkRequest = Database["public"]["Tables"]["mac_link_requests"]["Row"];

/** The Mac that sent a request, from its token. */
export type MacLink = { linkId: string; userId: string; macId: string; macName: string };

// --- Linking -----------------------------------------------------------------

/** PostgREST's answers when a column isn't there yet: the app deploys before its migration. */
function missingColumn(error: { code?: string } | null): boolean {
  return error?.code === "42703" || error?.code === "PGRST204";
}

/**
 * `requester`: a keyed hash of the caller's network address
 * (`requesterHash`), or null when it is unknown.
 */
export async function startMacLink(input: { macId: unknown; macName: unknown; origin: string; requester?: string | null }) {
  const macName = cleanMacName(input.macName);
  if (!validMacId(input.macId) || !macName) throw new MacSharingError(400, "Invalid Mac.");
  const admin = supabaseAdmin();
  // Old requests go as new ones come: nothing else reads them after they expire.
  await admin.from("mac_link_requests").delete().lt("expires_at", new Date(Date.now() - 24 * 3600_000).toISOString());
  const since = new Date(Date.now() - 10 * 60_000).toISOString();
  // Anyone may ask: first a limit per network address, so one script can't use
  // up the allowance everyone shares, then that allowance, so a flood from many
  // addresses is refused as a whole rather than stored.
  let requester = input.requester ?? null;
  if (requester) {
    const { count, error } = await admin.from("mac_link_requests").select("id", { count: "exact", head: true })
      .eq("requester", requester).gt("created_at", since);
    if (missingColumn(error)) requester = null;
    else if (error) throw new MacSharingError(503, "Could not start linking. Try again.");
    else if ((count ?? 0) >= MAC_LINK_REQUESTS_PER_ADDRESS) throw new MacSharingError(429, "Too many requests. Try again in a few minutes.");
  }
  const { count } = await admin.from("mac_link_requests").select("id", { count: "exact", head: true }).gt("created_at", since);
  if ((count ?? 0) >= MAC_LINK_REQUESTS_PER_TEN_MINUTES) throw new MacSharingError(429, "Too many requests. Try again in a few minutes.");
  const deviceCode = newSecret();
  const expiresAt = new Date(Date.now() + MAC_LINK_REQUEST_TTL_SECONDS * 1000).toISOString();
  for (let attempt = 0; attempt < 3; attempt++) {
    const userCode = newUserCode();
    const { error } = await admin.from("mac_link_requests").insert({
      user_code: userCode, device_code_hash: hashSecret(deviceCode),
      mac_id: input.macId, mac_name: macName, expires_at: expiresAt,
      ...(requester ? { requester } : {}),
    });
    if (missingColumn(error) && requester) {
      requester = null;
      attempt--;
      continue;
    }
    if (!error) {
      return {
        deviceCode, userCode,
        verificationUrl: `${input.origin}/auth/mac?${new URLSearchParams({ code: userCode })}`,
        expiresIn: MAC_LINK_REQUEST_TTL_SECONDS,
        interval: MAC_LINK_POLL_INTERVAL_SECONDS,
      };
    }
    if (error.code !== "23505") break; // A clash of codes is the only thing worth a retry.
  }
  throw new MacSharingError(503, "Could not start linking. Try again.");
}

/** A request the link page may still act on: not expired, not yet approved. */
export async function openMacLinkRequest(userCode: string): Promise<LinkRequest | null> {
  const { data, error } = await supabaseAdmin().from("mac_link_requests").select("*")
    .eq("user_code", userCode).is("approved_user_id", null)
    .gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error) throw new MacSharingError(503, "Could not read the request. Try again.");
  return data;
}

/**
 * Before the page sends an emailed code: count it against the request, and
 * make the account if this address has none yet (a free account). The code
 * itself is sent by the page, as the sign-in page does, and proves the
 * mailbox before there is any session.
 */
export async function prepareMacLinkSignIn(input: { userCode: string; email: string; locale: string }): Promise<void> {
  const admin = supabaseAdmin();
  const request = await openMacLinkRequest(input.userCode);
  if (!request) throw new MacSharingError(410, "This code has expired. Start again from your Mac.");
  if (request.codes_sent >= MAC_LINK_MAX_CODES) {
    throw new MacSharingError(429, "Too many codes for this request. Start again from your Mac.");
  }
  const { data: counted, error: countError } = await admin.from("mac_link_requests")
    .update({ codes_sent: request.codes_sent + 1 })
    .eq("id", request.id).eq("codes_sent", request.codes_sent).select("id").maybeSingle();
  if (countError || !counted) throw new MacSharingError(409, "Try again.");
  const created = await admin.auth.admin.createUser({
    email: input.email,
    // As an invitation does: the emailed code proves the mailbox before any session exists.
    email_confirm: true,
    user_metadata: { locale: input.locale },
    app_metadata: { signup: "mac-share" },
  });
  if (created.data?.user) return;
  const refusal = created.error;
  const exists = (refusal as { code?: string } | null)?.code === "email_exists"
    || /already (been )?registered|already exists/i.test(refusal?.message ?? "");
  if (!exists) throw new MacSharingError(400, "This email address can't be used.");
}

/** The signed-in person says yes to the Mac named on the page. */
export async function approveMacLink(userCode: string, userId: string, profile?: MacCloudProfile): Promise<boolean> {
  const { data, error } = await supabaseAdmin().from("mac_link_requests")
    .update({ approved_user_id: userId, approved_at: new Date().toISOString(), ...(profile && { approved_profile: profile }) })
    .eq("user_code", userCode).is("approved_user_id", null)
    .gt("expires_at", new Date().toISOString()).select("id").maybeSingle();
  if (error) throw new MacSharingError(503, "Could not approve. Try again.");
  return Boolean(data);
}

export type MacLinkPoll =
  | { status: "pending" }
  | { status: "linked"; token: string; email: string | null; profile?: MacCloudProfile };

/**
 * The Mac asks with its device code. Once approved, the request is used up
 * (deleted, so two answers can't both get a token) and becomes the link.
 */
export async function pollMacLink(deviceCode: unknown): Promise<MacLinkPoll> {
  if (typeof deviceCode !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(deviceCode)) {
    throw new MacSharingError(400, "Invalid request.");
  }
  const admin = supabaseAdmin();
  const hash = hashSecret(deviceCode);
  const { data: request, error } = await admin.from("mac_link_requests").select("*")
    .eq("device_code_hash", hash).maybeSingle();
  if (error) throw new MacSharingError(503, "Could not check. Try again.");
  if (!request) throw new MacSharingError(410, "This request has ended. Start again.");
  if (Date.parse(request.expires_at) <= Date.now()) throw new MacSharingError(410, "This request has expired. Start again.");
  if (!request.approved_user_id) return { status: "pending" };
  const { data: taken } = await admin.from("mac_link_requests").delete()
    .eq("id", request.id).not("approved_user_id", "is", null).select("id").maybeSingle();
  if (!taken) throw new MacSharingError(410, "This request has ended. Start again.");
  const token = newSecret();
  const { error: linkError } = await admin.from("mac_links").upsert({
    user_id: request.approved_user_id, mac_id: request.mac_id, mac_name: request.mac_name,
    token_hash: hashSecret(token), created_at: new Date().toISOString(), last_used_at: null,
  }, { onConflict: "user_id,mac_id" });
  if (linkError) throw new MacSharingError(503, "Could not link this Mac. Start again.");
  return {
    status: "linked", token, email: await accountEmail(request.approved_user_id),
    ...(request.approved_profile && { profile: request.approved_profile as MacCloudProfile }),
  };
}

async function accountEmail(userId: string): Promise<string | null> {
  const { data } = await supabaseAdmin().auth.admin.getUserById(userId).catch(() => ({ data: null }));
  return data?.user?.email ?? null;
}

/** The linked Mac behind `Authorization: Bearer <token>`, or null. */
export async function macLinkFromHeader(header: string | null): Promise<MacLink | null> {
  const token = bearerToken(header);
  if (!token) return null;
  const admin = supabaseAdmin();
  const { data, error } = await admin.from("mac_links").select("*").eq("token_hash", hashSecret(token)).maybeSingle();
  if (error) throw new MacSharingError(503, "Sharing is temporarily unavailable.");
  if (!data) return null;
  // Once an hour is enough to show when a Mac was last seen.
  if (!data.last_used_at || Date.now() - Date.parse(data.last_used_at) > 3600_000) {
    await admin.from("mac_links").update({ last_used_at: new Date().toISOString() }).eq("id", data.id);
  }
  return { linkId: data.id, userId: data.user_id, macId: data.mac_id, macName: data.mac_name };
}

export async function macLinkInfo(link: MacLink) {
  return { email: await accountEmail(link.userId), macName: link.macName, ...(await accountShareUsage(link.userId)) };
}

/** Unlinking stops this Mac's token. Its shares stay up: they belong to the account. */
export async function unlinkMac(link: MacLink): Promise<void> {
  const { error } = await supabaseAdmin().from("mac_links").delete().eq("id", link.linkId);
  if (error) throw new MacSharingError(503, "Could not unlink. Try again.");
}

// --- Shares ------------------------------------------------------------------

/** Only this projection reaches the Mac: never the storage key. */
export function accountShareInfo(row: AccountShare | null) {
  if (!row) return null;
  const url = accountShareUrl(row.public_id);
  return {
    publicId: row.public_id, filename: row.filename, sizeBytes: row.size_bytes,
    updatedAt: row.updated_at, takenDown: row.taken_down_at !== null,
    // On the share domain. Without one, the Mac makes the address from its cloud's.
    ...(url ? { url } : {}),
  };
}

async function shareFor(link: MacLink, source: string): Promise<AccountShare | null> {
  const { data, error } = await supabaseAdmin().from("account_file_shares").select("*")
    .eq("owner_user_id", link.userId).eq("mac_id", link.macId).eq("source", source).maybeSingle();
  if (error) throw new MacSharingError(503, "Sharing is temporarily unavailable.");
  return data;
}

export async function accountShareUsage(userId: string): Promise<{ usedBytes: number; capBytes: number }> {
  const { data, error } = await supabaseAdmin().from("account_file_shares").select("size_bytes")
    .eq("owner_user_id", userId).is("taken_down_at", null);
  if (error) throw new MacSharingError(503, "Sharing is temporarily unavailable.");
  return { usedBytes: (data ?? []).reduce((sum, row) => sum + Number(row.size_bytes), 0), capBytes: ACCOUNT_SHARE_CAP_BYTES };
}

export async function accountShareForSource(link: MacLink, source: unknown) {
  if (!validShareSource(source)) throw new MacSharingError(400, "Invalid file.");
  return accountShareInfo(await shareFor(link, source));
}

function assertExpected(previous: AccountShare | null, publicId: unknown): void {
  // POST makes a share only where there is none; an update names the one it replaces.
  const expected = typeof publicId === "string" && validPublicFileId(publicId) ? publicId : null;
  if (expected ? previous?.public_id !== expected : Boolean(previous)) {
    throw new MacSharingError(409, "Sharing changed. Reopen Share and try again.");
  }
  if (previous?.taken_down_at) throw new MacSharingError(403, "This file was taken down and can't be shared again.");
}

/** One fixed sentence, so the Mac can show it translated. */
const PROGRAMS_REFUSED = "Programs and installers can't be shared.";

/**
 * Step one of sharing: the Mac says what it will upload and gets an address
 * in cloud storage signed for exactly that size and type. Nothing is public
 * until `finishAccountShare` checks what arrived.
 */
export async function reserveAccountShareUpload(link: MacLink, input: {
  source: unknown; filename: unknown; sizeBytes: unknown; publicId?: unknown;
}) {
  const filename = cleanShareFilename(input.filename);
  if (!validShareSource(input.source) || !filename) throw new MacSharingError(400, "Invalid file.");
  if (isProgramFilename(filename)) throw new MacSharingError(415, PROGRAMS_REFUSED);
  const size = input.sizeBytes;
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) throw new MacSharingError(400, "Invalid file size.");
  if (size > ACCOUNT_SHARE_MAX_BYTES) throw new MacSharingError(413, "Public snapshots must be 25 MB or smaller.");
  const previous = await shareFor(link, input.source);
  assertExpected(previous, input.publicId);
  const usage = await accountShareUsage(link.userId);
  if (overAccountAllowance(usage.usedBytes, previous?.size_bytes ?? 0, size)) {
    throw new MacSharingError(413, "You can share up to 1 GB at a time. Stop sharing some files first.");
  }
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { count, error } = await supabaseAdmin().from("account_file_shares")
    .select("id", { count: "exact", head: true }).eq("owner_user_id", link.userId).gt("updated_at", since);
  if (error) throw new MacSharingError(503, "Sharing is temporarily unavailable.");
  if ((count ?? 0) >= ACCOUNT_SHARES_PER_DAY) {
    // One fixed sentence, so the Mac can show it translated (ACCOUNT_SHARES_PER_DAY is 100).
    throw new MacSharingError(429, "You can share or update 100 files a day. Try again tomorrow.");
  }
  const contentType = mimeForExtension(filename);
  const key = accountShareKey(link.userId, randomUUID());
  const uploadUrl = await presignPut(key, { contentType, contentLength: size, createOnly: true, expiresIn: 600 });
  // The upload must send exactly these: the address is signed for them (and for the size).
  return { key, uploadUrl, contentType, headers: { "Content-Type": contentType, "If-None-Match": "*" } };
}

async function removeBytes(key: string): Promise<void> {
  // The sweep retries anything left: no row names these bytes.
  await deleteObject(key).catch(error => console.error("[mac-sharing] Snapshot cleanup failed", { key, error }));
}

/** Step two: the upload arrived. Check it, then make (or update) the public link. */
export async function finishAccountShare(link: MacLink, input: {
  source: unknown; filename: unknown; key: unknown; publicId?: unknown;
}) {
  const filename = cleanShareFilename(input.filename);
  if (!validShareSource(input.source) || !filename || !isAccountShareKeyFor(link.userId, input.key)) {
    throw new MacSharingError(400, "Invalid file.");
  }
  const key = input.key;
  // Named again here, so it is checked again: the name decides how the file is served.
  if (isProgramFilename(filename)) {
    await removeBytes(key);
    throw new MacSharingError(415, PROGRAMS_REFUSED);
  }
  const stored = await headObject(key).catch(() => null);
  if (!stored) throw new MacSharingError(503, "Could not check the upload. Try again.");
  const size = stored.contentLength;
  if (!stored.exists || size === undefined || size === null || size > ACCOUNT_SHARE_MAX_BYTES) {
    if (stored.exists) await removeBytes(key);
    throw new MacSharingError(409, "The upload did not arrive. Try again.");
  }
  let previous: AccountShare | null;
  try {
    previous = await shareFor(link, input.source);
    assertExpected(previous, input.publicId);
    const usage = await accountShareUsage(link.userId);
    if (overAccountAllowance(usage.usedBytes, previous?.size_bytes ?? 0, size)) {
      throw new MacSharingError(413, "You can share up to 1 GB at a time. Stop sharing some files first.");
    }
  } catch (error) {
    await removeBytes(key);
    throw error;
  }
  const now = new Date().toISOString();
  const fields = { filename, mime_type: mimeForExtension(filename), size_bytes: size, r2_key: key, updated_at: now };
  const admin = supabaseAdmin();
  const result = previous
    ? await admin.from("account_file_shares").update(fields)
      .eq("id", previous.id).eq("r2_key", previous.r2_key).is("taken_down_at", null).select("*").maybeSingle()
    : await admin.from("account_file_shares").insert({
      ...fields, owner_user_id: link.userId, mac_id: link.macId, source: input.source, public_id: newPublicShareId(),
    }).select("*").single();
  if (result.error || !result.data) {
    await removeBytes(key);
    throw new MacSharingError(result.error?.code === "23505" || !result.error ? 409 : 503,
      "Sharing changed. Reopen Share and try again.");
  }
  if (previous) await removeBytes(previous.r2_key);
  return accountShareInfo(result.data);
}

/** Stop sharing: the row goes first, so the link stops before the bytes do. */
export async function stopAccountShare(link: MacLink, input: { source: unknown; publicId: unknown }): Promise<void> {
  if (!validShareSource(input.source) || typeof input.publicId !== "string" || !validPublicFileId(input.publicId)) {
    throw new MacSharingError(400, "Invalid file.");
  }
  const { data, error } = await supabaseAdmin().from("account_file_shares").delete()
    .eq("owner_user_id", link.userId).eq("mac_id", link.macId).eq("source", input.source)
    .eq("public_id", input.publicId).select("r2_key").maybeSingle();
  if (error) throw new MacSharingError(503, "Could not stop sharing. Try again.");
  if (data) await removeBytes(data.r2_key);
}

/** The JSON answer for a failed call: our own message, or a plain 503 for anything else. */
export function macSharingErrorResponse(error: unknown, label: string): Response {
  if (!(error instanceof MacSharingError)) console.error(`[mac-sharing] ${label}`, error);
  return Response.json(
    { error: error instanceof MacSharingError ? error.message : "Sharing is temporarily unavailable." },
    { status: error instanceof MacSharingError ? error.status : 503, headers: { "Cache-Control": "no-store" } },
  );
}
