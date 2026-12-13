import type { FeedChannel, MentionDirectory } from "@/components/shell/types";
import type { RecipientPreference } from "@/lib/discussion/recipient-preference";

// An Agent Manager's slug is `agent-manager-<hash>`, or `assistant-<hash>` for
// members seeded before the rename. The hash helper lives in
// `src/lib/mastra/agent-slugs.ts`, which needs Node's crypto, so the browser
// recognizes the shape instead; the test pins it to the real generator.
const AGENT_MANAGER_SLUG = /^(agent-manager|assistant)-[a-z0-9]+$/i;

/**
 * Who a group composer addresses when this member has never chosen anyone
 * there: their own Agent Manager in their personal welcome group, and nobody
 * in any other group — a group is quiet until someone is named.
 */
export function personalGroupDefaultRecipient(
  channel: Pick<FeedChannel, "onboarding_owner_user_id">,
  callerUserId: string | null,
  agents: MentionDirectory["agents"],
): RecipientPreference | null {
  if (!callerUserId || channel.onboarding_owner_user_id !== callerUserId) return null;
  const manager = agents.find((agent) => AGENT_MANAGER_SLUG.test(agent.slug));
  return manager ? { kind: "agent", ref: manager.slug } : null;
}
