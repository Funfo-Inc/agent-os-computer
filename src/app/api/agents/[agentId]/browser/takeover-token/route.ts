import { NextResponse, type NextRequest } from "next/server";

import { canRunAgent } from "@/lib/agents/run-access";
import { currentTenant } from "@/lib/api/current-tenant";
import {
  BROWSER_TAKEOVER_TOKEN_TTL_SECONDS,
  mintBrowserTakeoverToken,
  mintBrowserWatchToken,
} from "@/lib/browser/takeover-token";
import { browserWatchGate, watchThreadId } from "@/lib/browser/watch-gate";
import { getSessionAccess } from "@/lib/chat/session-access";
import { runtimeSocketUrl } from "@/lib/runtime/browser-address";
import { ensureTenantRuntimeReady, loadTenantRuntime } from "@/lib/runtime/client";
import type { RuntimeRecord } from "@/lib/runtime/types";
import { touchRuntimeActivity } from "@/lib/runtime/idle";
import { supabaseAdmin } from "@/lib/supabase/server";
import { agentRefFilter } from "@/lib/agents/agent-ref";

// Waking a scaled-to-zero runtime (the readiness check below) can take longer
// than the default serverless budget.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** Must match BROWSER_TAKEOVER_PATH in apps/mastra-runtime/src/browser-takeover.ts. */
const TAKEOVER_SOCKET_PATH = "/browser/takeover";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AgentRow = {
  id: string;
  slug: string;
  run_visibility: string | null;
  owner_user_id: string | null;
  tool_names: string[] | null;
};

/** Accept either the agent's id or its slug in the path, as the sibling routes do. */
async function resolveAgent(tenantId: string, value: string): Promise<AgentRow | null> {
  const admin = supabaseAdmin();
  const filter = agentRefFilter(value);
  const { data } = await admin
    .from("agents")
    .select("id, slug, run_visibility, owner_user_id, tool_names")
    .eq("tenant_id", tenantId)
    .or(filter)
    .maybeSingle<AgentRow>();
  return data ?? null;
}

type Params = { params: Promise<{ agentId: string }> };

/**
 * Mint a short-lived token the BROWSER uses to open the runtime's takeover
 * socket — the live view of an agent's Chromium that a person drives by hand
 * for the steps no agent can do (a bot check, an SMS code, an authenticator code) — and
 * hand back the socket URL.
 *
 * Direct rather than proxied for the same reason as the voice socket: a
 * WebSocket cannot be relayed through a Next route handler on Vercel, so the
 * browser needs a credential of its own, and it must not be the tenant gateway
 * secret. This route does the part only the control plane can do —
 * authenticate the user, confirm they may RUN this agent (a takeover shows the
 * agent's whole browser, every signed-in site in its profile, so run access is
 * the bar, the same one that lets them make the agent browse anywhere) — and
 * mints a token scoped to that one agent for a few minutes. The runtime
 * verifies it with the same gateway secret.
 *
 * `{ "intent": "keepalive" }` skips the mint and only stamps runtime activity:
 * the live view posts it every couple of minutes so the idle sweep's clock
 * keeps moving while a person is at the controls (no run is active then). The
 * runtime's own busy probe counts takeovers too; this is the belt to that
 * brace.
 *
 * `{ "intent": "watch", "thread": <chat id>, "wake"?: true }` is the Browser
 * tab beside a chat (`watch` below): a different token, which names the chat
 * as well as the agent.
 */
export async function POST(req: NextRequest, { params }: Params): Promise<Response> {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }
  const { agentId } = await params;
  const agent = await resolveAgent(tenant.tenantId, agentId);
  if (!agent) {
    return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
  }
  const allowed = await canRunAgent({
    agentId: agent.id,
    runVisibility: agent.run_visibility,
    ownerUserId: agent.owner_user_id,
    userId: tenant.userId,
    tenantId: tenant.tenantId,
    callerRole: tenant.role,
  });
  if (!allowed) {
    return NextResponse.json(
      { error: "you don't have access to run this agent" },
      { status: 403, headers: NO_STORE },
    );
  }
  if (!(agent.tool_names ?? []).some((name) => name.startsWith("browser_"))) {
    return NextResponse.json(
      { error: "this agent has no browser to take control of" },
      { status: 409, headers: NO_STORE },
    );
  }

  const record = await loadTenantRuntime(tenant.tenantId);
  if (!record.runtimeUrl) {
    return NextResponse.json(
      { error: "this agent computer has no public URL yet — provision it first" },
      { status: 409, headers: NO_STORE },
    );
  }
  if (!record.runtimeAuthSecret) {
    return NextResponse.json(
      { error: "this agent computer has no gateway secret yet" },
      { status: 409, headers: NO_STORE },
    );
  }

  const body = (await req.json().catch(() => null)) as { intent?: unknown; thread?: unknown; wake?: unknown } | null;
  if (body?.intent === "keepalive") {
    await touchRuntimeActivity(record);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  }
  if (body?.intent === "watch") {
    return watch({
      tenant,
      agent,
      record,
      runtimeUrl: record.runtimeUrl,
      secret: record.runtimeAuthSecret,
      thread: body.thread,
      wake: body.wake === true,
    });
  }

  // A socket cannot wake a sleeping runtime; do it here, where the user is
  // waiting on a spinner that can explain itself.
  try {
    await ensureTenantRuntimeReady(record, { wake: true });
  } catch (err) {
    return NextResponse.json(
      {
        error: `the agent computer is not reachable right now: ${err instanceof Error ? err.message : String(err)}`,
      },
      { status: 503, headers: NO_STORE },
    );
  }
  await touchRuntimeActivity(record);

  const exp = Math.floor(Date.now() / 1000) + BROWSER_TAKEOVER_TOKEN_TTL_SECONDS;
  const token = mintBrowserTakeoverToken(record.runtimeAuthSecret, {
    tenantId: tenant.tenantId,
    agentSlug: agent.slug,
    exp,
  });
  const wsUrl = runtimeSocketUrl(record.runtimeUrl, TAKEOVER_SOCKET_PATH);

  return NextResponse.json(
    { wsUrl, token, expiresAt: exp * 1000, agentSlug: agent.slug },
    { headers: NO_STORE },
  );
}

