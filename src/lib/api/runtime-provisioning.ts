import "server-only";

import { randomBytes } from "node:crypto";

import { serverEnv } from "@/env";
import { seedModelMapper } from "@/lib/api/codex-agent-migration";
import {
  getLatestRuntimeImage,
  markWorkspaceRuntimeImageDeployed,
} from "@/lib/api/runtime-images";
import { mintTenantLlmProxyToken } from "@/lib/api/llm-proxy-tokens";
import { workspaceOwnerUserId } from "@/lib/agents/ownership";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from "@/lib/i18n/locales";
import { isLocalEdition, localRuntimeTarget } from "@/lib/local-edition";
import { pushSeedRoster } from "@/lib/api/runtime-seed-roster";
import {
  defaultMastraAgents,
  isAdminAgentSlug,
  memberAgents,
  type DefaultMastraAgent,
} from "@/lib/mastra/default-agents";
import { deleteObject as deleteR2Object, listObjects as listR2Objects } from "@/lib/r2/client";
import { ensureOnboardingSkill } from "@/lib/onboarding/ensure-skill";
import { ONBOARDING_SKILL_IDS } from "@/lib/onboarding/skill-copy";
import {
  seedProvenanceColumns,
  seededSpecialistAgent,
  seededSpecialistTemplates,
} from "@/lib/specialists/seed-agents";
import type { SpecialistTemplate } from "@/lib/specialists/types";
import { destroyTenantRuntime, invalidateTenantRuntimeCache } from "@/lib/runtime/client";
import { defaultRuntimeProvider, provisioningDriver } from "@/lib/runtime/driver-registry";
import { cloudStoragePrefixes } from "@/lib/storage/cloud-usage-core";
import { purgeStoragePrefixes } from "@/lib/storage/purge-prefixes";
import { supabaseAdmin } from "@/lib/supabase/server";

export const DEFAULT_RUNTIME_REGION = "nrt";

/**
 * Ordered checkpoints emitted by `provisionWorkspaceRuntime` via its optional
 * `onStage` callback. The route layer streams these to the UI so the
 * `ProvisionPanel` loader can render the actual current step instead of a
 * canned rotating message.
 *
 * Order matches the function body — keep this list in sync with the call
 * sites in `provisionWorkspaceRuntime`, and with the i18n labels in
 * `dictionary.ts` (search for `runtime stage:`).
 */
export const PROVISIONING_STAGES = [
  "create-runtime",
  "warmup",
  "agent-seed",
  "install-system",
  "install-runtime",
  "runtime-start",
  "probe",
  "finalize",
  "done",
] as const;

export type ProvisioningStage = (typeof PROVISIONING_STAGES)[number];

export type RuntimeProvisionSuccess = {
  ok: true;
  runtime: {
    tenant_id: string;
    runtime_url: string;
    status: "active" | "provisioning";
    region: string | null;
  };
  warning: string | null;
};

export type RuntimeProvisionFailure = {
  ok: false;
  stage: string;
  message: string;
  runtimeUrl?: string;
};

export type RuntimeProvisionResult =
  | RuntimeProvisionSuccess
  | RuntimeProvisionFailure;

type ProvisionRuntimeOptions = {
  tenantId: string;
  tenantSlug: string;
  reseedAgents: boolean;
  /**
   * Operator's preferred language for the seeded default agent roster (names,
   * descriptions, and system prompts). Only consulted when defaults are
   * inserted (a brand-new workspace, or `reseedAgents`). Defaults to
   * `DEFAULT_LOCALE` when omitted.
   */
  locale?: Locale;
  /**
   * Fired as the function transitions into each named stage. The callback
   * runs inline — keep it cheap (e.g. write a controller chunk, update a
   * counter); blocking IO here delays the next stage by the same amount.
   */
  onStage?: (stage: ProvisioningStage) => void;
};

// An agent computer's slug also names things on the provider (a service, a
// hostname), so it is held to the shape every provider accepts.
const RUNTIME_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,23}[a-z0-9])?$/;

export function checkRuntimeSlug(tenantSlug: string): string {
  if (!RUNTIME_SLUG_PATTERN.test(tenantSlug)) {
    throw new Error(`Invalid tenant slug "${tenantSlug}": must match ${RUNTIME_SLUG_PATTERN}`);
  }
  return tenantSlug;
}

/** Where a runtime row points before the provider gives it a real address. */
export function runtimePlaceholderUrl(tenantSlug: string): string {
  return `https://${tenantSlug}.pending.invalid`;
}

