import { currentTenant } from "@/lib/api/current-tenant";
import { isGithubRepository } from "@/lib/chat/coding-repository";
import { getSessionAccess } from "@/lib/chat/session-access";
import { resolveWorkspaceThreadId } from "@/lib/chat/workspace-thread-id";
import { pullRequestStates } from "@/lib/github/pull-request-states";
import { macCodingWorktrees } from "@/lib/local/coding-folder";
import { isLocalEdition } from "@/lib/local-edition";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(_request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const tenant = await currentTenant();
  if (!tenant.ok) return Response.json({ error: tenant.error }, { status: tenant.status, headers });
  const { sessionId } = await params;
  if (!resolveWorkspaceThreadId(sessionId)) return new Response(null, { status: 400, headers });
  const admin = supabaseAdmin();
  const result = await getSessionAccess(admin, {
    sessionId, userId: tenant.userId, tenantId: tenant.tenantId, tenantRole: tenant.role, allowOwnerHistory: true,
  });
  if (!result.ok) return new Response(null, { status: result.status, headers });
  const access = result.access;
  if (access.channelPlatform || access.runSurface || !access.ownerUserId) return new Response(null, { status: 404, headers });
  // A history reader can see the transcript. Only the chat's participants can see its files.
  let workspacePerson: string | null = null;
  if (access.role !== "reader") {
    workspacePerson = access.ownerUserId === tenant.userId ? tenant.userEmail
      : (await admin.auth.admin.getUserById(access.ownerUserId)).data.user?.email ?? null;
    workspacePerson ??= access.ownerUserId;
  }
  // The Mac app: the worktrees of a picked folder this chat's runs started in,
  // as the Mac app wrote them down when each started (names and what each has
  // checked out, never a path). Like the chat's files, only for its participants.
  const onMac = isLocalEdition() && access.role !== "reader"
    ? macCodingWorktrees({ agentSlug: access.agentSlug, threadId: sessionId.toLowerCase() }).catch(() => [])
    : Promise.resolve([]);
  // The repositories and pull requests under a coding chat are extras: an agent
  // computer that is busy or unreachable leaves them out (204), like any answer
  // that isn't ok. A slow one used to escape as a 500 and reach Sentry (one agent
  // computer, 2026-12-09, Ada's chats while she rendered video frames).
  const info = await tenantRuntimeFetch(tenant.tenantId, "/admin/coding/thread-info", {
    method: "POST", passive: true, signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ threadId: sessionId, resourceId: access.memoryResourceId, agentSlug: access.agentSlug, workspacePerson, title: access.title }),
  }).then(async ({ response }) => response.ok
    ? await response.json() as { repositories?: unknown; pullRequests?: unknown; worktrees?: unknown }
    : null).catch((error: unknown) => {
    // Kept in the logs: a computer that can't answer a small read in 8 s is
    // stalling, and nothing else records it (docs/observability.md).
    console.warn(`[coding-info] the agent computer did not answer for tenant ${tenant.tenantId}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  });
  if (!info) return new Response(null, { status: 204, headers });
  const macTrees = await onMac;
  if (macTrees.length > 0) {
    info.worktrees = [
      ...macTrees.map(({ name, branch, commit }) => ({ path: name, onMac: true, ...(branch ? { branch } : { commit }) })),
      ...(Array.isArray(info.worktrees) ? info.worktrees : []),
    ];
  }
  if (Array.isArray(info.pullRequests)) {
    // "PR #12" with no repository named belongs to the chat's repository when it has only one.
    const repositories = Array.isArray(info.repositories) ? info.repositories.filter(isGithubRepository) : [];
    const only = new Set(repositories.map((repo) => repo.toLowerCase())).size === 1 ? repositories[0]! : null;
    const pulls = (info.pullRequests as { repository?: unknown; number?: unknown }[]).map((pull) => ({
      ...pull,
      repository: isGithubRepository(pull?.repository) ? pull.repository : only,
    }));
    // Where a pull request stands is read with someone's GitHub sign-in, so only the
    // chat's participants get it, like its worktrees.
    const states = access.role === "reader" ? [] : await pullRequestStates(
      { tenantId: tenant.tenantId, agentId: access.agentId, userId: tenant.userId },
      pulls.flatMap((pull) => isGithubRepository(pull.repository) && typeof pull.number === "number"
        ? [{ repository: pull.repository, number: pull.number }] : []),
    ).catch(() => []);
    info.pullRequests = pulls.map((pull) => ({
      ...pull,
      state: states.find((s) => s.number === pull.number
        && s.repository.toLowerCase() === (pull.repository as string | null)?.toLowerCase())?.state ?? null,
    }));
  }
  return Response.json(info, { headers });
}
