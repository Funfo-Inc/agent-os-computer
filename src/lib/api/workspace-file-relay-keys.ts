import { createHash } from "node:crypto";

/**
 * Pure helpers for the workspace-file R2 relay — key layout and the
 * delivery decision. Kept free of `server-only` so they can be unit-tested;
 * the orchestration (exec upload + conditional copy) lives in
 * workspace-file-relay.ts.
 *
 * Key layout (all under one prefix so a single sweep can expire the lot):
 *
 *   relay/<tenantId>/<agentSlug>/<sha256(filePath)[:32]>/tmp-<nonce>   staging
 *   relay/<tenantId>/<agentSlug>/<sha256(filePath)[:32]>/<md5>         served
 *
 * The staging key is the only one a presigned PUT ever targets. The served
 * key is content-addressed and is written solely by a control-plane
 * server-side copy guarded with `If-Match: <md5>` — so whatever is handed to
 * the browser is exactly the bytes the box hashed before uploading, even if
 * something on the shared box replays the (short-lived) PUT URL.
 */
export const WORKSPACE_FILE_RELAY_PREFIX = "relay/";

export function workspaceFileRelayScope(
  tenantId: string,
  agentSlug: string,
  filePath: string,
): string {
  const pathHash = createHash("sha256").update(filePath, "utf8").digest("hex").slice(0, 32);
  return `${WORKSPACE_FILE_RELAY_PREFIX}${tenantId}/${agentSlug}/${pathHash}`;
}

export function workspaceFileRelayTempKey(scope: string, nonce: string): string {
  return `${scope}/tmp-${nonce}`;
}

export function workspaceFileRelayFinalKey(scope: string, md5: string): string {
  return `${scope}/${md5.toLowerCase()}`;
}

/**
 * Is `key` a served (content-addressed) object of exactly this scope? Used
 * when a client hands a relay key back (`?relayKey=`) so the byte modes can
 * serve the object it names without another exec: the scope pins tenant,
 * agent and path, so a caller can only ever reach bytes of the file the
 * request was already authorized for, and never a staging object.
 */
export function relayKeyWithinScope(key: string, scope: string): boolean {
  if (!key.startsWith(`${scope}/`)) return false;
  const rest = key.slice(scope.length + 1);
  return /^[0-9a-f]{32}$/.test(rest);
}

export type WorkspaceFileDelivery = "redirect" | "stream";

/**
 * How to hand relayed bytes to this particular request.
 *
 * A navigation (top-level, `<iframe src>`, an `<a download>` click) or a
 * no-cors subresource load (`<img>`, `<audio>`, `<video>`) can follow a 302
 * straight to R2 — no CORS involved, and Vercel never touches the bytes.
 * A `fetch()` (the embed's bearer-authenticated blob download, the docx/xlsx
 * renderers) would be blocked by the cross-origin redirect, so those are
 * streamed through the control plane from R2 instead. Browsers that send no
 * `Sec-Fetch-Mode` get the safe default. `?deliver=redirect|stream` forces
 * one for tests and curl.
 */
export function workspaceFileDeliveryFor(
  headers: { get(name: string): string | null },
  override: string | null,
): WorkspaceFileDelivery {
  if (override === "redirect" || override === "stream") return override;
  const mode = (headers.get("sec-fetch-mode") ?? "").trim().toLowerCase();
  return mode === "navigate" || mode === "no-cors" ? "redirect" : "stream";
}
