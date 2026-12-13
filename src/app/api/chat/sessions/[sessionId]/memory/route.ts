import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { getSessionAccess } from "@/lib/chat/session-access";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/chat/sessions/[sessionId]/memory
 *
 * Return the agent's working-memory profile (the "task memory" it maintains
 * about this user across threads) for display in the chat workspace panel.
 *
 * The runtime keeps one working-memory document per (`resourceId`, agent), so
 * the read is addressed with both. Like the messages route, the resource is the
 * session OWNER's `memoryResourceId` rather than the calling member's id — on a
 * shared thread the memory belongs to the owner, same as the transcript.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await params;
  if (!sessionId) {
    return NextResponse.json(
      { error: "sessionId is required" },
      { status: 400, headers: NO_STORE },
    );
  }

  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const accessResult = await getSessionAccess(supabaseAdmin(), {
    sessionId,
    tenantId: tenant.tenantId,
    userId: tenant.userId,
    tenantRole: tenant.role,
  });
  if (!accessResult.ok) {
    return NextResponse.json(
      { error: accessResult.error },
      { status: accessResult.status, headers: NO_STORE },
    );
  }
  const access = accessResult.access;

  const { response: upstream } = await tenantRuntimeFetch(
    tenant.tenantId,
    `/admin/memory/working?resourceId=${encodeURIComponent(access.memoryResourceId)}&threadId=${encodeURIComponent(sessionId)}&agentSlug=${encodeURIComponent(access.agentSlug)}`,
  );
  if (!upstream.ok) {
    // A scaled-to-zero runtime that this passive read didn't wake: render no
    // memory rather than an error (the wake gate handles waking).
    if (upstream.headers.get("X-Runtime-Asleep") === "1") {
      return NextResponse.json({ workingMemory: null }, { headers: NO_STORE });
    }
    const text = await upstream.text().catch(() => "");
    return NextResponse.json(
      { error: `runtime returned ${upstream.status}`, body: text.slice(0, 500) },
      { status: 502, headers: NO_STORE },
    );
  }

  const data = (await upstream.json().catch(() => null)) as
    | { workingMemory?: string | null }
    | null;
  return NextResponse.json(
    { workingMemory: data?.workingMemory ?? null },
    { headers: NO_STORE },
  );
}
