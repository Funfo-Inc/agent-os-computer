import { NextResponse } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { MCP_CATALOG } from "@/lib/mcp/catalog";
import { platformClientConfigured } from "@/lib/mcp/platform-clients";

/**
 * GET /api/mcp/catalog — the curated one-click MCP server gallery.
 *
 * Returns public catalog metadata plus, per entry, whether it can be added in
 * one click in THIS environment: `oneClick` is true when the server supports
 * DCR, or when an Agent OS platform OAuth app is configured for it (client_id env
 * present). Entries that are neither still appear — the UI pre-fills the manual
 * form and the tenant supplies their own client_id. No secrets are returned.
 */

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  const servers = MCP_CATALOG.map((entry) => {
    const platformConfigured = entry.platformClient
      ? platformClientConfigured(entry.platformClient)
      : false;
    return {
      id: entry.id,
      name: entry.name,
      description: entry.description,
      url: entry.url,
      transport: entry.transport,
      auth: entry.auth,
      dcr: entry.dcr,
      defaultScopes: entry.defaultScopes ?? null,
      docsUrl: entry.docsUrl ?? null,
      icon: entry.icon ?? null,
      note: entry.note ?? null,
      // Whether the OAuth client is handled for the tenant (no client_id to type).
      platformManaged: platformConfigured,
      // True ⇒ "Add" connects with no extra fields; false ⇒ UI pre-fills the
      // manual form so the tenant can supply their own pre-registered client.
      oneClick: entry.auth === "none" || entry.dcr || platformConfigured,
    };
  });

  return NextResponse.json({ servers }, { headers: NO_STORE });
}
