import "server-only";

import { randomBytes } from "node:crypto";

import { canPublishFilePath, PUBLIC_FILE_MAX_BYTES } from "@/lib/api/public-files-helpers";
import { resolveWorkspaceAccess } from "@/lib/api/workspace-file-access";
import { discardStagedWorkspaceFile, stageWorkspaceFile } from "@/lib/api/workspace-file-relay";
import type { TenantRole } from "@/lib/agents/run-access";
import { SITE_URL } from "@/lib/branding";
import { macCloudProfile, type MacCloudProfile } from "@/lib/mac-cloud-profile";
import { getObjectIfExists } from "@/lib/r2/client";
import { decryptJson, encryptJson, type EncryptedEnvelope } from "@/lib/serverless/crypto";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/supabase/types";

import { bridgeRequest, hostBridge } from "./host-bridge";
import { hostIdentity } from "./host-identity";

/**
 * Free sharing from the Mac app: the Mac's half (the cloud's half is
 * `src/lib/api/mac-sharing.ts`; how the two meet is
 * docs/public-file-sharing.md#free-sharing-from-the-mac).
 *
 * This Mac keeps one row (`mac_cloud_link`): a random id of its own, and once
 * the person approves, the token the cloud gave it and the account's email.
 * The token is encrypted with this Mac's key and never reaches the page.
 * Sharing a file reads it from the agent computer the way a cloud share does
 * (`stageWorkspaceFile`, confined to the person's own file area), then sends
 * the bytes straight to the cloud's storage at an address made for them.
 */

export class CloudSharingError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

type LinkRow = Database["public"]["Tables"]["mac_cloud_link"]["Row"];
type Pending = { deviceCode: string; userCode: string; verificationUrl: string; interval: number };

export type MacShareSource = { agent: string; path: string };
export type MacSharer = { tenantId: string; userId: string; userEmail: string | null; role: TenantRole };
export type MacShareInfo = {
  publicId: string; filename: string; sizeBytes: number; updatedAt: string; takenDown: boolean;
  /** The share's page as the cloud names it (its share domain); absent from a cloud without one. */
  url?: string;
};

type LinkedAccount = { email: string | null; profile?: MacCloudProfile };

export type CloudLinkState =
  | ({ linked: true; cloud: string } & LinkedAccount)
  | { linked: false; cloud: string; pending: { userCode: string; verificationUrl: string; interval: number } | null };

const CLOUD_TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 120_000;

/**
 * Agent OS Cloud, where this Mac shares: the cloud the Mac app's window shows
 * (`AGENT_OS_CLOUD_URL`, which the app hands the VM, so a developer's preview
 * is used for both), else ours.
 */
