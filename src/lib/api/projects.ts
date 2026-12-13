import "server-only";

import { createHash } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import type { TenantRole } from "@/lib/agents/run-access";
import { currentTenant } from "@/lib/api/current-tenant";
import { memberProjectIds } from "@/lib/api/project-visibility";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Shared control-plane plumbing for the Projects proxy routes
 * (docs/architecture/projects.md §10.6). Two jobs:
 *
 *  1. `resolveProjectAccess` — resolve `currentTenant()` + the caller's Project
 *     membership into read/write/manage capabilities (§5). This is the door the
 *     runtime trusts: content routes enforce membership HERE, before ever calling
 *     `tenantRuntimeFetch`, so the runtime handlers can take an explicit id.
 *  2. `proxyToRuntime` — forward to the versioned runtime surface, mapping a
 *     scaled-to-zero runtime to a calm `{ asleep: true }` 503 and otherwise
 *     passing the runtime's status + JSON straight through.
 *  3. `proxyRuntimeBytes` — the same forward for routes whose payload is a file
 *     rather than JSON (Page asset embeds), returning raw bytes on success and
 *     the usual JSON error shape otherwise.
 */

export const NO_STORE = { "Cache-Control": "no-store" } as const;

export type ProjectRole = "viewer" | "contributor" | "owner";

export type ProjectAccess = {
  tenantId: string;
  userId: string;
  userEmail: string | null;
  /** The acting user's label for the activity feed. */
  actor: string;
  /** Workspace-level role, for rules that live outside the Project (e.g. agent ownership). */
  tenantRole: TenantRole;
  /** Project-level role. Membership is the only grant (§5), so this is never null here. */
  projectRole: ProjectRole | null;
  canRead: boolean;
  canWrite: boolean;
  canManage: boolean;
};

type ResolveResult =
  | { ok: true; access: ProjectAccess }
  | { ok: false; response: NextResponse };

const WRITE_ROLES = new Set<ProjectRole>(["contributor", "owner"]);

function errorResponse(error: string, status: number): NextResponse {
  return NextResponse.json({ error }, { status, headers: NO_STORE });
}

export type ProjectCapabilities = {
  /** Project-level role, or null when the user is not a member (no access). */
  projectRole: ProjectRole | null;
  canRead: boolean;
  canWrite: boolean;
  canManage: boolean;
};

/**
 * What `userId` may do with `projectId`. Access follows the user's
 * `project_members` role alone — workspace owners/admins get nothing extra
 * (§5): a Project is visible to invited members only. `null` means the
 * Project does not exist in this tenant.
 *
 * Split out of `resolveProjectAccess` so the runtime callbacks
 * (`/api/runtime/projects/*`, where the acting user arrives in the body rather
 * than a session cookie) authorize through the SAME rules as the UI proxy
 * routes — one definition of read/write/manage, not two that can drift.
 */
export async function projectCapabilitiesForUser(opts: {
  tenantId: string;
  userId: string;
  projectId: string;
}): Promise<ProjectCapabilities | null> {
  const admin = supabaseAdmin();
  const { data: project, error: projectError } = await admin
    .from("task_projects")
    .select("id")
    .eq("tenant_id", opts.tenantId)
    .eq("id", opts.projectId)
    .maybeSingle();
  if (projectError) throw new Error(projectError.message);
  if (!project) return null;

  const { data: membership } = await admin
    .from("project_members")
    .select("role")
    .eq("tenant_id", opts.tenantId)
    .eq("project_id", opts.projectId)
    .eq("member_kind", "user")
    .eq("user_id", opts.userId)
    .maybeSingle();
  const projectRole = (membership?.role as ProjectRole | undefined) ?? null;

  return {
    projectRole,
    canRead: projectRole !== null,
    canWrite: projectRole !== null && WRITE_ROLES.has(projectRole),
    canManage: projectRole === "owner",
  };
}

/**
 * The Project ids `userId` is personally a member of in this tenant — the input
 * to `visibleProjects` for the routes that list Projects rather than open one.
 *
 * Kept next to `projectCapabilitiesForUser` on purpose: a listing that doesn't
 * agree with the per-Project check is how a non-member ends up looking at a
 * Project's name and deep link (docs/architecture/projects.md §5).
 */
export async function memberProjectIdsForUser(
  tenantId: string,
  userId: string,
): Promise<Set<string>> {
  const { data, error } = await supabaseAdmin()
    .from("project_members")
    .select("project_id, member_kind, user_id")
    .eq("tenant_id", tenantId)
    .eq("member_kind", "user")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  return memberProjectIds(data ?? [], userId);
}

/** Whether `capabilities` satisfy `need`. */
export function grantsProjectNeed(
  capabilities: ProjectCapabilities,
  need: "read" | "write" | "manage",
): boolean {
  return need === "read"
    ? capabilities.canRead
    : need === "write"
      ? capabilities.canWrite
      : capabilities.canManage;
}

/**
 * Resolve what the current user may do with `projectId`. Access follows the
 * user's `project_members` role — invited members only, whatever their
 * workspace role. Returns a ready-to-return error response for the
 * unauthenticated / not-found / forbidden cases so route handlers stay short.
 */
