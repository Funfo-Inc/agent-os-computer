import "server-only";

import { workspaceOwnerUserId } from "@/lib/agents/ownership";
import { preferredSeedModel } from "@/lib/api/codex-agent-migration";
import { DEFAULT_LOCALE, normalizeLocale, type Locale } from "@/lib/i18n/locales";
import { createInboxNotifications } from "@/lib/inbox/notify";
import { supabaseAdmin } from "@/lib/supabase/server";

import {
  autoApplyPlan,
  baselineComplete,
  cliNeedsReinstall,
  imageRefSemver,
} from "./auto-update-logic";
import { applySpecialistUpdate, type SpecialistApplyInput } from "./provision";
import {
  compareSemver,
  computeSpecialistDiff,
  getSpecialistTemplate,
  isSpecialistUpdateAvailable,
} from "./templates";
import type { SpecialistTemplate } from "./types";

export { autoApplyPlan, baselineComplete, imageRefSemver };

/**
 * Specialist auto-update (docs/plans/fleet-auto-update.md, lane 2) — the
 * sweep behind /api/internal/cron/specialist-auto-update. When a template's
 * version moves ahead of an installed instance, the update is applied
 * automatically ONLY when it is provably safe, and the owner gets an inbox
 * notification instead of a blocking "update available" click:
 *
 * - **CLI templates: copy-only bumps only** — a bump that adds tools or
 *   skills is install-stream work and stays on the manual (reinstall) flow;
 *   a name/prompt/description/model bump is the same PATCH for every
 *   template (`cliNeedsReinstall`).
 * - **all-or-nothing customization gate**: if ANY changed user-owned field
 *   (instructions/name/description/model) is user-customized (current value
 *   differs from the stored `template_baseline`), the whole instance is left
 *   on the manual flow — a partial apply would stamp the version forward and
 *   silently clear the "update available" badge while skipping the change
 *   the user needs to reconcile.
 * - **legacy baselines don't auto-apply**: a row whose baseline predates the
 *   provenance stamps (empty `{}`) can't distinguish customization, so it is
 *   treated as customized, never as safe.
 * - **min-image gate**: a template that declares `minRuntimeVersion` is
 *   skipped on tenants whose deployed runtime image is older (an
 *   auto-applied update must never attach a tool id the runtime can't
 *   resolve).
 * - **sleeping tenants are skipped, not woken** — the apply path starts with
 *   a passive runtime read; waking the fleet to update prompts would
 *   recreate the passive-read-wake bug the idle-sweep work fixed. The next
 *   hourly tick after the tenant wakes picks it up.
 *
 * Disarmed unless SPECIALIST_AUTO_UPDATE=1. The manual hub/agent-chat update
 * flows are unchanged (they remain the only path for customized instances).
 */

type AgentRow = {
  tenant_id: string;
  slug: string;
  name: string | null;
  tool_names: string[] | null;
  skill_names: string[] | null;
  instructions: string | null;
  description: string | null;
  model: string | null;
  template_id: string | null;
  template_version: string | null;
  template_baseline: unknown;
  owner_user_id: string | null;
};

type RuntimeRow = {
  tenant_id: string;
  sleeping: boolean;
  status: string;
  runtime_provider: string;
  runtime_image_ref: string | null;
};

/** Max applies per tick — a template bump lands fleet-wide over a few hours
 * instead of one thundering pass (each apply PATCHes a live runtime). */
function maxAppliesPerTick(): number {
  const n = Number(process.env.SPECIALIST_AUTO_UPDATE_MAX_PER_TICK);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 20;
}

export type SpecialistAutoUpdateTally = {
  updatesAvailable: number;
  applied: number;
  skippedCustomized: number;
  skippedLegacyBaseline: number;
  skippedCli: number;
  skippedAsleep: number;
  skippedImageGate: number;
  skippedBudget: number;
  failed: number;
  errors: string[];
  /** One line per apply (or, on a dry run, per apply that WOULD happen). */
  planned: string[];
};

export type SpecialistAutoUpdateOptions = {
  /** Restrict the sweep to these tenants (ops backfills); the cron sweeps the fleet. */
  tenantIds?: string[];
  /** Applies this tick; defaults to SPECIALIST_AUTO_UPDATE_MAX_PER_TICK (20). */
  maxApplies?: number;
  /** Plan and report (`planned`) without writing anything. */
  dryRun?: boolean;
};

async function ownerLocale(
  cache: Map<string, Locale>,
  userId: string | null,
): Promise<Locale> {
  if (!userId) return DEFAULT_LOCALE;
  const cached = cache.get(userId);
  if (cached) return cached;
  const { data } = await supabaseAdmin().auth.admin.getUserById(userId);
  const locale = normalizeLocale(data.user?.user_metadata?.locale);
  cache.set(userId, locale);
  return locale;
}

/** Best-effort inbox notification — never fails the update it reports. */
async function notifySpecialistUpdated(input: {
  tenantId: string;
  recipient: string | null;
  agentSlug: string;
  agentName: string;
  templateId: string;
  fromVersion: string | null;
  toVersion: string;
  summary: string | null;
}): Promise<void> {
  try {
    const recipient = input.recipient ?? (await workspaceOwnerUserId(input.tenantId));
    if (!recipient) return;
    await createInboxNotifications(supabaseAdmin(), {
      tenant_id: input.tenantId,
      user_id: recipient,
      kind: "specialist_updated",
      payload: {
        agentSlug: input.agentSlug,
        agentName: input.agentName,
        templateId: input.templateId,
        fromVersion: input.fromVersion,
        toVersion: input.toVersion,
        summary: input.summary,
      },
    });
  } catch (err) {
    console.error("[specialist-auto-update] notification insert failed", err);
  }
}

