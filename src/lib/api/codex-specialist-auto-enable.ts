import "server-only";

import {
  claimRuntimeToolInstall,
  completeRuntimeToolInstall,
  heartbeatRuntimeToolInstall,
  RUNTIME_TOOL_INSTALL_HEARTBEAT_MS,
  updateRuntimeToolInstallStage,
} from "@/lib/api/runtime-tool-installs";
import { installRuntimeTool, type InstallStage, type RuntimeToolKey } from "@/lib/api/runtime-tools";
import type { Locale } from "@/lib/i18n/locales";
import { imageRefSemver } from "@/lib/specialists/auto-update-logic";
import { specialistUserSlug } from "@/lib/specialists/provision";
import { compareSemver, getSpecialistTemplate } from "@/lib/specialists/templates";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Auto-enable the Codex specialist when a ChatGPT subscription connects.
 *
 * Connecting the subscription is meant to be enough (the roster migrates onto
 * it with no extra step — codex-agent-migration.ts); this is the same idea for
 * the coding agent that runs on it: the admin who connects ChatGPT gets
 * "Codex Ada" on their team without finding the hub card first. It runs the
 * ordinary `codex` runtime-tool install — the CLI onto the volume, then the
 * post-install that mints the admin's per-member instance — exactly what
 * "Hire" does from the hub, so there is one install path, not two.
 *
 * The install downloads a ~330 MB npm package and takes a minute or more, far
 * longer than the connect request should block. So the connect route calls
 * `planCodexSpecialistAutoEnable` (fast: a few reads + the install claim) and
 * hands the returned `run` to Next's `after()`, which keeps the function alive
 * past the response. The plan's `result` is returned to the UI so it can say
 * the agent is on its way.
 *
 * Deliberately conservative — every skip leaves the manual path (the hub's
 * "Hire") intact:
 * - the admin already has an instance → nothing to do (never re-syncs an
 *   existing agent, so a reconnect can't clobber their customizations);
 * - the agent computer's image predates `codex_pull_token` → skipped, the
 *   hub's own gate would refuse the install too;
 * - a `codex` install is already in flight → skipped, it will create the
 *   agent for whoever started it.
 */

const CODEX_TEMPLATE_SLUG = "codex";

export type CodexSpecialistAutoEnable =
  /** The install was kicked off in the background; the agent appears when it lands. */
  | { status: "installing"; slug: string }
  /** The connecting admin already has this specialist on their team. */
  | { status: "already"; slug: string }
  | {
      status: "skipped";
      reason: "no-template" | "no-runtime" | "runtime-outdated" | "install-in-flight";
    }
  /** The claim itself failed (DB error) — the background install never started. */
  | { status: "failed"; error: string };

export type CodexSpecialistAutoEnablePlan = {
  result: CodexSpecialistAutoEnable;
  /** Present only for `installing`: the background work to hand to `after()`. */
  run?: () => Promise<void>;
};

export async function planCodexSpecialistAutoEnable(input: {
  tenantId: string;
  userId: string;
  locale: Locale;
}): Promise<CodexSpecialistAutoEnablePlan> {
  return planSpecialistAutoEnable({ ...input, templateSlug: CODEX_TEMPLATE_SLUG });
}

/**
 * The same plan for any specialist that installs a tool. Codex Ada is added
 * this way when a ChatGPT subscription connects (above); in the Mac app,
 * Claude Code Cody is added this way when the Mac has Claude Code
 * (`/api/admin/tenants/[tenantId]/local-starters`).
 */
export async function planSpecialistAutoEnable(input: {
  templateSlug: string;
  tenantId: string;
  userId: string;
  locale: Locale;
}): Promise<CodexSpecialistAutoEnablePlan> {
  const template = getSpecialistTemplate(input.templateSlug);
  if (!template || template.provision.kind !== "cli") {
    return { result: { status: "skipped", reason: "no-template" } };
  }
  const toolKey = template.provision.toolKey as RuntimeToolKey;
  const slug = specialistUserSlug(template, input.userId);
  const admin = supabaseAdmin();

  const { data: existing } = await admin
    .from("agents")
    .select("id")
    .eq("tenant_id", input.tenantId)
    .eq("slug", slug)
    .maybeSingle<{ id: string }>();
  if (existing) return { result: { status: "already", slug } };

  const { data: runtime } = await admin
    .from("workspace_runtimes")
    .select("status, runtime_image_ref")
    .eq("tenant_id", input.tenantId)
    .maybeSingle<{ status: string | null; runtime_image_ref: string | null }>();
  if (!runtime || runtime.status !== "active") {
    return { result: { status: "skipped", reason: "no-runtime" } };
  }
  if (template.minRuntimeVersion) {
    const deployed = imageRefSemver(runtime.runtime_image_ref);
    if (!deployed || compareSemver(deployed, template.minRuntimeVersion) < 0) {
      return { result: { status: "skipped", reason: "runtime-outdated" } };
    }
  }

  // Same claim the install route and the hub's reinstall take, so a connect
  // that races a hub click yields to it instead of running two installs.
  let installId: string;
  try {
    const claim = await claimRuntimeToolInstall({
      tenantId: input.tenantId,
      toolKey,
      startedBy: input.userId,
    });
    if (!claim.claimed) return { result: { status: "skipped", reason: "install-in-flight" } };
    installId = claim.install.id;
  } catch (err) {
    return { result: { status: "failed", error: err instanceof Error ? err.message : String(err) } };
  }

  const run = async () => {
    // The DB heartbeat is what keeps the claim alive: a `running` row with no
    // heartbeat for 60s is reaped as crashed (runtime-tool-installs.ts), and
    // an npm install easily outlasts that.
    const heartbeat = setInterval(() => {
      void heartbeatRuntimeToolInstall(installId);
    }, RUNTIME_TOOL_INSTALL_HEARTBEAT_MS);
    let lastStage: InstallStage | null = null;
    try {
      const result = await installRuntimeTool(
        input.tenantId,
        toolKey,
        (stage) => {
          lastStage = stage;
          void updateRuntimeToolInstallStage(installId, stage);
        },
        {
          tenantId: input.tenantId,
          createAgent: true,
          locale: input.locale,
          ownerUserId: input.userId,
        },
      );
      await completeRuntimeToolInstall(installId, {
        kind: "succeeded",
        alreadyInstalled: result.alreadyInstalled,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[specialist-auto-enable] ${input.tenantId} ${input.templateSlug} install failed`, err);
      await completeRuntimeToolInstall(installId, {
        kind: "failed",
        stage: lastStage,
        error: message,
      });
    } finally {
      clearInterval(heartbeat);
    }
  };

  return { result: { status: "installing", slug }, run };
}
