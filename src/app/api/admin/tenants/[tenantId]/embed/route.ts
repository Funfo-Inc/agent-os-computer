import { NextResponse } from "next/server";

import { serverEnv } from "@/env";
import {
  NO_STORE_HEADERS,
  jsonError,
  requireTenantMember,
} from "@/lib/api/tenant-route-guard";
import {
  generateEmbedSecret,
  getEmbedConfigByTenantId,
  maskSecret,
  normalizeOrigin,
} from "@/lib/embed/config";
import { listAddablePublicAgents } from "@/lib/embed/public-agents";
import { isExistingNonEmbedAccount } from "@/lib/embed/session";
import { signEmbedUrl } from "@/lib/embed/signing";
import { encryptJson, encryptionConfigured } from "@/lib/serverless/crypto";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Settings → Embed API. Manages the per-workspace `embed_workspace_configs` row:
 * the enable toggle, the encrypted HMAC signing secret, and the framing origins.
 *
 *   GET    → current state (masked secret; `?reveal=1` returns the plaintext)
 *   PUT    → { enabled?, allowedOrigins? }
 *   POST   → { action: "regenerateSecret" }
 *          | { action: "generateUrl", email, agentSlug } → a signed embed URL
 *            (the server signs `source|email` with the stored secret, so an
 *            operator can open the embed without standing up a signing host).
 *            `agentSlug` must be one of the workspace's public agents — the
 *            embed is per-agent only; there is no whole-workspace page.
 *            Stable per member — valid until the secret is rotated.
 *
 * Admin-guarded via requireTenantMember(tenantId, "admin"). Embed visitors are
 * role='member', so they're auto-403'd here — this surface is host-integrator
 * only. See docs/plans/workspace-embed-settings.md.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_ORIGINS = 20;

type Params = { params: Promise<{ tenantId: string }> };

function appBase(): string {
  return serverEnv().appUrl?.replace(/\/$/, "") ?? "";
}

/**
 * The origin the request actually came in on — so a URL generated from
 * localhost:3000 points at localhost (testable locally), and one generated in
 * prod points at prod. Falls back to the configured appUrl.
 */
function requestBase(req: Request): string {
  const proto = req.headers.get("x-forwarded-proto");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (host) return `${proto ?? "https"}://${host}`;
  try {
    return new URL(req.url).origin;
  } catch {
    return appBase();
  }
}

/** The GET-shape state, reused by GET and after a PUT so the UI stays in sync. */
async function buildState(
  tenantId: string,
  tenantSlug: string,
  opts: { reveal: boolean },
): Promise<Record<string, unknown>> {
  const config = await getEmbedConfigByTenantId(tenantId);
  const secret = config?.secret ?? null;
  const base = appBase();
  const publicAgents = (await listAddablePublicAgents(tenantId)).map((a) => ({
    slug: a.slug,
    name: a.name ?? a.slug,
  }));
  return {
    source: tenantSlug,
    enabled: config?.enabled ?? false,
    allowedOrigins: config?.allowedOrigins ?? [],
    hasSecret: Boolean(secret),
    secretMasked: maskSecret(secret),
    secretGeneratedAt: config?.secretGeneratedAt ?? null,
    agentEmbedUrlPattern: `${base}/embed/team/${tenantSlug}/agent/{agentSlug}?email={email}&sig={sig}`,
    // The workspace's public agents (the ones a host may deep-link to).
    publicAgents,
    ...(opts.reveal ? { secret } : {}),
  };
}

export async function GET(req: Request, { params }: Params): Promise<Response> {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;

  const reveal = new URL(req.url).searchParams.get("reveal") === "1";
  const state = await buildState(tenantId, guard.tenantSlug, { reveal });
  return NextResponse.json(state, { headers: NO_STORE_HEADERS });
}

