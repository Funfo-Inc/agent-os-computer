import "server-only";

import { createHash } from "node:crypto";

import { tenantRuntimeFetch } from "@/lib/runtime/client";

import type { WorkspaceFileResponse } from "./workspace-file-read";

/**
 * Reading workspace files over the agent computer's own HTTP API instead of
 * the provider's exec, so opening a file keeps working when the cloud host's exec
 * doesn't (it was switched off for the account after the 2026-10-31 incident).
 *
 *  - `postWorkspaceFileRequest`: the full reader and the PDF render
 *    (`POST /admin/agents/:slug/workspace/file/{read,render-pdf}`, image
 *    0.209.0+), answering with the same JSON as the exec scripts. Null when
 *    the computer's image predates them, so the caller falls back to exec;
 *    a throw when the computer has them and failed, which is NOT a reason to
 *    use exec.
 *  - `readViaPreviewEndpoint`: the plain preview endpoint every image has
 *    (UTF-8 text up to 256 KiB). The last resort when exec fails on an older
 *    image: enough to open notes, pages, CSV and code, not images or PDFs.
 */

/** Long enough for a LibreOffice render (100 s) or a relay upload (110 s). */
const REQUEST_TIMEOUT_MS = 130_000;

/**
 * The agent computer could not answer a file request: no answer in time, a
 * dropped connection, or a 5xx from it or from the provider's front door
 * (the cloud host answers 503 while its health check has the computer out of
 * rotation). Not a bug in this app, so `/api/workspace/file` answers 502 for
 * it, as the other reads the computer serves do. A 4xx or an unreadable answer
 * stays a plain Error: those mean the two sides disagree, which is a bug.
 */
export class AgentComputerFileError extends Error {
  override name = "AgentComputerFileError";
}

/**
 * Ask the agent computer's own reader. Three outcomes, and the difference
 * between the last two matters:
 *
 *  - the answer (which may be a domain error such as `file not found`);
 *  - `null`: the computer's image predates the endpoint (Hono's 404 for a
 *    route that does not exist), so the caller may use the exec script;
 *  - a throw: the computer HAS the endpoint and could not answer (a timeout,
 *    a 5xx, a dropped connection). The caller must not fall back to the exec
 *    script then. That script runs as root, outside the sandbox agent commands
 *    run in, and reads whatever the path leads to, links included; the
 *    endpoint refuses links that leave the agent's folder
 *    (apps/mastra-runtime/src/workspace-path-guard.ts). If a failure could
 *    reach the script, making the endpoint fail would be a way around it.
 */
export async function postWorkspaceFileRequest<T extends object>(
  tenantId: string,
  agentSlug: string,
  action: "read" | "render-pdf",
  body: Record<string, unknown>,
  options?: { passive?: boolean; signal?: AbortSignal },
): Promise<T | null> {
  let response: Response;
  try {
    ({ response } = await tenantRuntimeFetch(
      tenantId,
      `/admin/agents/${encodeURIComponent(agentSlug)}/workspace/file/${action}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        passive: options?.passive,
        signal: options?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    ));
  } catch (error) {
    throw new AgentComputerFileError(`the agent computer did not answer the file request: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 404) {
    void response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    const message = `the agent computer could not answer the file request (HTTP ${response.status})`;
    throw response.status >= 500 ? new AgentComputerFileError(message) : new Error(message);
  }
  const json = (await response.json().catch(() => null)) as unknown;
  if (json && typeof json === "object") return json as T;
  throw new Error("the agent computer's answer to the file request was not readable");
}

type PreviewBody = {
  path?: string;
  size?: number;
  modifiedAt?: string;
  truncated?: boolean;
  binary?: boolean;
  content?: string | null;
  error?: string;
};

/**
 * The same read through the preview endpoint, as far as it can go: a preview
 * of any file, or the whole file when it is UTF-8 text it returned complete.
 * Null when it can't answer this request (binary, cut off, not cleanly UTF-8,
 * a confined read it can't check), so the caller reports the original error.
 */
export async function readViaPreviewEndpoint(
  tenantId: string,
  agentSlug: string,
  filePath: string,
  options: {
    includeBase64?: boolean;
    maxBytes?: number;
    uploadTo?: { url: string; contentType: string };
    confinedTo?: string;
  },
): Promise<WorkspaceFileResponse | null> {
  // Public sharing must follow symlinks before trusting a path; this endpoint
  // doesn't, so a confined read is never served from it.
  if (options.confinedTo) return null;
  let body: PreviewBody;
  try {
    const { response } = await tenantRuntimeFetch(
      tenantId,
      `/admin/agents/${encodeURIComponent(agentSlug)}/workspace/file?path=${encodeURIComponent(filePath)}`,
      // Someone opened this file: wake a sleeping computer, as exec did.
      { passive: false, signal: AbortSignal.timeout(30_000) },
    );
    if (response.headers.get("X-Runtime-Asleep") === "1") return null;
    body = (await response.json().catch(() => null)) as PreviewBody;
    if (!body || typeof body !== "object") return null;
    if (!response.ok) {
      return body.error === "file not found" || body.error === "path is a directory" ? { error: body.error } : null;
    }
  } catch {
    return null;
  }

  const wantsBytes = options.includeBase64 === true || Boolean(options.uploadTo);
  if (!wantsBytes) {
    return {
      path: body.path,
      size: body.size,
      modifiedAt: body.modifiedAt,
      truncated: body.truncated,
      binary: body.binary,
      content: body.binary ? null : (body.content ?? null),
      contentType: body.binary ? "application/octet-stream" : "text/plain; charset=utf-8",
    };
  }

  if (options.maxBytes && typeof body.size === "number" && body.size > options.maxBytes) {
    return { error: "file too large for preview", size: body.size, modifiedAt: body.modifiedAt, path: body.path };
  }
  // Only text the endpoint returned whole and that round-trips byte for byte.
  if (body.binary || body.truncated || typeof body.content !== "string") return null;
  const bytes = Buffer.from(body.content, "utf8");
  if (body.content.includes("�") || bytes.length !== body.size) return null;

  if (options.includeBase64) {
    return {
      path: body.path,
      size: body.size,
      modifiedAt: body.modifiedAt,
      truncated: false,
      binary: false,
      content: null,
      contentType: "text/plain; charset=utf-8",
      base64: bytes.toString("base64"),
    };
  }
  const target = options.uploadTo!;
  try {
    const put = await fetch(target.url, {
      method: "PUT",
      headers: { "Content-Type": target.contentType },
      body: bytes,
      signal: AbortSignal.timeout(60_000),
    });
    if (!put.ok) return { error: `relay upload failed: HTTP ${put.status}` };
  } catch (error) {
    return { error: `relay upload failed: ${error instanceof Error ? error.message : String(error)}` };
  }
  return {
    path: body.path,
    size: bytes.length,
    modifiedAt: body.modifiedAt,
    md5: createHash("md5").update(bytes).digest("hex"),
    uploaded: true,
  };
}
