import "server-only";

import { workspaceOwnerUserId } from "@/lib/agents/ownership";
import { resolveMentionUserLocale } from "@/lib/discussion/agent-runs";
import type { Locale } from "@/lib/i18n/locales";
import { ensureDefaultTopic } from "@/lib/projects/topics";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

import { RECEPTION_COPY } from "./copy";
import {
  RECEPTION_GUIDE_PATH,
  RECEPTION_MESSAGES_TABLE_ID,
  RECEPTION_TABLE_TITLE,
  receptionProjectId,
  receptionTableFields,
} from "./schema";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

export class ReceptionSetupError extends Error {}

export type ReceptionAgent = {
  id: string;
  slug: string;
  name: string;
  /** Null for a workspace-scoped agent; the agent computer's owner stands in. */
  ownerUserId: string | null;
};

export async function loadReceptionAgent(
  admin: SupabaseAdmin,
  tenantId: string,
  agentSlug: string,
): Promise<ReceptionAgent | null> {
  const { data } = await admin
    .from("agents")
    .select("id, slug, name, owner_user_id")
    .eq("tenant_id", tenantId)
    .eq("slug", agentSlug)
    .maybeSingle<{ id: string; slug: string; name: string | null; owner_user_id: string | null }>();
  if (!data) return null;
  return { id: data.id, slug: data.slug, name: data.name || data.slug, ownerUserId: data.owner_user_id };
}

/** Who a phone line answers to: the agent's owner, else the agent computer's. */
export async function receptionOwnerUserId(tenantId: string, agent: ReceptionAgent): Promise<string | null> {
  return agent.ownerUserId ?? (await workspaceOwnerUserId(tenantId));
}

/**
 * Make sure `agent` has its Reception project (shape in schema.ts): the
 * project row, the owner and the agent as members, the default discussion
 * topic, the runtime's membership mirror, the Messages table and the Guide
 * page. Idempotent — the project id is derived from the agent, every write is
 * create-only, and an owner's edits to the guide or the table survive re-runs.
 * Called when a receptionist is added and whenever a phone number is
 * connected, so every agent that can take calls has somewhere to put messages.
 */
export async function ensureReceptionProject(input: {
  tenantId: string;
  agent: ReceptionAgent;
  /** Copy locale; defaults to the owner's own. */
  locale?: Locale;
}): Promise<string> {
  const admin = supabaseAdmin();
  const { tenantId, agent } = input;
  const ownerUserId = await receptionOwnerUserId(tenantId, agent);
  if (!ownerUserId) throw new ReceptionSetupError("no owner to give the Reception project to");
  const locale = input.locale ?? (await resolveMentionUserLocale(admin, ownerUserId));
  const copy = RECEPTION_COPY[locale];
  const projectId = receptionProjectId(tenantId, agent.slug);

  const { error: projectError } = await admin.from("task_projects").upsert(
    {
      id: projectId,
      tenant_id: tenantId,
      created_by: ownerUserId,
      name: copy.projectName(agent.name),
      description: copy.projectDescription(agent.name),
      icon: "📞",
    },
    { onConflict: "id", ignoreDuplicates: true },
  );
  if (projectError) throw new ReceptionSetupError(`project: ${projectError.message}`);

  const { error: membersError } = await admin.from("project_members").upsert(
    [
      {
        tenant_id: tenantId,
        project_id: projectId,
        member_kind: "user",
        user_id: ownerUserId,
        agent_slug: null,
        role: "owner",
      },
      {
        tenant_id: tenantId,
        project_id: projectId,
        member_kind: "agent",
        user_id: null,
        agent_slug: agent.slug,
        role: "contributor",
      },
    ],
    { onConflict: "project_id,member_kind,member_key", ignoreDuplicates: true },
  );
  if (membersError) throw new ReceptionSetupError(`members: ${membersError.message}`);
  await ensureDefaultTopic(admin, tenantId, projectId, ownerUserId);

  // Required, not best-effort: the runtime finds the Reception project through
  // its membership mirror, so until this lands every call's message misses it.
  await syncAgentMembershipOrThrow(admin, tenantId, agent.slug);
  await seedReceptionContent({ tenantId, projectId, locale });
  return projectId;
}

