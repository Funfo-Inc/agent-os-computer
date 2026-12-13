import "server-only";

import { deletePublishedSkillRows } from "@/lib/api/runtime-tool-skills";
import { runtimeExec, tenantRuntimeApi } from "@/lib/runtime/client";
import { ensureSpecialistAgent } from "@/lib/specialists/provision";
import { getSpecialistTemplate } from "@/lib/specialists/templates";

import type { RuntimeToolInstallContext } from "./runtime-tools";

/**
 * Google Workspace CLI (gws) post-install. The CLI is built into the image
 * (runtime-tool-scripts.ts → BUILT_IN_CLIS), so there is no uninstall.
 *
 * The install script has already put the `gws` wrapper + binary on the volume
 * and copied the official `gws-*` skill folders (direct CLI skills only — the
 * upstream repo's `persona-*`/`recipe-*` skills and the retired
 * `gws-workflow*` recipes are deliberately not shipped) into the tenant skill
 * library dir. This hook sweeps `gws-workflow*` residue left by earlier
 * installs, publishes the remaining folders into the skill store, and creates
 * the managed Google Workspace Specialist through the generalized specialist
 * path — the template's static `skillNames` list attaches the skills, and ids
 * that didn't import resolve to nothing at materialize time (safe).
 */

const GWS_TEMPLATE_SLUG = "gws";

// The `gws-workflow*` recipe skills are retired: they only restated the
// `gws workflow +…` helper commands, which the CLI documents via
// `gws workflow --help`. The install script no longer copies them; this
// predicate drives the residue sweep for volumes populated by earlier
// installs.
const isRetiredGwsSkillId = (id: string): boolean =>
  id === "gws-workflow" || id.startsWith("gws-workflow-");

type ImportSkillsResult = {
  ok?: boolean;
  imported?: string[];
  skipped?: string[];
  errors?: Array<{ id: string; error: string }>;
};

/**
 * Best-effort removal of the retired `gws-workflow*` skills from a tenant
 * whose volume predates their retirement. Order matters: the on-disk folders
 * must go BEFORE `/admin/skills/import` runs (the import re-publishes any
 * folder it finds), and the published rows go through `DELETE /admin/skills`
 * (which also detaches the id from any agent still holding it). Failures are
 * swallowed — cleanup must never fail an install.
 */
async function sweepRetiredGwsWorkflowSkillFolders(tenantId: string): Promise<void> {
  await runtimeExec(
    tenantId,
    'ROOT="${MASTRA_ROOT:-/home/mastra}"; rm -rf "$ROOT/skills/gws-workflow" "$ROOT/skills"/gws-workflow-*',
  ).catch(() => undefined);
}

const sweepRetiredGwsWorkflowSkillRows = (tenantId: string): Promise<void> =>
  deletePublishedSkillRows(tenantId, isRetiredGwsSkillId);

export async function installGwsPostInstall(
  context: RuntimeToolInstallContext,
): Promise<void> {
  context.onStage("import-skills");
  await sweepRetiredGwsWorkflowSkillFolders(context.tenantId);
  const result = await tenantRuntimeApi<ImportSkillsResult>(
    context.tenantId,
    "/admin/skills/import",
    { method: "POST" },
  );
  await sweepRetiredGwsWorkflowSkillRows(context.tenantId);
  const gwsErrors = (result.errors ?? []).filter((error) => error.id.startsWith("gws-"));
  if (gwsErrors.length > 0) {
    throw new Error(
      `Google Workspace skill import failed: ${gwsErrors
        .map((error) => `${error.id}: ${error.error}`)
        .join("; ")}`,
    );
  }
  const imported = Array.from(
    new Set([...(result.imported ?? []), ...(result.skipped ?? [])]),
  ).filter((id) => id.startsWith("gws-"));
  if (imported.length === 0) {
    throw new Error("No Google Workspace skills were imported from the official bundle.");
  }

  if (!context.createAgent) return;

  const template = getSpecialistTemplate(GWS_TEMPLATE_SLUG);
  if (!template) return;
  context.onStage("create-agent");
  await ensureSpecialistAgent(template, context.tenantId, context.locale, {
    ownerUserId: context.ownerUserId,
  });
}

