import "server-only";

import { randomUUID } from "node:crypto";
import { ensureMemberAgents } from "@/lib/agents/member-agents";
import {
  groupMembershipPayload,
  groupMembershipSnapshot,
} from "@/lib/api/group-membership";
import type { Locale } from "@/lib/i18n/locales";
import {
  agentManagerSlug,
  legacyAgentManagerSlug,
  projectManagerSlug,
} from "@/lib/mastra/agent-slugs";
import { ensureDefaultTopic } from "@/lib/projects/topics";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";
import { ONBOARDING_COPY } from "./copy";
import { groupWelcomeBody } from "./group-welcome";
import { seedOnboardingProjectContent } from "./project";
import {
  memberOnboardingResources,
  OnboardingSetupError,
  type MemberOnboardingRow,
} from "./types";

type Identity = { tenantId: string; userId: string };
const LEASE_MS = 120_000;

type SetupDependencies = {
  admin: typeof supabaseAdmin;
  ensureManagers: typeof ensureMemberAgents;
  seedProject: typeof seedOnboardingProjectContent;
  ensureTopic: typeof ensureDefaultTopic;
  groupSnapshot: typeof groupMembershipSnapshot;
  runtimeFetch: typeof tenantRuntimeFetch;
};
const DEFAULT_DEPENDENCIES: SetupDependencies = {
  admin: supabaseAdmin,
  ensureManagers: ensureMemberAgents,
  seedProject: seedOnboardingProjectContent,
  ensureTopic: ensureDefaultTopic,
  groupSnapshot: groupMembershipSnapshot,
  runtimeFetch: tenantRuntimeFetch,
};

export async function getMemberOnboarding(
  input: Identity,
  admin = supabaseAdmin(),
): Promise<MemberOnboardingRow | null> {
  const { data, error } = await admin
    .from("member_onboardings")
    .select("*")
    .eq("tenant_id", input.tenantId)
    .eq("user_id", input.userId)
    .maybeSingle();
  if (error) throw new OnboardingSetupError("onboarding_storage_unavailable");
  return data as MemberOnboardingRow | null;
}

/**
 * Explicitly authorized setup for one authenticated member. A durable lease
 * coordinates requests; stable resource identities make an expired worker's
 * in-flight writes harmless. Every retry is create-only and preserves edits.
 * A busy/error result remains renderable and can be retried by the caller.
 */
