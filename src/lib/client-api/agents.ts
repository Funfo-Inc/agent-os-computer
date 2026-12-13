import "server-only";

import { workspaceOwnerUserId } from "@/lib/agents/ownership";
import { preferredSeedModel } from "@/lib/api/codex-agent-migration";
import { loadRuntimeAgents } from "@/lib/api/runtime-agents";
import {
  claimRuntimeToolInstall,
  completeRuntimeToolInstall,
  heartbeatRuntimeToolInstall,
  RUNTIME_TOOL_INSTALL_HEARTBEAT_MS,
  updateRuntimeToolInstallStage,
} from "@/lib/api/runtime-tool-installs";
import { installRuntimeTool, type InstallStage, type RuntimeToolKey } from "@/lib/api/runtime-tools";
import { isSharedLarkAgentMatch } from "@/lib/api/runtime-tools-lark";
import { ownerIdentity } from "@/lib/api/user-display-name";
import { normalizeLocale, type Locale } from "@/lib/i18n/locales";
import { ensureReceptionProject, loadReceptionAgent } from "@/lib/reception/project";
import { ensureTenantRuntimeReady, tenantRuntimeApi } from "@/lib/runtime/client";
import { imageRefSemver } from "@/lib/specialists/auto-update-logic";
import { ensureSpecialistAgent } from "@/lib/specialists/provision";
import { compareSemver } from "@/lib/specialists/templates";
import type { SpecialistTemplate } from "@/lib/specialists/types";
import type { supabaseAdmin } from "@/lib/supabase/server";

import type { AgentForConnections } from "./connections";
import { withConnections, type ClientAgent } from "./conversations";
import {
  agentInTheWay,
  modelKeyName,
  modelProvider,
  planAddAgent,
  type AddAgentPlan,
  type AgentForAdd,
} from "./specialists";

/**
 * Adding a pre-built agent to an agent computer through the client API
 * (docs/client-api.md).
 *
 * The agent is made by the steps the Talent pool uses, so it is an ordinary
 * installed specialist that its owner can change, connect or remove in the
 * web app. What differs is whose it is. The Talent pool gives each member a
 * private copy; a client's conversations have no member behind them, so the
 * API adds the one the whole agent computer shares, owned by the computer's
 * owner and shared with everyone, under the specialist's own id.
 *
 * A client is an outside party, so adding never changes what is already
 * there: not an agent (the same specialist again answers with the agent the
 * first call made), and not who can use one. The new agent starts with no
 * account of anybody's: an agent acts only with a connection made to it
 * (docs/security/connection-fallback.md).
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

export type AddAgentRefusal =
  | "not_shared"
  | "taken"
  | "update_required"
  | "model_key"
  | "install_in_progress";

export type AddAgentResult =
  | { ok: true; agent: ClientAgent; created: boolean }
  | { ok: false; reason: AddAgentRefusal; message: string };

type AgentRow = AgentForAdd & AgentForConnections & { description: string | null };

const AGENT_COLUMNS =
  "id, slug, name, description, kind, run_visibility, template_id, created_at, owner_user_id, cloned_from_agent_id, model, tool_names, mcp_client_ids";

async function loadAgents(admin: SupabaseAdmin, tenantId: string): Promise<AgentRow[]> {
  const { data, error } = await admin.from("agents").select(AGENT_COLUMNS).eq("tenant_id", tenantId);
  if (error) throw new Error(`agents: ${error.message}`);
  return (data ?? []) as AgentRow[];
}

/** Lark's installer finds its shared agent by name as well as by slug. */
function adoptsByName(template: SpecialistTemplate) {
  return template.slug === "lark" ? isSharedLarkAgentMatch : undefined;
}

function plan(agents: readonly AgentRow[], template: SpecialistTemplate): AddAgentPlan {
  return planAddAgent(agents, template, adoptsByName(template));
}

