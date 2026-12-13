import { userVersionEditor } from "@/lib/api/version-editor";
import { NextResponse, type NextRequest } from "next/server";
import { compareAgentDisplay } from "@/lib/agents/display-order";
import { rosterForEdition } from "@/lib/agents/edition-roster";
import { decorateForCaller, loadCallerGrants } from "@/lib/api/agent-caller-access";
import {
  partitionStaleForSlimMirror,
  PROMPT_TEXT_FIELDS,
  stripHeavyAgentFields,
} from "@/lib/api/agent-list-view";
import { staleMirrorAgents } from "@/lib/api/agent-mirror";
import { preferredSeedModel } from "@/lib/api/codex-agent-migration";
import { currentTenant } from "@/lib/api/current-tenant";
import { DEFAULT_MASTRA_MODEL } from "@/lib/mastra/default-agents";
import {
  loadRuntimeAgent,
  loadRuntimeAgents,
  loadSupabaseAgentSummaries,
  loadSupabaseAgents,
  mirrorRuntimeAgents,
  saveRuntimeAgent,
  toApiAgent,
  updateMirrorSlimRows,
  type RuntimeEditorAgent,
} from "@/lib/api/runtime-agents";
import { randomAgentSlug } from "@/lib/mastra/agent-slugs";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * GET /api/agents
 *
 * The caller's tenant agent list. Three views:
 *
 * - default (slim): every agent, decorated with the caller's access, WITHOUT
 *   the prompt text and profile card (`HEAVY_AGENT_FIELDS`) — those are the
 *   bulk of a row (2.7 MB per list on a 74-agent workspace, re-downloaded on
 *   every window focus) and only an agent's own page reads them, through
 *   `GET /api/agents/[agentId]`. Reads the runtime's summary list (an older
 *   image sends full rows; they are stripped here), so live status, archived
 *   state and version labels are as fresh as before, and slim-field drift
 *   (an agent renaming itself) still reaches the Supabase index.
 * - `?view=full`: the rows with everything, as the list always was.
 * - `?view=summary`: Supabase only, no runtime round trip — the sidebar paints
 *   from it while either of the above is still in flight.
 *
 * Supabase is reconciled as an app index so chat sessions, approvals, and
 * audit rows can keep using stable FK ids.
 */
