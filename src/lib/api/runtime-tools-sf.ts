import "server-only";

import {
  deleteRuntimeAgent,
  deleteSupabaseAgent,
  loadRuntimeAgents,
  purgeAgentMemoryThreads,
} from "@/lib/api/runtime-agents";
import { deletePublishedSkillRows } from "@/lib/api/runtime-tool-skills";
import { tenantRuntimeApi } from "@/lib/runtime/client";
import { ensureSpecialistAgent } from "@/lib/specialists/provision";
import { getSpecialistTemplate } from "@/lib/specialists/templates";

import type { RuntimeToolInstallContext } from "./runtime-tools";

/**
 * Salesforce CLI (sf) post-install / post-uninstall.
 *
 * The install script has already put the `sf` wrapper + the npm-installed
 * `@salesforce/cli` onto the volume and written the bundled `salesforce-*`
 * skill folders (authored inline in the install script — Salesforce ships no
 * skill bundle the way googleworkspace/cli does) into the tenant skill
 * library dir. This hook publishes those folders into the skill store and
 * creates the managed Salesforce Specialist through the generalized
 * specialist path — the template's static `skillNames` list attaches the
 * skills, and ids that didn't import resolve to nothing at materialize time
 * (safe).
 */

const SF_TEMPLATE_SLUG = "salesforce";

type ImportSkillsResult = {
  ok?: boolean;
  imported?: string[];
  skipped?: string[];
  errors?: Array<{ id: string; error: string }>;
};

export async function installSfPostInstall(
  context: RuntimeToolInstallContext,
): Promise<void> {
  context.onStage("import-skills");
  const result = await tenantRuntimeApi<ImportSkillsResult>(
    context.tenantId,
    "/admin/skills/import",
    { method: "POST" },
  );
  const sfErrors = (result.errors ?? []).filter((error) =>
    error.id.startsWith("salesforce-"),
  );
  if (sfErrors.length > 0) {
    throw new Error(
      `Salesforce skill import failed: ${sfErrors
        .map((error) => `${error.id}: ${error.error}`)
        .join("; ")}`,
    );
  }
  const imported = Array.from(
    new Set([...(result.imported ?? []), ...(result.skipped ?? [])]),
  ).filter((id) => id.startsWith("salesforce-"));
  if (imported.length === 0) {
    throw new Error("No Salesforce skills were imported from the install bundle.");
  }

  if (!context.createAgent) return;

  const template = getSpecialistTemplate(SF_TEMPLATE_SLUG);
  if (!template) return;
  context.onStage("create-agent");
  await ensureSpecialistAgent(template, context.tenantId, context.locale, {
    ownerUserId: context.ownerUserId,
  });
}

/**
 * Remove the published `salesforce-*` skill rows and the managed
 * workspace-scoped agent on uninstall (mirrors the gws integration). The
 * uninstall script has already deleted the skill FOLDERS from the volume, but
 * the rows live in the runtime skill store — without this sweep the skills
 * stay listed (and attached to agents) after the CLI is gone.
 * `DELETE /admin/skills/:id` also detaches the id from any agent still
 * holding it. Best-effort: per-member instances (`salesforce-<hash>`) are
 * owned by their members and deleted through the normal agent flows, not
 * here.
 */
export async function uninstallSfPostUninstall(
  context: RuntimeToolInstallContext,
): Promise<void> {
  await deletePublishedSkillRows(context.tenantId, (id) => id.startsWith("salesforce-"));
  const agents = await loadRuntimeAgents(context.tenantId, { timeoutMs: 5_000 });
  if (!agents.ok) return;
  const existing = agents.agents.find((a) => a.slug === SF_TEMPLATE_SLUG);
  if (!existing) {
    await deleteSupabaseAgent(context.tenantId, SF_TEMPLATE_SLUG).catch(() => undefined);
    return;
  }
  const deleted = await deleteRuntimeAgent(context.tenantId, SF_TEMPLATE_SLUG);
  if (deleted.ok) {
    await purgeAgentMemoryThreads(context.tenantId, SF_TEMPLATE_SLUG).catch(() => undefined);
    await deleteSupabaseAgent(context.tenantId, SF_TEMPLATE_SLUG).catch(() => undefined);
  }
}
