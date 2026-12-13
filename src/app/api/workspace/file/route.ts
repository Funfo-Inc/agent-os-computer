import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import {
  canReadFilePath,
  ownerWorkspaceSegments,
  pathWithinOwnWorkspace,
  resolveWorkspaceAccess,
} from "@/lib/api/workspace-file-access";
import {
  mimeForExtension,
  readAgentWorkspaceFile,
} from "@/lib/api/workspace-file-read";
import { isPdfRenderable } from "@/lib/api/workspace-file-formats";
import { AgentComputerFileError } from "@/lib/api/workspace-file-http";
import {
  relayWorkspaceFile,
  workspaceFileRelayEnabled,
} from "@/lib/api/workspace-file-relay";
import {
  relayKeyWithinScope,
  workspaceFileDeliveryFor,
  workspaceFileRelayScope,
} from "@/lib/api/workspace-file-relay-keys";
import { renderAgentWorkspaceFileAsPdf } from "@/lib/api/workspace-file-render-pdf";
import { getObject, headObject, presignGet } from "@/lib/r2/client";
import { untrustedFileHeaders } from "@/lib/untrusted-file-headers";
import { runtimeExec } from "@/lib/runtime/client";
import { agentRootShell } from "@/lib/runtime/computer-root";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// A 100 MB relay upload runs ~15 s on the box; the legacy exec transfer of a
// large file can take far longer, and the streamed fallback for fetch()
// callers holds the function open for the client's download.
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** Lifetime of the presigned GET a byte-mode request is redirected to. */
const RELAY_GET_TTL_SECONDS = 10 * 60;
/**
 * Lifetime of the presigned GET handed back by a `?relay=1` metadata call.
 * The renderer loads it as soon as it mounts, but a preview can sit open and
 * remount (tab switch, resize) — so match the relay objects' own lifetime
 * (the sweep expires them after an hour) rather than the redirect's.
 */
const RELAY_META_URL_TTL_SECONDS = 60 * 60;

/**
 * Hard ceiling for byte-mode (`?mode=inline` and `?mode=download`) reads.
 * Anything above this short-circuits to 413 before we touch the runtime
 * exec output — large workspace files would otherwise pour megabytes of
 * base64 through the shell→stdout→JSON.parse pipeline and pin the runtime.
 *
 * The JSON-preview path keeps its own much smaller 256 KiB cap (defined in
 * the inline Node script below) since the text body has to fit in a JSON
 * response.
 */
const PREVIEW_MAX_BYTES = 100 * 1024 * 1024;

/**
 * Returns a read-only file preview from the agent-level workspace on the
 * agent computer. Everything goes over runtime exec rather than a runtime
 * HTTP endpoint, so the workspace browser works even when the runtime
 * package in the container is stale.
 *
 * Four modes:
 *   - default (no `mode`): JSON with `content` (text) for ≤256 KiB files,
 *     or `binary: true` for anything that fails the text-shape sniff.
 *     Used by Markdown / code viewers that need the parsed text payload.
 *   - `mode=inline`: the bytes with `Content-Disposition: inline` and a
 *     Content-Type derived from the file extension. Used by PDF / image /
 *     media / docx / xlsx viewers so the browser renders the bytes in-page.
 *   - `mode=download`: same bytes, but `Content-Disposition: attachment`
 *     with a safely-encoded filename so the browser saves to disk.
 *   - `mode=render-pdf`: the file converted to PDF by LibreOffice on the
 *     runtime, for slide decks and legacy office formats no in-browser
 *     renderer handles. Cached runtime-side by mtime + size.
 *
 * The three byte modes don't carry the bytes over exec: the agent computer
 * pushes the file to R2 itself and the browser is redirected to a presigned
 * GET (or, for `fetch()` callers that can't follow a cross-origin redirect,
 * the bytes are streamed through from R2) — see workspace-file-relay.ts for
 * why, and `?deliver=redirect|stream` to force either. The base64-over-exec
 * transfer below remains as the fallback when the relay leg fails, and is
 * what `WORKSPACE_FILE_RELAY=off` reverts to.
 *
 * Two extras let the viewer open a byte-rendered file in ONE exec round trip
 * instead of two (metadata, then bytes):
 *   - `?relay=1` on the metadata call relays the file (or its PDF render, for
 *     convertible office formats) in that same round trip and adds `relay:
 *     { kind, key, url, contentType }` — a presigned URL src-loading renderers
 *     use directly, plus the object's key.
 *   - `?relayKey=<key>` on a byte mode serves that existing object after one
 *     HEAD, no exec — for the fetch()-based renderers, the embed's blob
 *     download, and a Download click right after a preview. The key has to
 *     sit under this request's own tenant/agent/path scope.
 */
