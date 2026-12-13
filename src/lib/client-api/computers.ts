import "server-only";

import { randomBytes } from "node:crypto";

import {
  checkRuntimeSlug,
  destroyWorkspaceRuntime,
  ensureRuntimeRow,
  provisionWorkspaceRuntime,
  runtimePlaceholderUrl,
} from "@/lib/api/runtime-provisioning";
import { sendTransactionalEmail } from "@/lib/email/resend";
import { ensureDefaultFeedChannel } from "@/lib/feed/channels";
import { normalizeLocale } from "@/lib/i18n/locales";
import { seedNewMemberWelcome } from "@/lib/onboarding/entry";
import { tenantRuntimeApi } from "@/lib/runtime/client";
import type { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

import {
  clientComputerFromRow,
  COMPUTER_COLUMNS,
  type ClientAuth,
  type ClientComputer,
  type ClientComputerStatus,
  type ComputerRow,
} from "./auth";
import { ownerReadyEmail } from "./computer-copy";
import { appOrigin } from "./events";
import { publicId } from "./ids";
import { computerSlug, MODEL_KEY_NAMES, type CreateComputerInput, type ModelProvider } from "./request";

/**
 * Agent computers in the client API (docs/client-api.md): the ones staff
 * linked to a client by hand, and the ones a client creates.
 *
 * Creating one runs the same steps as the web app's own "Create agent
 * computer" (`/api/admin/tenants`), with three differences: the owner is the
 * person whose email the client names, not whoever is signed in; it runs
 * after the answer, because it takes minutes and a client's server won't hold
 * a request that long; and the model keys the client sends go straight into
 * the new agent computer's Keychain, never into our database.
 *
 * Each one is a real, paid agent computer, built by a request nobody watches.
 * So two rules hold everywhere below. A row never loses track of an agent
 * computer it started: the id is written with the agent computer's own
 * record, and is cleared only by that record's deletion. And every write that
 * settles a creation says which attempt it is settling (the status it expects
 * and the agent computer it built), so a slow attempt, a retry and the
 * cleanup can overlap without one undoing another.
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

export type PublicComputerStatus = ClientComputerStatus;

export type PublicComputer = {
  id: string;
  external_id: string;
  name: string;
  locale: string;
  status: PublicComputerStatus;
  /** Asleep is not an error: a message wakes the computer. */
  asleep: boolean;
  owner: { email: string } | null;
  /** Where the organization's admin sets up agents. Null until there is a computer to open. */
  web_url: string | null;
  error: { message: string } | null;
  created_at: string;
};

/** Said to the client's developer. What went wrong inside is in our logs and in `last_error`. */
const CREATE_FAILED = "The agent computer could not be created. Send the same request again to retry.";

export async function describeClientComputer(admin: SupabaseAdmin, computer: ClientComputer): Promise<PublicComputer> {
  const [{ data: tenant }, { data: runtime }] = computer.tenantId
    ? await Promise.all([
        admin.from("tenants").select("slug, name").eq("id", computer.tenantId).maybeSingle(),
        admin.from("workspace_runtimes").select("runtime_url, sleeping").eq("tenant_id", computer.tenantId).maybeSingle(),
      ])
    : [{ data: null }, { data: null }];
  // A link staff made has no status of its own to wait on: it is ready once the agent computer answers.
  const status: PublicComputerStatus =
    computer.status === "ready" && !runtime?.runtime_url ? "provisioning" : computer.status;
  return {
    id: publicId("cmp", computer.id),
    external_id: computer.externalId,
    name: tenant?.name ?? computer.name ?? computer.externalId,
    locale: computer.locale,
    status,
    asleep: runtime?.sleeping === true,
    owner: computer.ownerEmail ? { email: computer.ownerEmail } : null,
    web_url: tenant && status === "ready" ? `${appOrigin()}/${encodeURIComponent(tenant.slug)}` : null,
    error: computer.status === "failed" ? { message: CREATE_FAILED } : null,
    created_at: computer.createdAt,
  };
}