export async function ensureMemberOnboarding(
  input: Identity & { locale: Locale },
  dependencies: SetupDependencies = DEFAULT_DEPENDENCIES,
): Promise<MemberOnboardingRow> {
  if (!Object.hasOwn(ONBOARDING_COPY, input.locale))
    throw new OnboardingSetupError("invalid_locale");
  const admin = dependencies.admin();
  const readState = () => getMemberOnboarding(input, admin);
  const { data: member, error: membershipError } = await admin
    .from("tenant_members")
    .select("user_id")
    .eq("tenant_id", input.tenantId)
    .eq("user_id", input.userId)
    .maybeSingle();
  if (membershipError || !member)
    throw new OnboardingSetupError("membership_required");

  // The unique tenant/member key arbitrates the first request. Reserve IDs in
  // the same durable insert, BEFORE creating anything they will reference.
  const { error: reservationError } = await admin
    .from("member_onboardings")
    .upsert(
      {
        id: randomUUID(),
        tenant_id: input.tenantId,
        user_id: input.userId,
        locale: input.locale,
        channel_id: randomUUID(),
        project_id: randomUUID(),
        setup_state: "pending",
        step: "welcome",
      },
      { onConflict: "tenant_id,user_id", ignoreDuplicates: true },
    );
  if (reservationError)
    throw new OnboardingSetupError("onboarding_storage_unavailable");
  let row = await readState();
  if (!row) throw new OnboardingSetupError("onboarding_storage_unavailable");
  if (row.setup_state === "ready") return row;

  const leaseToken = randomUUID();
  const at = new Date();
  const { data: claimed, error: claimError } = await admin
    .from("member_onboardings")
    .update({
      setup_state: "preparing",
      lease_token: leaseToken,
      lease_until: new Date(at.getTime() + LEASE_MS).toISOString(),
      error_code: null,
    })
    .eq("id", row.id)
    .eq("tenant_id", input.tenantId)
    .eq("user_id", input.userId)
    .neq("setup_state", "ready")
    .or(`lease_until.is.null,lease_until.lt.${at.toISOString()}`)
    .select("*")
    .maybeSingle();
  if (claimError)
    throw new OnboardingSetupError("onboarding_storage_unavailable");
  if (!claimed) return (await readState()) ?? row;
  row = claimed as MemberOnboardingRow;
  const onboardingId = row.id;
  const updateOwned = async (
    patch: Record<string, unknown>,
  ): Promise<MemberOnboardingRow> => {
    const now = new Date();
    const { data, error } = await admin
      .from("member_onboardings")
      .update({
        ...patch,
        lease_until: new Date(now.getTime() + LEASE_MS).toISOString(),
      })
      .eq("id", onboardingId)
      .eq("tenant_id", input.tenantId)
      .eq("user_id", input.userId)
      .eq("lease_token", leaseToken)
      .gt("lease_until", now.toISOString())
      .select("*")
      .maybeSingle();
    if (error) throw new OnboardingSetupError("onboarding_storage_unavailable");
    if (!data) throw new OnboardingSetupError("onboarding_lease_lost");
    return data as MemberOnboardingRow;
  };
  const renewLease = async () => {
    row = await updateOwned({});
  };
  const checked = (error: { message: string } | null, code: string) => {
    if (error) throw new OnboardingSetupError(code);
  };

  try {
    await renewLease();
    const managers = await dependencies.ensureManagers(
      input.tenantId,
      input.userId,
      row.locale,
      { createMissingOnly: true },
    );
    const am = managers.find((agent) =>
      [
        agentManagerSlug(input.userId),
        legacyAgentManagerSlug(input.userId),
      ].includes(agent.slug),
    );
    const pm = managers.find(
      (agent) => agent.slug === projectManagerSlug(input.userId),
    );
    if (!am || !pm)
      throw new OnboardingSetupError("member_managers_unavailable");
    if (
      (row.agent_manager_slug && row.agent_manager_slug !== am.slug) ||
      (row.project_manager_slug && row.project_manager_slug !== pm.slug)
    ) {
      throw new OnboardingSetupError("member_managers_changed");
    }
    row = await updateOwned({
      agent_manager_slug: am.slug,
      project_manager_slug: pm.slug,
      channel_id: row.channel_id ?? randomUUID(),
      project_id: row.project_id ?? randomUUID(),
    });
    const channelId = row.channel_id!;
    const projectId = row.project_id!;
    const copy = ONBOARDING_COPY[row.locale];

    await renewLease();
    const { error: groupError } = await admin.from("feed_channels").upsert(
      {
        id: channelId,
        tenant_id: input.tenantId,
        created_by: input.userId,
        slug: `welcome-${row.id}`,
        name: copy.groupName,
        purpose: copy.groupPurpose,
        visibility: "members",
        onboarding_owner_user_id: input.userId,
      },
      { onConflict: "id", ignoreDuplicates: true },
    );
    checked(groupError, "welcome_group_create_failed");
    await renewLease();
    const { error: rosterError } = await admin
      .from("feed_channel_members")
      .upsert(
        [
          {
            tenant_id: input.tenantId,
            channel_id: channelId,
            member_kind: "user",
            user_id: input.userId,
            agent_slug: null,
            role: "manager",
          },
          {
            tenant_id: input.tenantId,
            channel_id: channelId,
            member_kind: "agent",
            user_id: null,
            agent_slug: am.slug,
            role: "member",
          },
          {
            tenant_id: input.tenantId,
            channel_id: channelId,
            member_kind: "agent",
            user_id: null,
            agent_slug: pm.slug,
            role: "member",
          },
        ],
        {
          onConflict: "channel_id,member_kind,member_key",
          ignoreDuplicates: true,
        },
      );
    checked(rosterError, "welcome_group_members_failed");

    await renewLease();
    const { error: projectError } = await admin.from("task_projects").upsert(
      {
        id: projectId,
        tenant_id: input.tenantId,
        created_by: input.userId,
        name: copy.projectName,
        description: copy.projectDescription,
        icon: "🎉",
      },
      { onConflict: "id", ignoreDuplicates: true },
    );
    checked(projectError, "welcome_project_create_failed");
    await renewLease();
    const { error: projectMembersError } = await admin
      .from("project_members")
      .upsert(
        [
          {
            tenant_id: input.tenantId,
            project_id: projectId,
            member_kind: "user",
            user_id: input.userId,
            agent_slug: null,
            role: "owner",
          },
          {
            tenant_id: input.tenantId,
            project_id: projectId,
            member_kind: "agent",
            user_id: null,
            agent_slug: pm.slug,
            role: "contributor",
          },
          {
            tenant_id: input.tenantId,
            project_id: projectId,
            member_kind: "agent",
            user_id: null,
            agent_slug: am.slug,
            role: "viewer",
          },
        ],
        {
          onConflict: "project_id,member_kind,member_key",
          ignoreDuplicates: true,
        },
      );
    checked(projectMembersError, "welcome_project_members_failed");
    await renewLease();
    if (
      !(await dependencies.ensureTopic(
        admin,
        input.tenantId,
        projectId,
        input.userId,
      ))
    ) {
      throw new OnboardingSetupError("welcome_project_topic_failed");
    }
    const tableId = await dependencies.seedProject({
      tenantId: input.tenantId,
      projectId,
      locale: row.locale,
      renewLease,
    });
    row = await updateOwned({ table_id: tableId });

    await renewLease();
    const { data: author, error: authorError } = await admin
      .from("agents")
      .select("id")
      .eq("tenant_id", input.tenantId)
      .eq("slug", am.slug)
      .eq("owner_user_id", input.userId)
      .eq("run_visibility", "private")
      .maybeSingle();
    if (authorError || !author)
      throw new OnboardingSetupError("member_managers_unavailable");
    const readyRefs = memberOnboardingResources({
      ...row,
      setup_state: "ready",
    });
    const { error: messageError } = await admin.from("feed_messages").upsert(
      {
        tenant_id: input.tenantId,
        channel_id: channelId,
        agent_id: author.id,
        author_id: null,
        body: groupWelcomeBody(row.locale, {
          agentManagerSlug: am.slug,
          projectManagerSlug: pm.slug,
        }),
        onboarding_key: "welcome-v1",
        resource_refs: readyRefs as unknown as Json,
      },
      { onConflict: "channel_id,onboarding_key", ignoreDuplicates: true },
    );
    checked(messageError, "welcome_message_failed");
    const { error: touchError } = await admin
      .from("feed_channels")
      .update({ last_message_at: new Date().toISOString() })
      .eq("id", channelId)
      .eq("tenant_id", input.tenantId)
      .is("last_message_at", null);
    checked(touchError, "welcome_group_update_failed");
    await renewLease();
    // Ordinary membership changes sync best-effort. Setup must know the two
    // managers can use these resources on their first turn, so require both
    // complete snapshots to be acknowledged before declaring readiness.
    const slugs = [am.slug, pm.slug];
    const { data: memberships, error: membershipsError } = await admin
      .from("project_members")
      .select("agent_slug, project_id, role, task_projects!inner(archived_at)")
      .eq("tenant_id", input.tenantId)
      .eq("member_kind", "agent")
      .is("task_projects.archived_at", null)
      .in("agent_slug", slugs);
    checked(membershipsError, "member_access_sync_failed");
    const projectPayload = {
      agents: slugs.map((agent_slug) => ({
        agent_slug,
        memberships: (memberships ?? [])
          .filter((member) => member.agent_slug === agent_slug)
          .map(({ project_id, role }) => ({ project_id, role })),
      })),
    };
    const groupPayload = groupMembershipPayload(
      await dependencies.groupSnapshot(input.tenantId, slugs),
    );
    if (
      groupPayload.agents.some((agent) => !agent.group_ids.includes(channelId))
    ) {
      throw new OnboardingSetupError("member_access_sync_failed");
    }
    for (const [path, payload] of [
      ["/v1/project-membership/sync", projectPayload],
      ["/v1/group-membership/sync", groupPayload],
    ] as const) {
      await renewLease();
      const { response } = await dependencies.runtimeFetch(
        input.tenantId,
        path,
        {
          method: "POST",
          body: JSON.stringify(payload),
          passive: false,
          signal: AbortSignal.timeout(30_000),
        },
      );
      await response.body?.cancel().catch(() => undefined);
      if (!response.ok)
        throw new OnboardingSetupError("member_access_sync_failed");
    }
    await renewLease();
    const { data: ready, error: readyError } = await admin
      .from("member_onboardings")
      .update({
        setup_state: "ready",
        lease_token: null,
        lease_until: null,
        error_code: null,
      })
      .eq("id", onboardingId)
      .eq("tenant_id", input.tenantId)
      .eq("user_id", input.userId)
      .eq("lease_token", leaseToken)
      .gt("lease_until", new Date().toISOString())
      .select("*")
      .maybeSingle();
    checked(readyError, "onboarding_storage_unavailable");
    if (!ready) throw new OnboardingSetupError("onboarding_lease_lost");
    return ready as MemberOnboardingRow;
  } catch (error) {
    // Never store raw provider/SQL errors in member-visible state. A worker
    // that lost its lease cannot clobber the new worker's progress or error.
    const code =
      error instanceof OnboardingSetupError
        ? error.code
        : error instanceof Error &&
            error.message === "personal_managers_required"
          ? error.message
          : "onboarding_setup_failed";
    if (code !== "onboarding_lease_lost") {
      await admin
        .from("member_onboardings")
        .update({
          setup_state: "error",
          error_code: code,
          lease_token: null,
          lease_until: null,
        })
        .eq("id", onboardingId)
        .eq("tenant_id", input.tenantId)
        .eq("user_id", input.userId)
        .eq("lease_token", leaseToken);
    }
    return (await readState()) ?? row;
  }
}

export { memberOnboardingResources } from "./types";