export async function ensureRuntimeRow(input: {
  tenantId: string;
  tenantSlug: string;
  runtimeUrl?: string;
}): Promise<void> {
  const admin = supabaseAdmin();
  const webhookSecret = randomBytes(32).toString("hex");
  const { error } = await admin.from("workspace_runtimes").upsert({
    tenant_id: input.tenantId,
    // This build's default provider until the create says otherwise; the
    // post-create update overwrites provider_metadata with the driver's own.
    runtime_provider: defaultRuntimeProvider(),
    provider_runtime_id: null,
    runtime_url: input.runtimeUrl ?? runtimePlaceholderUrl(input.tenantSlug),
    runtime_auth_secret: null,
    provider_metadata: {},
    webhook_secret: null,
    desired_state: "running",
    status: "provisioning",
    // Placeholder until the provider echoes a region. Kept as a sensible
    // default so downstream consumers always see a string during provisioning.
    region: DEFAULT_RUNTIME_REGION,
    baseline_checkpoint: null,
    burn_cap_cents: null,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;
  const { error: secretError } = await admin.from("workspace_runtime_secrets").upsert({
    tenant_id: input.tenantId,
    webhook_secret: webhookSecret,
    updated_at: new Date().toISOString(),
  });
  if (secretError) throw secretError;
}

export async function destroyWorkspaceRuntime(
  tenantId: string,
): Promise<void> {
  const admin = supabaseAdmin();
  const { data: runtime, error } = await admin
    .from("workspace_runtimes")
    .select("tenant_id")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw error;
  if (!runtime) return;
  await destroyTenantRuntime(tenantId);
}

export type PurgeTenantDataResult = {
  driveObjectsDeleted: number;
  r2KeysDeleted: number;
  r2KeysFailed: number;
  taskTicketsDeleted: number;
  catalogInstallsDeleted: number;
  snapshotsDeleted: number;
  snapshotR2KeysDeleted: number;
  snapshotR2KeysFailed: number;
  inboxNotificationsDeleted: number;
  pendingApprovalsDeleted: number;
  agentEventsDeleted: number;
  usageRollupsDeleted: number;
  /** Row-less objects under the tenant's R2 prefixes (step 7). */
  storageKeysDeleted: number;
  storageKeysFailed: number;
  storagePrefixesUnlisted: string[];
};

/**
 * Wipe every tenant-scoped row + R2 object EXCEPT the data that defines the
 * workspace itself (`tenants`, `tenant_members`, `tenant_invitations`,
 * `workspace_runtimes`). Runs during workspace deletion (DELETE
 * /api/admin/tenants/[tenantId]) after `destroyWorkspaceRuntime` tears down the
 * agent computer + its volume; the caller then deletes the `tenants` row,
 * whose FK cascade removes the preserved workspace-shell tables.
 *
 * Most foreign-key cascades fire from `agents` (chat_sessions, messages,
 * heartbeat_runs, and the agent-linked subsets of pending_approvals /
 * agent_events / usage_rollups). Cascades from `drive_objects` kill
 * drive_grants and null out task_tickets.watch_folder_id. Everything else —
 * Drive + snapshot R2 bytes (Postgres can't reach R2), catalog installs,
 * snapshots, inbox notifications, task tickets, and the
 * `agent_id IS NULL` rows in the approval/event/rollup tables — needs an
 * explicit wipe, which is what this helper does.
 *
 * R2 deletion is best-effort: a failing object is logged and counted but does
 * not abort the purge, otherwise a single 5xx blocks the whole deletion.
 */
export async function purgeTenantData(
  tenantId: string,
): Promise<PurgeTenantDataResult> {
  const admin = supabaseAdmin();

  const result: PurgeTenantDataResult = {
    driveObjectsDeleted: 0,
    r2KeysDeleted: 0,
    r2KeysFailed: 0,
    taskTicketsDeleted: 0,
    catalogInstallsDeleted: 0,
    snapshotsDeleted: 0,
    snapshotR2KeysDeleted: 0,
    snapshotR2KeysFailed: 0,
    inboxNotificationsDeleted: 0,
    pendingApprovalsDeleted: 0,
    agentEventsDeleted: 0,
    usageRollupsDeleted: 0,
    storageKeysDeleted: 0,
    storageKeysFailed: 0,
    storagePrefixesUnlisted: [],
  };

  // 1. Drive objects: enumerate R2 keys BEFORE deleting the rows, otherwise
  //    R2 bytes leak forever (Postgres has no idea what `r2_key` was).
  const { data: driveRows, error: driveSelectError } = await admin
    .from("drive_objects")
    .select("id, r2_key")
    .eq("tenant_id", tenantId);
  if (driveSelectError) {
    throw new Error(
      `purgeTenantData: failed to enumerate drive_objects: ${driveSelectError.message}`,
    );
  }
  const r2Keys = (driveRows ?? [])
    .map((row) => row.r2_key)
    .filter((key): key is string => typeof key === "string" && key.length > 0);
  result.driveObjectsDeleted = driveRows?.length ?? 0;

  // Bounded concurrency so we don't open hundreds of R2 sockets at once.
  const R2_DELETE_CONCURRENCY = 8;
  for (let i = 0; i < r2Keys.length; i += R2_DELETE_CONCURRENCY) {
    const batch = r2Keys.slice(i, i + R2_DELETE_CONCURRENCY);
    const outcomes = await Promise.allSettled(
      batch.map((key) => deleteR2Object(key)),
    );
    for (const outcome of outcomes) {
      if (outcome.status === "fulfilled") {
        result.r2KeysDeleted += 1;
      } else {
        result.r2KeysFailed += 1;
        console.warn(
          `[purgeTenantData] ${tenantId} R2 delete failed`,
          outcome.reason,
        );
      }
    }
  }

  // 2. Task tickets (cascades task_comments + task_ticket_assignees). They go
  //    BEFORE the drive rows: a task that watches a Drive folder points at one
  //    (`watch_folder_id`, ON DELETE SET NULL), and its check rejects a watch
  //    task with no folder, so deleting the folder first fails the whole purge
  //    after the agent computer is already destroyed.
  const { count: ticketCount, error: ticketError } = await admin
    .from("task_tickets")
    .delete({ count: "exact" })
    .eq("tenant_id", tenantId);
  if (ticketError) {
    throw new Error(
      `purgeTenantData: failed to delete task_tickets: ${ticketError.message}`,
    );
  }
  result.taskTicketsDeleted = ticketCount ?? 0;

  const { error: driveDeleteError } = await admin
    .from("drive_objects")
    .delete()
    .eq("tenant_id", tenantId);
  if (driveDeleteError) {
    throw new Error(
      `purgeTenantData: failed to delete drive_objects: ${driveDeleteError.message}`,
    );
  }

  // 3. Catalog installs (web research, email, etc.). The agent computer is
  //    going to be reprovisioned without these mounted, so the rows should match.
  const { count: catalogCount, error: catalogError } = await admin
    .from("tenant_catalog_installs")
    .delete({ count: "exact" })
    .eq("tenant_id", tenantId);
  if (catalogError) {
    throw new Error(
      `purgeTenantData: failed to delete tenant_catalog_installs: ${catalogError.message}`,
    );
  }
  result.catalogInstallsDeleted = catalogCount ?? 0;

  // 4. Snapshots: enumerate R2 keys BEFORE deleting the rows so the checkpoint
  //    bytes die with the workspace too (compliance — no tenant data may
  //    survive deletion). Mirrors the drive_objects block; tenant_snapshots
  //    .r2_key is non-nullable, so every row maps to exactly one object.
  const { data: snapshotRows, error: snapshotSelectError } = await admin
    .from("tenant_snapshots")
    .select("id, r2_key")
    .eq("tenant_id", tenantId);
  if (snapshotSelectError) {
    throw new Error(
      `purgeTenantData: failed to enumerate tenant_snapshots: ${snapshotSelectError.message}`,
    );
  }
  const snapshotR2Keys = (snapshotRows ?? [])
    .map((row) => row.r2_key)
    .filter((key): key is string => typeof key === "string" && key.length > 0);

  for (let i = 0; i < snapshotR2Keys.length; i += R2_DELETE_CONCURRENCY) {
    const batch = snapshotR2Keys.slice(i, i + R2_DELETE_CONCURRENCY);
    const outcomes = await Promise.allSettled(
      batch.map((key) => deleteR2Object(key)),
    );
    for (const outcome of outcomes) {
      if (outcome.status === "fulfilled") {
        result.snapshotR2KeysDeleted += 1;
      } else {
        result.snapshotR2KeysFailed += 1;
        console.warn(
          `[purgeTenantData] ${tenantId} snapshot R2 delete failed`,
          outcome.reason,
        );
      }
    }
  }

  const { count: snapshotCount, error: snapshotError } = await admin
    .from("tenant_snapshots")
    .delete({ count: "exact" })
    .eq("tenant_id", tenantId);
  if (snapshotError) {
    throw new Error(
      `purgeTenantData: failed to delete tenant_snapshots: ${snapshotError.message}`,
    );
  }
  result.snapshotsDeleted = snapshotCount ?? 0;

  // 5. Inbox notifications.
  const { count: inboxCount, error: inboxError } = await admin
    .from("inbox_notifications")
    .delete({ count: "exact" })
    .eq("tenant_id", tenantId);
  if (inboxError) {
    throw new Error(
      `purgeTenantData: failed to delete inbox_notifications: ${inboxError.message}`,
    );
  }
  result.inboxNotificationsDeleted = inboxCount ?? 0;

  // 6. Catch the `agent_id IS NULL` rows in tables where the agent FK only
  //    cascades for non-null values. We sweep everything tenant-scoped to
  //    keep this simple (agent-linked rows will already be gone by the time
  //    `provisionWorkspaceRuntime` deletes `agents`, but a redundant DELETE
  //    is cheap and idempotent).
  const { count: approvalCount, error: approvalError } = await admin
    .from("pending_approvals")
    .delete({ count: "exact" })
    .eq("tenant_id", tenantId);
  if (approvalError) {
    throw new Error(
      `purgeTenantData: failed to delete pending_approvals: ${approvalError.message}`,
    );
  }
  result.pendingApprovalsDeleted = approvalCount ?? 0;

  const { count: eventCount, error: eventError } = await admin
    .from("agent_events")
    .delete({ count: "exact" })
    .eq("tenant_id", tenantId);
  if (eventError) {
    throw new Error(
      `purgeTenantData: failed to delete agent_events: ${eventError.message}`,
    );
  }
  result.agentEventsDeleted = eventCount ?? 0;

  const { count: rollupCount, error: rollupError } = await admin
    .from("usage_rollups")
    .delete({ count: "exact" })
    .eq("tenant_id", tenantId);
  if (rollupError) {
    throw new Error(
      `purgeTenantData: failed to delete usage_rollups: ${rollupError.message}`,
    );
  }
  result.usageRollupsDeleted = rollupCount ?? 0;

  // 7. Everything else the tenant owns in R2. Steps 1 and 4 only reach objects
  //    a row points at; browser screenshots, channel media, model renditions,
  //    public-file copies, relay leftovers and the log + trace archives have
  //    no row, so they used to survive deletion. Log and trace archives are
  //    keyed by slug, and a slug frees up when its workspace is deleted — a
  //    new workspace taking it would have listed the old one's run logs. The
  //    prefixes are the storage meter's (`cloudStoragePrefixes`), so a new
  //    tenant-owned prefix added there for usage is purged here too.
  const { data: tenantRow, error: tenantError } = await admin
    .from("tenants")
    .select("slug")
    .eq("id", tenantId)
    .maybeSingle();
  if (tenantError) {
    throw new Error(`purgeTenantData: failed to read tenant slug: ${tenantError.message}`);
  }
  const slug = typeof tenantRow?.slug === "string" && tenantRow.slug ? tenantRow.slug : null;
  const prefixes = cloudStoragePrefixes(tenantId, slug ?? "").filter(
    // Without a slug, never fall back to the bare `background-run-logs/` root.
    (prefix) => slug !== null || prefix.includes(tenantId),
  );
  const storage = await purgeStoragePrefixes(prefixes, {
    list: listR2Objects,
    remove: deleteR2Object,
  });
  result.storageKeysDeleted = storage.deleted;
  result.storageKeysFailed = storage.failed;
  result.storagePrefixesUnlisted = storage.unlisted;

  return result;
}

export async function provisionWorkspaceRuntime({
  tenantId,
  tenantSlug,
  reseedAgents,
  locale,
  onStage,
}: ProvisionRuntimeOptions): Promise<RuntimeProvisionResult> {
  if (isLocalEdition()) {
    return provisionLocalWorkspaceRuntime({ tenantId, tenantSlug, reseedAgents, locale, onStage });
  }
  return provisionCloudWorkspaceRuntime({ tenantId, tenantSlug, reseedAgents, locale, onStage });
}

/**
 * Resolve the agent list to seed into a freshly provisioned runtime.
 *
 * - `reseedAgents` (brand-new workspace): reset the tenant's agent index and
 *   insert `defaultMastraAgents()`.
 * - `!reseedAgents` (existing-tenant re-provision, e.g. a fresh start on a new
 *   provider): re-push the EXISTING Supabase `agents` index so published
 *   agent definitions survive the runtime swap. Falls back to defaults if the
 *   index is empty.
 *
 * Returns the array to PUT to the runtime's `/admin/agents` endpoint (each row
 * uses the snake_case field names `normalizeAgentPayload` accepts), or a
 * provisioning failure to bubble up.
 */
async function resolveSeedAgents(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  reseedAgents: boolean,
  locale: Locale,
  failStage: (stage: string, err: unknown) => Promise<RuntimeProvisionFailure>,
): Promise<{ ok: true; agents: Record<string, unknown>[] } | { ok: false; failure: RuntimeProvisionFailure }> {
  const insertDefaults = async (): Promise<
    { ok: true; agents: Record<string, unknown>[] } | { ok: false; failure: RuntimeProvisionFailure }
  > => {
    // The workspace owner already has their `tenant_members` row (membership is
    // inserted before provisioning), so seeding is authoritative: stamp
    // ownership columns directly here rather than via a post-mirror write.
    const ownerId = await workspaceOwnerUserId(tenantId);
    // If the workspace already has a ChatGPT subscription connected at seed time,
    // seed agents directly on their codex/* equivalent so they run without an API
    // key. In the normal onboarding flow the subscription is connected AFTER the
    // first provision, so this is a no-op there (the connect flow auto-migrates
    // the roster instead); it matters for any seed-while-connected path (re-seed
    // after connect, or a shared workspace provisioned with a subscription).
    // An agent computer that runs on an Anthropic key gets the Anthropic model
    // of the same tier the same way (`seedModelMapper`).
    const seedModel = await seedModelMapper(tenantId);
    // Seed the workspace-wide 管理者 plus the owner's own pair of private
    // agents (Agent Manager + Project Manager). Every member's pair is seeded on
    // join/backfill by `ensureMemberAgents`; the owner's is created here at
    // provision time. 管理者 → 'admins' (owner + tenant admins; its admin tools
    // must not be member-runnable); the member pair → 'private'. The owner's
    // seeded specialists (Browser Ben) are private installed instances too; the
    // template stamps them so version updates reach them.
    const seeds: {
      agent: DefaultMastraAgent;
      runVisibility: "public" | "private" | "admins";
      template?: SpecialistTemplate;
    }[] = [
      ...defaultMastraAgents(locale).map((agent) => ({
        agent,
        runVisibility: isAdminAgentSlug(agent.slug)
          ? ("admins" as const)
          : ("public" as const),
      })),
      ...(ownerId
        ? memberAgents(ownerId, locale).map((agent) => ({
            agent,
            runVisibility: "private" as const,
          }))
        : []),
      ...(ownerId
        ? seededSpecialistTemplates().map((template) => ({
            agent: seededSpecialistAgent(template, ownerId, locale),
            runVisibility: "private" as const,
            template,
          }))
        : []),
    ];
    const insertAgents = await admin
      .from("agents")
      .insert(
        seeds.map(({ agent, runVisibility, template }) => ({
          tenant_id: tenantId,
          slug: agent.slug,
          name: agent.name,
          description: agent.description,
          model: seedModel(agent.model),
          instructions: agent.instructions,
          tool_names: agent.tool_names,
          skill_names: agent.skill_names,
          status: "active" as const,
          owner_user_id: ownerId,
          run_visibility: runVisibility,
          profile_html: agent.profile_html ?? null,
          ...seedProvenanceColumns(template, locale, seedModel(agent.model)),
        })),
      )
      .select("id, slug");
    if (insertAgents.error || !insertAgents.data) {
      return {
        ok: false,
        failure: await failStage("agent-seed", insertAgents.error ?? new Error("agent insert failed")),
      };
    }
    const idsBySlug = new Map(insertAgents.data.map((row) => [row.slug, row.id]));
    return {
      ok: true,
      agents: seeds.map(({ agent }) => ({
        ...agent,
        model: seedModel(agent.model),
        id: idsBySlug.get(agent.slug),
        status: "published",
      })),
    };
  };

  if (reseedAgents) {
    const { error: clearAssigneesError } = await admin
      .from("task_tickets")
      .update({ assignee_agent_id: null, assignee_type: "user" })
      .eq("tenant_id", tenantId)
      .eq("assignee_type", "agent");
    if (clearAssigneesError) return { ok: false, failure: await failStage("agent-assignee-reset", clearAssigneesError) };
    const { error } = await admin.from("agents").delete().eq("tenant_id", tenantId);
    if (error) return { ok: false, failure: await failStage("agent-reset", error) };
    return insertDefaults();
  }

  // Existing-tenant re-provision: re-push the published agent index as-is.
  const { data: existing, error } = await admin
    .from("agents")
    .select('id, slug, name, description, model, instructions, tool_names, mcp_client_ids, skill_names, "skillsFormat"')
    .eq("tenant_id", tenantId)
    .eq("status", "active");
  if (error) return { ok: false, failure: await failStage("agent-seed", error) };
  if (!existing || existing.length === 0) return insertDefaults();
  return { ok: true, agents: existing.map((row) => ({ ...row, status: "published" })) };
}

/**
 * Flatten an error into a message that includes a provider SDK's structured
 * fields. A cloud SDK's API error carries `status` / `id` / `details` (the
 * actual payload-validation reasons), which a bare `err.message` drops and
 * `console.error(err)` prints as `[Object]`. Surfacing them here puts the
 * failing field in the stored `runtime_update_error` and the create response,
 * so a validation failure is diagnosable without scraping server logs.
 */
function describeProvisionError(err: unknown): string {
  if (err && typeof err === "object") {
    const e = err as {
      message?: unknown;
      status?: unknown;
      id?: unknown;
      details?: unknown;
    };
    const base = typeof e.message === "string" && e.message ? e.message : String(err);
    const extras: string[] = [];
    if (e.id) extras.push(`id=${String(e.id)}`);
    if (e.status !== undefined && e.status !== null) extras.push(`status=${String(e.status)}`);
    if (e.details !== undefined) {
      try {
        extras.push(`details=${JSON.stringify(e.details)}`);
      } catch {
        // non-serializable details — skip
      }
    }
    return extras.length ? `${base} [${extras.join(", ")}]` : base;
  }
  return String(err);
}

/**
 * Agent OS Cloud: create the tenant's agent computer with this build's
 * provisioning driver, then seed and check it.
 */
async function provisionCloudWorkspaceRuntime({
  tenantId,
  tenantSlug,
  reseedAgents,
  locale = DEFAULT_LOCALE,
  onStage,
}: ProvisionRuntimeOptions): Promise<RuntimeProvisionResult> {
  const env = serverEnv();
  const driver = provisioningDriver();
  const admin = supabaseAdmin();
  checkRuntimeSlug(tenantSlug);
  const gatewaySecret = randomBytes(32).toString("hex");
  // Per-tenant ChannelsStorage encryption key. Only ever encrypts this
  // tenant's own volume data, so it is minted fresh here and not persisted —
  // a re-provision destroys the volume along with the key.
  const runtimeEncryptionKey = randomBytes(32).toString("hex");

  // Display name for the provider's dashboard (the service NAME is the
  // immutable mastra-<slug>; this keeps the dashboard legible when slug
  // != display name). Best-effort — a missing name just falls back to slug.
  const { data: tenantRow } = await admin
    .from("tenants")
    .select("name")
    .eq("id", tenantId)
    .maybeSingle();
  const tenantName = typeof tenantRow?.name === "string" ? tenantRow.name : undefined;

  // Preserve the tenant's compute tier across a re-provision: read the tier
  // that was last applied (recorded in provider_metadata) BEFORE
  // ensureRuntimeRow resets the metadata blob. The driver keeps a bigger plan
  // or a grown volume instead of silently shrinking the box to the defaults.
  const { data: priorRuntimeRow } = await admin
    .from("workspace_runtimes")
    .select("provider_metadata")
    .eq("tenant_id", tenantId)
    .maybeSingle();

  await ensureRuntimeRow({ tenantId, tenantSlug });

  const emit = (stage: ProvisioningStage) => {
    try {
      onStage?.(stage);
    } catch (err) {
      console.warn(`[runtime-provisioning] onStage(${stage}) threw`, err);
    }
  };
  const startedAt = Date.now();
  const failStage = async (stage: string, err: unknown): Promise<RuntimeProvisionFailure> => {
    const message = describeProvisionError(err);
    // Log the SLUG and elapsed time, not just the tenant id: a failed *create*
    // is rolled back by the route (tenant row deleted, cascading away
    // `tenant_health.last_error`), so this line is the only surviving record of
    // why — and an id that no longer resolves to anything can't be searched for.
    console.error(
      `[runtime-provisioning] ${tenantSlug} (${tenantId}) ${driver.provider} ${stage} failed after ${Math.round(
        (Date.now() - startedAt) / 1000,
      )}s: ${message}`,
      err,
    );
    await markRuntimeFailed(tenantId, `${stage}: ${message}`);
    return { ok: false, stage, message };
  };

  // Single source of truth for which image to boot: the runtime_images "latest"
  // row (kept current by the release script), so a newly provisioned tenant
  // tracks the exact image the Update flow targets — no per-release env pinning.
  // The driver's own default image is only the bootstrap
  // fallback when nothing is registered yet (e.g. a brand-new environment).
  const latestImage = await getLatestRuntimeImage().catch(() => null);

  emit("create-runtime");
  let created: Awaited<ReturnType<typeof driver.create>>;
  // Which half of the create we were in when it threw — the provider
  // create, or the boot wait after it. Set by the `onBoot` callback.
  let bootStarted = false;
  try {
    const trimmedAppUrl = env.appUrl ? env.appUrl.replace(/\/+$/, "") : null;
    const auditIngestUrl = trimmedAppUrl ? `${trimmedAppUrl}/api/audit/runtime-events` : null;
    // Per-tenant proxy tokens (LLM_PROXY_TENANT_TOKENS=1): inject a derived,
    // tenant-attributable token instead of the shared platform secret, so a
    // leaked runtime env is revocable per tenant (generation bump). Requires
    // the proxy to verify derived tokens first — see
    // docs/architecture/platform-secret-hardening.md.
    const llmProxyToken =
      env.llmProxyTenantTokens && env.llmProxyToken
        ? await mintTenantLlmProxyToken(tenantId)
        : env.llmProxyToken;
    created = await driver.create({
      tenantId,
      tenantSlug,
      tenantName,
      imageRef: latestImage?.image_ref ?? undefined,
      priorMetadata: priorRuntimeRow?.provider_metadata ?? null,
      env: {
        tenantId,
        gatewaySecret,
        encryptionKey: runtimeEncryptionKey,
        auditIngestUrl,
        appUrl: trimmedAppUrl,
        llmProxyUrl: env.llmProxyUrl,
        llmProxyToken,
      },
      // The service+volume are up; the rest of this call is waiting on the
      // container to boot. Split the label so the minutes-long wait is a stage
      // of its own — and so a timeout says which half it died in.
      onBoot: () => {
        bootStarted = true;
        emit("runtime-start");
      },
    });
  } catch (err) {
    return failStage(bootStarted ? "runtime-start" : "create-runtime", err);
  }

  const { error: authSecretError } = await admin
    .from("workspace_runtime_secrets")
    .upsert({
      tenant_id: tenantId,
      runtime_auth_secret: gatewaySecret,
      updated_at: new Date().toISOString(),
    });
  if (authSecretError) return failStage("create-runtime", authSecretError);

  const { error: runtimeTargetError } = await admin
    .from("workspace_runtimes")
    .update({
      runtime_provider: driver.provider,
      provider_runtime_id: created.providerRuntimeId,
      runtime_url: created.runtimeUrl,
      runtime_auth_secret: null,
      provider_metadata: created.providerMetadata,
      region: created.region,
      updated_at: new Date().toISOString(),
    })
    .eq("tenant_id", tenantId);
  if (runtimeTargetError) return failStage("create-runtime", runtimeTargetError);
  // The URL/secret just changed — drop the short-TTL record memo so in-flight
  // lambdas cut over immediately instead of waiting out the TTL.
  invalidateTenantRuntimeCache(tenantId);

  emit("agent-seed");
  const seed = await resolveSeedAgents(admin, tenantId, reseedAgents, locale, failStage);
  if (!seed.ok) return seed.failure;
  // Published through the existing skills API, not baked into the image.
  // Re-provisioning can restore members with different locale attachments;
  // seed every referenced variant before materializing the restored roster.
  const skillIds = new Set(seed.agents.flatMap((agent) =>
    Array.isArray(agent.skill_names) ? agent.skill_names : []));
  try {
    for (const skillLocale of SUPPORTED_LOCALES) {
      if (skillIds.has(ONBOARDING_SKILL_IDS[skillLocale])) {
        await ensureOnboardingSkill(tenantId, skillLocale);
      }
    }
  } catch (error) {
    return failStage("agent-seed", error);
  }
  // The runtime URL is stable — no preview token to append. The push
  // prunes whatever the runtime self-seeded on boot and reads the roster back
  // (twice) so the workspace opens with exactly the seeded agents — a roster
  // that never matches fails the stage rather than shipping the wrong agents.
  const push = await pushSeedRoster({
    runtimeUrl: created.runtimeUrl,
    gatewaySecret,
    agents: seed.agents,
    tenantId,
  });
  if (!push.ok) return failStage("agent-seed", new Error(push.error));

  emit("probe");
  const health = await fetch(`${created.runtimeUrl.replace(/\/+$/, "")}/health`, {
    headers: {
      Authorization: `Bearer ${gatewaySecret}`,
      "X-Mastra-Auth": gatewaySecret,
    },
    cache: "no-store",
  }).catch((err) => err);
  if (!(health instanceof Response) || !health.ok) {
    const probeError = health instanceof Response
      ? `Mastra health returned ${health.status}: ${(await health.text().catch(() => "")).slice(0, 500)}`
      : health instanceof Error
        ? health.message
        : "Mastra runtime did not answer at its service URL";
    await admin.from("tenant_health").upsert({
      tenant_id: tenantId,
      runtime_state: "warm",
      gateway_health: "down",
      last_checked_at: new Date().toISOString(),
      last_error: probeError,
    });
    await markRuntimeFailed(tenantId, `probe: ${probeError}`);
    return { ok: false, stage: "probe", message: probeError, runtimeUrl: created.runtimeUrl };
  }

  emit("finalize");
  // Stamp the image the service actually booted from (the driver reports it).
  // The runtime runs the registry image directly (no tarball); attach the
  // digest from the latest registered image when the refs match.
  const imageRef = created.imageRef ?? "unknown";
  await markWorkspaceRuntimeImageDeployed({
    tenantId,
    image: {
      version: latestImage?.version ?? imageRef,
      imageRef,
      digest: latestImage?.image_ref === imageRef ? latestImage?.digest : null,
      channel: latestImage?.channel ?? "stable",
    },
  });
  await admin
    .from("workspace_runtimes")
    .update({
      status: "active",
      runtime_url: created.runtimeUrl,
      region: created.region,
      updated_at: new Date().toISOString(),
    })
    .eq("tenant_id", tenantId);
  await admin.from("tenant_health").upsert({
    tenant_id: tenantId,
    runtime_state: "running",
    gateway_health: "ok",
    last_checked_at: new Date().toISOString(),
    last_error: null,
  });

  emit("done");
  return {
    ok: true,
    runtime: {
      tenant_id: tenantId,
      runtime_url: created.runtimeUrl,
      status: "active",
      region: created.region,
    },
    warning: null,
  };
}

/**
 * Local edition: the agent computer is already running next to the web app
 * (`local/up.sh` starts it with this id and secret), so there is nothing to
 * create. Record where it is, seed its agents, and check that it answers.
 */
async function provisionLocalWorkspaceRuntime({
  tenantId,
  tenantSlug,
  reseedAgents,
  locale = DEFAULT_LOCALE,
  onStage,
}: ProvisionRuntimeOptions): Promise<RuntimeProvisionResult> {
  const admin = supabaseAdmin();
  checkRuntimeSlug(tenantSlug);
  const emit = (stage: ProvisioningStage) => {
    try {
      onStage?.(stage);
    } catch (err) {
      console.warn(`[runtime-provisioning] onStage(${stage}) threw`, err);
    }
  };
  const failStage = async (stage: string, err: unknown): Promise<RuntimeProvisionFailure> => {
    const message = describeProvisionError(err);
    console.error(`[runtime-provisioning] ${tenantSlug} (${tenantId}) local ${stage} failed: ${message}`, err);
    await markRuntimeFailed(tenantId, `${stage}: ${message}`);
    return { ok: false, stage, message };
  };

  const target = localRuntimeTarget();
  if (!target) {
    return failStage(
      "create-runtime",
      new Error(
        "The local agent computer is not configured: LOCAL_RUNTIME_TENANT_ID, LOCAL_RUNTIME_URL and LOCAL_RUNTIME_SECRET must all be set.",
      ),
    );
  }
  if (target.tenantId !== tenantId) {
    return failStage(
      "create-runtime",
      new Error("The local agent computer was started for a different agent computer."),
    );
  }

  emit("create-runtime");
  try {
    await ensureRuntimeRow({ tenantId, tenantSlug, runtimeUrl: target.url });
  } catch (err) {
    return failStage("create-runtime", err);
  }
  const { error: authSecretError } = await admin
    .from("workspace_runtime_secrets")
    .upsert({
      tenant_id: tenantId,
      runtime_auth_secret: target.secret,
      updated_at: new Date().toISOString(),
    });
  if (authSecretError) return failStage("create-runtime", authSecretError);
  const { error: runtimeTargetError } = await admin
    .from("workspace_runtimes")
    .update({
      runtime_provider: "local",
      provider_runtime_id: null,
      runtime_url: target.url,
      runtime_auth_secret: null,
      provider_metadata: { local: true },
      region: "local",
      // Nothing here can put a local agent computer to sleep or wake it.
      auto_sleep_enabled: false,
      updated_at: new Date().toISOString(),
    })
    .eq("tenant_id", tenantId);
  if (runtimeTargetError) return failStage("create-runtime", runtimeTargetError);
  invalidateTenantRuntimeCache(tenantId);

  emit("runtime-start");
  const authHeaders = { Authorization: `Bearer ${target.secret}`, "X-Mastra-Auth": target.secret };
  const answersHealth = async (): Promise<{ ok: true } | { ok: false; error: string }> => {
    const health = await fetch(`${target.url}/health`, {
      headers: authHeaders,
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    }).catch((err) => err);
    if (health instanceof Response && health.ok) return { ok: true };
    return {
      ok: false,
      error:
        health instanceof Response
          ? `health returned ${health.status}: ${(await health.text().catch(() => "")).slice(0, 300)}`
          : health instanceof Error
            ? health.message
            : "no answer",
    };
  };
  // It is started before the web app, so it normally answers at once. Give a
  // slow start up to a minute.
  let started = await answersHealth();
  for (let attempt = 0; !started.ok && attempt < 30; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    started = await answersHealth();
  }
  if (!started.ok) {
    return failStage(
      "runtime-start",
      new Error(`The local agent computer did not answer at ${target.url}: ${started.error}`),
    );
  }

  emit("agent-seed");
  const seed = await resolveSeedAgents(admin, tenantId, reseedAgents, locale, failStage);
  if (!seed.ok) return seed.failure;
  const skillIds = new Set(seed.agents.flatMap((agent) =>
    Array.isArray(agent.skill_names) ? agent.skill_names : []));
  try {
    for (const skillLocale of SUPPORTED_LOCALES) {
      if (skillIds.has(ONBOARDING_SKILL_IDS[skillLocale])) {
        await ensureOnboardingSkill(tenantId, skillLocale);
      }
    }
  } catch (error) {
    return failStage("agent-seed", error);
  }
  const push = await pushSeedRoster({
    runtimeUrl: target.url,
    gatewaySecret: target.secret,
    agents: seed.agents,
    tenantId,
  });
  if (!push.ok) return failStage("agent-seed", new Error(push.error));

  emit("probe");
  const probe = await answersHealth();
  if (!probe.ok) {
    await admin.from("tenant_health").upsert({
      tenant_id: tenantId,
      runtime_state: "warm",
      gateway_health: "down",
      last_checked_at: new Date().toISOString(),
      last_error: probe.error,
    });
    await markRuntimeFailed(tenantId, `probe: ${probe.error}`);
    return { ok: false, stage: "probe", message: probe.error, runtimeUrl: target.url };
  }

  emit("finalize");
  await admin
    .from("workspace_runtimes")
    .update({ status: "active", updated_at: new Date().toISOString() })
    .eq("tenant_id", tenantId);
  await admin.from("tenant_health").upsert({
    tenant_id: tenantId,
    runtime_state: "running",
    gateway_health: "ok",
    last_checked_at: new Date().toISOString(),
    last_error: null,
  });

  // Each start records the agent computer's version (`/api/local/sync`), but
  // on first launch the start came before this record existed. Without this,
  // Settings → Overview says "Unknown" until the app is opened again. A
  // failure here is not a failed create: the next start records it.
  try {
    const { recordLocalRuntimeVersion } = await import("@/lib/local/record-version");
    const recorded = await recordLocalRuntimeVersion(tenantId);
    if (!recorded.ok) console.warn("[provision] local version not recorded:", recorded.error);
  } catch (err) {
    console.warn("[provision] local version not recorded:", err);
  }

  emit("done");
  return {
    ok: true,
    runtime: {
      tenant_id: tenantId,
      runtime_url: target.url,
      status: "active",
      region: "local",
    },
    warning: null,
  };
}

async function markRuntimeFailed(
  tenantId: string,
  message: string,
): Promise<void> {
  const admin = supabaseAdmin();
  await admin
    .from("workspace_runtimes")
    .update({ status: "failed", updated_at: new Date().toISOString() })
    .eq("tenant_id", tenantId);
  await admin
    .from("tenant_health")
    .upsert({
      tenant_id: tenantId,
      runtime_state: "cold",
      gateway_health: "unknown",
      last_error: message,
      last_checked_at: new Date().toISOString(),
    });
}