/** The client's computers, newest first; with `externalId`, the one for that organization. */
export async function listClientComputers(
  admin: SupabaseAdmin,
  auth: ClientAuth,
  externalId: string | null,
): Promise<ClientComputer[]> {
  let query = admin
    .from("api_client_computers")
    .select(COMPUTER_COLUMNS)
    .eq("client_id", auth.clientId)
    .eq("mode", auth.mode)
    .order("created_at", { ascending: false })
    .limit(50);
  if (externalId) query = query.eq("external_id", externalId);
  const { data, error } = await query;
  if (error) throw new Error(`api_client_computers: ${error.message}`);
  return ((data ?? []) as ComputerRow[]).map(clientComputerFromRow);
}

export type CreateComputerResult =
  | { ok: true; computer: ClientComputer; created: boolean }
  /** `limit`: the client has as many as it may. `cleanup`: its last failed creation is still being torn down. `owner`: the email was refused. */
  | { ok: false; reason: "limit" | "cleanup" | "owner" };

/** The owner's email was not one an account can be made for. The client's to fix, not ours to retry. */
class OwnerEmailRefused extends Error {}

/**
 * Record the computer and everything a failure can roll back, and say whether
 * the caller now has provisioning to run. The same `external_id` again is the
 * same computer: one that exists or is being created is returned as it is,
 * and one whose creation failed is created again under its id.
 */
export async function createClientComputer(
  admin: SupabaseAdmin,
  auth: ClientAuth,
  input: CreateComputerInput,
): Promise<CreateComputerResult> {
  // The limit, the retry and the row itself are decided in one transaction
  // (`client_computer_claim`), one claim at a time per client.
  const { data: claimed, error: claimError } = await admin.rpc("client_computer_claim", {
    p_client: auth.clientId,
    p_mode: auth.mode,
    p_external_id: input.externalId,
    p_name: input.name,
    p_locale: input.locale,
    p_owner_email: input.owner.email,
  });
  if (claimError) throw new Error(`client_computer_claim failed: ${claimError.message}`);
  const claim = claimed as unknown as { outcome: "existing" | "cleanup" | "limit" | "claimed"; computer?: ComputerRow };
  if (claim.outcome === "limit" || claim.outcome === "cleanup") return { ok: false, reason: claim.outcome };
  if (!claim.computer) throw new Error("client_computer_claim answered without a computer");
  if (claim.outcome === "existing") return { ok: true, computer: clientComputerFromRow(claim.computer), created: false };

  const row = claim.computer;
  // What this attempt has built so far, for the failure path to take away.
  const built: { tenantId: string | null } = { tenantId: null };
  try {
    const ownerId = await ensureOwnerAccount(admin, input);
    // Noted the moment it exists, not when the rest of its rows are written:
    // a failure in between still has an agent computer to take away.
    await createTenant(admin, { computerId: row.id, name: input.name, ownerId }, (id) => {
      built.tenantId = id;
    });
    if (!built.tenantId) throw new Error("the agent computer's record was not created");
    const { data, error } = await admin
      .from("api_client_computers")
      .update({ owner_user_id: ownerId })
      .eq("id", row.id)
      .eq("tenant_id", built.tenantId)
      .select(COMPUTER_COLUMNS)
      .maybeSingle();
    if (error || !data) throw new Error(`api_client_computers: ${error?.message ?? "the row moved on"}`);
    return { ok: true, computer: clientComputerFromRow(data as ComputerRow), created: true };
  } catch (error) {
    // Nothing was answered yet, so the client hears this as the response, not as an event.
    await settleFailed(admin, {
      computerId: row.id,
      tenantId: built.tenantId,
      reason: error instanceof Error ? error.message : String(error),
      event: false,
    });
    if (error instanceof OwnerEmailRefused) return { ok: false, reason: "owner" };
    throw error;
  }
}

/**
 * The account that will own the computer: the one this email already has, or
 * a new one. Nothing is asked of the person now. They sign in to the web app
 * with this email and the code we send to it, so whoever reads that mailbox
 * is who owns the computer, which is why the client must pass an email it
 * has verified. An account that exists is left as it is: it only gains this
 * one agent computer.
 */