/** The agent as the list gives it, with its accounts. One made a moment ago has none connected. */
async function answer(
  admin: SupabaseAdmin,
  tenantId: string,
  agents: readonly AgentRow[],
  slug: string,
  created: boolean,
): Promise<AddAgentResult> {
  const row = agents.find((candidate) => candidate.slug === slug);
  if (!row) throw new Error(`agent ${slug} is not on record after it was added`);
  const [agent] = await withConnections(admin, tenantId, [row]);
  if (!agent) throw new Error(`agent ${slug} could not be described`);
  return { ok: true, agent, created };
}

function refusal(kind: "not_shared" | "taken", name: string): AddAgentResult {
  return kind === "not_shared"
    ? {
        ok: false,
        reason: "not_shared",
        message: `This agent computer already has ${name}, and its owner has not shared it with everyone. The owner can share it in the Agent OS web app.`,
      }
    : {
        ok: false,
        reason: "taken",
        message: `This agent computer has another agent where ${name} would go. Its owner can add ${name} in the Agent OS web app and share it with everyone.`,
      };
}

/** Fails open: a read that goes wrong must not stop an add the agent computer could run. */
async function hasModelKey(tenantId: string, key: string): Promise<boolean> {
  try {
    const body = await tenantRuntimeApi<{ secrets?: { key?: string }[] }>(
      tenantId,
      "/admin/secrets/runtime?namespace=llm",
      { passive: false },
    );
    return (body.secrets ?? []).some((secret) => secret.key === key);
  } catch (error) {
    console.warn(`[client api] could not read the keys of ${tenantId}`, error instanceof Error ? error.message : error);
    return true;
  }
}

/**
 * The agent the agent computer itself holds where the new one would go, read
 * just before the agent is made. See `agentInTheWay`.
 */
async function inTheWay(tenantId: string, template: SpecialistTemplate): Promise<boolean> {
  const onComputer = await loadRuntimeAgents(tenantId, { timeoutMs: 15_000, view: "summary" });
  if (!onComputer.ok) throw new Error(`could not read the agent computer's agents: ${onComputer.error ?? "asleep"}`);
  return agentInTheWay(onComputer.agents, template, adoptsByName(template)) !== null;
}

type Made = { ok: true } | { ok: false; reason: "install_in_progress" | "taken" };

/**
 * A specialist with a command-line tool. The tool goes onto the agent computer
 * first, which takes minutes, and only then is the place for the agent checked
 * and the agent made, by the tool's own setup: checked before the install, an
 * agent made during it would be written over. The claim is the one the web
 * app's install takes, so the two never run the same install at once.
 */
