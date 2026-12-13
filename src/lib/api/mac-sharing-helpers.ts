import { createHash, createHmac, randomBytes, randomInt } from "node:crypto";

import { PUBLIC_FILE_MAX_BYTES } from "./public-files-helpers";

/**
 * Free sharing from the Mac app (2026-12-07): the pieces with no database or
 * storage behind them. A Mac links to an Agent OS Cloud account once (a code
 * the Mac shows, approved on the cloud), then publishes public snapshots that
 * belong to the account. `mac-sharing.ts` does the rest.
 */

/** What one free account may keep shared at once, and how many shares a day. */
export const ACCOUNT_SHARE_CAP_BYTES = 1024 ** 3;
export const ACCOUNT_SHARES_PER_DAY = 100;
export const ACCOUNT_SHARE_MAX_BYTES = PUBLIC_FILE_MAX_BYTES;

/** A link request lives ten minutes and may send five emailed codes. */
export const MAC_LINK_REQUEST_TTL_SECONDS = 600;
export const MAC_LINK_MAX_CODES = 5;
/** Link requests anyone may start in ten minutes, all Macs together. */
export const MAC_LINK_REQUESTS_PER_TEN_MINUTES = 500;
/** And from one network address, so one script can't use up the shared allowance above. */
export const MAC_LINK_REQUESTS_PER_ADDRESS = 20;
/** How often the Mac asks whether the person approved. */
export const MAC_LINK_POLL_INTERVAL_SECONDS = 3;

/** No 0/O, 1/I: the person may read the code off one screen onto another. */
const USER_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function newUserCode(): string {
  let code = "";
  for (let i = 0; i < 8; i++) code += USER_CODE_ALPHABET[randomInt(USER_CODE_ALPHABET.length)];
  return code;
}

/** Shown as ABCD-EFGH; typed either way. */
export function formatUserCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export function normalizeUserCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.toUpperCase().replace(/[\s-]/g, "");
  return /^[A-HJ-NP-Z2-9]{8}$/.test(code) ? code : null;
}

/** A secret only the Mac holds: the device code while linking, then the link's token. */
export function newSecret(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

export function newPublicShareId(): string {
  return randomBytes(24).toString("base64url");
}

export function validMacId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(value);
}

/** The Mac's name as the person sees it on the approval page: one line, 100 characters. */
export function cleanMacName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
  return name || null;
}

/** The Mac's own name for a shared file (its agent and path): opaque here, one per share. */
export function validShareSource(value: unknown): value is string {
  return typeof value === "string"
    && value.length > 0
    && new TextEncoder().encode(value).length <= 2048
    && !/[\x00-\x1f\x7f]/.test(value);
}

/** The name the file is shown and downloaded under: its last path part, no control characters. */
export function cleanShareFilename(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.split(/[\\/]/).pop()!.replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, 255);
  return name && name !== "." && name !== ".." ? name : null;
}

/** Where a free share's bytes live. Immutable per upload; the sweep reclaims any no row names. */
export function accountShareKey(userId: string, uploadId: string): string {
  return `account-shares/${userId}/${uploadId}`;
}

export const ACCOUNT_SHARE_KEY_PATTERN = /^account-shares\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/;

/** A key the Mac hands back must be one this account was given to upload to. */
export function isAccountShareKeyFor(userId: string, key: unknown): key is string {
  return typeof key === "string"
    && ACCOUNT_SHARE_KEY_PATTERN.test(key)
    && key.startsWith(`account-shares/${userId}/`);
}

/** `Authorization: Bearer <token>` from a linked Mac. */
export function bearerToken(header: string | null): string | null {
  const match = header?.match(/^Bearer\s+([A-Za-z0-9_-]{43})$/);
  return match ? match[1] : null;
}

/** The size the account would keep shared after replacing `replacing` bytes with `adding`. */
export function overAccountAllowance(usedBytes: number, replacingBytes: number, addingBytes: number): boolean {
  return usedBytes - replacingBytes + addingBytes > ACCOUNT_SHARE_CAP_BYTES;
}

/**
 * Who asked for a link request, for the per-address limit: a keyed hash of
 * the network address, never the address itself (`mac_link_requests.requester`).
 */
export function requesterHash(address: string, secret: string): string | null {
  const trimmed = address.trim();
  if (!trimmed || trimmed === "unknown" || !secret) return null;
  return createHmac("sha256", secret).update(`mac-link-requester\0${trimmed.toLowerCase()}`, "utf8").digest("hex");
}

/**
 * Programs, installers and scripts that run when opened: a free share refuses
 * them (anyone can make a free account, and a download from our address must
 * not be a way to hand out software). Archives, code and documents without
 * macros stay shareable.
 */
const PROGRAM_EXTENSIONS = new Set([
  // Windows
  "exe", "msi", "msix", "msixbundle", "appx", "appxbundle", "msp", "mst", "com", "scr", "pif", "cpl", "msc",
  "bat", "cmd", "vbs", "vbe", "jse", "wsf", "wsh", "ps1", "psm1", "hta", "lnk", "url", "scf", "reg", "inf",
  "gadget", "application", "appref-ms", "xbap", "chm", "dll", "sys",
  // macOS
  "app", "pkg", "mpkg", "dmg", "command", "terminal", "scpt", "scptd",
  // Linux
  "deb", "rpm", "appimage", "run", "snap",
  // Phones
  "apk", "aab", "xapk", "apks", "ipa",
  // Java
  "jar", "jnlp",
  // Disk images
  "iso", "img", "vhd", "vhdx",
  // Office files with macros, and add-ins
  "docm", "dotm", "xlsm", "xltm", "xlam", "xll", "pptm", "potm", "ppam", "ppsm", "sldm", "iqy",
]);

export function isProgramFilename(filename: string): boolean {
  // Windows drops trailing dots and spaces when it saves: "setup.exe." is "setup.exe".
  const extension = filename.toLowerCase().replace(/[.\s]+$/, "").match(/\.([a-z0-9-]+)$/)?.[1];
  return extension !== undefined && PROGRAM_EXTENSIONS.has(extension);
}
