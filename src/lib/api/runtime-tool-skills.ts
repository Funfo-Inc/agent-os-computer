import "server-only";

import { tenantRuntimeApi } from "@/lib/runtime/client";

/**
 * Delete published skill rows from a tenant's runtime skill store by id
 * predicate. `DELETE /admin/skills/:id` also detaches the id from any agent
 * still holding it.
 *
 * Used by CLI-tool uninstalls: their uninstall scripts remove the skill
 * FOLDERS from the volume, but the published rows live in the store — without
 * this sweep the skills stay listed (and attached to agents) after the CLI is
 * gone. Best-effort by design: cleanup must never fail an (un)install, so
 * every call swallows its own errors.
 */
export async function deletePublishedSkillRows(
  tenantId: string,
  matches: (id: string) => boolean,
): Promise<void> {
  const library = await tenantRuntimeApi<{ skills?: Array<{ id?: string }> }>(
    tenantId,
    "/admin/skills",
  ).catch(() => null);
  const ids = (library?.skills ?? [])
    .map((skill) => skill.id ?? "")
    .filter(matches);
  for (const id of ids) {
    await tenantRuntimeApi(tenantId, `/admin/skills/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }).catch(() => undefined);
  }
}
