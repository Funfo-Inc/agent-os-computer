import type { NextRequest } from "next/server";
import { serverEnv } from "@/env";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { presignPut } from "@/lib/r2/client";
import { reserveTiktokTransfer } from "@/lib/tiktok/transfer";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (typeof body?.tenantId !== "string" || !await isRuntimeRequestAuthorized(request, body.tenantId)) {
    return new Response(null, { status: 401 });
  }
  const media = reserveTiktokTransfer(body.tenantId, body.agentSlug, body.contentType);
  if (!media) return new Response(null, { status: 400 });
  const origin = serverEnv().appUrl;
  if (!origin || new URL(origin).protocol !== "https:") {
    return Response.json({ error: "Configure the HTTPS app origin verified with TikTok." }, { status: 503 });
  }
  const uploadUrl = await presignPut(media.key, { contentType: media.mime, createOnly: true, expiresIn: 1800 });
  return Response.json({ uploadUrl, videoUrl: new URL(media.pathname, origin).href }, { headers: { "Cache-Control": "no-store" } });
}
