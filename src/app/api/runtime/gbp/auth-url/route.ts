import { NextResponse, type NextRequest } from "next/server";

import {
  canManageAgentConnection,
  resolveConnectionAgent,
} from "@/lib/agents/connection-scope";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { needsAiTrainingConfirm } from "@/lib/connections/ai-training-confirm";
import { startGbpConnect } from "@/lib/serverless/gbp-oauth";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * POST /api/runtime/gbp/auth-url
 *
 * Runtime-only: the in-conversation auth flow (`gbp_auth_setup`) asks the control
 * plane for the SAME web sign-in URL the chat-page "Connect Google Business Profile" card uses.
 * The agent shows it as a QR / link; when the user completes it, Google redirects
 * to `/api/gbp/oauth/callback`, which stores the refresh token encrypted.
 *
 * Body: { tenantId: string, agentSlug?: string, userId?: string, ownerUserId?: string }
 * 200:  { url: string }
 * 403:  the requesting user may not connect this agent
 *
 * Per-agent (docs/plans/per-agent-auth.md): with `agentSlug`, the URL binds the
 * credential to that agent (signed state carries the agent id + `userId`, the
 * person connecting). Connecting is an EDIT of the agent — owners/admins may
 * connect any agent, members only agents they own — so a workspace-public
 * agent's account can only be bound by an admin. Without `agentSlug` (old
 * runtime image), the legacy per-member flow applies: the connection is the
 * CALLER's own (`userId`), and a request naming no caller is refused. It used
 * to start one in the name of `ownerUserId` (on a shared thread, its creator)
 * or, with nobody named, the agent computer owner, and a browser that is not
 * signed in could finish it with another account
 * (docs/security/connection-fallback.md).
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

export async function POST(request: NextRequest): Promise<Response> {
  const body = (await request.json().catch(() => null)) as
    | { tenantId?: unknown; agentSlug?: unknown; userId?: unknown; ownerUserId?: unknown }
    | null;
  const tenantId = typeof body?.tenantId === "string" ? body.tenantId : "";
  if (!UUID_RE.test(tenantId)) {
    return NextResponse.json({ error: "tenantId required" }, { status: 400, headers: NO_STORE });
  }
  const ownerUserId =
    typeof body?.ownerUserId === "string" && UUID_RE.test(body.ownerUserId)
      ? body.ownerUserId
      : null;
  const userId =
    typeof body?.userId === "string" && UUID_RE.test(body.userId) ? body.userId : null;
  const agentSlug =
    typeof body?.agentSlug === "string" && SLUG_RE.test(body.agentSlug) ? body.agentSlug : null;
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  try {
    if (agentSlug) {
      const agent = await resolveConnectionAgent(tenantId, agentSlug);
      if (agent) {
        const connectedBy = userId ?? ownerUserId;
        if (!connectedBy) {
          return NextResponse.json(
            { error: "connecting an agent requires a signed-in user" },
            { status: 400, headers: NO_STORE },
          );
        }
        const { data: memberRow } = await supabaseAdmin()
          .from("tenant_members")
          .select("role")
          .eq("tenant_id", tenantId)
          .eq("user_id", connectedBy)
          .maybeSingle<{ role: string }>();
        if (!canManageAgentConnection(memberRow?.role ?? null, agent, connectedBy)) {
          return NextResponse.json(
            {
              error:
                "Only an agent computer owner/admin (or this agent's owner) can connect this agent's Google account.",
            },
            { status: 403, headers: NO_STORE },
          );
        }
        // A link sent in chat skips the card's training check
        // (src/lib/connections/ai-training-confirm.ts), so a personal-plan
        // agent sends the person to the card instead.
        if (needsAiTrainingConfirm("gbp", agent.model)) {
          return NextResponse.json(
            {
              error:
                "This agent runs on a personal ChatGPT plan, so Google is connected from the agent's Connections tab, where the person first confirms that model training is off for that ChatGPT account. Ask them to connect it there.",
            },
            { status: 412, headers: NO_STORE },
          );
        }
        const { authUrl } = await startGbpConnect({
          tenantId,
          ownerUserId,
          agentId: agent.id,
          connectedBy,
        });
        return NextResponse.json({ url: authUrl }, { headers: NO_STORE });
      }
      // Unknown/deleted slug — fall through to the legacy per-member flow.
    }
    if (!userId) {
      return NextResponse.json(
        { error: "connecting Google Business Profile requires a signed-in user" },
        { status: 400, headers: NO_STORE },
      );
    }
    const { authUrl } = await startGbpConnect({ tenantId, ownerUserId: userId });
    return NextResponse.json({ url: authUrl }, { headers: NO_STORE });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502, headers: NO_STORE },
    );
  }
}
