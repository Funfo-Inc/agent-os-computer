import type { NextRequest } from "next/server";
import { publicFileById } from "@/lib/api/public-files";
import { PUBLIC_FILE_NO_STORE, publicFileHeaders } from "@/lib/api/public-files-helpers";
import { servesPublicFileKind } from "@/lib/api/share-origin";
import { getObjectIfExists } from "@/lib/r2/client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/** How the shared-file page loads a file into itself (`publicFileHeaders`). */
const EMBEDDED = new Set(["iframe", "frame", "image", "embed", "object"]);

export async function GET(request: NextRequest, { params }: { params: Promise<{ publicId: string }> }): Promise<Response> {
  try {
    const file = await publicFileById((await params).publicId);
    if (!file || !servesPublicFileKind(file.kind, request.headers.get("host"))) {
      return new Response("Not found", { status: 404, headers: PUBLIC_FILE_NO_STORE });
    }
    const upstream = await getObjectIfExists(file.r2_key);
    if (!upstream) return new Response("Not found", { status: 404, headers: PUBLIC_FILE_NO_STORE });
    const headers = publicFileHeaders(file, request.nextUrl.searchParams.get("download") === "1",
      EMBEDDED.has(request.headers.get("sec-fetch-dest") ?? ""));
    // The answer differs by how the browser asked (in a page or on its own): caches must not mix them.
    headers.set("Vary", "Sec-Fetch-Dest");
    headers.set("Content-Length", String(file.size_bytes));
    // Stream through the capability gate, never redirect to a signed R2 URL.
    // Browser and CDN caches cannot keep serving a stopped share.
    return new Response(upstream.body, { headers });
  } catch (error) {
    console.error("[public-file] Read failed", error);
    return new Response("File temporarily unavailable", { status: 503, headers: PUBLIC_FILE_NO_STORE });
  }
}
