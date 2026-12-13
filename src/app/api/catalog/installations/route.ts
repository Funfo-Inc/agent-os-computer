import { NextResponse, type NextRequest } from "next/server";

import {
  ensureBraveWebSearchCatalogInstalled,
  ensureExaWebSearchCatalogInstalled,
  ensureGeminiUrlContextCatalogInstalled,
  ensureResendSendEmailCatalogInstalled,
  BRAVE_WEB_SEARCH_CATALOG_SLUG,
  EXA_WEB_SEARCH_CATALOG_SLUG,
  GEMINI_URL_CONTEXT_CATALOG_SLUG,
  RESEND_SEND_EMAIL_CATALOG_SLUG,
  loadCatalogState,
} from "@/lib/api/catalog";
import { currentTenant } from "@/lib/api/current-tenant";
import { serverEnv } from "@/env";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 120;

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }
  const state = await loadCatalogState(tenant.tenantId);
  return NextResponse.json({ installs: state.installs }, { headers: NO_STORE });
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

  const body = (await request.json().catch(() => null)) as { slug?: unknown } | null;
  const slug = typeof body?.slug === "string" ? body.slug : "";
  if (
    slug !== GEMINI_URL_CONTEXT_CATALOG_SLUG &&
    slug !== BRAVE_WEB_SEARCH_CATALOG_SLUG &&
    slug !== EXA_WEB_SEARCH_CATALOG_SLUG &&
    slug !== RESEND_SEND_EMAIL_CATALOG_SLUG
  ) {
    return NextResponse.json({ error: "unsupported catalog item" }, { status: 400, headers: NO_STORE });
  }

  // The email tool sends through the platform's email service
  // (/api/runtime/email/send) — installable only when that service is
  // configured on this deployment.
  if (slug === RESEND_SEND_EMAIL_CATALOG_SLUG) {
    const env = serverEnv();
    if (!env.resendApiKey || !env.resendFromEmail) {
      return NextResponse.json(
        { error: "The email service is not configured on this deployment, so the email tool cannot be installed." },
        { status: 412, headers: NO_STORE },
      );
    }
  }

  try {
    const install = await installCatalogItem({
      slug,
      tenantId: tenant.tenantId,
    });
    return NextResponse.json({ install }, { status: 201, headers: NO_STORE });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502, headers: NO_STORE },
    );
  }
}

async function installCatalogItem(input: {
  slug: string;
  tenantId: string;
}) {
  if (input.slug === BRAVE_WEB_SEARCH_CATALOG_SLUG) {
    return await ensureBraveWebSearchCatalogInstalled({
      tenantId: input.tenantId,
    });
  }
  if (input.slug === EXA_WEB_SEARCH_CATALOG_SLUG) {
    return await ensureExaWebSearchCatalogInstalled({
      tenantId: input.tenantId,
    });
  }
  if (input.slug === GEMINI_URL_CONTEXT_CATALOG_SLUG) {
    return await ensureGeminiUrlContextCatalogInstalled({
      tenantId: input.tenantId,
    });
  }
  return await ensureResendSendEmailCatalogInstalled({
    tenantId: input.tenantId,
  });
}
