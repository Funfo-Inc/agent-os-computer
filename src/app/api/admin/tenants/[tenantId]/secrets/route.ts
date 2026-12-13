import { NextResponse } from "next/server";

import {
  NO_STORE_HEADERS,
  jsonError,
  requireTenantRuntime,
} from "@/lib/api/tenant-route-guard";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 120;

/** Show only the first 4 + last 4 chars; everything in between gets •••. */
function maskSecret(value: string): string {
  if (!value) return "";
  if (value.length <= 8) return "•".repeat(value.length);
  return `${value.slice(0, 4)}${"•".repeat(Math.max(4, value.length - 8))}${value.slice(-4)}`;
}

/**
 * GET /api/admin/tenants/[tenantId]/secrets
 *
 * Returns the control-plane runtime secrets, masked. Dynamic runtime
 * env/secrets are managed by /runtime-secrets; this route is only for
 * gateway/webhook secrets.
 *
 * Read-only on purpose. There used to be a PUT here that let a tenant admin
 * set `runtime_auth_secret` to a value of their choosing. That secret is what
 * `/api/runtime/*` accepts as proof that a request comes from the tenant's own
 * agent computer, and those routes take the acting member from the request
 * (`ownerUserId`), so an admin who knew the secret could mint any member's
 * Google, GitHub or other connection token — access the admin role is never
 * meant to carry (it opens no member's private content). Setting it by hand
 * also cut the control plane off from the computer and broke the Keychain key
 * derived from it. The secret is rotated only by
 * `scripts/rotate-runtime-secrets.mts`, which pushes the new value to the
 * computer first.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId } = await params;
  const guard = await requireTenantRuntime(tenantId, "admin");
  if (!guard.ok) return guard.response;

  try {
    const { data, error } = await supabaseAdmin()
      .from("workspace_runtime_secrets")
      .select("runtime_auth_secret, webhook_secret")
      .eq("tenant_id", tenantId)
      .maybeSingle();
    if (error) throw error;
    const secrets = Object.entries({
      runtime_auth_secret: data?.runtime_auth_secret ?? "",
      webhook_secret: data?.webhook_secret ?? "",
    })
      .filter(([, value]) => value.length > 0)
      .map(([key, value]) => ({
        key,
        masked: maskSecret(value),
        length: value.length,
      }))
      .sort((a, b) => a.key.localeCompare(b.key));
    return NextResponse.json(
      { secrets, service_status: null },
      { headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    console.error(
      `[/api/admin/tenants/${tenantId}/secrets GET]`,
      err,
    );
    const message = err instanceof Error ? err.message : String(err);
    return jsonError(message, 502);
  }
}
