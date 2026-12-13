import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { parseRuntimeSkillList, stampWorkspaceSkill } from "@/lib/api/workspace-skills";
import { RuntimeHttpError, tenantRuntimeApi } from "@/lib/runtime/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Same envelope the chat-attachments route uses — bundles are small but
// the round-trip into the tenant's agent computer is variable.
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

// Mirrors `SKILL_BUNDLE_MAX_COMPRESSED_BYTES` in
// `apps/mastra-runtime/src/config.ts`. We re-check here so the Next.js
// layer rejects oversized uploads before paying for an agent computer wake.
const MAX_BUNDLE_BYTES = 2 * 1024 * 1024;

/**
 * Forwards a multi-file SKILL bundle (zip) to the tenant runtime.
 *
 * The runtime owns validation (allowlist, limits, SKILL.md presence,
 * zip-slip checks); we just authenticate, length-check, and proxy the
 * raw body so the multipart boundary stays intact.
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
  if (body.byteLength > MAX_BUNDLE_BYTES) {
    return NextResponse.json(
      {
        error: `bundle exceeds compressed cap (${MAX_BUNDLE_BYTES} bytes)`,
        code: "compressed_too_large",
      },
      { status: 413, headers: NO_STORE },
    );
  }

  try {
    const result = await tenantRuntimeApi<{ skill?: unknown }>(
      tenant.tenantId,
      "/admin/skills/bundle",
      {
        method: "POST",
        body,
        headers: { "Content-Type": contentType },
      },
    );
    const [skill] = parseRuntimeSkillList([result.skill]);
    if (skill) {
      await stampWorkspaceSkill(tenant.tenantId, skill, {
        source: "upload",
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
              "Skill bundle upload is not available yet. Redeploy the agent runtime to enable it.",
            runtimeOutdated: true,
          },
          { status: 501, headers: NO_STORE },
        );
      }
      // Surface the runtime's JSON error shape (error/code/path) when
      // present; otherwise fall back to the raw body text.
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
