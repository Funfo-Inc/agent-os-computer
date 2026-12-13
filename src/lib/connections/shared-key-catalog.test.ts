import assert from "node:assert/strict";
import { test } from "node:test";

import { memberVisibleRuntimeSecrets } from "@/lib/api/runtime-secret-keys";
import { RUNTIME_KEY_USAGE } from "@/lib/models/provider-keys";

import {
  SHARED_KEY_CATALOG,
  SHARED_KEY_IDS,
  agentsUsingSharedKey,
  buildSharedKeyViews,
  chatAudienceFor,
  defaultSharedKeyWho,
  planSharedKeyChange,
  sharedKeyIdForProvider,
  type SharedKeyAccessAgent,
  type SharedKeyStoredPolicy,
} from "./shared-key-catalog";

const agent = (slug: string, owner: string, toolNames: string[] = []): SharedKeyAccessAgent => ({
  slug,
  name: slug,
  ownerUserId: owner,
  ownerName: owner,
  chat: { kind: "owner" },
  toolNames,
});

const rina = agent("rina", "hana", ["aws_pull_auth"]);
const dex = agent("dex", "ken", ["aws_pull_auth"]);
const cody = agent("cody", "mio", ["aws_pull_auth"]);
const fumi = agent("fumi", "mio");
const agents = [rina, dex, cody, fumi];
// Dex holds its own AWS key.
const secretNames = new Set(["AWS_ACCESS_KEY_ID", "AWS_ACCESS_KEY_ID__DEX"]);

const policy: SharedKeyStoredPolicy = {
  aws: { who: "approval", access: { rina: "approved", cody: "asked" } },
};

function views(viewerId: string, canManage: boolean) {
  return buildSharedKeyViews({ policy, agents, secretNames, viewerId, canManage });
}

test("every shared key's provider matches the provider-key catalog the page groups by", () => {
  const providers = new Set(RUNTIME_KEY_USAGE.map((usage) => usage.provider));
  for (const id of SHARED_KEY_IDS) {
    assert.ok(providers.has(SHARED_KEY_CATALOG[id].provider), `${id} has no provider rows`);
    assert.equal(sharedKeyIdForProvider(SHARED_KEY_CATALOG[id].provider), id);
  }
  for (const provider of providers) {
    assert.ok(sharedKeyIdForProvider(provider), `${provider} isn't covered by a shared key`);
  }
});

test("staged keys start by approval, server-side keys open", () => {
  assert.equal(defaultSharedKeyWho("aws"), "approval");
  assert.equal(defaultSharedKeyWho("salesforce"), "approval");
  assert.equal(defaultSharedKeyWho("openai"), "all");
  assert.equal(defaultSharedKeyWho("exa"), "all");
});

test("an approver sees everyone with the tool, requests first", () => {
  const view = views("hana", true).aws;
  assert.equal(view.who, "approval");
  assert.equal(view.asking, 1);
  assert.deepEqual(
    view.agents.map((row) => [row.slug, row.state]),
    [
      ["cody", "asked"],
      ["rina", "approved"],
      ["dex", "own"],
    ],
  );
});

test("a member sees only their own agents, and only their own requests", () => {
  const mine = views("mio", false).aws;
  assert.deepEqual(mine.agents.map((row) => row.slug), ["cody"]);
  assert.equal(mine.asking, 1);
  const other = buildSharedKeyViews({
    policy,
    agents,
    secretNames,
    viewerId: "hana",
    canManage: false,
  }).aws;
  assert.deepEqual(other.agents.map((row) => row.slug), ["rina"]);
  assert.equal(other.asking, 0, "someone else's request isn't their business");
});

test("a key on All agents reads as open, and a server-side key lists every agent", () => {
  const openai = views("hana", true).openai;
  assert.equal(openai.who, "all");
  assert.deepEqual(openai.agents.map((row) => row.state), ["open", "open", "open", "open"]);
  assert.equal(openai.agents.length, agents.length, "one left off could never be approved");
});

test("an agent that lost the tool stays listed while it holds an approval", () => {
  const view = buildSharedKeyViews({
    policy: { aws: { who: "approval", access: { fumi: "approved" } } },
    agents,
    secretNames,
    viewerId: "hana",
    canManage: true,
  }).aws;
  assert.ok(view.agents.some((row) => row.slug === "fumi" && row.state === "approved"));
});

test("Keep them approved keeps who the key reaches, not who has their own", () => {
  assert.deepEqual(agentsUsingSharedKey("aws", agents, secretNames), ["rina", "cody"]);
  assert.deepEqual(agentsUsingSharedKey("openai", agents, secretNames), ["rina", "dex", "cody", "fumi"]);
});

test("chat audience", () => {
  assert.deepEqual(chatAudienceFor("public", 3), { kind: "everyone" });
  assert.deepEqual(chatAudienceFor("private", 0), { kind: "owner" });
  assert.deepEqual(chatAudienceFor("private", 2), { kind: "some", others: 2 });
});

const plan = (
  body: Record<string, unknown>,
  who: { userId: string; canManage: boolean },
  stored: SharedKeyStoredPolicy = policy,
) => planSharedKeyChange({ body, agents, secretNames, policy: stored, ...who });

const owner = { userId: "hana", canManage: true };
const mio = { userId: "mio", canManage: false };