async function ensureOwnerAccount(admin: SupabaseAdmin, input: CreateComputerInput): Promise<string> {
  const created = await admin.auth.admin.createUser({
    email: input.owner.email,
    email_confirm: true,
    user_metadata: { locale: input.locale, ...(input.owner.name ? { full_name: input.owner.name } : {}) },
  });
  if (created.data?.user) return created.data.user.id;
  const refusal = created.error;
  const exists =
    (refusal as { code?: string } | null)?.code === "email_exists" ||
    /already (been )?registered|already exists/i.test(refusal?.message ?? "");
  // Anything else (an address the sign-in service won't take) will not get better on a retry.
  if (!exists) throw new OwnerEmailRefused(refusal?.message ?? "the owner's email was refused");
  for (let page = 1; page <= 50; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`could not look up the owner's account: ${error.message}`);
    const found = data.users.find((user) => user.email?.toLowerCase() === input.owner.email);
    if (found) return found.id;
    if (data.users.length < 200) break;
  }
  throw new Error("the owner's account exists but could not be found");
}

/**
 * The rows of a new agent computer, as `/api/admin/tenants` writes them,
 * owned by `ownerId`. The agent computer's own record and the link to it are
 * written together (`client_computer_tenant`), so whatever happens next the
 * row knows what it started.
 */
async function createTenant(
  admin: SupabaseAdmin,
  input: { computerId: string; name: string; ownerId: string },
  onTenant: (tenantId: string) => void,
): Promise<void> {
  let tenantId: string | null = null;
  let slug = "";
  for (let attempt = 0; attempt < 5 && !tenantId; attempt += 1) {
    slug = computerSlug(input.name, randomBytes(6).toString("hex"));
    const { data, error } = await admin.rpc("client_computer_tenant", {
      p_computer: input.computerId,
      p_slug: slug,
      p_name: input.name,
    });
    if (data) tenantId = data;
    // 23505: that address is taken. Anything else is not about the address.
    else if (error?.code !== "23505") throw new Error(`client_computer_tenant failed: ${error?.message ?? "no id"}`);
  }
  if (!tenantId) throw new Error("no free address for the agent computer after five tries");
  onTenant(tenantId);
  checkRuntimeSlug(slug);
  await ensureRuntimeRow({ tenantId, tenantSlug: slug, runtimeUrl: runtimePlaceholderUrl(slug) });
  const member = await admin.from("tenant_members").insert({ tenant_id: tenantId, user_id: input.ownerId, role: "owner" });
  if (member.error) throw new Error(`tenant_members: ${member.error.message}`);
  const health = await admin
    .from("tenant_health")
    .insert({ tenant_id: tenantId, runtime_state: "cold", gateway_health: "unknown" });
  if (health.error) throw new Error(`tenant_health: ${health.error.message}`);
}

/**
 * Take a half-built agent computer away. The record goes only once the
 * machine is gone: deleting the record first would leave a paid machine
 * running that nothing names any more. False means it is still there, and
 * its row still points at it, so the cron tries again.
 */
async function rollbackTenant(admin: SupabaseAdmin, tenantId: string): Promise<boolean> {
  try {
    await destroyWorkspaceRuntime(tenantId);
  } catch (error) {
    console.error(
      `[client api] rollback: the agent computer of ${tenantId} could not be destroyed; its record is kept`,
      error instanceof Error ? error.message : error,
    );
    return false;
  }
  const { error } = await admin.from("tenants").delete().eq("id", tenantId);
  if (error) {
    console.error(`[client api] rollback: deleting tenant ${tenantId} failed`, error.message);
    return false;
  }
  return true;
}

async function queueComputerEvent(
  admin: SupabaseAdmin,
  computerId: string,
  type: "computer.ready" | "computer.failed",
  payload: Json,
): Promise<void> {
  const { error } = await admin.rpc("client_computer_event", { p_computer: computerId, p_type: type, p_payload: payload });
  if (error) console.error(`[client api] ${type} for ${computerId} was not queued`, error.message);
}