export async function PUT(req: Request, { params }: Params): Promise<Response> {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;

  let body: { enabled?: unknown; allowedOrigins?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return jsonError("invalid JSON body", 400);
  }

  let allowedOrigins: string[] | undefined;
  if (body.allowedOrigins !== undefined) {
    if (!Array.isArray(body.allowedOrigins)) {
      return jsonError("allowedOrigins must be an array", 400);
    }
    if (body.allowedOrigins.length > MAX_ORIGINS) {
      return jsonError(`too many origins (max ${MAX_ORIGINS})`, 400);
    }
    try {
      allowedOrigins = [
        ...new Set(body.allowedOrigins.map((o) => normalizeOrigin(String(o)))),
      ];
    } catch (err) {
      return jsonError(err instanceof Error ? err.message : "invalid origin", 400);
    }
  }

  let enabled: boolean | undefined;
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== "boolean") {
      return jsonError("enabled must be a boolean", 400);
    }
    if (body.enabled) {
      // Enabling requires a signing secret (the env-backed fallback counts for
      // the first embedded team). Refuse otherwise so the host can't be told "enabled"
      // while provision would 503.
      const config = await getEmbedConfigByTenantId(tenantId);
      if (!config?.secret) {
        return jsonError("generate a signing secret before enabling the embed", 409);
      }
    }
    enabled = body.enabled;
  }

  const { error } = await supabaseAdmin()
    .from("embed_workspace_configs")
    .upsert(
      {
        tenant_id: tenantId,
        updated_at: new Date().toISOString(),
        ...(allowedOrigins !== undefined ? { allowed_origins: allowedOrigins } : {}),
        ...(enabled !== undefined ? { enabled } : {}),
      },
      { onConflict: "tenant_id" },
    );
  if (error) return jsonError(error.message, 500);

  const state = await buildState(tenantId, guard.tenantSlug, { reveal: false });
  return NextResponse.json(state, { headers: NO_STORE_HEADERS });
}

export async function POST(req: Request, { params }: Params): Promise<Response> {
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;

  let body: { action?: unknown; email?: unknown; agentSlug?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }

  if (body.action === "generateUrl") {
    return generateUrl(req, tenantId, body);
  }
  if (body.action !== "regenerateSecret") {
    return jsonError("unknown action", 400);
  }
  if (!encryptionConfigured()) {
    return jsonError("secret encryption is not configured on this deployment", 503);
  }

  const secret = generateEmbedSecret();
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin()
    .from("embed_workspace_configs")
    .upsert(
      {
        tenant_id: tenantId,
        secret_envelope: encryptJson(secret),
        secret_generated_at: now,
        updated_at: now,
      },
      { onConflict: "tenant_id" },
    );
  if (error) return jsonError(error.message, 500);

  // The plaintext is returned exactly once — it's never re-derivable from the
  // envelope without the encryption key. The host must copy it now (or refetch
  // via GET ?reveal=1, which decrypts it).
  return NextResponse.json(
    { secret, secretMasked: maskSecret(secret), secretGeneratedAt: now },
    { headers: NO_STORE_HEADERS },
  );
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Admin-only convenience: build a signed embed URL for a member without standing
 * up a signing host. Signs `source|email` with the stored secret — identical to
 * what a host backend would produce inline — so the operator can just open the
 * URL. The URL deep-links to one public agent's chat page (`agentSlug` is
 * required — the embed is per-agent only). Stable per member; valid until the
 * secret is rotated.
 */
async function generateUrl(
  req: Request,
  tenantId: string,
  body: { email?: unknown; agentSlug?: unknown },
): Promise<Response> {
  const email = typeof body.email === "string" ? body.email.trim() : "";
  if (!email) return jsonError("email is required", 400);
  if (!EMAIL_RE.test(email)) return jsonError("invalid email", 400);

  const agentSlug = typeof body.agentSlug === "string" ? body.agentSlug.trim() : "";
  if (!agentSlug) return jsonError("agentSlug is required", 400);
  const addable = await listAddablePublicAgents(tenantId);
  if (!addable.some((a) => a.slug === agentSlug)) {
    return jsonError("not a public agent in this agent computer", 400);
  }

  const config = await getEmbedConfigByTenantId(tenantId);
  if (!config) return jsonError("agent computer not found", 404);
  if (!config.enabled) return jsonError("enable the embed before generating a URL", 409);
  if (!config.secret) return jsonError("generate a signing secret first", 409);

  // Same guard the render path applies: don't frame the embed AS a real
  // (non-embed) Agent OS account.
  if (await isExistingNonEmbedAccount(config.tenantId, email, config.tenantSlug)) {
    return jsonError(
      "that email is already an Agent OS account — use a fresh member email for the embed",
      409,
    );
  }

  const sig = signEmbedUrl({ source: config.tenantSlug, email }, config.secret);
  const path = `/embed/team/${encodeURIComponent(config.tenantSlug)}/agent/${encodeURIComponent(agentSlug)}`;
  const url = new URL(`${requestBase(req)}${path}`);
  url.searchParams.set("email", email);
  url.searchParams.set("sig", sig);

  return NextResponse.json({ embedUrl: url.toString() }, { headers: NO_STORE_HEADERS });
}