test("only an owner or admin can switch a key", () => {
  const body = { action: "set-who", key: "aws", who: "all" };
  assert.deepEqual(plan(body, owner), {
    kind: "put",
    change: { action: "set-who", key: "aws", who: "all" },
  });
  assert.equal(plan(body, mio).kind, "error");
  const refused = plan(body, mio);
  assert.ok(refused.kind === "error" && refused.status === 403);
});

test("tightening keeps current users on request, and starts empty otherwise", () => {
  assert.deepEqual(plan({ action: "set-who", key: "openai", who: "approval", keep: "keep" }, owner), {
    kind: "put",
    change: { action: "set-who", key: "openai", who: "approval", approve: ["rina", "dex", "cody", "fumi"] },
  });
  assert.deepEqual(plan({ action: "set-who", key: "openai", who: "approval", keep: "none" }, owner), {
    kind: "put",
    change: { action: "set-who", key: "openai", who: "approval", approve: [] },
  });
});

test("a member can't approve anyone, not even their own agent", () => {
  for (const state of ["approved", "none"]) {
    const result = plan({ action: "set-agent", key: "aws", agent: "cody", state }, mio);
    assert.ok(result.kind === "error" && result.status === 403, state);
  }
});

test("an owner or admin can approve or remove any agent", () => {
  assert.deepEqual(plan({ action: "set-agent", key: "aws", agent: "cody", state: "approved" }, owner), {
    kind: "put",
    change: { action: "set-agent", key: "aws", agent: "cody", state: "approved" },
  });
  assert.deepEqual(plan({ action: "set-agent", key: "aws", agent: "rina", state: "none" }, owner), {
    kind: "put",
    change: { action: "set-agent", key: "aws", agent: "rina", state: "none" },
  });
});

test("only the agent's owner can ask, and an admin can't ask for someone else's agent", () => {
  const stored: SharedKeyStoredPolicy = { aws: { who: "approval", access: {} } };
  assert.deepEqual(plan({ action: "set-agent", key: "aws", agent: "cody", state: "asked" }, mio, stored), {
    kind: "put",
    change: { action: "set-agent", key: "aws", agent: "cody", state: "asked" },
  });
  for (const who of [owner, { userId: "ken", canManage: false }]) {
    const result = plan({ action: "set-agent", key: "aws", agent: "cody", state: "asked" }, who, stored);
    assert.ok(result.kind === "error" && result.status === 403);
  }
});

test("asking can't downgrade an approval or be made on an open key", () => {
  const approved: SharedKeyStoredPolicy = { aws: { who: "approval", access: { cody: "approved" } } };
  assert.deepEqual(plan({ action: "set-agent", key: "aws", agent: "cody", state: "asked" }, mio, approved), {
    kind: "noop",
  });
  const open = plan({ action: "set-agent", key: "openai", agent: "cody", state: "asked" }, mio);
  assert.ok(open.kind === "error" && open.status === 409);
});

test("cancelling only ends a request, never an approval", () => {
  assert.deepEqual(plan({ action: "set-agent", key: "aws", agent: "cody", state: "cancel" }, mio), {
    kind: "put",
    change: { action: "set-agent", key: "aws", agent: "cody", state: "none" },
  });
  const approved: SharedKeyStoredPolicy = { aws: { who: "approval", access: { cody: "approved" } } };
  assert.deepEqual(plan({ action: "set-agent", key: "aws", agent: "cody", state: "cancel" }, mio, approved), {
    kind: "noop",
  });
});

test("a bad request is refused", () => {
  assert.equal(plan({ action: "set-who", key: "nope", who: "all" }, owner).kind, "error");
  assert.equal(plan({ action: "explode", key: "aws" }, owner).kind, "error");
  assert.equal(plan({ action: "set-who", key: "aws", who: "some" }, owner).kind, "error");
  const unknown = plan({ action: "set-agent", key: "aws", agent: "ghost", state: "approved" }, owner);
  assert.ok(unknown.kind === "error" && unknown.status === 404);
});

test("members can read shared key status but nothing private through the secrets route", () => {
  const row = (namespace: string, key: string, extra: Record<string, unknown> = {}) => ({
    namespace,
    key,
    masked: "abcd****wxyz",
    length: 20,
    updatedAt: "2026-11-05",
    ...extra,
  });
  const shared = row("llm", "OPENAI_API_KEY");
  const ownKey = row("llm", "EXA_API_KEY__RINA");
  const signIn = row("browser", "BROWSER_META__RINA__BANK", { value: '{"username":"hana@example.com"}' });
  const channel = row("imessage", "PHOTON_PROJECT_SECRET__MORI");
  const listing = {
    secrets: [shared, ownKey, signIn, channel],
    namespaces: {
      llm: { secrets: [shared, ownKey] },
      browser: { secrets: [signIn] },
      imessage: { secrets: [channel] },
    },
  };
  const visible = memberVisibleRuntimeSecrets(listing);
  assert.deepEqual(visible.secrets?.map((entry) => entry.key), ["OPENAI_API_KEY", "EXA_API_KEY__RINA"]);
  assert.equal(visible.secrets?.[0].masked, "abcd****wxyz", "a shared key keeps its hint");
  assert.equal(visible.secrets?.[1].masked, "", "someone's own key keeps only its name");
  assert.deepEqual(Object.keys(visible.namespaces ?? {}), ["llm", "catalog"]);
  assert.doesNotMatch(JSON.stringify(visible), /hana@example.com|PHOTON|BROWSER/);
});
