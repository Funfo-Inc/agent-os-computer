import assert from "node:assert/strict";
import { test } from "node:test";
import type { MentionDirectory } from "@/components/shell/types";
import {
  agentManagerSlug,
  legacyAgentManagerSlug,
  projectManagerSlug,
} from "@/lib/mastra/agent-slugs";
import { personalGroupDefaultRecipient } from "./group-recipient";

const owner = "00000000-0000-4000-8000-000000000001";
const agent = (slug: string): MentionDirectory["agents"][number] =>
  ({ agentId: slug, slug, name: slug, description: null, role: "contributor" });
const personal = { onboarding_owner_user_id: owner };

test("the personal group starts on the member's own Agent Manager, current or legacy slug", () => {
  for (const manager of [agentManagerSlug(owner), legacyAgentManagerSlug(owner)]) {
    const agents = [agent(projectManagerSlug(owner)), agent(manager)];
    assert.deepEqual(personalGroupDefaultRecipient(personal, owner, agents), { kind: "agent", ref: manager });
  }
});

test("no default anywhere else: other groups, other people, or a manager not in the roster", () => {
  const agents = [agent(agentManagerSlug(owner)), agent(projectManagerSlug(owner))];
  assert.equal(personalGroupDefaultRecipient({ onboarding_owner_user_id: null }, owner, agents), null);
  assert.equal(personalGroupDefaultRecipient({}, owner, agents), null);
  assert.equal(personalGroupDefaultRecipient(personal, "someone-else", agents), null);
  assert.equal(personalGroupDefaultRecipient(personal, null, agents), null);
  assert.equal(personalGroupDefaultRecipient(personal, owner, [agent(projectManagerSlug(owner))]), null);
  assert.equal(personalGroupDefaultRecipient(personal, owner, [agent("agent-manager")]), null);
});