/**
 * One attempt failed. The row is marked failed only if it is still this
 * attempt's (still `provisioning`, still pointing at the agent computer this
 * attempt built), and only then is the client told: a retry that has since
 * taken the row over is not this attempt's to fail. The attempt's own agent
 * computer is taken away either way.
 */
async function settleFailed(
  admin: SupabaseAdmin,
  input: { computerId: string; tenantId: string | null; reason: string; event: boolean },
): Promise<void> {
  console.error(`[client api] creating computer ${input.computerId} failed: ${input.reason}`);
  const update = admin
    .from("api_client_computers")
    .update({ status: "failed", last_error: input.reason.slice(0, 1000) })
    .eq("id", input.computerId)
    .eq("status", "provisioning");
  const { data, error } = await (input.tenantId ? update.eq("tenant_id", input.tenantId) : update.is("tenant_id", null)).select(
    "id, external_id",
  );
  if (error) console.error(`[client api] could not mark computer ${input.computerId} failed`, error.message);
  const ours = data?.[0];
  if (ours && input.event) await queueComputerEvent(admin, ours.id, "computer.failed", { external_id: ours.external_id });
  if (input.tenantId) await rollbackTenant(admin, input.tenantId);
}

/**
 * Build the agent computer a `createClientComputer` call recorded, and settle
 * its status. Runs after the answer has gone. `modelKeys` live only in this
 * call: if it dies, the row stays `provisioning` until the cron fails it, and
 * the client's retry brings the keys again.
 */
/** An agent computer given an Anthropic key and no OpenAI key runs its agents on Anthropic models. */
export function seedsOnAnthropic(modelKeys: Partial<Record<ModelProvider, string>>): boolean {
  return Boolean(modelKeys.anthropic) && !modelKeys.openai;
}

export async function provisionClientComputer(
  admin: SupabaseAdmin,
  input: { computer: ClientComputer; modelKeys: Partial<Record<ModelProvider, string>>; ownerEmail: string },
): Promise<void> {
  const { computer } = input;
  const tenantId = computer.tenantId;
  if (!tenantId) return;
  const locale = normalizeLocale(computer.locale);
  const fail = (reason: string) => settleFailed(admin, { computerId: computer.id, tenantId, reason, event: true });

  try {
    const { data: tenant } = await admin.from("tenants").select("slug").eq("id", tenantId).maybeSingle();
    if (!tenant) return await fail("the agent computer's record is gone");
    // The agents a new agent computer starts with name OpenAI models. Given an
    // Anthropic key and no OpenAI key, they are written on Anthropic's of the
    // same tier, here and for every agent added later (`preferredSeedModel`).
    // Before provisioning, which is what seeds them.
    if (seedsOnAnthropic(input.modelKeys)) {
      const { error } = await admin.from("tenants").update({ seed_model_provider: "anthropic" }).eq("id", tenantId);
      if (error) return await fail(`seed model provider: ${error.message}`);
    }
    const provision = await provisionWorkspaceRuntime({ tenantId, tenantSlug: tenant.slug, reseedAgents: false, locale });
    if (!provision.ok) return await fail(`${provision.stage}: ${provision.message}`);

    // The keys the agents will run on. Without them the computer exists and
    // answers nothing, so a failure here fails the creation.
    const patch: Record<string, string> = {};
    for (const [provider, key] of Object.entries(input.modelKeys)) {
      if (key) patch[MODEL_KEY_NAMES[provider as ModelProvider]] = key;
    }
    await tenantRuntimeApi(tenantId, "/admin/secrets/runtime", {
      method: "PUT",
      body: JSON.stringify({ namespace: "llm", patch, source: "client-api" }),
    });

    // Best-effort, as in the web app's own create: neither may fail a computer that is otherwise ready.
    const { data: link } = await admin.from("api_client_computers").select("owner_user_id").eq("id", computer.id).maybeSingle();
    if (link?.owner_user_id) {
      await seedNewMemberWelcome({ tenantId, userId: link.owner_user_id, locale }).catch((error) =>
        console.warn(`[client api] onboarding seed failed for ${tenantId}`, error),
      );
    }
    await ensureDefaultFeedChannel(admin, tenantId).catch((error) =>
      console.warn(`[client api] default group seed failed for ${tenantId}`, error),
    );

    // Ready only if the row is still this attempt's. If the cleanup gave up on
    // it meanwhile, the client was already told it failed and may have a new
    // attempt running: this agent computer is then nobody's, and goes.
    const { data: ready, error } = await admin
      .from("api_client_computers")
      .update({ status: "ready", last_error: null })
      .eq("id", computer.id)
      .eq("status", "provisioning")
      .eq("tenant_id", tenantId)
      .select("id");
    if (error) return await fail(`could not record the computer as ready: ${error.message}`);
    if (!ready?.length) {
      console.error(`[client api] computer ${computer.id} was settled elsewhere while ${tenantId} was being built; removing it`);
      await rollbackTenant(admin, tenantId);
      return;
    }
    await queueComputerEvent(admin, computer.id, "computer.ready", { external_id: computer.externalId });

    const email = ownerReadyEmail({
      locale,
      computerName: computer.name ?? computer.externalId,
      url: `${appOrigin()}/${encodeURIComponent(tenant.slug)}`,
      email: input.ownerEmail,
    });
    await sendTransactionalEmail({ to: input.ownerEmail, ...email }).catch((error) =>
      console.warn(`[client api] the owner's email for ${computer.id} was not sent`, error instanceof Error ? error.message : error),
    );
  } catch (error) {
    await fail(error instanceof Error ? error.message : String(error));
  }
}

