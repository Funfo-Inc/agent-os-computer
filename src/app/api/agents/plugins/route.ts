import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { parseRuntimeSkillList, stampWorkspaceSkill } from "@/lib/api/workspace-skills";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Plugin archives are bigger than single-skill bundles and the install
// publishes several skills into the runtime in one round-trip.
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

// Mirrors `PLUGIN_BUNDLE_MAX_COMPRESSED_BYTES` in
// `apps/mastra-runtime/src/agent-plugins.ts`. Re-checked here so the Next.js
// layer rejects oversized uploads before paying for a runtime wake.
const MAX_PLUGIN_BUNDLE_BYTES = 10 * 1024 * 1024;

/** Installed Agent Plugins (agent-plugins.org) on the tenant runtime. */
export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  try {
    const body = await tenantRuntimeApi<{ plugins?: unknown }>(
      tenant.tenantId,
      "/admin/plugins",
    );
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof RuntimeHttpError && err.status === 404) {
      return NextResponse.json(
        { plugins: [], runtimeOutdated: true },
        { headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502, headers: NO_STORE },
    );
  }
}

/**
 * Forwards an Agent Plugins archive (a zip of the plugin directory:
 * plugin.json + optional skills/ + optional mcp.json) to the tenant runtime.
 *
 * The runtime owns spec validation and installation; we authenticate,
 * length-check, proxy the raw multipart body, and stamp the workspace_skills
 * provenance index for every skill the install published.
 */
export async function POST(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  if (!["owner", "admin"].includes(tenant.role)) {
    return NextResponse.json(
      { error: "forbidden" },
      { status: 403, headers: NO_STORE },
    );
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    return NextResponse.json(
      { error: "expected multipart/form-data body" },
      { status: 400, headers: NO_STORE },
    );
  }

  let body: ArrayBuffer;
  try {
    body = await request.arrayBuffer();
  } catch (err) {
    return NextResponse.json(
      { error: `could not read upload: ${err instanceof Error ? err.message : String(err)}` },
      { status: 400, headers: NO_STORE },
    );
  }
  if (body.byteLength === 0) {
    return NextResponse.json(
      { error: "empty request body" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (body.byteLength > MAX_PLUGIN_BUNDLE_BYTES) {
    return NextResponse.json(
      {
        error: `plugin archive exceeds compressed cap (${MAX_PLUGIN_BUNDLE_BYTES} bytes)`,
        code: "compressed_too_large",
      },
      { status: 413, headers: NO_STORE },
    );
  }

  try {
    const result = await tenantRuntimeApi<{ skills?: unknown }>(
      tenant.tenantId,
      "/admin/plugins",
      {
        method: "POST",
        body,
        headers: { "Content-Type": contentType },
      },
    );
    // Plugin skills arrive from outside the workspace, like the CLI-tool
    // skill imports — stamp them `import` so the library groups them apart
    // from member-authored skills.
    for (const skill of parseRuntimeSkillList(result.skills)) {
      await stampWorkspaceSkill(tenant.tenantId, skill, {
        source: "import",
        createdByUserId: tenant.userId,
      });
    }
    return NextResponse.json(result, { status: 201, headers: NO_STORE });
  } catch (err) {
    if (err instanceof RuntimeHttpError) {
      if (err.status === 404) {
        return NextResponse.json(
          {
            error:
              "Agent Plugins are not available yet. Redeploy the agent runtime to enable them.",
            runtimeOutdated: true,
          },
          { status: 501, headers: NO_STORE },
        );
      }
      let payload: unknown;
      try {
        payload = err.bodyText ? JSON.parse(err.bodyText) : { error: err.message };
      } catch {
        payload = { error: err.bodyText || err.message };
      }
      return NextResponse.json(payload, { status: err.status, headers: NO_STORE });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502, headers: NO_STORE },
    );
  }
}
