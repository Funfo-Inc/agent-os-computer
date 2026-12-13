import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { currentTenant } from "@/lib/api/current-tenant";
import { markAgentThreadsRead } from "@/lib/chat/mark-agent-threads-read";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const bodySchema = z.object({ agent_slug: z.string().trim().min(1).max(200) });

export async function POST(request: NextRequest): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ error: "An agent is required." }, { status: 400, headers: NO_STORE });
  }
  try {
    const result = await markAgentThreadsRead(supabaseAdmin(), {
      tenantId: tenant.tenantId,
      userId: tenant.userId,
      agentSlug: body.data.agent_slug,
    });
    return NextResponse.json({ ok: true, ...result }, { headers: NO_STORE });
  } catch (error) {
    console.error("[chat] mark all threads read failed", error);
    return NextResponse.json(
      { error: "Could not mark conversations as read. Please try again." },
      { status: 500, headers: NO_STORE },
    );
  }
}
