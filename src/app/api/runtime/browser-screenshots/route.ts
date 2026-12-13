import { randomUUID } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { presignPut } from "@/lib/r2/client";

/**
 * POST /api/runtime/browser-screenshots
 *
 * Runtime-only: mints a presigned R2 PUT for one agent-made picture or clip —
 * a `browser_screenshot` PNG, a `browser_record` webm clip, a
 * `gpt_image_generate` result (png/jpeg/webp/svg/gif), or a `video_generate` /
 * `video_edit` mp4 or gif — so the runtime can offload the bytes instead of
 * returning them inline as base64 (which would be persisted into the thread
 * history and replayed into the model
 * context on every turn). Returns the stable serving path the tool result
 * stores — `GET /api/browser-screenshots/...` resolves it for the signed-in
 * viewer with a fresh short-lived R2 redirect, so nothing that expires is
 * ever written into a thread.
 *
 * Body: { tenantId: string, kind?: "png" | "jpeg" | "webp" | "webm" | "mp4" | "gif" | "svg" }  (kind
 *       defaults to "png", so runtime images predating `browser_record` keep
 *       working unchanged)
 * 200:  { uploadUrl: string, imagePath: string }
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 10;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const KINDS = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  webm: "video/webm",
  mp4: "video/mp4",
  gif: "image/gif",
  // `gpt_image_generate`'s vector output. Chat shows it with <img>, where an
  // SVG's scripts never run, and the serving route 302s to the storage host,
  // so opening the link directly runs nothing on our origin either.
  svg: "image/svg+xml",
} as const;
type Kind = keyof typeof KINDS;

function parseKind(value: unknown): Kind | null {
  if (value === undefined) return "png";
  return typeof value === "string" && value in KINDS ? (value as Kind) : null;
}

export async function POST(request: NextRequest): Promise<Response> {
  const body = (await request.json().catch(() => null)) as
    | { tenantId?: unknown; kind?: unknown }
    | null;
  const tenantId = typeof body?.tenantId === "string" ? body.tenantId : "";
  if (!UUID_RE.test(tenantId)) {
    return NextResponse.json({ error: "tenantId required" }, { status: 400, headers: NO_STORE });
  }
  const kind = parseKind(body?.kind);
  if (!kind) {
    return NextResponse.json({ error: "unsupported kind" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  // Month segment in the key so an R2 lifecycle rule can expire old prefixes
  // wholesale later; the uuid keeps the path unguessable (the serving route
  // additionally requires workspace membership).
  const period = new Date().toISOString().slice(0, 7);
  const id = randomUUID();
  const key = `browser-screenshots/${tenantId}/${period}/${id}.${kind}`;
  const uploadUrl = await presignPut(key, { contentType: KINDS[kind], expiresIn: 600 });
  return NextResponse.json(
    { uploadUrl, imagePath: `/api/browser-screenshots/${tenantId}/${period}/${id}.${kind}` },
    { headers: NO_STORE },
  );
}
