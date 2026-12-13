import { NextResponse, type NextRequest } from "next/server";

import { canReadAgentChannelsBySlug } from "@/lib/api/agent-edit-guard";
import { currentTenant } from "@/lib/api/current-tenant";
import { tenantRuntimeApi } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import { agentRefFilter } from "@/lib/agents/agent-ref";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Which Lark groups THIS AGENT's bot is in, and whether it may read them.
 *
 * A Lark bot made by the scan-to-create flow can't request "Read all messages
 * in group chats" (`im:message.group_msg`), so in a group it sees only
 * messages that @-mention it until a Lark admin grants that by hand — reports
 * and photos posted without an @ never reach the agent, and nothing said so
 * (2026-10-11, a customer's 入金 bot in three groups). The Lark card on the
 * agent's Channels tab shows the answer with the console link that
 * pre-selects the permission.
 *
 * Read-only proxy to the agent computer (`/admin/channels/lark/group-access`),
 * which checks with the bot's own credentials. Same access as listing the
 * agent's channels. `?refresh=1` re-checks right after an admin granted it.
 * `access: null` = nothing to show: no Lark app, an agent computer too old to
 * answer, or unreachable.
 */

type LarkGroupAccess = {
  groups: Array<{ chatId: string; name: string }>;
  groupsTruncated: boolean;
  canReadGroupMessages: boolean | null;
  consoleUrl: string | null;
  grantUrl: string | null;
  error: string | null;
  checkedAt: string;
};

type Params = { params: Promise<{ agentId: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The runtime keys Lark creds by agent SLUG; resolve through `agents` so a DB id works too. */
async function resolveAgentSlug(tenantId: string, value: string): Promise<string | null> {
  const filter = agentRefFilter(value);
  const { data } = await supabaseAdmin()
    .from("agents")
    .select("slug")
    .eq("tenant_id", tenantId)
    .or(filter)
    .maybeSingle<{ slug: string }>();
  return data?.slug ?? null;
}

export async function GET(req: NextRequest, { params }: Params): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { agentId } = await params;
  const slug = await resolveAgentSlug(tenant.tenantId, agentId);
  if (!slug) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  if (
    !(await canReadAgentChannelsBySlug({
      tenantId: tenant.tenantId,
      agentSlug: slug,
      userId: tenant.userId,
      callerRole: tenant.role,
    }))
  ) {
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }

  const refresh = req.nextUrl.searchParams.get("refresh") === "1";
  try {
    const body = await tenantRuntimeApi<{ access?: LarkGroupAccess | null }>(
      tenant.tenantId,
      `/admin/channels/lark/group-access?agentSlug=${encodeURIComponent(slug)}${refresh ? "&refresh=1" : ""}`,
    );
    return NextResponse.json({ access: body.access ?? null }, { headers: NO_STORE });
  } catch {
    // Asleep, unreachable, or an image older than the endpoint: show nothing.
    return NextResponse.json({ access: null }, { headers: NO_STORE });
  }
}