/** What one apply changes, for the tally (and the ops backfill's dry run). */
function describePlan(
  row: AgentRow,
  template: SpecialistTemplate,
  locale: Locale,
  plan: SpecialistApplyInput,
): string {
  const rename = plan.adoptName
    ? ` "${row.name ?? ""}" → "${template.copy[locale]?.name ?? template.slug}"`
    : "";
  const changes = [
    plan.adoptInstructions ? "instructions" : "",
    plan.adoptName ? "name" : "",
    plan.adoptDescription ? "description" : "",
    plan.adoptModel ? "model" : "",
    plan.addTools?.length ? `+tools ${plan.addTools.join(",")}` : "",
    plan.removeTools?.length ? `-tools ${plan.removeTools.join(",")}` : "",
    plan.addSkills?.length ? `+skills ${plan.addSkills.join(",")}` : "",
    plan.removeSkills?.length ? `-skills ${plan.removeSkills.join(",")}` : "",
  ].filter(Boolean);
  return `${row.tenant_id}/${row.slug}: ${row.template_version ?? "?"} → ${template.version}${rename} [${changes.join(", ")}]`;
}

/** One sweep tick over every stamped specialist instance in the fleet. */
export async function runSpecialistAutoUpdate(
  opts: SpecialistAutoUpdateOptions = {},
): Promise<SpecialistAutoUpdateTally> {
  const tally: SpecialistAutoUpdateTally = {
    updatesAvailable: 0,
    applied: 0,
    skippedCustomized: 0,
    skippedLegacyBaseline: 0,
    skippedCli: 0,
    skippedAsleep: 0,
    skippedImageGate: 0,
    skippedBudget: 0,
    failed: 0,
    errors: [],
    planned: [],
  };
  const admin = supabaseAdmin();

  let query = admin
    .from("agents")
    .select(
      "tenant_id, slug, name, tool_names, skill_names, instructions, description, model, template_id, template_version, template_baseline, owner_user_id",
    )
    .not("template_id", "is", null);
  if (opts.tenantIds) query = query.in("tenant_id", opts.tenantIds);
  const { data: agents, error } = await query;
  if (error) throw new Error(`specialist sweep query failed: ${error.message}`);

  // Only instances that are actually behind, cheaply, before any I/O.
  const behind = ((agents ?? []) as AgentRow[]).filter((row) => {
    const template = row.template_id ? getSpecialistTemplate(row.template_id) : null;
    return template && isSpecialistUpdateAvailable(row.template_version, template.version);
  });
  tally.updatesAvailable = behind.length;
  if (behind.length === 0) return tally;

  const tenantIds = [...new Set(behind.map((row) => row.tenant_id))];
  const { data: runtimes, error: rtError } = await admin
    .from("workspace_runtimes")
    .select("tenant_id, sleeping, status, runtime_provider, runtime_image_ref")
    .in("tenant_id", tenantIds);
  if (rtError) throw new Error(`specialist sweep runtime query failed: ${rtError.message}`);
  const runtimeByTenant = new Map(
    ((runtimes ?? []) as RuntimeRow[]).map((row) => [row.tenant_id, row]),
  );

  const localeCache = new Map<string, Locale>();
  let budget = opts.maxApplies ?? maxAppliesPerTick();

  // Sequential on purpose — parallel updates contend on the runtime agent
  // config (the hub's update-all is sequential for the same reason).
  for (const row of behind) {
    const template = getSpecialistTemplate(row.template_id!);
    if (!template) continue;
    const runtime = runtimeByTenant.get(row.tenant_id);
    if (!runtime || runtime.status !== "active") continue;
    if (runtime.sleeping) {
      tally.skippedAsleep += 1;
      continue;
    }
    if (template.minRuntimeVersion) {
      const deployed = imageRefSemver(runtime.runtime_image_ref);
      if (!deployed || compareSemver(deployed, template.minRuntimeVersion) < 0) {
        tally.skippedImageGate += 1;
        continue;
      }
    }
    const baseline = row.template_baseline;
    if (!baselineComplete(baseline)) {
      tally.skippedLegacyBaseline += 1;
      continue;
    }
    const locale = await ownerLocale(localeCache, row.owner_user_id);
    const diff = computeSpecialistDiff(
      template,
      row,
      row.template_version,
      baseline,
      locale,
      // The model this template seeds on THIS workspace. The sweep applies
      // without a human in the loop, so a raw-template comparison here would
      // silently move every subscription workspace's agents onto the API key.
      await preferredSeedModel(row.tenant_id, template.model),
    );
    const plan = autoApplyPlan(diff);
    if (!plan) {
      // A CLI template whose bump attaches tools or skills is install-stream
      // work (reinstall); every other refusal is a member's customization.
      if (cliNeedsReinstall(diff)) tally.skippedCli += 1;
      else tally.skippedCustomized += 1;
      continue;
    }
    if (budget <= 0) {
      tally.skippedBudget += 1;
      continue;
    }
    budget -= 1;
    tally.planned.push(describePlan(row, template, locale, plan));
    if (opts.dryRun) continue;
    try {
      await applySpecialistUpdate(template, row.tenant_id, row.slug, locale, plan);
      tally.applied += 1;
      await notifySpecialistUpdated({
        tenantId: row.tenant_id,
        recipient: row.owner_user_id,
        agentSlug: row.slug,
        agentName: row.name ?? template.copy[locale]?.name ?? template.slug,
        templateId: template.slug,
        fromVersion: row.template_version,
        toVersion: template.version,
        summary: template.changelog?.[0]?.summary ?? null,
      });
    } catch (err) {
      tally.failed += 1;
      tally.errors.push(
        `${row.tenant_id}/${row.slug}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return tally;
}
