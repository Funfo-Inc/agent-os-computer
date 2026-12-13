import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { getReadableObject } from "@/lib/drive/objects";
import { presignGet } from "@/lib/r2/client";
import { applyUntrustedFileHeaders } from "@/lib/untrusted-file-headers";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const MAX_TEXT_PREVIEW_BYTES = 2 * 1024 * 1024;

type Params = { params: Promise<{ objectId: string }> };

export async function GET(request: NextRequest, { params }: Params): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { objectId } = await params;
  const row = await getReadableObject(tenant.tenantId, tenant.userId, objectId);
  if (!row) {
    return NextResponse.json(
      { error: "object not found" },
      { status: 404, headers: NO_STORE },
    );
  }
  if (row.kind !== "file") {
    return NextResponse.json(
      { error: "folders are not previewable" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (row.status !== "ready" || !row.r2_key) {
    return NextResponse.json(
      { error: "object is not ready" },
      { status: 409, headers: NO_STORE },
    );
  }
  if (isTextPreview(row.mime_type, row.filename) && (row.size_bytes ?? 0) > MAX_TEXT_PREVIEW_BYTES) {
    return NextResponse.json(
      { error: "text preview is limited to 2 MB; download this file instead" },
      { status: 413, headers: NO_STORE },
    );
  }

  const range = request.headers.get("range") ?? undefined;
  const url = await presignGet(row.r2_key, {
    expiresIn: 5 * 60,
    inlineFilename: row.filename,
    responseContentType: row.mime_type ?? "application/octet-stream",
  });
  const upstream = await fetch(url, range ? { headers: { range } } : undefined);
  if (!upstream.ok || !upstream.body) {
    return NextResponse.json(
      { error: `r2 fetch failed: ${upstream.status}` },
      { status: 502, headers: NO_STORE },
    );
  }

  const headers = new Headers();
  headers.set("content-type", row.mime_type ?? upstream.headers.get("content-type") ?? "application/octet-stream");
  headers.set("content-disposition", inlineDisposition(row.filename));
  headers.set("cache-control", "private, max-age=60");
  // `mime_type` is whatever the uploader declared, served inline from our
  // origin: an HTML or SVG "file" must not run with the viewer's session.
  applyUntrustedFileHeaders(headers, headers.get("content-type"));
  for (const name of ["content-length", "content-range", "accept-ranges"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}

function isTextPreview(mimeType: string | null, filename: string): boolean {
  const mime = (mimeType ?? "").toLowerCase();
  if (mime.startsWith("text/")) return true;
  if (
    mime === "application/json" ||
    mime === "application/xml" ||
    mime === "application/javascript" ||
    mime === "application/x-javascript"
  ) {
    return true;
  }
  return /\.(csv|json|md|txt|xml|html|css|js|ts|tsx|jsx|yaml|yml|log)$/i.test(filename);
}

function inlineDisposition(filename: string): string {
  const asciiFilename = filename.replace(/[^\x20-\x7e]+/g, "_").replace(/"/g, "");
  return `inline; filename="${asciiFilename}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}
