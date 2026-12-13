import { NextResponse, type NextRequest } from "next/server";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { resolveConnectionAgent } from "@/lib/agents/connection-scope";
import { supabaseAdmin } from "@/lib/supabase/server";
import { tiktokPostArgs } from "@/lib/tiktok/post-settings";
import { serverEnv } from "@/env";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (typeof body?.tenantId !== "string" || !await isRuntimeRequestAuthorized(request, body.tenantId)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (typeof body.accountOpenId !== "string" || !body.accountOpenId || body.accountOpenId.length > 256 || typeof body.agentSlug !== "string" || !tiktokPostArgs(body.input) || !/^[0-9a-f]{64}$/.test(body.videoSha256 ?? "")) return NextResponse.json({ error: "invalid post" }, { status: 400 });
  const agent = await resolveConnectionAgent(body.tenantId, body.agentSlug);
  if (!agent) return NextResponse.json({ error: "agent not found" }, { status: 404 });
  const appUrl = serverEnv().appUrl;
  if (!appUrl) return NextResponse.json({ error: "App URL is not configured" }, { status: 503 });
  const { data, error } = await supabaseAdmin().from("tiktok_post_forms").insert({ tenant_id: body.tenantId, agent_id: agent.id, input: body.input, account_open_id: body.accountOpenId, video_sha256: body.videoSha256 }).select("id").single();
  if (error || !data) return NextResponse.json({ error: error?.message ?? "Could not prepare form" }, { status: 500 });
  return NextResponse.json({ url: `${appUrl.replace(/\/$/, "")}/app/tiktok/posts/${data.id}` });
}
