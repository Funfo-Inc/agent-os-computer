import { NextResponse, type NextRequest } from "next/server";
import { loadTiktokPostForm } from "@/lib/tiktok/post-forms";
import { creatorOptionsFromApi, parseTiktokPostSettings, tiktokPostArgs } from "@/lib/tiktok/post-settings";
import { fetchTiktokCreatorInfo } from "@/lib/serverless/tiktok-oauth";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;
const headers = { "Cache-Control": "no-store" };
type Params = { params: Promise<{ id: string }> };
export async function GET(_request: NextRequest, { params }: Params) {
  const loaded = await loadTiktokPostForm((await params).id);
  if (!loaded.ok) return NextResponse.json({ error: "Posting form unavailable" }, { status: loaded.status, headers });
  const { form } = loaded;
  const info = form.status === "ready" ? await fetchTiktokCreatorInfo(form.tenant_id, form.agent_id) : null;
  if (info && !info.ok) return NextResponse.json({ error: info.error }, { status: info.status, headers });
  return NextResponse.json({ args: tiktokPostArgs(form.input), creator: info?.ok ? creatorOptionsFromApi(info.data) : null, status: form.status, result: form.result }, { headers });
}
export async function POST(request: NextRequest, { params }: Params) {
  const loaded = await loadTiktokPostForm((await params).id);
  if (!loaded.ok) return NextResponse.json({ error: "Posting form unavailable" }, { status: loaded.status, headers });
  const settings = parseTiktokPostSettings((await request.json().catch(() => null))?.settings);
  if (!settings) return NextResponse.json({ error: "Choose the posting options first." }, { status: 400, headers });
  const { form } = loaded;
  const admin = supabaseAdmin();
  // Claim once before any external side effect. Even a lost response must not
  // allow a second click to publish the same video twice.
  const { data: claimed, error } = await admin.from("tiktok_post_forms").update({ status: "posting", submitted_by: loaded.userId }).eq("id", form.id).eq("status", "ready").select("id").maybeSingle();
  if (error || !claimed) return NextResponse.json({ error: "This form was already submitted. Check the account before posting again." }, { status: 409, headers });
  try {
    const { response } = await tenantRuntimeFetch(form.tenant_id, "/admin/tiktok/post-form", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ formId: form.id, agentSlug: loaded.agentSlug, workspaceScope: loaded.workspaceScope, input: form.input, settings, videoSha256: form.video_sha256, accountOpenId: form.account_open_id }) });
    const result = await response.json();
    await admin.from("tiktok_post_forms").update({ status: response.ok ? "complete" : "failed", result }).eq("id", form.id);
    return NextResponse.json(result, { status: response.ok ? 200 : 502, headers });
  } catch {
    const result = { error: "The posting request did not finish. Check the TikTok account before creating another post." };
    await admin.from("tiktok_post_forms").update({ status: "failed", result }).eq("id", form.id);
    return NextResponse.json(result, { status: 502, headers });
  }
}