async function syncAgentMembershipOrThrow(
  admin: SupabaseAdmin,
  tenantId: string,
  agentSlug: string,
): Promise<void> {
  const { data: memberships, error } = await admin
    .from("project_members")
    .select("project_id, role, task_projects!inner(archived_at)")
    .eq("tenant_id", tenantId)
    .eq("member_kind", "agent")
    .eq("agent_slug", agentSlug)
    .is("task_projects.archived_at", null);
  if (error) throw new ReceptionSetupError(`membership read: ${error.message}`);
  const { response } = await tenantRuntimeFetch(tenantId, "/v1/project-membership/sync", {
    method: "POST",
    body: JSON.stringify({
      agents: [
        {
          agent_slug: agentSlug,
          memberships: (memberships ?? []).map(({ project_id, role }) => ({ project_id, role })),
        },
      ],
    }),
    passive: false,
    signal: AbortSignal.timeout(30_000),
  });
  await response.body?.cancel().catch(() => undefined);
  if (!response.ok) throw new ReceptionSetupError(`membership sync: HTTP ${response.status}`);
}

async function seedReceptionContent(input: {
  tenantId: string;
  projectId: string;
  locale: Locale;
}): Promise<void> {
  const call = async (path: string, init?: RequestInit) => {
    const { response } = await tenantRuntimeFetch(input.tenantId, path, {
      ...init,
      passive: false,
      signal: AbortSignal.timeout(30_000),
    });
    return response;
  };
  const discard = async (response: Response) => {
    await response.body?.cancel().catch(() => undefined);
    return response;
  };
  const base = `/v1/projects/${encodeURIComponent(input.projectId)}`;

  const capabilities = await call(`${base}/capabilities`);
  const caps = capabilities.ok ? ((await capabilities.json()) as { idempotent_table_create?: boolean }) : null;
  if (!capabilities.ok) await discard(capabilities);
  if (!caps?.idempotent_table_create) throw new ReceptionSetupError("runtime_upgrade_required");

  // An explicit table id makes this create-only: a re-run returns the existing
  // table, columns the owner renamed included.
  const table = await call(`${base}/tables`, {
    method: "POST",
    body: JSON.stringify({
      id: RECEPTION_MESSAGES_TABLE_ID,
      title: RECEPTION_TABLE_TITLE[input.locale],
      actor: "Agent OS",
      fields: receptionTableFields(input.locale),
    }),
  });
  if (!table.ok) {
    await discard(table);
    throw new ReceptionSetupError(`messages table: HTTP ${table.status}`);
  }
  await discard(table);

  const pagePath = `${base}/pages/${RECEPTION_GUIDE_PATH}`;
  const existing = await discard(await call(pagePath));
  if (existing.status === 404) {
    const copy = RECEPTION_COPY[input.locale];
    const created = await discard(
      await call(pagePath, {
        method: "PUT",
        body: JSON.stringify({
          frontmatter: { type: "Page", title: copy.guideTitle },
          body: copy.guideBody,
          actor: "Agent OS",
          // Create-only: a 409 means it exists already — the owner's guide wins.
          expected_hash: null,
        }),
      }),
    );
    if (!created.ok && created.status !== 409) {
      throw new ReceptionSetupError(`guide page: HTTP ${created.status}`);
    }
  } else if (!existing.ok) {
    throw new ReceptionSetupError(`guide page: HTTP ${existing.status}`);
  }
}

/** The Reception project's id if it exists and is not archived, else null. */
export async function existingReceptionProject(
  admin: SupabaseAdmin,
  tenantId: string,
  agentSlug: string,
): Promise<{ id: string; createdBy: string | null } | null> {
  const projectId = receptionProjectId(tenantId, agentSlug);
  const { data } = await admin
    .from("task_projects")
    .select("id, created_by, archived_at")
    .eq("id", projectId)
    .eq("tenant_id", tenantId)
    .maybeSingle<{ id: string; created_by: string | null; archived_at: string | null }>();
  if (!data || data.archived_at) return null;
  return { id: data.id, createdBy: data.created_by };
}
