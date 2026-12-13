import "server-only";

import { ensureSpecialistAgent } from "@/lib/specialists/provision";
import { getSpecialistTemplate } from "@/lib/specialists/templates";

import type { RuntimeToolInstallContext } from "./runtime-tools";

/**
 * Codex CLI post-install. The CLI is built into the image
 * (runtime-tool-scripts.ts → BUILT_IN_CLIS), so there is no uninstall.
 *
 * The install script has already put the `codex` wrapper + pinned CLI on the
 * volume. No skills ship with this tool — the specialist's know-how lives in
 * its instructions — so the hook only creates the managed Codex specialist
 * through the generalized specialist path. Auth is not part of install
 * either: the agent pulls its ChatGPT-subscription credential at session time
 * via `codex_pull_token`, against the workspace-level ChatGPT (Codex)
 * connection an admin makes once under Settings — the same connection that
 * auto-installs this tool the moment it is made (codex-specialist-auto-enable.ts).
 */

const CODEX_TEMPLATE_SLUG = "codex";

export async function installCodexPostInstall(
  context: RuntimeToolInstallContext,
): Promise<void> {
  if (!context.createAgent) return;
  const template = getSpecialistTemplate(CODEX_TEMPLATE_SLUG);
  if (!template) return;
  context.onStage("create-agent");
  await ensureSpecialistAgent(template, context.tenantId, context.locale, {
    ownerUserId: context.ownerUserId,
  });
}

