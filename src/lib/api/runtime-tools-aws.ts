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
 * AWS CLI (aws) post-install / post-uninstall.
 *
 * The install script has already put the `aws` wrapper + AWS's official v2
 * bundle onto the volume and written the bundled `aws-cli` skill folder
 * (authored inline in the install script — AWS ships no agent-skill bundle for
 * the CLI) into the tenant skill library dir. This hook publishes that folder
 * into the skill store and creates the managed AWS specialist through the
 * generalized specialist path — the template's static `skillNames` list
 * attaches the skill (an id that didn't import resolves to nothing at
 * materialize time, which is safe). Same shape as the Salesforce hook.
 */

const AWS_TEMPLATE_SLUG = "aws";
// The one skill the bundle ships. Matched exactly, never as an `aws-` prefix: a
// user's own `aws-cost-report` skill must survive an uninstall.
const AWS_SKILL_ID = "aws-cli";

type ImportSkillsResult = {
  ok?: boolean;
  imported?: string[];
  skipped?: string[];
  errors?: Array<{ id: string; error: string }>;
};

export async function installAwsPostInstall(
  context: RuntimeToolInstallContext,
): Promise<void> {
  context.onStage("import-skills");
  const result = await tenantRuntimeApi<ImportSkillsResult>(
    context.tenantId,
    "/admin/skills/import",
    { method: "POST" },
  );
  const awsErrors = (result.errors ?? []).filter((error) =>
    error.id === AWS_SKILL_ID,
  );
  if (awsErrors.length > 0) {
    throw new Error(
      `AWS skill import failed: ${awsErrors
        .map((error) => `${error.id}: ${error.error}`)
        .join("; ")}`,
    );
  }
  const imported = Array.from(
    new Set([...(result.imported ?? []), ...(result.skipped ?? [])]),
  ).filter((id) => id === AWS_SKILL_ID);
  if (imported.length === 0) {
    throw new Error("No AWS skills were imported from the install bundle.");
  }

  if (!context.createAgent) return;

  const template = getSpecialistTemplate(AWS_TEMPLATE_SLUG);
  if (!template) return;
  context.onStage("create-agent");
  await ensureSpecialistAgent(template, context.tenantId, context.locale, {
    ownerUserId: context.ownerUserId,
  });
}

/**
 * Remove the published `aws-cli` skill row and the managed workspace-scoped
 * agent on uninstall (mirrors the Salesforce integration). The
 * uninstall script has already deleted the skill FOLDERS from the volume, but
 * the rows live in the runtime skill store — without this sweep the skills
 * stay listed (and attached to agents) after the CLI is gone.
 * `DELETE /admin/skills/:id` also detaches the id from any agent still
 * holding it. Best-effort: per-member instances (`aws-<hash>`) are
 * owned by their members and deleted through the normal agent flows, not
 * here.
 */
export async function uninstallAwsPostUninstall(
  context: RuntimeToolInstallContext,
): Promise<void> {
  await deletePublishedSkillRows(context.tenantId, (id) => id === AWS_SKILL_ID);
  const agents = await loadRuntimeAgents(context.tenantId, { timeoutMs: 5_000 });
  if (!agents.ok) return;
  const existing = agents.agents.find((a) => a.slug === AWS_TEMPLATE_SLUG);
  if (!existing) {
    await deleteSupabaseAgent(context.tenantId, AWS_TEMPLATE_SLUG).catch(() => undefined);
    return;
  }
  const deleted = await deleteRuntimeAgent(context.tenantId, AWS_TEMPLATE_SLUG);
  if (deleted.ok) {
    await purgeAgentMemoryThreads(context.tenantId, AWS_TEMPLATE_SLUG).catch(() => undefined);
    await deleteSupabaseAgent(context.tenantId, AWS_TEMPLATE_SLUG).catch(() => undefined);
  }
}