export function cloudOrigin(): string {
  const configured = process.env.AGENT_OS_CLOUD_URL?.trim();
  if (configured) {
    try {
      const url = new URL(configured);
      if (url.protocol === "https:" || (url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost"))) {
        return url.origin;
      }
    } catch {
      // Not an address: ours.
    }
  }
  return SITE_URL;
}

/**
 * The public page of a file shared from this Mac: the address the cloud gave
 * (free shares live on a domain of their own, docs/public-file-sharing.md#the-share-domain),
 * else the cloud's own address.
 */
export function sharedFileUrl(publicId: string, given?: string): string {
  const path = `/p/files/${encodeURIComponent(publicId)}`;
  if (given) {
    try {
      const url = new URL(given);
      const local = url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost");
      if ((url.protocol === "https:" || local) && url.pathname === path && !url.search && !url.hash && !url.username) {
        return url.href;
      }
    } catch {
      // Not an address: the cloud's own below.
    }
  }
  return `${cloudOrigin()}${path}`;
}

/** How the Mac names a file to the cloud: its agent and its path there. */
export function macShareSource(source: MacShareSource): string {
  return `${source.agent}/${source.path}`;
}

function sealed(value: unknown): Json {
  return encryptJson(value) as unknown as Json;
}

function opened<T>(value: Json | null): T | null {
  if (!value) return null;
  try {
    return decryptJson<T>(value as unknown as EncryptedEnvelope);
  } catch {
    // Sealed with a key this Mac no longer has: as good as gone.
    return null;
  }
}

async function readRow(): Promise<LinkRow | null> {
  const { data, error } = await supabaseAdmin().from("mac_cloud_link").select("*").eq("id", true).maybeSingle();
  if (error) throw new CloudSharingError(503, "Sharing is temporarily unavailable.");
  return data;
}

async function writeRow(fields: Partial<Omit<LinkRow, "id" | "mac_id">>): Promise<void> {
  const { error } = await supabaseAdmin().from("mac_cloud_link")
    .update({ ...fields, updated_at: new Date().toISOString() }).eq("id", true);
  if (error) throw new CloudSharingError(503, "Sharing is temporarily unavailable.");
}

/** This Mac's row, made on first use with an id the cloud knows it by. */
async function ensureRow(): Promise<LinkRow> {
  const existing = await readRow();
  if (existing) return existing;
  const { error } = await supabaseAdmin().from("mac_cloud_link")
    .insert({ id: true, mac_id: randomBytes(18).toString("base64url") });
  // Two first uses at once: the other one's row is as good.
  if (error && error.code !== "23505") throw new CloudSharingError(503, "Sharing is temporarily unavailable.");
  const row = await readRow();
  if (!row) throw new CloudSharingError(503, "Sharing is temporarily unavailable.");
  return row;
}

async function linkedToken(): Promise<string> {
  const token = opened<{ token: string }>((await readRow())?.token ?? null)?.token;
  if (!token) throw new CloudSharingError(401, "Link this Mac to share.");
  return token;
}

/** The cloud said the token is no good (unlinked there, or the account is gone): forget it. */
async function forgetToken(rejected: string): Promise<never> {
  const row = await readRow();
  if (row?.token && opened<{ token: string }>(row.token)?.token === rejected) {
    const { error } = await supabaseAdmin().from("mac_cloud_link")
      .update({ token: null, email: null, linked_at: null, updated_at: new Date().toISOString() })
      .eq("id", true).eq("token->>iv", (row.token as EncryptedEnvelope).iv);
    if (error) throw new CloudSharingError(503, "Sharing is temporarily unavailable.");
  }
  throw new CloudSharingError(401, "This Mac is no longer linked. Link it again to share.");
}

type CloudAnswer = { status: number; body: Record<string, unknown> };

async function askCloud(path: string, init: { method: string; token?: string; body?: unknown }): Promise<CloudAnswer> {
  let response: Response;
  try {
    response = await fetch(`${cloudOrigin()}${path}`, {
      method: init.method,
      headers: {
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
      signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS),
    });
  } catch {
    throw new CloudSharingError(502, "Agent OS Cloud can't be reached. Check the internet connection and try again.");
  }
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  return { status: response.status, body: body && typeof body === "object" ? body : {} };
}

/** The cloud's own words for a refusal, or ours when it gave none. */
function refused(answer: CloudAnswer, fallback: string): CloudSharingError {
  const message = typeof answer.body.error === "string" && answer.body.error ? answer.body.error : fallback;
  return new CloudSharingError(answer.status >= 400 && answer.status < 600 ? answer.status : 502, message);
}

// --- Linking ------------------------------------------------------------------

function pendingOf(row: LinkRow | null): Pending | null {
  if (!row?.pending || !row.pending_expires_at || Date.parse(row.pending_expires_at) <= Date.now()) return null;
  return opened<Pending>(row.pending);
}

function linkedAccount(row: LinkRow | null): LinkedAccount | null {
  const credentials = opened<{ token: string; profile?: MacCloudProfile }>(row?.token ?? null);
  if (!credentials?.token) return null;
  return { email: row?.email ?? null, ...(credentials.profile && { profile: credentials.profile }) };
}

/**
 * Whether this Mac is linked. A link still waiting for approval is asked
 * about once here, so coming back to the Mac after approving in the window's
 * cloud page (which reloads this page) finds it linked.
 */
export async function cloudLinkState(): Promise<CloudLinkState> {
  const row = await readRow();
  const cloud = cloudOrigin();
  const pending = pendingOf(row);
  if (row && pending) {
    const polled = await pollPending(row, pending);
    if (polled.status === "linked") {
      return { linked: true, email: polled.email, ...(polled.profile && { profile: polled.profile }), cloud };
    }
    if (polled.status === "pending") {
      return { linked: false, cloud, pending: { userCode: pending.userCode, verificationUrl: pending.verificationUrl, interval: pending.interval } };
    }
  }
  const account = linkedAccount(row);
  return account ? { linked: true, ...account, cloud } : { linked: false, cloud, pending: null };
}

/** Starts a link: the code to show, and the cloud page to approve it on. */
export async function startCloudLink(includeProfile = false): Promise<{ userCode: string; verificationUrl: string; interval: number; expiresIn: number }> {
  const row = await ensureRow();
  const macName = (await hostIdentity().catch(() => null))?.computerName || "Mac";
  const answer = await askCloud("/api/mac/link/start", { method: "POST", body: { macId: row.mac_id, macName } });
  const body = answer.body as { deviceCode?: unknown; userCode?: unknown; verificationUrl?: unknown; expiresIn?: unknown; interval?: unknown };
  if (answer.status !== 201 || typeof body.deviceCode !== "string" || typeof body.userCode !== "string" || typeof body.verificationUrl !== "string") {
    throw refused(answer, "Could not start linking. Try again.");
  }
  // Only a page of the cloud this Mac shares with: it is opened in the window.
  const approvalPage = new URL(body.verificationUrl);
  if (approvalPage.origin !== cloudOrigin()) throw new CloudSharingError(502, "Could not start linking. Try again.");
  if (includeProfile) approvalPage.searchParams.set("profile", "1");
  const expiresIn = typeof body.expiresIn === "number" && body.expiresIn > 0 ? body.expiresIn : 600;
  const interval = typeof body.interval === "number" && body.interval > 0 ? body.interval : 3;
  const pending: Pending = { deviceCode: body.deviceCode, userCode: body.userCode, verificationUrl: approvalPage.href, interval };
  await writeRow({ pending: sealed(pending), pending_expires_at: new Date(Date.now() + expiresIn * 1000).toISOString() });
  return { userCode: pending.userCode, verificationUrl: pending.verificationUrl, interval, expiresIn };
}

export type CloudLinkPoll =
  | ({ status: "linked" } & LinkedAccount)
  | { status: "pending" }
  | { status: "ended"; error: string };

// Account, Share and a returning Mac window may poll the same one-use code together.
const activePolls = new Map<string, Promise<CloudLinkPoll>>();

export async function pollCloudLink(): Promise<CloudLinkPoll> {
  const row = await readRow();
  const pending = pendingOf(row);
  if (row && pending) return pollPending(row, pending);
  // Another view may already have finished the link.
  const account = linkedAccount(row);
  if (!row?.pending && account) return { status: "linked", ...account };
  return { status: "ended", error: "This request has expired. Start again." };
}

function pollPending(row: LinkRow, pending: Pending): Promise<CloudLinkPoll> {
  const active = activePolls.get(pending.deviceCode);
  if (active) return active;
  const poll = finishPoll(pending, row).finally(() => activePolls.delete(pending.deviceCode));
  activePolls.set(pending.deviceCode, poll);
  return poll;
}

async function finishPoll(pending: Pending, row: LinkRow): Promise<CloudLinkPoll> {
  // A late reply must never reinstate a link after unlink or replace a newer request.
  const store = async (fields: Partial<LinkRow>) => {
    const { data, error } = await supabaseAdmin().from("mac_cloud_link")
      .update({ ...fields, pending: null, pending_expires_at: null, updated_at: new Date().toISOString() })
      .eq("id", true).eq("pending->>iv", (row.pending as EncryptedEnvelope).iv).select("id").maybeSingle();
    if (error) throw new CloudSharingError(503, "Could not check. Try again.");
    return Boolean(data);
  };
  const answer = await askCloud("/api/mac/link/poll", { method: "POST", body: { deviceCode: pending.deviceCode } });
  const body = answer.body as { status?: unknown; token?: unknown; email?: unknown; profile?: MacCloudProfile };
  if (answer.status === 200 && body.status === "pending") return { status: "pending" };
  if (answer.status === 200 && body.status === "linked" && typeof body.token === "string") {
    const email = typeof body.email === "string" ? body.email : null;
    const shared = body.profile;
    const profile = new URL(pending.verificationUrl).searchParams.get("profile") === "1" && shared && typeof shared === "object"
      ? macCloudProfile({ username: shared.username, avatar_url: shared.avatarUrl }, cloudOrigin()) : undefined;
    const account = { email, ...(profile && { profile }) };
    const saved = await store({ token: sealed({ token: body.token, profile }), email, linked_at: new Date().toISOString() });
    if (!saved) {
      await revokeToken(body.token);
      return { status: "ended", error: "This request has ended. Start again." };
    }
    // Reapproving under another account must release the previous account's grant too.
    const previous = opened<{ token: string }>(row.token);
    if (previous) await revokeToken(previous.token);
    return { status: "linked", ...account };
  }
  if (answer.status === 410 || answer.status === 400) {
    const error = refused(answer, "This request has ended. Start again.").message;
    // A second server request can observe an already-consumed cloud code while
    // the successful poll is still saving its token. Leave that write eligible.
    if (answer.status === 400 || error === "This request has expired. Start again.") await store({});
    return { status: "ended", error };
  }
  throw refused(answer, "Could not check. Try again.");
}

async function revokeToken(token: string): Promise<void> {
  await askCloud("/api/mac/link", { method: "DELETE", token }).catch(() => null);
}

/**
 * Unlinks this Mac: the cloud forgets the token, and so does the Mac. Its
 * shared files stay up. Using this Mac from other devices ends with the link
 * (the cloud deletes its address and tunnel as it forgets the token).
 */
export async function unlinkCloud(): Promise<void> {
  const token = opened<{ token: string }>((await readRow())?.token ?? null)?.token;
  // Best effort: an unreachable cloud must not keep the Mac linked.
  if (token) await revokeToken(token);
  await writeRow({ token: null, email: null, linked_at: null, pending: null, pending_expires_at: null });
  if (hostBridge()) await bridgeRequest("/remote/turn-off", {}).catch(() => null);
}

/**
 * A request to the cloud as this Mac, with its link: for using this Mac from
 * other devices (remote-access.ts). A token the cloud no longer knows is
 * forgotten here too.
 */
export async function askCloudAsThisMac(
  path: string, method: string, body?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const token = await linkedToken();
  const answer = await askCloud(path, { method, token, body });
  if (answer.status === 401) await forgetToken(token);
  return answer;
}

/** The cloud's own words for a refusal, or ours when it gave none. */
export function cloudRefusal(answer: { status: number; body: Record<string, unknown> }, fallback: string): CloudSharingError {
  return refused(answer, fallback);
}

// --- Sharing ------------------------------------------------------------------

function shareOf(value: unknown): MacShareInfo | null {
  if (!value || typeof value !== "object") return null;
  const share = value as Record<string, unknown>;
  if (typeof share.publicId !== "string" || typeof share.filename !== "string") return null;
  return {
    publicId: share.publicId,
    filename: share.filename,
    sizeBytes: Number(share.sizeBytes) || 0,
    updatedAt: typeof share.updatedAt === "string" ? share.updatedAt : new Date().toISOString(),
    takenDown: share.takenDown === true,
    ...(typeof share.url === "string" ? { url: share.url } : {}),
  };
}

async function assertMayShare(sharer: MacSharer, source: MacShareSource): Promise<void> {
  const access = await resolveWorkspaceAccess({ ...sharer, agentSlug: source.agent });
  if (!access.ok) throw new CloudSharingError(access.status, "File not found.");
  if (!canPublishFilePath(source.path, access.segments)) {
    throw new CloudSharingError(403, "Only files in your own file area can be shared publicly.");
  }
}

/** Is this file shared from this Mac, and how much of the account's allowance is used. */
export async function macShareState(source: MacShareSource): Promise<{ publication: MacShareInfo | null; usedBytes: number; capBytes: number }> {
  const token = await linkedToken();
  const answer = await askCloud(`/api/mac/shares?${new URLSearchParams({ source: macShareSource(source) })}`, { method: "GET", token });
  if (answer.status === 401) return forgetToken(token);
  if (answer.status !== 200) throw refused(answer, "Could not check. Try again.");
  return {
    publication: shareOf(answer.body.publication),
    usedBytes: Number(answer.body.usedBytes) || 0,
    capBytes: Number(answer.body.capBytes) || 0,
  };
}

/**
 * Shares the file, or updates its snapshot (`publicId`, the link it has now).
 * The cloud checks the size, the account's allowance and the daily limit
 * before it hands out the upload address, and again when it is done.
 */
export async function shareFromMac(sharer: MacSharer, source: MacShareSource, publicId?: string): Promise<MacShareInfo> {
  const token = await linkedToken();
  await assertMayShare(sharer, source);
  const staged = await stageWorkspaceFile({
    tenantId: sharer.tenantId, agentSlug: source.agent, filePath: source.path,
    source: { kind: "file", maxBytes: PUBLIC_FILE_MAX_BYTES },
    confinedTo: source.path.split("/").slice(0, 2).join("/"),
  });
  if (!staged.ok) {
    throw new CloudSharingError(staged.status, staged.status === 413
      ? "Public snapshots must be 25 MB or smaller."
      : "Could not read this file. Try again when the agent computer is ready.");
  }
  try {
    if (!Number.isSafeInteger(staged.size) || staged.size < 0 || staged.size > PUBLIC_FILE_MAX_BYTES) {
      throw new CloudSharingError(413, "Public snapshots must be 25 MB or smaller.");
    }
    const name = macShareSource(source);
    const filename = source.path.split("/").pop()!;
    const reserved = await askCloud("/api/mac/shares/upload", {
      method: "POST", token, body: { source: name, filename, sizeBytes: staged.size, publicId },
    });
    if (reserved.status === 401) return await forgetToken(token);
    const upload = reserved.body as { key?: unknown; uploadUrl?: unknown; headers?: unknown };
    if (reserved.status !== 201 || typeof upload.key !== "string" || typeof upload.uploadUrl !== "string") {
      throw refused(reserved, "Could not upload the snapshot. Try again.");
    }
    const bytes = await getObjectIfExists(staged.tempKey);
    if (!bytes) throw new CloudSharingError(409, "The file changed during upload. Try again.");
    const body = Buffer.from(await bytes.arrayBuffer());
    if (body.byteLength !== staged.size) throw new CloudSharingError(409, "The file changed during upload. Try again.");
    const headers = new Headers();
    if (upload.headers && typeof upload.headers === "object") {
      for (const [header, value] of Object.entries(upload.headers as Record<string, unknown>)) {
        if (typeof value === "string") headers.set(header, value);
      }
    }
    let put: Response;
    try {
      put = await fetch(upload.uploadUrl, { method: "PUT", headers, body, signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
    } catch {
      throw new CloudSharingError(502, "Agent OS Cloud can't be reached. Check the internet connection and try again.");
    }
    if (!put.ok) throw new CloudSharingError(502, "Could not upload the snapshot. Try again.");
    const finished = await askCloud("/api/mac/shares", {
      method: "POST", token, body: { source: name, filename, key: upload.key, publicId },
    });
    if (finished.status === 401) return await forgetToken(token);
    const publication = shareOf(finished.body.publication);
    if ((finished.status !== 200 && finished.status !== 201) || !publication) {
      throw refused(finished, "Could not upload the snapshot. Try again.");
    }
    return publication;
  } finally {
    await discardStagedWorkspaceFile(staged).catch(() => undefined);
  }
}

/** Stops sharing: the link stops at once, in the cloud. */
export async function stopMacShare(source: MacShareSource, publicId: string): Promise<void> {
  const token = await linkedToken();
  const answer = await askCloud("/api/mac/shares", { method: "DELETE", token, body: { source: macShareSource(source), publicId } });
  if (answer.status === 401) return forgetToken(token);
  if (answer.status !== 200) throw refused(answer, "Could not stop sharing. Try again.");
}

export function cloudSharingErrorResponse(error: unknown, label: string): Response {
  if (!(error instanceof CloudSharingError)) console.error(`[cloud-sharing] ${label}`, error);
  return Response.json(
    { error: error instanceof CloudSharingError ? error.message : "Sharing is temporarily unavailable." },
    { status: error instanceof CloudSharingError ? error.status : 503, headers: { "Cache-Control": "no-store" } },
  );
}
