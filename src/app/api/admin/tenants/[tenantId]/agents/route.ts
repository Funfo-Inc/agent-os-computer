import { NextResponse, type NextRequest } from "next/server";

import { DEFAULT_MASTRA_MODEL } from "@/lib/mastra/default-agents";
import { randomAgentSlug } from "@/lib/mastra/agent-slugs";
import { preferredSeedModel } from "@/lib/api/codex-agent-migration";
import { tenantRuntimeApi } from "@/lib/runtime/client";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const DEFAULT_MODEL = DEFAULT_MASTRA_MODEL;

type Params = { params: Promise<{ tenantId: string }> };

export async function POST(request: NextRequest, { params }: Params) {
  const { tenantId } = await params;
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { error: "unauthenticated" },
      { status: 401, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();
  const { data: membership, error: membershipError } = await admin
    .from("tenant_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (membershipError) {
    return NextResponse.json(
      { error: membershipError.message },
      { status: 500, headers: NO_STORE },
    );
  }
  if (!membership || !["owner", "admin"].includes(membership.role ?? "")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }

  const { data: runtimeRow, error: runtimeError } = await admin
    .from("workspace_runtimes")
    .select("status")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (runtimeError) {
    return NextResponse.json({ error: runtimeError.message }, { status: 500, headers: NO_STORE });
  }
  if (!runtimeRow) {
    return NextResponse.json({ error: "agent computer is not provisioned" }, { status: 409, headers: NO_STORE });
  }
  if (runtimeRow.status !== "active") {
    return NextResponse.json(
      { error: `runtime is not active (status=${runtimeRow.status})` },
      { status: 409, headers: NO_STORE },
    );
  }

  let body: {
    name?: unknown;
    description?: unknown;
    instructions?: unknown;
    model?: unknown;
    tool_names?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }

  const slug = await randomAgentId(tenantId);
  const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : slug;
  const instructions =
    typeof body.instructions === "string" && body.instructions.trim()
      ? body.instructions.trim()
      : `You are ${name}, a Mastra agent for this tenant. Use your agent computer carefully.`;
  let model =
    typeof body.model === "string" && body.model.trim() ? body.model.trim() : "";
  if (!model) {
    // No explicit model → default new agents onto the ChatGPT subscription when
    // it's connected (so they work without an API key), else the API default.
    model = await preferredSeedModel(tenantId, DEFAULT_MODEL);
  }
  const toolNames = Array.isArray(body.tool_names)
    ? body.tool_names.filter((tool): tool is string => typeof tool === "string")
    : [];

  const insert = await admin
    .from("agents")
    .insert({
      tenant_id: tenantId,
      slug,
      name,
      description: typeof body.description === "string" ? body.description : null,
      instructions,
      model,
      tool_names: toolNames,
      status: "active",
    })
    .select("id, tenant_id, slug, name, description, instructions, model, tool_names")
    .single();
  if (insert.error || !insert.data) {
    const status = insert.error?.code === "23505" ? 409 : 500;
    return NextResponse.json(
      { error: insert.error?.message ?? "agent insert failed" },
      { status, headers: NO_STORE },
    );
  }

  await tenantRuntimeApi(tenantId, "/admin/editor/agents", {
    method: "POST",
    body: JSON.stringify({
      slug,
      name,
      description: typeof body.description === "string" ? body.description : null,
      instructions,
      model,
      tool_names: toolNames,
    }),
  });

  await admin.from("agent_events").insert({
    tenant_id: tenantId,
    agent_id: insert.data.id,
    kind: "lifecycle",
    title: "agent created",
    detail: slug,
    severity: "info",
    raw_payload: { slug, model, tool_names: toolNames },
  });

  return NextResponse.json({ agent: insert.data }, { status: 201, headers: NO_STORE });
}

async function randomAgentId(tenantId: string): Promise<string> {
  const { data: existing, error: existingError } = await supabaseAdmin()
    .from("agents")
    .select("slug")
    .eq("tenant_id", tenantId);
  if (existingError) throw existingError;

  const used = new Set((existing ?? []).map((agent) => agent.slug).filter(Boolean));
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const slug = randomAgentSlug(used);
    const { data, error } = await supabaseAdmin()
      .from("agents")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("slug", slug)
      .maybeSingle();
    if (error) throw error;
    if (!data) return slug;
    used.add(slug);
  }
  throw new Error("Unable to generate unique agent id");
}