export async function resolveProjectAccess(
  projectId: string,
  need: "read" | "write" | "manage" = "read",
): Promise<ResolveResult> {
  const tenant = await currentTenant();
  if (!tenant.ok) return { ok: false, response: errorResponse(tenant.error, tenant.status) };

  let capabilities: ProjectCapabilities | null;
  try {
    capabilities = await projectCapabilitiesForUser({
      tenantId: tenant.tenantId,
      userId: tenant.userId,
      projectId,
    });
  } catch (err) {
    return { ok: false, response: errorResponse((err as Error).message, 500) };
  }
  if (!capabilities) return { ok: false, response: errorResponse("project not found", 404) };

  if (!grantsProjectNeed(capabilities, need)) {
    return {
      ok: false,
      response: errorResponse(capabilities.canRead ? "insufficient role" : "forbidden", 403),
    };
  }

  return {
    ok: true,
    access: {
      tenantId: tenant.tenantId,
      userId: tenant.userId,
      userEmail: tenant.userEmail,
      actor: tenant.userEmail ?? tenant.userId,
      tenantRole: tenant.role,
      ...capabilities,
    },
  };
}

/**
 * Forward a request to the versioned runtime surface and normalize the result.
 * User-initiated content requests are active (they cold-start a scaled-to-zero
 * runtime — the UI shows a "waking workspace" state); a still-asleep passive read
 * degrades to `{ asleep: true }`.
 */
export async function proxyToRuntime(
  tenantId: string,
  runtimePath: string,
  init: {
    method?: string;
    body?: unknown;
    rawBody?: ArrayBuffer;
    passive?: boolean;
    /** Extra request headers — how a raw-body route carries anything besides
     * the bytes (the asset upload's `X-Funfo-Actor`). */
    headers?: Record<string, string>;
  } = {},
): Promise<NextResponse> {
  try {
    const { response } = await tenantRuntimeFetch(tenantId, runtimePath, {
      method: init.method ?? "GET",
      // `rawBody` forwards bytes verbatim (the asset upload); `body` is the
      // JSON lane every other route uses.
      body:
        init.rawBody !== undefined
          ? init.rawBody
          : init.body === undefined
            ? undefined
            : JSON.stringify(init.body),
      headers: init.headers,
      passive: init.passive ?? false,
    });
    if (response.headers.get("X-Runtime-Asleep") === "1") {
      return NextResponse.json({ asleep: true }, { status: 503, headers: NO_STORE });
    }
    const text = await response.text();
    const payload = text ? safeJson(text) : null;
    return NextResponse.json(payload, { status: response.status, headers: NO_STORE });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "runtime request failed", 502);
  }
}

/**
 * Forward a byte-serving runtime GET (the Project asset route) and hand the
 * bytes back under the caller's headers — the caller owns Content-Type and the
 * sandbox headers because it owns what the browser will do with them.
 *
 * Errors keep the JSON shape every other Projects route returns, so a caller
 * can tell "missing file" (404) from "agent computer asleep" (503) without parsing
 * bytes.
 */
export async function proxyRuntimeBytes(
  tenantId: string,
  runtimePath: string,
  headers: Record<string, string>,
  /**
   * Opt-in browser caching. Without it every view of an embedded report pays
   * the full control-plane → runtime round-trip again (the iframe reloads on
   * every page-view remount), which is the entire wait the reader sees — the
   * bytes themselves are small. With it, a repeat view inside the window is
   * served straight from the browser cache, and a view after the window
   * revalidates against the strong ETag (a 304 still makes the runtime trip —
   * the bytes are needed to compute the hash — but skips the transfer).
   */
  cache?: { request: NextRequest; cacheControl: string },
  transform?: (bytes: ArrayBuffer) => ArrayBuffer,
): Promise<Response> {
  try {
    // Active like `proxyToRuntime`: an asset load is the browser rendering a
    // Page the user is looking at, so it may cold-start a slept runtime rather
    // than degrade (a GET is passive by default, which would).
    const { response } = await tenantRuntimeFetch(tenantId, runtimePath, {
      method: "GET",
      passive: false,
    });
    if (response.headers.get("X-Runtime-Asleep") === "1") {
      return NextResponse.json({ asleep: true }, { status: 503, headers: NO_STORE });
    }
    if (!response.ok) {
      const text = await response.text();
      return NextResponse.json(text ? safeJson(text) : { error: "asset unavailable" }, {
        status: response.status,
        headers: NO_STORE,
      });
    }
    const original = await response.arrayBuffer();
    const bytes = transform ? transform(original) : original;
    if (!cache) {
      return new Response(bytes, { headers: { ...NO_STORE, ...headers } });
    }
    const etag = `"${createHash("sha256").update(Buffer.from(bytes)).digest("base64url")}"`;
    const cacheHeaders = { ...headers, "Cache-Control": cache.cacheControl, ETag: etag };
    if (cache.request.headers.get("if-none-match") === etag) {
      return new Response(null, { status: 304, headers: cacheHeaders });
    }
    return new Response(bytes, { headers: cacheHeaders });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "runtime request failed", 502);
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

/** Encode a catch-all `[...path]` segment array into a runtime URL path. */
export function encodeRuntimePath(segments: string[]): string {
  return segments.map((s) => encodeURIComponent(s)).join("/");
}
