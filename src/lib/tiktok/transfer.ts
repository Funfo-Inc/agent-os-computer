import { applyUntrustedFileHeaders } from "@/lib/untrusted-file-headers";
import { randomUUID } from "node:crypto";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const AGENT = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
const FILE = /^(\d{13})-([0-9a-f-]{36})\.(mp4|mov|webm)$/;
const TYPES = { mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm" } as const;
export const TIKTOK_TRANSFER_TTL_MS = 2 * 60 * 60_000;

// The random, write-once object name is the download capability. Its expiry
// is part of the storage key: changing the date points to a different object.
export function tiktokTransfer(path: string[], now = Date.now()) {
  const [tenant, agent, file] = path;
  if (path.length !== 3 || typeof agent !== "string" || !UUID.test(tenant) || !AGENT.test(agent)) return null;
  const match = FILE.exec(file);
  if (!match || !UUID.test(match[2]) || Number(match[1]) <= now) return null;
  return { key: `relay/${tenant}/${agent}/tiktok/${file}`, mime: TYPES[match[3] as keyof typeof TYPES] };
}

export function reserveTiktokTransfer(tenant: string, agent: string, mime: string, now = Date.now()) {
  const ext = Object.entries(TYPES).find(([, type]) => type === mime)?.[0];
  if (!ext) return null;
  const path = [tenant, agent, `${now + TIKTOK_TRANSFER_TTL_MS}-${randomUUID()}.${ext}`];
  const media = tiktokTransfer(path, now);
  return media && { ...media, pathname: `/api/tiktok/media/${path.join("/")}` };
}

/** TikTok's downloader consumes the response directly, including range reads. */
export async function serveTiktokTransfer(
  request: Request,
  path: string[],
  read: (key: string, method: "HEAD" | "GET", range: string | null) => Promise<Response>,
) {
  const media = tiktokTransfer(path);
  const headers = new Headers({ "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" });
  if (!media) return new Response(null, { status: 404, headers });
  const response = await read(media.key, request.method === "HEAD" ? "HEAD" : "GET", request.headers.get("range"));
  for (const key of ["accept-ranges", "content-range", "content-length", "etag"]) {
    const value = response.headers.get(key);
    if (value && (response.ok || key === "content-range")) headers.set(key, value);
  }
  if (!response.ok) {
    await response.body?.cancel();
    return new Response(null, { status: response.status === 416 ? 416 : response.status === 404 ? 404 : 502, headers });
  }
  headers.set("Content-Type", media.mime);
  applyUntrustedFileHeaders(headers, media.mime);
  return new Response(response.body, { status: response.status, headers });
}
