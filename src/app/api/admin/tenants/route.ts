import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import {
  checkRuntimeSlug,
  destroyWorkspaceRuntime,
  ensureRuntimeRow,
  type ProvisioningStage,
  provisionWorkspaceRuntime,
  runtimePlaceholderUrl,
} from "@/lib/api/runtime-provisioning";
import {
  rememberActiveWorkspaceForUser,
  setActiveWorkspaceCookie,
} from "@/lib/api/current-tenant";
import { ensureDefaultFeedChannel } from "@/lib/feed/channels";
import { normalizeLocale } from "@/lib/i18n/locales";
import { seedNewMemberWelcome } from "@/lib/onboarding/entry";
import { AGENT_COMPUTER_LIST_SELECT } from "@/lib/supabase/critical-lookups";
import {
  supabaseAdmin,
  supabaseServer,
  supabaseServerWithToken,
} from "@/lib/supabase/server";
import { isLocalEdition, localRuntimeTarget } from "@/lib/local-edition";
import { canCreateWorkspace } from "@/lib/workspace-creation";

export const dynamic = "force-dynamic";
export const revalidate = 0;
// Provisioning creates the agent computer and waits for it to boot inline,
// which can take a few minutes, so bump well past default route timeouts.
export const maxDuration = 800;

// Every answer here is JSON. The Mac app reads the list as a page of its own
// (local/mac/CloudComputerList.swift, MacComputerList.swift), and WebKit
// decodes a page without a charset in the Mac's own default: Shift_JIS on a
// Japanese Mac, which garbles every non-ASCII computer name. So say UTF-8.
const NO_STORE = {
  "Cache-Control": "no-store",
  "Content-Type": "application/json; charset=utf-8",
} as const;
const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-store, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
} as const;
const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,23}[a-z0-9])?$/;

// Static top-level routes that would shadow an agent computer's `/<slug>`
// URLs: `/app` enters the app, `/privacy` and `/terms` are the legal pages.
const RESERVED_SLUGS = new Set(["app", "privacy", "terms"]);

/**
 * GET /api/admin/tenants
 *
 * Lists tenants for the *current user*. Reads through an anon-key, RLS-on
 * client so the `tenants_member_read` policy scopes the result automatically
 * — we don't filter by user_id in the select. The client binds to the
 * session cookie OR, for the cookie-free team embed (an iframe where
 * cross-site cookies are dropped), to the `Authorization: Bearer` token the
 * embed shell injects — this is the tenant-discovery call behind
 * `useRuntimeResource`, so every connect card in the embed depends on it.
 *
 * Used by the Settings → Mastra runtime page and every `useRuntimeResource`
 * consumer (connection cards, runtime settings).
 */
export async function GET(request: NextRequest) {
  try {
    const bearer =
      /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization")?.trim() ?? "")?.[1] ?? null;
    const sb = bearer ? supabaseServerWithToken(bearer) : await supabaseServer();

    // With a bearer, validate THAT token (a present-but-invalid one fails
    // closed rather than falling back to an ambient cookie session).
    const {
      data: { user },
    } = await sb.auth.getUser(bearer ?? undefined);
    if (!user) {
      return NextResponse.json(
        { error: "unauthenticated" },
        { status: 401, headers: NO_STORE },
      );
    }

    const slugToCheck = request.nextUrl.searchParams.get("slug")?.trim() ?? "";
    if (slugToCheck) {
      if (!SLUG_PATTERN.test(slugToCheck)) {
        return NextResponse.json(
          { error: "invalid slug", available: false },
          { status: 400, headers: NO_STORE },
        );
      }
      if (RESERVED_SLUGS.has(slugToCheck)) {
        return NextResponse.json(
          { slug: slugToCheck, available: false },
          { headers: NO_STORE },
        );
      }
      const { data: existing, error: availabilityError } = await supabaseAdmin()
        .from("tenants")
        .select("id")
        .eq("slug", slugToCheck)
        .maybeSingle();
      if (availabilityError) {
        return NextResponse.json(
          { error: availabilityError.message, available: false },
          { status: 500, headers: NO_STORE },
        );
      }
      return NextResponse.json(
        { slug: slugToCheck, available: !existing },
        { headers: NO_STORE },
      );
    }

    const { data, error } = await sb
      .from("tenants")
      .select(AGENT_COMPUTER_LIST_SELECT)
      .eq("tenant_members.user_id", user.id)
      .order("created_at", { ascending: true });

    if (error) {
      console.error("[/api/admin/tenants] supabase error", error);
      return NextResponse.json(
        {
          error: error.message,
          code: error.code,
          details: error.details,
          hint: error.hint,
        },
        { status: 500, headers: NO_STORE },
      );
    }

    const tenants = (data ?? []).map((row) => {
      const runtime = Array.isArray(row.workspace_runtimes)
        ? row.workspace_runtimes[0] ?? null
        : row.workspace_runtimes;
      const membership = Array.isArray(row.tenant_members)
        ? row.tenant_members[0] ?? null
        : row.tenant_members;
      const {
        workspace_runtimes: _workspaceRuntimes,
        tenant_members: _tenantMembers,
        ...workspace
      } = row;
      void _workspaceRuntimes;
      void _tenantMembers;
      return runtime
        ? { ...workspace, ...runtime, role: membership?.role ?? "member" }
        : {
            // "absent" signals: workspace exists but its runtime was destroyed
            // (or never provisioned). The Runtime settings page treats this
            // state as the empty-state and offers a "Create agent computer" button.
            // Distinct from "failed", which means provisioning was attempted
            // and errored — owners should not be invited to recreate without
            // first seeing the failure.
            ...workspace,
            status: "absent" as const,
            region: null,
            role: membership?.role ?? "member",
          };
    });

    return NextResponse.json({ tenants, canCreateWorkspace: canCreateWorkspace(user.email) }, { headers: NO_STORE });
  } catch (err) {
    console.error("[/api/admin/tenants] unhandled", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500, headers: NO_STORE },
    );
  }
}

