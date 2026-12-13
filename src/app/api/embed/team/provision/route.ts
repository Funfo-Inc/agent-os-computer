import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import { getEmbedConfigBySlug } from "@/lib/embed/config";
import { listAddablePublicAgents } from "@/lib/embed/public-agents";
import {
  ensureChainMember,
  isExistingNonEmbedAccount,
  mintTicket,
} from "@/lib/embed/session";
import { verifyProvision, type ProvisionClaims } from "@/lib/embed/signing";
import { normalizeLocale } from "@/lib/i18n/locales";

/**
 * POST /api/embed/team/provision
 *
 * Server-to-server, called by the Source's backend (an embed partner's server). The
 * request is HMAC-signed over `source|chainId|email|exp`; the browser never sees
 * the secret. Idempotent on (source, chainId).
 *
 * The embed is per-agent only (there is no whole-workspace page), so the body
 * must name which public agent the returned URL opens.
 *
 * Body: { source, chainId, email, exp, signature, agentSlug, locale? }
 * 200:  { status: "ready", embedUrl, ticket, expiresAt }
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 300;

const NO_STORE = { "Cache-Control": "no-store" } as const;

function bad(status: number, error: string): Response {
  return NextResponse.json({ error }, { status, headers: NO_STORE });
}

// Best-effort in-memory rate limit per (source, chainId, ip). Per-instance only
// (serverless), so it caps abusive bursts rather than enforcing a global quota.
const RL_WINDOW_MS = 60_000;
const RL_MAX = 10;
const rlBuckets = new Map<string, { count: number; resetAt: number }>();

function rateLimited(key: string, now: number): boolean {
  const b = rlBuckets.get(key);
  if (!b || now >= b.resetAt) {
    if (rlBuckets.size > 5000)
      for (const [k, v] of rlBuckets) if (now >= v.resetAt) rlBuckets.delete(k);
    rlBuckets.set(key, { count: 1, resetAt: now + RL_WINDOW_MS });
    return false;
  }
  b.count += 1;
  return b.count > RL_MAX;
}

function clientIp(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

export async function POST(request: NextRequest): Promise<Response> {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return bad(400, "invalid JSON body");

  const source = typeof body.source === "string" ? body.source : "";
  const chainId = typeof body.chainId === "string" ? body.chainId : "";
  const email = typeof body.email === "string" ? body.email.trim() : "";
  const exp = typeof body.exp === "number" ? body.exp : Number(body.exp);
  const signature = typeof body.signature === "string" ? body.signature : "";
  const agentSlug = typeof body.agentSlug === "string" ? body.agentSlug.trim() : "";
  if (!source || !chainId || !email || !Number.isFinite(exp) || !signature || !agentSlug) {
    return bad(400, "source, chainId, email, exp, signature, and agentSlug are required");
  }

  const config = await getEmbedConfigBySlug(source);
  if (!config) return bad(404, `unknown source: ${source}`);
  if (!config.enabled) return bad(403, `source ${source} is not enabled`);
  if (!config.secret) {
    return bad(503, `source ${source} is not configured (missing HMAC secret)`);
  }

  if (rateLimited(`${source}:${chainId}:${clientIp(request)}`, Date.now())) {
    return bad(429, "too many provision requests; retry shortly");
  }

  const claims: ProvisionClaims = { source, chainId, email, exp };
  const verdict = verifyProvision(claims, signature, config.secret);
  if (!verdict.ok) {
    return bad(verdict.reason === "expired" ? 401 : 403, `signature ${verdict.reason}`);
  }

  const locale = normalizeLocale(body.locale);

  // Only after the signature verifies — don't leak which agents exist to
  // unsigned callers.
  const addable = await listAddablePublicAgents(config.tenantId);
  if (!addable.some((a) => a.slug === agentSlug)) {
    return bad(404, `not a public agent in this agent computer: ${agentSlug}`);
  }

  // If this email is already a real Agent OS account (not an embed member of this
  // workspace), don't frame the embed AS that identity — tell the host to send
  // the user to the app to sign in instead.
  if (await isExistingNonEmbedAccount(config.tenantId, email, config.tenantSlug)) {
    const base = serverEnv().appUrl?.replace(/\/$/, "") ?? "";
    return NextResponse.json(
      { status: "use_app", appUrl: base ? `${base}/login` : null },
      { headers: NO_STORE },
    );
  }

  try {
    const member = await ensureChainMember(config, chainId, email, locale);
    const ticket = await mintTicket(source, config.tenantId, member.userId);

    const base = serverEnv().appUrl?.replace(/\/$/, "") ?? "";
    const embedUrl = `${base}/embed/team/${encodeURIComponent(source)}/agent/${encodeURIComponent(agentSlug)}?ticket=${ticket.id}`;
    return NextResponse.json(
      { status: "ready", embedUrl, ticket: ticket.id, expiresAt: ticket.expiresAt },
      { headers: NO_STORE },
    );
  } catch (err) {
    console.error("[/api/embed/team/provision] failed", err);
    return bad(500, err instanceof Error ? err.message : String(err));
  }
}
