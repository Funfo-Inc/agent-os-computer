import "server-only";

import { currentTenant } from "@/lib/api/current-tenant";
import { isLocalEdition } from "@/lib/local-edition";

import { type MacSharer } from "./cloud-sharing";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Who may use free sharing from this Mac: its owner, in the Mac edition. The
 * link is the Mac's, and the files go out under the owner's free account.
 * Anywhere else the addresses don't exist.
 */
export async function macOwner(): Promise<{ ok: true; sharer: MacSharer } | { ok: false; response: Response }> {
  if (!isLocalEdition()) return { ok: false, response: Response.json({ error: "not found" }, { status: 404, headers: NO_STORE }) };
  const tenant = await currentTenant();
  if (!tenant.ok) return { ok: false, response: Response.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE }) };
  if (tenant.role !== "owner") {
    return { ok: false, response: Response.json({ error: "Only this Mac's owner can share from it." }, { status: 403, headers: NO_STORE }) };
  }
  return { ok: true, sharer: { tenantId: tenant.tenantId, userId: tenant.userId, userEmail: tenant.userEmail, role: tenant.role } };
}

export { NO_STORE };