/**
 * POST /api/admin/tenants
 *
 * Body: `{ slug: string, name?: string }`. We do not accept a region
 * hint: the provider's driver places the computer, and the region it reports
 * ends up in `workspace_runtimes.region`.
 *
 * Inline provisioning: validate, write a row at `status='provisioning'`,
 * create the agent computer through the provider's driver, wait for it to
 * boot, seed its agents and probe it (`provisionWorkspaceRuntime`). On
 * success: `status='active'`, `tenant_health.runtime_state='running'`,
 * runtime health is ok. On any
 * hard provisioning failure: `status='failed'`, error string in
 * `tenant_health.last_error`, 502 to the caller. The user uses the Destroy
 * button to clean up.
 *
 * Inline-and-fail-fast is fine for beta volumes — durable provisioning
 * (pgmq job_runs) is a separate branch.
 */
export async function POST(request: NextRequest) {
  // Hard-fail at the start if provider keys/runtime URL aren't configured
  // rather than half-provisioning a computer that can't talk to an LLM.
  serverEnv();

  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { error: "unauthenticated" },
      { status: 401, headers: NO_STORE },
    );
  }
  if (!canCreateWorkspace(user.email)) {
    return NextResponse.json(
      { error: "Agent computer creation is restricted for this account." },
      { status: 403, headers: NO_STORE },
    );
  }

  // Multi-workspace: a user can be in N tenants and create as many as
  // they like — slug uniqueness is the only gate. The previous
  // 1-tenant-per-user beta cap was lifted alongside the workspace
  // switcher; defend at the slug `unique` constraint and let
  // `setActiveWorkspaceCookie` below promote the new workspace to active.

  let payload: {
    slug?: unknown;
    name?: unknown;
  };
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json(
      { error: "invalid JSON body" },
      { status: 400, headers: NO_STORE },
    );
  }

  const slug = typeof payload.slug === "string" ? payload.slug.trim() : "";
  const rawName = typeof payload.name === "string" ? payload.name.trim() : "";
  // Display name defaults to the slug if not provided. Slug stays the
  // immutable URL identifier; name is what shows in the workspace
  // switcher and is editable from the General settings page.
  const name = rawName.length > 0 ? rawName.slice(0, 64) : slug;

  if (!SLUG_PATTERN.test(slug)) {
    return NextResponse.json(
      {
        error:
          "Invalid slug. Use 2–24 lowercase letters, digits, or dashes (no leading/trailing dash).",
      },
      { status: 400, headers: NO_STORE },
    );
  }

  // These static routes must never identify a workspace.
  if (RESERVED_SLUGS.has(slug)) {
    return NextResponse.json(
      { error: `Slug "${slug}" is already taken.` },
      { status: 409, headers: NO_STORE },
    );
  }

  checkRuntimeSlug(slug);
  const admin = supabaseAdmin();

  // A local edition has one agent computer, and it is already running with an
  // id of its own. The record has to carry that id, so it is created with it.
  const localTarget = localRuntimeTarget();
  if (isLocalEdition()) {
    if (!localTarget) {
      return NextResponse.json(
        { error: "The local agent computer is not configured." },
        { status: 500, headers: NO_STORE },
      );
    }
    const existing = await admin
      .from("tenants")
      .select("id")
      .eq("id", localTarget.tenantId)
      .maybeSingle();
    if (existing.data) {
      return NextResponse.json(
        { error: "This computer already has its agent computer." },
        { status: 409, headers: NO_STORE },
      );
    }
  }

  // Two-phase row writes: tenant first (so we have an ID), then member +
  // health, then provisioning. The Supabase Data API doesn't expose a cheap
  // single transaction here, so instead any failure after the tenant insert
  // rolls the tenant back (see rollbackFreshWorkspace) — a failed create leaves
  // no orphan row and frees the slug for an immediate retry.
  const insertTenant = await admin
    .from("tenants")
    .insert({
      slug,
      name,
      ...(localTarget ? { id: localTarget.tenantId } : {}),
    })
    .select("id")
    .single();

  if (insertTenant.error || !insertTenant.data) {
    const err = insertTenant.error;
    if (err?.code === "23505") {
      return NextResponse.json(
        { error: `Slug "${slug}" is already taken.` },
        { status: 409, headers: NO_STORE },
      );
    }
    console.error("[/api/admin/tenants POST] insert tenants failed", err);
    return NextResponse.json(
      {
        error: err?.message ?? "tenant insert failed",
        code: err?.code,
        details: err?.details,
        hint: err?.hint,
      },
      { status: 500, headers: NO_STORE },
    );
  }

  const tenantId = insertTenant.data.id;
  try {
    await ensureRuntimeRow({
      tenantId,
      tenantSlug: slug,
      runtimeUrl: runtimePlaceholderUrl(slug),
    });
  } catch (err) {
    console.error("[/api/admin/tenants POST] insert workspace_runtimes failed", err);
    await admin.from("tenants").delete().eq("id", tenantId);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err), tenantId },
      { status: 500, headers: NO_STORE },
    );
  }

  const insertMember = await admin
    .from("tenant_members")
    .insert({ tenant_id: tenantId, user_id: user.id, role: "owner" });
  if (insertMember.error) {
    console.error(
      "[/api/admin/tenants POST] insert tenant_members failed",
      insertMember.error,
    );
    await rollbackFreshWorkspace(tenantId);
    return NextResponse.json(
      { error: insertMember.error.message, tenantId },
      { status: 500, headers: NO_STORE },
    );
  }

  const insertHealth = await admin.from("tenant_health").insert({
    tenant_id: tenantId,
    runtime_state: "cold",
    gateway_health: "unknown",
  });
  if (insertHealth.error) {
    console.error(
      "[/api/admin/tenants POST] insert tenant_health failed",
      insertHealth.error,
    );
    await rollbackFreshWorkspace(tenantId);
    return NextResponse.json(
      { error: insertHealth.error.message, tenantId },
      { status: 500, headers: NO_STORE },
    );
  }

  const wantsStream =
    request.headers.get("accept")?.includes("text/event-stream") ||
    request.headers.get("x-funfo-provision-stream") === "1";

  if (wantsStream) {
    return streamFreshWorkspaceProvision({
      tenantId,
      slug,
      name,
      userId: user.id,
      userMetadata: user.user_metadata,
    });
  }

  const provision = await provisionWorkspaceRuntime({
    tenantId,
    tenantSlug: slug,
    reseedAgents: false,
    locale: normalizeLocale(user.user_metadata?.locale),
  });
  if (!provision.ok) {
    // Failed fresh create: roll the half-built workspace back so it leaves no
    // orphan row and the slug is free to retry immediately.
    await rollbackFreshWorkspace(tenantId);
    return NextResponse.json(
      {
        error: provision.message,
        stage: provision.stage,
        tenantId,
        ...(provision.runtimeUrl ? { runtimeUrl: provision.runtimeUrl } : {}),
      },
      { status: 502, headers: NO_STORE },
    );
  }

  // Record the creator's onboarding intent (member rollout only; the owner
  // setup wizard needs nothing seeded). Best-effort: onboarding must not fail
  // an otherwise-provisioned agent computer.
  try {
    await seedNewMemberWelcome({
      tenantId,
      userId: user.id,
      locale: normalizeLocale(user.user_metadata?.locale),
    });
  } catch (err) {
    console.warn(
      `[/api/admin/tenants POST] onboarding seed failed for ${tenantId}`,
      err,
    );
  }

  // The feed's default #general channel. Best-effort like the welcome
  // project: the channels route self-heals it on first read anyway.
  try {
    await ensureDefaultFeedChannel(supabaseAdmin(), tenantId);
  } catch (err) {
    console.warn(`[/api/admin/tenants POST] feed channel seed failed for ${tenantId}`, err);
  }

  // Promote the freshly created workspace to active so the Settings
  // surface and the workspace switcher both reflect it on the next
  // request without an extra round-trip.
  try {
    await setActiveWorkspaceCookie(tenantId);
    await rememberActiveWorkspaceForUser(user.id, tenantId, user.user_metadata);
  } catch (err) {
    console.warn(
      "[/api/admin/tenants POST] failed to set active agent computer cookie",
      err,
    );
  }

  return NextResponse.json(
    {
      tenant: {
        id: tenantId,
        slug,
        name,
        ...provision.runtime,
      },
      ...(provision.warning ? { warning: provision.warning } : {}),
    },
    { status: 201, headers: NO_STORE },
  );
}

