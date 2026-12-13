import "server-only";

import {
  deleteRuntimeAgent,
  deleteSupabaseAgent,
  loadRuntimeAgents,
  purgeAgentMemoryThreads,
} from "@/lib/api/runtime-agents";
import { ensureSpecialistAgent } from "@/lib/specialists/provision";
import { getSpecialistTemplate } from "@/lib/specialists/templates";

import type { RuntimeToolInstallContext } from "./runtime-tools";

/**
 * Claude Code CLI post-install / post-uninstall.
 *
 * The install script has already put the `claude` wrapper + pinned CLI on the
 * volume. No skills ship with this tool — the specialist's know-how lives in
 * its instructions — so the hook only creates the managed Claude Code
 * Specialist through the generalized specialist path. Auth is not part of
 * install either: the connection is PER-AGENT (the user pastes a
 * `claude setup-token` on the agent's "Connect Claude Code" card), and the
 * agent pulls it at session time via `claude_code_pull_token`.
 */

const CLAUDE_CODE_TEMPLATE_SLUG = "claude-code";

export async function installClaudeCodePostInstall(
  context: RuntimeToolInstallContext,
): Promise<void> {
  if (!context.createAgent) return;
  const template = getSpecialistTemplate(CLAUDE_CODE_TEMPLATE_SLUG);
  if (!template) return;
  context.onStage("create-agent");
  await ensureSpecialistAgent(template, context.tenantId, context.locale, {
    ownerUserId: context.ownerUserId,
  });
}

/**
 * Remove the managed workspace-scoped agent on uninstall (mirrors codex).
 * Best-effort: per-member instances (`claude-code-<hash>`) are owned by their
 * members and deleted through the normal agent flows, not here.
 */
export async function uninstallClaudeCodePostUninstall(
  context: RuntimeToolInstallContext,
): Promise<void> {
  const agents = await loadRuntimeAgents(context.tenantId, { timeoutMs: 5_000 });
  if (!agents.ok) return;
  const existing = agents.agents.find((a) => a.slug === CLAUDE_CODE_TEMPLATE_SLUG);
  if (!existing) {
    await deleteSupabaseAgent(context.tenantId, CLAUDE_CODE_TEMPLATE_SLUG).catch(() => undefined);
    return;
  }
  const deleted = await deleteRuntimeAgent(context.tenantId, CLAUDE_CODE_TEMPLATE_SLUG);
  if (deleted.ok) {
    await purgeAgentMemoryThreads(context.tenantId, CLAUDE_CODE_TEMPLATE_SLUG).catch(
      () => undefined,
    );
    await deleteSupabaseAgent(context.tenantId, CLAUDE_CODE_TEMPLATE_SLUG).catch(() => undefined);
  }
}
