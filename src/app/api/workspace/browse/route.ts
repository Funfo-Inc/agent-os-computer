import { NextResponse, type NextRequest } from "next/server";
import { currentTenant } from "@/lib/api/current-tenant";
import {
  canRunAgentSync,
  loadCallerAgentGrants,
} from "@/lib/agents/run-access";
import { ownerWorkspaceSegments } from "@/lib/api/workspace-file-paths";
import { workspaceBrowseScript } from "@/lib/api/workspace-browse-script";
import {
  isRuntimeAsleepResponse,
  RuntimeAsleepError,
  runtimeExec,
  tenantRuntimeFetch,
} from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { BrowseResult, FileSort } from "@/lib/files/browser-types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
const cache = new Map<string, { expires: number; data: BrowseResult }>();
const pending = new Map<string, Promise<BrowseResult>>();

export async function GET(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok)
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers },
    );
  const params = request.nextUrl.searchParams;
  const agent = params.get("agent") || undefined;
  const owner = params.get("owner");
  const path = params.get("path") || "";
  const query = (params.get("q") || "").slice(0, 200);
  const sort: FileSort =
    params.get("sort") === "name"
      ? "name"
      : params.get("sort") === "size"
        ? "size"
        : "modified";
  const offset = Number(params.get("offset") || 0);
  if (
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > 100000 ||
    path.length > 4096 ||
    path.includes("\\") ||
    path.includes("\0") ||
    path.split("/").some((p) => p === "." || p === "..")
  ) {
    return NextResponse.json(
      { error: "Invalid file path." },
      { status: 400, headers },
    );
  }
  // Authorization is checked on EVERY request, before even consulting the
  // short-lived cache. A revoked grant cannot keep serving cached filenames.
  const [{ data, error }, grants] = await Promise.all([
    supabaseAdmin()
      .from("agents")
      .select("id, slug, owner_user_id, run_visibility, status")
      .eq("tenant_id", tenant.tenantId),
    loadCallerAgentGrants(tenant.tenantId, tenant.userId),
  ]);
  if (error)
    return NextResponse.json(
      { error: "Could not load agents." },
      { status: 500, headers },
    );
  const agents = (data ?? [])
    .filter(
      (a) =>
        a.status !== "archived" &&
        (!owner || a.owner_user_id === owner) &&
        canRunAgentSync(a, tenant.userId, grants, tenant.role),
    )
    .map((a) => a.slug)
    .sort();
  if (agent && !agents.includes(agent))
    return NextResponse.json(
      { error: "agent not found" },
      { status: 404, headers },
    );
  const segments = [...ownerWorkspaceSegments(tenant.userId, tenant.userEmail)];
  const allowedRoots = [
    ...segments.map((s) => `users/${s}/workspace`),
    "reference",
    "skills",
  ];
  if (
    path &&
    (!agent ||
      !allowedRoots.some(
        (root) => path === root || path.startsWith(`${root}/`),
      ))
  ) {
    return NextResponse.json(
      { error: "Invalid file path." },
      { status: 403, headers },
    );
  }
  const input = {
    agents: agent ? [agent] : agents,
    segments,
    agent,
    path,
    query,
    sort,
    offset,
  };
  const key = JSON.stringify([tenant.tenantId, tenant.userId, input]);
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now())
    return NextResponse.json(cached.data, { headers });
  if (!agents.length)
    return NextResponse.json(
      {
        entries: [],
        total: 0,
        nextOffset: null,
        partial: false,
        checkedAt: new Date().toISOString(),
      },
      { headers },
    );
  try {
    let read = pending.get(key);
    if (!read) {
      read = (async () => {
        // No scanning on hover. Check before starting this user-initiated
        // read, and share the whole operation across concurrent requests.
        const { response } = await tenantRuntimeFetch(
          tenant.tenantId,
          "/health",
          {
            signal: AbortSignal.timeout(10_000),
          },
        );
        if (isRuntimeAsleepResponse(response)) throw new RuntimeAsleepError();
        if (!response.ok) throw new Error("unavailable");
        const { stdout } = await runtimeExec(
          tenant.tenantId,
          workspaceBrowseScript(input),
          { timeoutSeconds: 30 },
        );
        const line = stdout
          .split(/\r?\n/)
          .find((line) => line.startsWith("AGENT_FILES_JSON:"));
        if (!line) throw new Error("Missing file listing");
        const result = JSON.parse(
          line.slice("AGENT_FILES_JSON:".length),
        ) as BrowseResult;
        if (!Array.isArray(result.entries))
          throw new Error("Invalid file listing");
        const ids = [
          ...new Set(
            [path, ...result.entries.map((e) => e.path)]
              .flatMap((p) => p.split("/"))
              .filter((p) =>
                /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(
                  p,
                ),
              ),
          ),
        ];
        if (ids.length) {
          const { data: sessions } = await supabaseAdmin()
            .from("chat_sessions")
            .select("id, title")
            .eq("tenant_id", tenant.tenantId)
            .eq("user_id", tenant.userId)
            .in("id", ids);
          result.folderNames = Object.fromEntries(
            (sessions ?? [])
              .filter((s) => s.title)
              .map((s) => [s.id, s.title!]),
          );
        }
        if (cache.size >= 100) cache.delete(cache.keys().next().value!);
        cache.set(key, { data: result, expires: Date.now() + 15_000 });
        return result;
      })().finally(() => pending.delete(key));
      pending.set(key, read);
    }
    return NextResponse.json(await read, { headers });
  } catch (error) {
    if (error instanceof RuntimeAsleepError)
      return NextResponse.json(
        { asleep: true, error: "The agent computer is asleep." },
        { status: 503, headers },
      );
    return NextResponse.json(
      {
        error:
          "Could not load files. Try again when the agent computer is ready.",
      },
      { status: 502, headers },
    );
  }
}