export async function GET(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const view = request.nextUrl.searchParams.get("view");
  if (view === "summary") {
    const [summaries, grants] = await Promise.all([
      loadSupabaseAgentSummaries(tenant.tenantId),
      loadCallerGrants(tenant.tenantId, tenant.userId),
    ]);
    if (!summaries.ok) {
      return NextResponse.json(
        { error: summaries.error },
        { status: 500, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { agents: decorateForCaller(rosterForEdition(summaries.agents).sort(compareAgentDisplay), tenant, grants) },
      { headers: NO_STORE },
    );
  }
  const slim = view !== "full";

  // The runtime read, the Supabase index read, and the caller's grants are
  // independent — run them together rather than paying each in turn.
  //
  // Generous runtime budget: the first read after a runtime boot hydrates agent
  // state server-side (~6 s observed) — aborting early makes the fleet page
  // render every agent as not-running while the runtime is actually fine. A
  // sleeping runtime still answers fast (synthetic asleep 503), so the ceiling
  // only bites when the runtime is slow-but-working, exactly when waiting is
  // right.
  const [runtime, indexedBefore, grants] = await Promise.all([
    loadRuntimeAgents(tenant.tenantId, { timeoutMs: 10_000, view: slim ? "summary" : "full" }),
    slim ? loadSupabaseAgentSummaries(tenant.tenantId) : loadSupabaseAgents(tenant.tenantId),
    loadCallerGrants(tenant.tenantId, tenant.userId),
  ]);
  if (slim) {
    runtime.agents = runtime.agents.map((agent) => stripHeavyAgentFields(agent, PROMPT_TEXT_FIELDS));
  }
  // The live fleet: everything the runtime has loaded. Archived agents are
  // unloaded (they keep whatever mirror row they already had, untouched).
  // There is no draft state — an agent is live the moment it is saved — so a
  // legacy `draft` status from an older runtime image reads as live too.
  const liveRuntimeAgents = runtime.agents.filter((agent) => agent.status !== "archived");
  if (!indexedBefore.ok) {
    return NextResponse.json(
      { error: indexedBefore.error },
      { status: 500, headers: NO_STORE },
    );
  }

  let indexed = indexedBefore.agents;
  // Mirror only what drifted: in steady state every row already matches, and
  // rewriting all of them (then re-reading the whole index) on every list read
  // was the slowest Supabase step of this route. A slim row compares and
  // writes only the fields it carries; a row the index lacks entirely is
  // inserted from a full read (`agents.instructions` is NOT NULL).
  const stale = runtime.ok ? staleMirrorAgents(liveRuntimeAgents, indexed) : [];
  if (stale.length > 0) {
    const mirror = slim
      ? await mirrorSlimDrift(tenant.tenantId, stale, new Set(indexed.map((agent) => agent.slug)))
      : await mirrorRuntimeAgents(tenant.tenantId, stale);
    if (!mirror.ok) {
      return NextResponse.json(
        { error: mirror.error },
        { status: 500, headers: NO_STORE },
      );
    }
    const reloaded = slim
      ? await loadSupabaseAgentSummaries(tenant.tenantId)
      : await loadSupabaseAgents(tenant.tenantId);
    if (!reloaded.ok) {
      return NextResponse.json(
        { error: reloaded.error },
        { status: 500, headers: NO_STORE },
      );
    }
    indexed = reloaded.agents;
  }

  const supabaseBySlug = new Map(indexed.map((agent) => [agent.slug, agent]));
  // Every slug the runtime editor knows, archived included, so an archived
  // agent's lingering mirror row is not reported as drift.
  const runtimeKnownSlugs = new Set(runtime.agents.map((agent) => agent.slug));
  const runtimeSlugs = new Set(liveRuntimeAgents.map((agent) => agent.slug));
  const supabaseSlugs = new Set(indexed.map((agent) => agent.slug));
  const mismatches = {
    onlyInSupabase: runtime.ok ? [...supabaseSlugs].filter((s) => !runtimeKnownSlugs.has(s)) : [],
    onlyInRuntime: runtime.ok ? [...runtimeSlugs].filter((s) => !supabaseSlugs.has(s)) : [],
  };
  // Stable display order (leader first, then by slug) instead of the underlying
  // creation order. Slug-keyed so renames don't reshuffle the list.
  const agents = [
    ...(runtime.ok
      ? runtime.agents.map((agent) => toApiAgent(agent, supabaseBySlug.get(agent.slug)))
      : indexed),
  ].sort(compareAgentDisplay);
  // Dropped, not nulled: a client must be able to tell "no profile card" from
  // "not in this view" — `toApiAgent` would otherwise stamp `profile_html: null`.
  const rows = slim ? agents.map((agent) => stripHeavyAgentFields(agent)) : agents;

  return NextResponse.json(
    {
      agents: decorateForCaller(rosterForEdition(rows), tenant, grants),
      runtime: {
        ok: runtime.ok,
        error: runtime.error,
        asleep: runtime.asleep,
        // Every slug the runtime has loaded right now — the "is it live" truth
        // the fleet status and the agent-detail header read.
        slugs: [...runtimeSlugs],
        // `/api/copilotkit/info` reads the Supabase `agents` table, so
        // an agent is only safe to mount through CopilotKit if it shows
        // up in `supabaseSlugs`. Editor-published agents may briefly
        // drift from this set if `mirrorRuntimeAgents` hasn't caught up
        // (or quietly skipped a row), and we don't want chat to crash
        // on that gap.
        mountedSlugs: [...supabaseSlugs],
        mismatches,
      },
      capabilities: runtime.capabilities ?? null,
    },
    { headers: NO_STORE },
  );
}

/**
 * Write a slim list's drift back to the index. Existing rows take the slim
 * fields as an update (the prompt text column stays as it is); a row the index
 * lacks needs the agent's full config, read one agent at a time — rare (an
 * agent created on the runtime since the last read), and a read that fails
 * just leaves that row for the next pass, as a missing mirror row always did.
 */
async function mirrorSlimDrift(
  tenantId: string,
  stale: RuntimeEditorAgent[],
  indexedSlugs: ReadonlySet<string>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { update, insert } = partitionStaleForSlimMirror(stale, indexedSlugs);
  const [updated, full] = await Promise.all([
    updateMirrorSlimRows(tenantId, update),
    Promise.all(insert.map((agent) => loadRuntimeAgent(tenantId, agent.slug, { timeoutMs: 10_000 }))),
  ]);
  if (!updated.ok) return updated;
  return mirrorRuntimeAgents(
    tenantId,
    full.flatMap((read) => (read.ok && read.agent && read.agent.status !== "archived" ? [read.agent] : [])),
  );
}

export async function POST(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  if (!["owner", "admin"].includes(tenant.role)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  }
  const body = await request.json().catch(() => null);
  const isObj = body && typeof body === "object" && !Array.isArray(body);
  let payload: unknown = body;
  if (isObj) {
    const next: Record<string, unknown> = {
      ...(body as Record<string, unknown>),
      slug: await randomAgentId(tenant.tenantId),
    };
    delete next.kind;
    // No model chosen: the default, on the subscription when one is connected,
    // so the agent answers on a computer with no API key.
    if (typeof next.model !== "string" || !next.model.trim()) {
      next.model = await preferredSeedModel(tenant.tenantId, DEFAULT_MASTRA_MODEL);
    }
    payload = next;
  }
  const save = await saveRuntimeAgent(tenant.tenantId, payload, "POST", undefined, await userVersionEditor(tenant.userId));
  if (!save.ok) {
    return NextResponse.json(
      { error: save.error },
      { status: save.status, headers: NO_STORE },
    );
  }
  const live = save.agent.status !== "archived";
  if (live) {
    await mirrorRuntimeAgents(tenant.tenantId, [save.agent]);
  }
  // User-created agents default to PRIVATE, owned by their creator: encourage
  // members to create agents freely without exposing them to the whole
  // workspace until they choose to. (Seeded/managed agents are created through
  // other paths and keep the column default 'public'.) Applied once the mirror
  // row exists.
  if (live) {
    await supabaseAdmin()
      .from("agents")
      .update({ run_visibility: "private", owner_user_id: tenant.userId })
      .eq("tenant_id", tenant.tenantId)
      .eq("slug", save.agent.slug);
  }
  return NextResponse.json(
    {
      agent: {
        ...save.agent,
        kind: "standard",
        run_visibility: live ? "private" : "public",
        owner_user_id: live ? tenant.userId : null,
        is_owner: live,
        can_run: true,
        // The creator passed the admin gate above or owns the row — either
        // way they may edit and delete what they made.
        can_edit: true,
        can_delete: true,
      },
    },
    { status: 201, headers: NO_STORE },
  );
}

async function randomAgentId(tenantId: string): Promise<string> {
  const { data: existing, error: existingError } = await supabaseAdmin()
    .from("agents")
    .select("slug")
    .eq("tenant_id", tenantId);
  if (existingError) throw existingError;

  const used = new Set<string>(
    (existing ?? []).map((agent) => agent.slug).filter((slug): slug is string => Boolean(slug)),
  );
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