async function makeWithTool(
  tenantId: string,
  template: SpecialistTemplate,
  toolKey: RuntimeToolKey,
  locale: Locale,
): Promise<Made> {
  const claim = await claimRuntimeToolInstall({ tenantId, toolKey, startedBy: null });
  if (!claim.claimed) return { ok: false, reason: "install_in_progress" };
  const installId = claim.install.id;
  // A running install with no heartbeat for a minute is taken for crashed.
  const heartbeat = setInterval(() => {
    void heartbeatRuntimeToolInstall(installId);
  }, RUNTIME_TOOL_INSTALL_HEARTBEAT_MS);
  let lastStage: InstallStage | null = null;
  const onStage = (stage: InstallStage) => {
    lastStage = stage;
    void updateRuntimeToolInstallStage(installId, stage);
  };
  try {
    const installed = await installRuntimeTool(tenantId, toolKey, onStage, { tenantId, createAgent: false, locale });
    if (await inTheWay(tenantId, template)) {
      await completeRuntimeToolInstall(installId, { kind: "succeeded", alreadyInstalled: installed.alreadyInstalled });
      return { ok: false, reason: "taken" };
    }
    // The tool is there now, so this runs only its setup, which makes the
    // agent. No `ownerUserId`: the shared agent, not a member's copy.
    await installRuntimeTool(tenantId, toolKey, onStage, { tenantId, createAgent: true, locale });
    await completeRuntimeToolInstall(installId, { kind: "succeeded", alreadyInstalled: installed.alreadyInstalled });
    return { ok: true };
  } catch (error) {
    await completeRuntimeToolInstall(installId, {
      kind: "failed",
      stage: lastStage,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  } finally {
    clearInterval(heartbeat);
  }
}

async function makeInstant(tenantId: string, template: SpecialistTemplate, locale: Locale): Promise<Made> {
  if (await inTheWay(tenantId, template)) return { ok: false, reason: "taken" };
  await ensureSpecialistAgent(template, tenantId, locale);
  return { ok: true };
}

export async function addClientAgent(
  admin: SupabaseAdmin,
  input: { tenantId: string; computerLocale: string; template: SpecialistTemplate },
): Promise<AddAgentResult> {
  const { tenantId, template } = input;
  const name = template.copy.en.name;

  const before = await loadAgents(admin, tenantId);
  const first = plan(before, template);
  if (first.kind === "existing") return answer(admin, tenantId, before, first.slug, false);
  if (first.kind !== "create") return refusal(first.kind, name);

  const owner = await workspaceOwnerUserId(tenantId);

  if (template.minRuntimeVersion) {
    const { data: runtime } = await admin
      .from("workspace_runtimes")
      .select("runtime_image_ref")
      .eq("tenant_id", tenantId)
      .maybeSingle<{ runtime_image_ref: string | null }>();
    const deployed = imageRefSemver(runtime?.runtime_image_ref);
    if (deployed && compareSemver(deployed, template.minRuntimeVersion) < 0) {
      return {
        ok: false,
        reason: "update_required",
        message: `${name} needs a newer version of the agent computer. Its owner can update it in Settings, Overview.`,
      };
    }
  }

  // Asleep is not an error: adding an agent is work, and work wakes the computer.
  await ensureTenantRuntimeReady(tenantId, { wake: true });

  const key = modelKeyName(await preferredSeedModel(tenantId, template.model));
  if (key && !(await hasModelKey(tenantId, key))) {
    const provider = modelProvider(template.model) === "anthropic" ? "an Anthropic" : "an OpenAI";
    return {
      ok: false,
      reason: "model_key",
      message: `${name} runs on ${provider} model, and this agent computer has no ${key}. Its owner can add one in Settings, Keychain.`,
    };
  }

  // The language of an installed specialist is its owner's, here as in the
  // Talent pool: an update rewrites the agent's name and prompt in the owner's
  // language, so one written in another would change language at its first update.
  const locale = owner ? (await ownerIdentity(owner)).locale : normalizeLocale(input.computerLocale);

  let made: Made;
  try {
    made =
      template.provision.kind === "cli"
        ? await makeWithTool(tenantId, template, template.provision.toolKey as RuntimeToolKey, locale)
        : await makeInstant(tenantId, template, locale);
  } catch (error) {
    // Two requests for the same specialist, and the other one made it.
    const now = await loadAgents(admin, tenantId);
    const second = plan(now, template);
    if (second.kind === "existing") return answer(admin, tenantId, now, second.slug, false);
    throw error;
  }
  if (!made.ok) {
    if (made.reason === "taken") return refusal("taken", name);
    return {
      ok: false,
      reason: "install_in_progress",
      message: `${name} is being installed on this agent computer. Send the request again in a minute.`,
    };
  }

  // What is on record now decides the answer. Nothing is shared here: an agent
  // made by this call is shared with everyone because a new agent's row is,
  // and one that is not was somebody else's, made in the same moment.
  const after = await loadAgents(admin, tenantId);
  const settled = plan(after, template);
  if (settled.kind === "not_shared" || settled.kind === "taken") return refusal(settled.kind, name);
  if (settled.kind !== "existing" || settled.slug !== first.slug) {
    throw new Error(`${template.slug} was installed but its agent ${first.slug} is not on record`);
  }

  if (template.slug === "receptionist") {
    // Its first chat walks the owner through the Reception guide, as in the
    // Talent pool. Connecting a number, or the first message, tries again.
    try {
      const reception = await loadReceptionAgent(admin, tenantId, settled.slug);
      if (reception) await ensureReceptionProject({ tenantId, agent: reception, locale });
    } catch (error) {
      console.warn("[client api] Reception project setup failed", error instanceof Error ? error.message : error);
    }
  }

  return answer(admin, tenantId, after, settled.slug, true);
}
