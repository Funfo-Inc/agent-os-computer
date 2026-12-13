import { NextResponse, type NextRequest } from "next/server";

import { getObjectIfExists } from "@/lib/r2/client";
import { avatarContentType, avatarObjectKey } from "@/lib/r2/user-avatars";
import { applyUntrustedFileHeaders } from "@/lib/untrusted-file-headers";

/**
 * GET /api/avatars/[userId]/[file]
 *
 * An uploaded profile picture (see `src/lib/r2/user-avatars.ts`). This
 * replaces reading the bucket's public `r2.dev` URL, which exposed every
 * object in the bucket, not just pictures.
 *
 * No sign-in check, deliberately: pictures render where there is no session
 * cookie (the cookie-free team embed, localhost and preview hosts reading the
 * shared bucket), the file name is a random UUID, and a profile picture is
 * what the r2.dev URL already made public. What this route must never do is
 * reach anything else, so both segments are matched against the exact shape
 * uploads write and the key is rebuilt from them — no other prefix, no `..`,
 * no SVG or HTML.
 *
 * The bytes are immutable (a new upload gets a new name), so the response is
 * cached for a year, by the browser and the CDN.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 10;

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ userId: string; file: string }> },
): Promise<Response> {
  const { userId, file } = await params;
  const key = avatarObjectKey(userId, file);
  const contentType = avatarContentType(file);
  if (!key || !contentType) {
    return NextResponse.json({ error: "not found" }, { status: 404, headers: NO_STORE });
  }

  let object: Response | null;
  try {
    object = await getObjectIfExists(key);
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 502, headers: NO_STORE });
  }
  if (!object?.body) {
    return NextResponse.json({ error: "not found" }, { status: 404, headers: NO_STORE });
  }

  const headers = new Headers({
    "Content-Type": contentType,
    "Cache-Control": "public, max-age=31536000, s-maxage=31536000, immutable",
  });
  applyUntrustedFileHeaders(headers, contentType);
  const length = object.headers.get("content-length");
  if (length) headers.set("Content-Length", length);
  return new Response(object.body, { status: 200, headers });
}
