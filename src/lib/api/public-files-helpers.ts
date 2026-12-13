import { pathWithinOwnWorkspace } from "./workspace-file-paths";

export const PUBLIC_FILE_MAX_BYTES = 25 * 1024 * 1024;

/** One canonical spelling prevents duplicate shares and traversal aliases. */
export function normalizePublicationPath(value: unknown): string | null {
  if (typeof value !== "string" || !value || new TextEncoder().encode(value).length > 2048 || /[\\\x00-\x1f\x7f]/.test(value)) return null;
  const parts = value.replace(/^\/+/, "").split("/");
  if (parts.some(part => !part || part === "." || part === "..")) return null;
  return parts.join("/");
}

export function canPublishFilePath(path: string, segments: Set<string>): boolean {
  const normalized = normalizePublicationPath(path);
  return normalized !== null && normalized.split("/").length >= 3 && pathWithinOwnWorkspace(normalized, segments);
}

export function validPublicFileId(id: string): boolean {
  return /^[A-Za-z0-9_-]{32}$/.test(id);
}

/** Header sandbox covers direct navigation too; no app-origin privileges or
 * network loads, even if the document supplies its own looser CSP. */
export const PUBLIC_FILE_CSP = publicFileCsp("sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals");

/**
 * A free share from a Mac (anyone can make one) gets scripts only: no new
 * windows, which could carry what someone typed to another site, no dialogs,
 * no downloads started by the page. The share page's frame matches
 * (`STRICT_FRAME_SANDBOX` in renderers/html.tsx).
 */
export const ACCOUNT_FILE_CSP = publicFileCsp("sandbox allow-scripts");

function publicFileCsp(sandbox: string): string {
  return [
    sandbox,
    "default-src 'none'",
    "script-src 'unsafe-inline' 'unsafe-eval'",
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data:",
    "media-src data: blob:",
    "connect-src 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
  ].join("; ");
}

export const PUBLIC_FILE_NO_STORE = {
  "Cache-Control": "private, no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer",
} as const;

/**
 * `embedded`: the browser is loading the bytes into the shared-file page (a
 * frame or a picture, by `Sec-Fetch-Dest`), not opening them on their own. A
 * free share from a Mac (`kind: "account"`) shows HTML and SVG only there,
 * under the page's "Shared by" header: opened on its own, at an address on
 * this site, it would look like a page of ours, so it downloads instead.
 */
export function publicFileHeaders(
  file: { filename: string; mime_type: string; kind?: "member" | "account" },
  download: boolean,
  embedded = false,
): Headers {
  // Unknown types download instead of letting the browser sniff executable content.
  const page = /^(text\/html|image\/svg\+xml)(;|$)/i.test(file.mime_type);
  const inline = /^(text\/(html|plain|markdown|csv|tab-separated-values)(;|$)|image\/|audio\/|video\/|application\/pdf$)/i.test(file.mime_type)
    && !(page && file.kind === "account" && !embedded);
  const ascii = file.filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const encoded = encodeURIComponent(file.filename).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return new Headers({
    ...PUBLIC_FILE_NO_STORE,
    "Content-Type": file.mime_type,
    "Content-Disposition": `${download || !inline ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encoded}`,
    "Content-Security-Policy": file.kind === "account" ? ACCOUNT_FILE_CSP : PUBLIC_FILE_CSP,
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
}
