import assert from "node:assert/strict";
import test from "node:test";

import { groupAgentsByOwner, ownerLabel, type OwnerProfile } from "./agent-candidate-groups";

const WEI: OwnerProfile = { userId: "u-wei", name: "Wei", avatarUrl: null };
const KAWA: OwnerProfile = { userId: "u-kawa", name: null, email: "kawahara@example.com", avatarUrl: null };
const OWNERS = new Map([WEI, KAWA].map((owner) => [owner.userId, owner]));

const agent = (
  slug: string,
  opts: { owner?: string | null; shared?: boolean; mine?: boolean } = {},
) => ({
  slug,
  ownerUserId: opts.owner ?? null,
  shared: opts.shared ?? false,
  isOwner: opts.mine ?? false,
});

test("groups run own → agent computer → each owner by name → unknown", () => {
  const groups = groupAgentsByOwner(
    [
      agent("pm-wei", { owner: "u-wei", mine: true }),
      agent("administrator", { owner: "u-wei", shared: true }),
      agent("pm-kawa", { owner: "u-kawa" }),
      agent("am-kawa", { owner: "u-kawa" }),
      agent("orphan", { owner: "u-gone" }),
      agent("ownerless"),
      agent("am-wei", { owner: "u-wei", mine: true }),
    ],
    OWNERS,
  );
  assert.deepEqual(
    groups.map((group) => [group.kind, group.owner?.userId ?? null, group.agents.map((a) => a.slug)]),
    [
      ["own", null, ["pm-wei", "am-wei"]],
      ["workspace", null, ["administrator"]],
      ["owner", "u-kawa", ["pm-kawa", "am-kawa"]],
      ["other", null, ["orphan", "ownerless"]],
    ],
  );
});

test("a shared agent is the agent computer's even when the caller owns it", () => {
  const [group] = groupAgentsByOwner([agent("specialist", { owner: "u-wei", shared: true, mine: true })], OWNERS);
  assert.equal(group.kind, "workspace");
});

test("owner groups sort by display label and keep the agents' order", () => {
  const owners = new Map<string, OwnerProfile>([
    ["u-z", { userId: "u-z", name: "Zoe", avatarUrl: null }],
    ["u-a", { userId: "u-a", name: "Aki", avatarUrl: null }],
  ]);
  const groups = groupAgentsByOwner(
    [agent("z2", { owner: "u-z" }), agent("a1", { owner: "u-a" }), agent("z1", { owner: "u-z" })],
    owners,
  );
  assert.deepEqual(
    groups.map((group) => [group.owner?.name, group.agents.map((a) => a.slug)]),
    [
      ["Aki", ["a1"]],
      ["Zoe", ["z2", "z1"]],
    ],
  );
});

test("empty groups are omitted", () => {
  assert.deepEqual(groupAgentsByOwner([], OWNERS), []);
  const groups = groupAgentsByOwner([agent("x", { owner: "u-wei" })], OWNERS);
  assert.deepEqual(groups.map((group) => group.key), ["owner:u-wei"]);
});

test("ownerLabel falls back from name to email to an id stub", () => {
  assert.equal(ownerLabel(WEI), "Wei");
  assert.equal(ownerLabel(KAWA), "kawahara@example.com");
  assert.equal(ownerLabel({ userId: "0123456789abcdef", name: " ", avatarUrl: null }), "01234567");
});