export async function GET(request: NextRequest): Promise<Response> {
  try {
    return await serveWorkspaceFile(request);
  } catch (error) {
    // The agent computer could not answer (busy, restarting, out of the
    // provider's rotation): a 502, as the other reads it serves answer, which
    // the viewer and the chat's thumbnails already handle. Five thumbnails at
    // once reached Sentry as uncaught 500s on 2026-12-09 while one agent
    // computer was out for a minute. Anything else is a bug and still throws.
    if (!(error instanceof AgentComputerFileError)) throw error;
    console.warn(`[workspace-file] ${error.message}`);
    return NextResponse.json({ error: error.message }, { status: 502, headers: NO_STORE });
  }
}

async function serveWorkspaceFile(request: NextRequest): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { searchParams } = new URL(request.url);
  const agentSlug = searchParams.get("agent");
  const filePath = searchParams.get("path");
  if (!agentSlug || agentSlug.trim().length === 0) {
    return NextResponse.json(
      { error: "agent is required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!filePath || filePath.trim().length === 0) {
    return NextResponse.json(
      { error: "path is required" },
      { status: 400, headers: NO_STORE },
    );
  }

  const access = await resolveWorkspaceAccess({
    tenantId: tenant.tenantId,
    agentSlug,
    userId: tenant.userId,
    userEmail: tenant.userEmail,
    role: tenant.role,
  });
  if (!access.ok) {
    return NextResponse.json(
      { error: access.error },
      { status: access.status, headers: NO_STORE },
    );
  }
  // A scoped member may only read the shared trees or files under their own
  // `users/<segment>/` — never another member's per-user files.
  if (!canReadFilePath(filePath, access.segments)) {
    return NextResponse.json(
      { error: "you can only read files in your own workspace" },
      { status: 403, headers: NO_STORE },
    );
  }

  const mode = searchParams.get("mode");
  // Formats the browser can't render but LibreOffice can open (.pptx/.ppt/.odp,
  // legacy .doc/.odt/.rtf) are converted to PDF on the runtime and served as
  // application/pdf, so the browser's native viewer takes over — see
  // workspace-file-render-pdf.ts. Failures fall through to a 4xx here and the
  // client shows its download panel rather than an empty frame.
  if (mode === "render-pdf" && !isPdfRenderable(filePath)) {
    return NextResponse.json(
      { error: "file type is not convertible to PDF" },
      { status: 400, headers: NO_STORE },
    );
  }
  const byteMode = mode === "render-pdf" || mode === "download" || mode === "inline";
  const relayEnabled = workspaceFileRelayEnabled();
  // A byte-mode request that already names its relay object (the viewer got
  // `relay.key` from a `?relay=1` metadata call moments ago) is served after
  // one HEAD instead of another exec round trip. The key must sit under this
  // request's own tenant/agent/path scope, so it can only ever short-circuit
  // to bytes of the file the caller was just authorized to read. An unknown
  // or already-swept key simply falls through to a fresh relay.
  const relayKey = searchParams.get("relayKey");
  if (byteMode && relayEnabled && relayKey) {
    const scope = workspaceFileRelayScope(tenant.tenantId, agentSlug, filePath);
    if (relayKeyWithinScope(relayKey, scope) && (await headObject(relayKey)).exists) {
      return deliverRelayedFile(
        request,
        {
          key: relayKey,
          contentType: mode === "render-pdf" ? "application/pdf" : mimeForExtension(filePath),
        },
        byteFilename(filePath, mode),
        mode === "download" ? "attachment" : "inline",
      );
    }
  }
  if (byteMode && relayEnabled) {
    const relayed = await relayWorkspaceFile({
      tenantId: tenant.tenantId,
      agentSlug,
      filePath,
      source:
        mode === "render-pdf"
          ? { kind: "rendered-pdf" }
          : { kind: "file", maxBytes: PREVIEW_MAX_BYTES },
    });
    if (relayed.ok) {
      return deliverRelayedFile(
        request,
        relayed,
        byteFilename(filePath, mode),
        mode === "download" ? "attachment" : "inline",
      );
    }
    if (!relayed.transport) {
      return NextResponse.json(
        { error: relayed.error },
        { status: relayed.status, headers: NO_STORE },
      );
    }
    console.warn(
      `[workspace-file] relay failed for ${agentSlug}:${filePath} (${relayed.error}); ` +
        "falling back to the exec transfer",
    );
  }
  if (mode === "render-pdf") {
    const rendered = await renderAgentWorkspaceFileAsPdf(
      tenant.tenantId,
      agentSlug,
      filePath,
    );
    if (rendered.error || !rendered.base64) {
      return NextResponse.json(
        { error: rendered.error ?? "conversion failed" },
        {
          status:
            rendered.error === "file not found"
              ? 404
              : rendered.error === "file too large to convert for preview"
                ? 413
                : 422,
          headers: NO_STORE,
        },
      );
    }
    return new Response(Buffer.from(rendered.base64, "base64"), {
      headers: {
        ...NO_STORE,
        ...untrustedFileHeaders("application/pdf"),
        "Content-Type": "application/pdf",
        "Content-Disposition": contentDisposition(
          `${filePath.replace(/\.[^.]+$/, "")}.pdf`,
          "inline",
        ),
      },
    });
  }
  if (mode === "download" || mode === "inline") {
    const body = await readAgentWorkspaceFile(tenant.tenantId, agentSlug, filePath, {
      includeBase64: true,
      maxBytes: PREVIEW_MAX_BYTES,
    });
    if (body.error) {
      const status = body.error === "file too large for preview" ? 413 : 400;
      return NextResponse.json(body, { status, headers: NO_STORE });
    }
    const bytes = Buffer.from(body.base64 ?? "", "base64");
    return new Response(bytes, {
      headers: {
        ...NO_STORE,
        // An agent's `.html` / `.svg`, inline from our origin: a link opened
        // straight in a tab must not run with the viewer's session.
        ...untrustedFileHeaders(mimeForExtension(filePath)),
        "Content-Type": mimeForExtension(filePath),
        "Content-Disposition": contentDisposition(
          filePath,
          mode === "download" ? "attachment" : "inline",
        ),
      },
    });
  }

  // Metadata call. With `?relay=1` (the viewer, for files it renders from
  // bytes) the same exec round trip also relays the file — or its LibreOffice
  // render, for convertible office formats — so the response carries a
  // presigned URL the renderer can load immediately plus the key the byte
  // modes accept as `relayKey`. Failures that aren't the relay leg's own
  // (missing, too large, unconvertible) surface here exactly as the byte
  // modes would report them, so the viewer shows its error panel instead of
  // a frame full of JSON.
  if (searchParams.get("relay") === "1" && relayEnabled) {
    const source = isPdfRenderable(filePath)
      ? ({ kind: "rendered-pdf" } as const)
      : ({ kind: "file", maxBytes: PREVIEW_MAX_BYTES } as const);
    const relayed = await relayWorkspaceFile({
      tenantId: tenant.tenantId,
      agentSlug,
      filePath,
      source,
    });
    if (relayed.ok) {
      const url = await presignGet(relayed.key, {
        expiresIn: RELAY_META_URL_TTL_SECONDS,
        contentDisposition: contentDisposition(
          byteFilename(filePath, source.kind === "rendered-pdf" ? "render-pdf" : "inline"),
          "inline",
        ),
        responseContentType: relayed.contentType,
      });
      return NextResponse.json(
        {
          path: filePath.replace(/^[/\\]+/, ""),
          size: relayed.sourceSize ?? relayed.size,
          modifiedAt: relayed.modifiedAt ?? undefined,
          truncated: false,
          binary: true,
          content: null,
          contentType: mimeForExtension(filePath),
          relay: {
            kind: source.kind,
            key: relayed.key,
            url,
            contentType: relayed.contentType,
          },
        },
        { headers: NO_STORE },
      );
    }
    if (!relayed.transport) {
      return NextResponse.json(
        { error: relayed.error },
        { status: relayed.status, headers: NO_STORE },
      );
    }
    console.warn(
      `[workspace-file] metadata relay failed for ${agentSlug}:${filePath} (${relayed.error}); ` +
        "answering without relay fields",
    );
  }

  const body = await readAgentWorkspaceFile(tenant.tenantId, agentSlug, filePath);
  if (body.error) {
    return NextResponse.json(body, { status: 400, headers: NO_STORE });
  }
  return NextResponse.json(
    { ...body, contentType: body.contentType ?? mimeForExtension(filePath) },
    { headers: NO_STORE },
  );
}

/** The filename a byte-mode response carries: the source's, or `<stem>.pdf` for a render. */
function byteFilename(filePath: string, mode: string | null): string {
  return mode === "render-pdf" ? `${filePath.replace(/\.[^.]+$/, "")}.pdf` : filePath;
}

/**
 * Deletes a single workspace file or directory (recursively) from the
 * agent-level workspace on the agent computer. Used by the workspace tree's right-click
 * "Delete" action.
 *
 * Mirrors the GET handler's tenant + agent ownership checks. Destructive
 * by nature, so the on-computer script refuses to remove the agent root or
 * the shared top-level directories (`reference`, `skills`, `users`) — only
 * entries beneath them can be deleted (e.g. a stale `users/<segment>`
 * folder).
 */
export async function DELETE(request: NextRequest): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { searchParams } = new URL(request.url);
  const agentSlug = searchParams.get("agent");
  const filePath = searchParams.get("path");
  if (!agentSlug || agentSlug.trim().length === 0) {
    return NextResponse.json(
      { error: "agent is required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!filePath || filePath.trim().length === 0) {
    return NextResponse.json(
      { error: "path is required" },
      { status: 400, headers: NO_STORE },
    );
  }

  // Gate agent access first — an embed visitor must not touch (even their own
  // segment under) an agent they have no relationship with.
  const access = await resolveWorkspaceAccess({
    tenantId: tenant.tenantId,
    agentSlug,
    userId: tenant.userId,
    userEmail: tenant.userEmail,
    role: tenant.role,
  });
  if (!access.ok) {
    return NextResponse.json(
      { error: access.error },
      { status: access.status, headers: NO_STORE },
    );
  }

  // Authorization: a member may only delete inside their OWN per-user
  // workspace (`users/<theirSegment>/...`). This blocks deleting another
  // member's files, the shared `reference`/`skills` trees, or anything at
  // the agent root — even though those are all readable. The segment is
  // derived the same way the runtime derives it (sanitized email, with the
  // userId as a legacy fallback), so a user can still delete a stale
  // userId-keyed folder of their own.
  if (
    !pathWithinOwnWorkspace(
      filePath,
      ownerWorkspaceSegments(tenant.userId, tenant.userEmail),
    )
  ) {
    return NextResponse.json(
      { error: "you can only delete files in your own workspace" },
      { status: 403, headers: NO_STORE },
    );
  }

  const result = await deleteAgentWorkspaceEntry(
    tenant.tenantId,
    agentSlug,
    filePath,
  );
  if (result.error) {
    const status = result.error === "file not found" ? 404 : 400;
    return NextResponse.json(result, { status, headers: NO_STORE });
  }
  return NextResponse.json(result, { headers: NO_STORE });
}

type WorkspaceDeleteResponse = {
  ok?: boolean;
  path?: string;
  type?: "file" | "directory";
  error?: string;
};

async function deleteAgentWorkspaceEntry(
  tenantId: string,
  agentSlug: string,
  filePath: string,
): Promise<WorkspaceDeleteResponse> {
  // The slug is written into a shell command below. The route has already
  // matched it to an agent's row, and every slug has this shape; the check is
  // here so the command never depends on that.
  if (!/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(agentSlug)) {
    return { error: "agent not found" };
  }
  const filePathB64 = Buffer.from(filePath, "utf8").toString("base64");
  const { stdout } = await runtimeExec(
    tenantId,
    String.raw`set -euo pipefail
AGENT_ROOT=${agentRootShell(agentSlug)}
FILE_PATH_B64=${JSON.stringify(filePathB64)}
export AGENT_ROOT FILE_PATH_B64
node <<'NODE'
const fs = require('node:fs/promises');
const path = require('node:path');

const root = process.env.AGENT_ROOT;
const requested = Buffer.from(process.env.FILE_PATH_B64 || '', 'base64')
  .toString('utf8')
  .replace(/^[/\\]+/, '');
const target = path.resolve(root, requested);

// Shared top-level trees we never delete wholesale — only entries beneath
// them (e.g. a single user folder) may be removed.
const PROTECTED_TOP_LEVEL = new Set(['reference', 'skills', 'users']);

function rel(p) {
  return path.relative(root, p).split(path.sep).join('/');
}

(async () => {
  if (!(target === root || target.startsWith(root + path.sep))) {
    console.log('WORKSPACE_DELETE_JSON:' + JSON.stringify({ error: 'path escapes agent workspace' }));
    return;
  }
  if (target === root) {
    console.log('WORKSPACE_DELETE_JSON:' + JSON.stringify({ error: 'refusing to delete the workspace root' }));
    return;
  }
  const relParts = rel(target).split('/').filter(Boolean);
  if (relParts.length === 1 && PROTECTED_TOP_LEVEL.has(relParts[0])) {
    console.log('WORKSPACE_DELETE_JSON:' + JSON.stringify({ error: 'refusing to delete a protected directory' }));
    return;
  }
  let info;
  try {
    info = await fs.lstat(target);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      console.log('WORKSPACE_DELETE_JSON:' + JSON.stringify({ error: 'file not found' }));
      return;
    }
    throw error;
  }
  // The caller was checked against this path as text. Only the last part of
  // it is safe from links: a folder on the way that is a link (an agent's
  // command can make one) would carry the delete into another member's
  // folder. So the folder holding the entry must really be where the text
  // says it is.
  const parent = path.dirname(target);
  const realRoot = await fs.realpath(root);
  const realParent = await fs.realpath(parent);
  if (realParent !== path.join(realRoot, path.relative(root, parent))) {
    console.log('WORKSPACE_DELETE_JSON:' + JSON.stringify({ error: 'path goes through a link' }));
    return;
  }
  const type = info.isDirectory() ? 'directory' : 'file';
  await fs.rm(target, { recursive: true, force: true });
  console.log('WORKSPACE_DELETE_JSON:' + JSON.stringify({ ok: true, path: rel(target), type }));
})().catch((error) => {
  console.log('WORKSPACE_DELETE_JSON:' + JSON.stringify({ error: error.message || String(error) }));
});
NODE`,
  );
  const line = stdout
    .split(/\r?\n/)
    .reverse()
    .find((part) => part.startsWith("WORKSPACE_DELETE_JSON:"));
  if (!line) {
    throw new Error(`agent computer delete returned no JSON marker: ${stdout.slice(0, 500)}`);
  }
  return JSON.parse(
    line.slice("WORKSPACE_DELETE_JSON:".length),
  ) as WorkspaceDeleteResponse;
}

/**
 * Hand a relayed object to the browser. Navigations and no-cors subresource
 * loads get a 302 to a presigned R2 GET carrying our Content-Disposition and
 * Content-Type, so the bytes never touch this function; `fetch()` callers
 * (which a cross-origin redirect would break) get the bytes streamed through
 * from R2 with the same headers, Content-Length included so downloads show
 * progress.
 */
async function deliverRelayedFile(
  request: NextRequest,
  relayed: { key: string; contentType: string },
  filename: string,
  disposition: "attachment" | "inline",
): Promise<Response> {
  const { searchParams } = new URL(request.url);
  const contentDispositionValue = contentDisposition(filename, disposition);
  const delivery = workspaceFileDeliveryFor(request.headers, searchParams.get("deliver"));
  if (delivery === "redirect") {
    const url = await presignGet(relayed.key, {
      expiresIn: RELAY_GET_TTL_SECONDS,
      contentDisposition: contentDispositionValue,
      responseContentType: relayed.contentType,
    });
    return NextResponse.redirect(url, { status: 302, headers: NO_STORE });
  }
  const object = await getObject(relayed.key);
  const headers: Record<string, string> = {
    ...NO_STORE,
    // `?deliver=stream` is reachable by plain navigation, so the streamed
    // copy needs the same opaque-origin sandbox as the base64 path above.
    ...untrustedFileHeaders(relayed.contentType),
    "Content-Type": relayed.contentType,
    "Content-Disposition": contentDispositionValue,
  };
  const contentLength = object.headers.get("content-length");
  if (contentLength) headers["Content-Length"] = contentLength;
  return new Response(object.body, { headers });
}

function downloadFilename(filePath: string): string {
  return (filePath.split("/").filter(Boolean).pop() ?? "workspace-file").replace(/"/g, "");
}

// Build a `Content-Disposition` value that is safe for both legacy clients
// and modern browsers, even when the filename contains non-ASCII characters
// (e.g. Japanese 請求書, Chinese 报告, accented letters, …).
//
// Why this matters: Node/undici's `Headers` constructor only accepts header
// values whose bytes are in the U+0000–U+00FF range (per the Fetch spec's
// ABNF for `field-value`). Passing a raw UTF-8 filename throws
// `TypeError: Headers.append: ".." is an invalid header value`, which Next
// surfaces as a 500 on the byte-mode route — so the browser just sees a
// failed request and the file never downloads or previews.
//
// RFC 6266 § 4 (which extends RFC 2616 / RFC 5987) defines this pattern:
//   Content-Disposition: <disposition>;
//     filename="<ascii fallback>";
//     filename*=UTF-8''<percent-encoded UTF-8 bytes>
// Browsers that understand `filename*` use it (every modern engine);
// the quoted `filename=` is a transliterated ASCII fallback.
function contentDisposition(
  filePath: string,
  disposition: "attachment" | "inline",
): string {
  const raw = downloadFilename(filePath);
  const ascii = raw.replace(/[^\x20-\x7e]+/g, "_") || "workspace-file";
  const encoded = encodeURIComponent(raw).replace(
    /['()*!~]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

