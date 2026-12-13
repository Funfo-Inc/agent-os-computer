import "server-only";

import {
  MAX_AGENTS_PER_DISCUSSION_MESSAGE,
  type DiscussionMentionAgent,
  type DiscussionReplyOrigin,
  type DiscussionRunRequestBase,
} from "@/lib/discussion/agent-runs";
import { canDispatchFromDepth } from "@/lib/discussion/mention-chain";
import {
  directoryNameMap,
  loadProjectDirectory,
  runnableMentionAgents,
  type MentionableAgent,
  type ProjectDirectory,
} from "@/lib/projects/directory";
import { mentionedAgentSlugs, normalizeAgentMentions } from "@/lib/projects/mentions";
import type { supabaseAdmin } from "@/lib/supabase/server";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * `@agent` inside an agent's own reply, on the project surfaces (a page,
 * table or app channel, a Project topic): the agent hands part of the
 * conversation to a colleague, and the colleague answers in the same
 * discussion — the hand-off a person would otherwise have to type.
 *
 * Shared by `artifact-agent-runs.ts` and `topic-agent-runs.ts`, whose
 * `postReply` calls it BEFORE inserting the row: the mentions that will
 * actually wake someone are tokenized (so they render as chips and the server
 * can read them back), and the same gates the human send route applies
 * decide who that is — project membership (the directory), the requesting
 * person's run access, the per-message cap — plus the two that are specific
 * to an agent author: it cannot wake itself, and its reply may only chain up
 * to `MAX_AGENT_MENTION_HOPS` (`mention-chain.ts`).
 *
 * A mention that clears none of that stays plain text. That is deliberate,
 * and it is the rule `normalizeEveryoneMentions` set: a chip promises a
 * delivery, so an inert `@` must not get one.
 */
export type ResolvedAgentReply = {
  /** The body to store: the mentions that will wake an agent are tokens. */
  body: string;
  /** The agents the reply wakes, already gated and capped. */
  wake: MentionableAgent[];
  directory: ProjectDirectory;
  /** `user:<id>` / `agent:<slug>` → display name, for previews and kickoffs. */
  names: Map<string, string>;
};

export async function resolveAgentReplyMentions(
  admin: SupabaseAdmin,
  input: {
    tenantId: string;
    projectId: string;
    body: string;
    origin: DiscussionReplyOrigin | undefined;
  },
): Promise<ResolvedAgentReply> {
  const directory = await loadProjectDirectory(admin, input.tenantId, input.projectId).catch(
    () => ({ people: [], agents: [] }) satisfies ProjectDirectory,
  );
  const names = directoryNameMap(directory);
  const inert: ResolvedAgentReply = { body: input.body, wake: [], directory, names };

  const origin = input.origin;
  // No origin: the engine's own status note. No requesting person: nobody's
  // run access backs a dispatch (delegated, never granted — the same rule as
  // the feed's tool posts). At the chain cap: this reply is the end of the
  // line.
  if (!origin || !origin.requestedByUserId || !canDispatchFromDepth(origin.mentionDepth)) {
    return inert;
  }
  // Self-mentions are inert — an agent cannot wake itself.
  const peers = directory.agents.filter((agent) => agent.slug !== origin.author.slug);
  if (peers.length === 0) return inert;

  // Probe with every peer to learn who was named (typed `@slug`/`@Name` or an
  // explicit token), then tokenize the ORIGINAL body against only those who
  // will run — so a name that fails the run-access gate keeps its plain text.
  const probe = normalizeAgentMentions(input.body, peers);
  const candidates = mentionedAgentSlugs(probe)
    .map((slug) => peers.find((agent) => agent.slug === slug))
    .filter((agent): agent is MentionableAgent => Boolean(agent));
  if (candidates.length === 0) return inert;

  // Cap AFTER the runnable filter, so an inert mention never consumes a slot.
  const wake = (
    await runnableMentionAgents(candidates, input.tenantId, origin.requestedByUserId)
  ).slice(0, MAX_AGENTS_PER_DISCUSSION_MESSAGE);
  if (wake.length === 0) return inert;

  return { body: normalizeAgentMentions(input.body, wake), wake, directory, names };
}

/**
 * The agents a mentioned agent may bring in: the project's other agent
 * members. Listed in its kickoff prompt (`peerMentionLines`).
 */
export function mentionPeers(
  directory: ProjectDirectory,
  excludeSlug: string,
): DiscussionMentionAgent[] {
  return directory.agents
    .filter((agent) => agent.slug !== excludeSlug)
    .map((agent) => ({ id: agent.agentId, slug: agent.slug, name: agent.name }));
}

/**
 * One run request per agent the reply wakes, minus the surface-specific
 * fields (the caller spreads its anchor in). The reply is the mentioning
 * message; its author is the posting agent, whose name the kickoff's
 * "{author} wrote:" line carries; the run access backing the dispatch is
 * still the person who started the chain.
 */
export function chainedRunRequests(input: {
  admin: SupabaseAdmin;
  tenantId: string;
  reply: { id: string; body: string; created_at: string; parent_id: string | null };
  origin: DiscussionReplyOrigin;
  resolved: ResolvedAgentReply;
}): DiscussionRunRequestBase[] {
  const { admin, tenantId, reply, origin, resolved } = input;
  return resolved.wake.map((agent) => ({
    admin,
    tenantId,
    message: { id: reply.id, body: reply.body, created_at: reply.created_at },
    threadRootId: reply.parent_id ?? reply.id,
    // A channel-level reply is answered in the channel; a reply inside a
    // thread is answered in that thread — same placement as a human's mention.
    replyParentId: reply.parent_id,
    agent: { id: agent.agentId, slug: agent.slug, name: agent.name },
    requestedByUserId: origin.requestedByUserId,
    requestedByEmail: null,
    requestedByName: origin.author.name,
    locale: origin.locale,
    names: resolved.names,
    mentionDepth: origin.mentionDepth + 1,
    peers: mentionPeers(resolved.directory, agent.slug),
  }));
}

export async function loadProjectName(admin: SupabaseAdmin, projectId: string): Promise<string> {
  const { data } = await admin.from("task_projects").select("name").eq("id", projectId).maybeSingle();
  return (data as { name?: string } | null)?.name ?? "";
}