/**
 * A token for the Browser tab beside one chat: a WATCH of the agent's browser
 * that shows the tabs the agent has open in that chat, live, and takes the
 * person's clicks and keys there (apps/mastra-runtime/src/browser-takeover.ts,
 * `runBrowserWatch`). Nothing is held: the agent keeps working.
 *
 * The chat is signed into the token, and this is where it is checked: an
 * agent's other chats can be other people's, so the person must be one who
 * may open this chat (`getSessionAccess`: its owner, or someone it was shared
 * with), on top of the run access already checked. The rest of the rules are
 * `browserWatchGate`.
 *
 * Looking never wakes the agent computer. The cloud host's edge resumes a
 * sleeping service on any request to its address, the socket included, so a
 * sleeping computer gets `{ state: "asleep" }` and no address to dial. Only
 * the person asking for the browser (`wake: true`: "Open the browser") wakes
 * it, as sending a message would.
 */
async function watch(input: {
  tenant: { tenantId: string; userId: string };
  agent: AgentRow;
  record: RuntimeRecord;
  runtimeUrl: string;
  secret: string;
  thread: unknown;
  wake: boolean;
}): Promise<Response> {
  const { tenant, agent, record } = input;
  const thread = watchThreadId(input.thread);
  if (!thread) {
    return NextResponse.json({ error: "which chat's browser to show is missing" }, { status: 400, headers: NO_STORE });
  }
  const admin = supabaseAdmin();
  const [session, runtimeRow] = await Promise.all([
    getSessionAccess(admin, { sessionId: thread, tenantId: tenant.tenantId, userId: tenant.userId }),
    admin
      .from("workspace_runtimes")
      .select("runtime_image_ref")
      .eq("tenant_id", tenant.tenantId)
      .maybeSingle<{ runtime_image_ref: string | null }>(),
  ]);
  const gate = browserWatchGate({
    agentSlug: agent.slug,
    access: session.ok
      ? { ok: true, agentSlug: session.access.agentSlug, role: session.access.role }
      : session,
    local: record.provider === "local",
    imageRef: runtimeRow.data?.runtime_image_ref ?? null,
  });
  if (!gate.ok) {
    return NextResponse.json({ error: gate.error }, { status: gate.status, headers: NO_STORE });
  }
  if (gate.state !== "ready") {
    return NextResponse.json({ state: gate.state }, { headers: NO_STORE });
  }

  let asleep = false;
  try {
    const transport = await ensureTenantRuntimeReady(record, { wake: input.wake });
    asleep = transport.asleep === true;
  } catch (err) {
    return NextResponse.json(
      {
        error: `the agent computer is not reachable right now: ${err instanceof Error ? err.message : String(err)}`,
      },
      { status: 503, headers: NO_STORE },
    );
  }
  if (asleep) return NextResponse.json({ state: "asleep" }, { headers: NO_STORE });
  // Opening the browser is using the agent computer; looking at it is not.
  if (input.wake) await touchRuntimeActivity(record);

  const exp = Math.floor(Date.now() / 1000) + BROWSER_TAKEOVER_TOKEN_TTL_SECONDS;
  const token = mintBrowserWatchToken(input.secret, {
    tenantId: tenant.tenantId,
    agentSlug: agent.slug,
    thread,
    exp,
  });
  return NextResponse.json(
    {
      state: "ready",
      wsUrl: runtimeSocketUrl(input.runtimeUrl, TAKEOVER_SOCKET_PATH),
      token,
      expiresAt: exp * 1000,
      agentSlug: agent.slug,
    },
    { headers: NO_STORE },
  );
}
