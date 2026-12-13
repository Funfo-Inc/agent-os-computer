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
 * Post-install / post-uninstall for CLIs whose runtime-side artifacts are ONE
 * skill the install script writes inline plus the specialist that rides on
 * the CLI (Supabase → Supabase Sora, Vercel → Vercel Vic, Cloudflare → Landing
 * Page Lea): publish the skill
 * folder into the skill store, create the specialist when the install came
 * from the specialist hub (`createAgent`; Settings → CLI and the 管理者's
 * `cli_manage` install the CLI alone), and undo both on uninstall. The same
 * shape as the AWS hook (runtime-tools-aws.ts), shared by both CLIs.
 */

type ImportSkillsResult = {
  ok?: boolean;
  imported?: string[];
  skipped?: string[];
  errors?: Array<{ id: string; error: string }>;
};

function bundledSkillHooks(skillId: string, label: string, templateSlug: string) {
  return {
    async postInstall(context: RuntimeToolInstallContext): Promise<void> {
      context.onStage("import-skills");
      const result = await tenantRuntimeApi<ImportSkillsResult>(
        context.tenantId,
        "/admin/skills/import",
        { method: "POST" },
      );
      // Matched exactly, never as a prefix: a user's own `<cli>-notes` skill
      // is none of this hook's business.
      const errors = (result.errors ?? []).filter((error) => error.id === skillId);
      if (errors.length > 0) {
        throw new Error(
          `${label} skill import failed: ${errors.map((error) => error.error).join("; ")}`,
        );
      }
      const present = [...(result.imported ?? []), ...(result.skipped ?? [])].includes(skillId);
      if (!present) {
        throw new Error(`The ${label} skill was not imported from the install bundle.`);
      }

      if (!context.createAgent) return;
      const template = getSpecialistTemplate(templateSlug);
      if (!template) return;
      context.onStage("create-agent");
      await ensureSpecialistAgent(template, context.tenantId, context.locale, {
        ownerUserId: context.ownerUserId,
      });
    },
    /**
     * The uninstall script has already deleted the skill FOLDER and the
     * helpers; the row lives in the runtime skill store, and
     * `DELETE /admin/skills/:id` also detaches the id from any agent still
     * holding it. Then the managed workspace-scoped specialist goes, as for
     * AWS. Best-effort: per-member instances (`<slug>-<hash>`) are owned by
     * their members and deleted through the normal agent flows, not here.
     */
    async postUninstall(context: RuntimeToolInstallContext): Promise<void> {
      await deletePublishedSkillRows(context.tenantId, (id) => id === skillId);
      const agents = await loadRuntimeAgents(context.tenantId, { timeoutMs: 5_000 });
      if (!agents.ok) return;
      const existing = agents.agents.find((a) => a.slug === templateSlug);
      if (!existing) {
        await deleteSupabaseAgent(context.tenantId, templateSlug).catch(() => undefined);
        return;
      }
      const deleted = await deleteRuntimeAgent(context.tenantId, templateSlug);
      if (deleted.ok) {
        await purgeAgentMemoryThreads(context.tenantId, templateSlug).catch(() => undefined);
        await deleteSupabaseAgent(context.tenantId, templateSlug).catch(() => undefined);
      }
    },
  };
}

const supabase = bundledSkillHooks("supabase-cli", "Supabase CLI", "supabase");
const vercel = bundledSkillHooks("vercel-cli", "Vercel CLI", "vercel");
const cloudflare = bundledSkillHooks("cloudflare-cli", "Cloudflare CLI", "landing-page");

export const installSupabasePostInstall = supabase.postInstall;
export const uninstallSupabasePostUninstall = supabase.postUninstall;
export const installVercelPostInstall = vercel.postInstall;
export const uninstallVercelPostUninstall = vercel.postUninstall;
export const installCloudflarePostInstall = cloudflare.postInstall;
export const uninstallCloudflarePostUninstall = cloudflare.postUninstall;