function streamFreshWorkspaceProvision(input: {
  tenantId: string;
  slug: string;
  name: string;
  userId: string;
  userMetadata: Record<string, unknown>;
}) {
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const writeRaw = (raw: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(raw));
        } catch (err) {
          console.warn(
            `[/api/admin/tenants POST] ${input.tenantId} stream enqueue failed`,
            err,
          );
          closed = true;
        }
      };
      const writeEvent = (chunk: object) => {
        writeRaw(`data: ${JSON.stringify(chunk)}\n\n`);
      };

      writeRaw(`: ${" ".repeat(2048)}\n\n`);
      const heartbeat = setInterval(() => {
        writeRaw(": keepalive\n\n");
      }, 3_000);

      const onStage = (stage: ProvisioningStage) => {
        writeEvent({ type: "stage", stage });
      };

      try {
        const provision = await provisionWorkspaceRuntime({
          tenantId: input.tenantId,
          tenantSlug: input.slug,
          reseedAgents: false,
          locale: normalizeLocale(input.userMetadata?.locale),
          onStage,
        });
        if (!provision.ok) {
          // Failed fresh create: roll back before reporting so the workspace
          // leaves no orphan row and the slug frees up for an immediate retry.
          await rollbackFreshWorkspace(input.tenantId);
          writeEvent({
            type: "result",
            ok: false,
            stage: provision.stage,
            error: provision.message,
            ...(provision.runtimeUrl ? { runtimeUrl: provision.runtimeUrl } : {}),
          });
          return;
        }

        // Same onboarding step as the non-stream branch — best-effort.
        try {
          await seedNewMemberWelcome({
            tenantId: input.tenantId,
            userId: input.userId,
            locale: normalizeLocale(input.userMetadata?.locale),
          });
        } catch (err) {
          console.warn(
            `[/api/admin/tenants POST] onboarding seed failed for ${input.tenantId}`,
            err,
          );
        }

        // Same default feed channel seed as the non-stream branch — best-effort.
        try {
          await ensureDefaultFeedChannel(supabaseAdmin(), input.tenantId);
        } catch (err) {
          console.warn(
            `[/api/admin/tenants POST] feed channel seed failed for ${input.tenantId}`,
            err,
          );
        }

        try {
          await setActiveWorkspaceCookie(input.tenantId);
          await rememberActiveWorkspaceForUser(
            input.userId,
            input.tenantId,
            input.userMetadata,
          );
        } catch (err) {
          console.warn(
            "[/api/admin/tenants POST] failed to set active agent computer cookie",
            err,
          );
        }

        writeEvent({
          type: "result",
          ok: true,
          tenant: {
            id: input.tenantId,
            slug: input.slug,
            name: input.name,
            ...provision.runtime,
          },
          warning: provision.warning,
        });
      } catch (err) {
        writeEvent({
          type: "result",
          ok: false,
          stage: "unhandled",
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        clearInterval(heartbeat);
        closed = true;
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: SSE_HEADERS,
  });
}

/**
 * Roll back a fresh workspace whose creation failed, so a failed create leaves
 * nothing behind and frees the slug for an immediate retry. Destroys any
 * partially created runtime first — idempotent, and a no-op when nothing was
 * provisioned — then deletes the tenant (cascade clears tenant_members /
 * tenant_health / workspace_runtimes). Best-effort: a rollback hiccup is logged
 * but must not mask the original failure that triggered it.
 */
async function rollbackFreshWorkspace(tenantId: string): Promise<void> {
  try {
    await destroyWorkspaceRuntime(tenantId);
  } catch (err) {
    console.warn(
      `[/api/admin/tenants POST] rollback runtime destroy failed for ${tenantId}`,
      err,
    );
  }
  const { error } = await supabaseAdmin()
    .from("tenants")
    .delete()
    .eq("id", tenantId);
  if (error) {
    console.error(
      `[/api/admin/tenants POST] rollback tenant delete failed for ${tenantId}`,
      error,
    );
  }
}