/** A creation whose function died leaves its row waiting forever; after this long it has failed. */
export const PROVISION_STALE_MINUTES = 30;

/** The app can be deployed before its migration: then there is nothing to check. */
function schemaMissing(error: { code?: string | null }): boolean {
  return error.code === "42703" || error.code === "PGRST204" || error.code === "PGRST205" || error.code === "42P01";
}

/**
 * The cron's part: fail the creations that will never finish, and finish
 * taking away the agent computers of failed ones. Only rows this API created
 * are ever touched: an agent computer staff linked is somebody's own,
 * whatever its row says.
 */
export async function failStaleClientComputers(
  admin: SupabaseAdmin,
  now: number = Date.now(),
): Promise<{ failed: number; cleaned: number }> {
  const stamp = new Date(now).toISOString();
  const before = new Date(now - PROVISION_STALE_MINUTES * 60_000).toISOString();
  // Touching the time is the claim: a second pass no longer finds the row
  // stale, so two passes can never fail the same creation twice.
  const { data: stale, error } = await admin
    .from("api_client_computers")
    .update({ status_changed_at: stamp })
    .eq("status", "provisioning")
    .eq("created_by_api", true)
    .lt("status_changed_at", before)
    .select("id, tenant_id");
  if (error) {
    if (schemaMissing(error)) return { failed: 0, cleaned: 0 };
    throw new Error(`api_client_computers: ${error.message}`);
  }
  for (const row of stale ?? []) {
    await settleFailed(admin, {
      computerId: row.id,
      tenantId: row.tenant_id,
      reason: `creation did not finish within ${PROVISION_STALE_MINUTES} minutes`,
      event: true,
    });
  }

  // A failed creation whose agent computer could not be destroyed at the time.
  const { data: leftovers, error: leftoverError } = await admin
    .from("api_client_computers")
    .select("tenant_id")
    .eq("status", "failed")
    .eq("created_by_api", true)
    .not("tenant_id", "is", null)
    .limit(20);
  if (leftoverError) throw new Error(`api_client_computers: ${leftoverError.message}`);
  let cleaned = 0;
  for (const row of leftovers ?? []) {
    if (row.tenant_id && (await rollbackTenant(admin, row.tenant_id))) cleaned += 1;
  }
  return { failed: stale?.length ?? 0, cleaned };
}
