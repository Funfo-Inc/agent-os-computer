import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";

import { agentAwsHome, agentSupabaseHome } from "./config.js";
import { humanizeChannelError } from "./channel-error-copy.js";
import { isSecretSetForAgent, listRuntimeSecretStatuses } from "./secrets.js";
import {
  applySharedKeyChange,
  migrateStagedCopies,
  parseSharedKeyPolicy,
} from "./shared-key-access.js";
import {
  SharedKeyNotApprovedError,
  agentHasOwnKey,
  callingAgentSlug,
  defaultSharedKeyWho,
  setActiveSharedKeyPolicy,
  sharedKeyDeniedMessage,
  sharedKeyForEnvKey,
  sharedKeyForModel,
  sharedKeyUsable,
  withSharedKeyGate,
} from "./shared-key-policy.js";

afterEach(() => setActiveSharedKeyPolicy({ keys: {} }));

describe("who may use a shared key", () => {
  it("opens server-side keys to everyone and holds staged keys back by default", () => {
    assert.equal(defaultSharedKeyWho("openai"), "all");
    assert.equal(defaultSharedKeyWho("exa"), "all");
    assert.equal(defaultSharedKeyWho("aws"), "approval");
    assert.equal(defaultSharedKeyWho("vercel"), "approval");

    assert.equal(sharedKeyUsable("openai", "any-agent"), true);
    assert.equal(sharedKeyUsable("aws", "any-agent"), false);
  });

  it("lets only an approved agent through, and asking isn't approval", () => {
    setActiveSharedKeyPolicy({
      keys: { openai: { who: "approval", access: { rina: "approved", cody: "asked" } } },
    });
    assert.equal(sharedKeyUsable("openai", "rina"), true);
    assert.equal(sharedKeyUsable("openai", "cody"), false);
    assert.equal(sharedKeyUsable("openai", "mori"), false);
  });

  it("refuses a call that can't say which agent it is for", () => {
    setActiveSharedKeyPolicy({ keys: { openai: { who: "approval", access: {} } } });
    assert.equal(sharedKeyUsable("openai", null), false);
    assert.equal(sharedKeyUsable("openai", undefined), false);
    setActiveSharedKeyPolicy({ keys: { openai: { who: "all", access: {} } } });
    assert.equal(sharedKeyUsable("openai", null), true);
  });

  it("maps models and secret names to the key they use", () => {
    assert.equal(sharedKeyForModel("openai/gpt-6.1-terra"), "openai");
    assert.equal(sharedKeyForModel("anthropic/claude-opus-5-5"), "anthropic");
    assert.equal(sharedKeyForModel("google/gemini-x"), "gemini");
    assert.equal(sharedKeyForModel("codex/gpt-5.5"), null);
    assert.equal(sharedKeyForEnvKey("AWS_SECRET_ACCESS_KEY"), "aws");
    assert.equal(sharedKeyForEnvKey("GOOGLE_GENERATIVE_AI_API_KEY"), "gemini");
    assert.equal(sharedKeyForEnvKey("LARK_APP_ID"), null);
  });

  it("recognises an agent's own key, in the same name the store uses", () => {
    const env = { AWS_ACCESS_KEY_ID__DEPLOY_BOT: "AKIA", EXA_API_KEY: "shared" };
    assert.equal(agentHasOwnKey("aws", "deploy-bot", env), true);
    assert.equal(agentHasOwnKey("aws", "other", env), false);
    assert.equal(agentHasOwnKey("exa", "deploy-bot", env), false);
    assert.equal(agentHasOwnKey("openai", "deploy-bot", env), false, "no own form exists");
  });

  it("finds the calling agent from the binding, then the executing agent", () => {
    const requestContext = { get: (key: string) => (key === "agent_slug" ? "bound" : undefined) };
    assert.equal(callingAgentSlug({ requestContext, agent: { agentId: "other" } }), "bound");
    assert.equal(callingAgentSlug({ agent: { agentId: "exec" } }), "exec");
    assert.equal(callingAgentSlug({}), null);
    assert.equal(callingAgentSlug(undefined), null);
  });
});

describe("isSecretSetForAgent", () => {
  const KEY = "VERCEL_TOKEN";
  const OWN = "VERCEL_TOKEN__DEPLOY_BOT";
  afterEach(() => {
    delete process.env[KEY];
    delete process.env[OWN];
  });

  it("reports a held-back shared key as not set, so warnings stay true", () => {
    process.env[KEY] = "shared";
    assert.equal(isSecretSetForAgent(KEY, "deploy-bot"), false);
    setActiveSharedKeyPolicy({ keys: { vercel: { who: "approval", access: { "deploy-bot": "approved" } } } });
    assert.equal(isSecretSetForAgent(KEY, "deploy-bot"), true);
    setActiveSharedKeyPolicy({ keys: { vercel: { who: "all", access: {} } } });
    assert.equal(isSecretSetForAgent(KEY, "other"), true);
  });

  it("counts an agent's own key whatever the shared key's rule", () => {
    process.env[OWN] = "own";
    assert.equal(isSecretSetForAgent(KEY, "deploy-bot"), true);
  });

  it("leaves a key outside the policy alone", () => {
    process.env.SOME_OTHER_KEY = "x";
    assert.equal(isSecretSetForAgent("SOME_OTHER_KEY", "deploy-bot"), true);
    delete process.env.SOME_OTHER_KEY;
  });
});

describe("model gate", () => {
  const calls: string[] = [];
  class FakeModel {
    #secret = "private field";
    specificationVersion = "v2";
    modelId = "gpt-x";
    doStream(arg: string) {
      calls.push(`${this.#secret}:${arg}`);
      return "stream";
    }
  }
  afterEach(() => {
    calls.length = 0;
  });

  it("passes everything through while the key is open", () => {
    const gated = withSharedKeyGate(new FakeModel(), "openai/gpt-x", "rina");
    assert.equal(gated.modelId, "gpt-x");
    assert.equal(gated.doStream("a"), "stream");
    assert.deepEqual(calls, ["private field:a"], "the call reaches the real object");
    assert.ok(gated instanceof FakeModel, "Mastra's instanceof checks still hold");
  });

  it("refuses the call for an agent that isn't approved, without touching the model", () => {
    setActiveSharedKeyPolicy({ keys: { openai: { who: "approval", access: {} } } });
    const gated = withSharedKeyGate(new FakeModel(), "openai/gpt-x", "rina");
    assert.throws(() => gated.doStream("a"), SharedKeyNotApprovedError);
    assert.deepEqual(calls, []);
    assert.equal(gated.modelId, "gpt-x", "reading the model's name still works");
  });

  it("checks on every call, so a change applies without rebuilding the agent", () => {
    const gated = withSharedKeyGate(new FakeModel(), "openai/gpt-x", "rina");
    setActiveSharedKeyPolicy({ keys: { openai: { who: "approval", access: {} } } });
    assert.throws(() => gated.doStream("a"), SharedKeyNotApprovedError);
    setActiveSharedKeyPolicy({ keys: { openai: { who: "approval", access: { rina: "approved" } } } });
    assert.equal(gated.doStream("a"), "stream");
  });

  it("leaves a model on no shared key unwrapped", () => {
    const model = new FakeModel();
    assert.equal(withSharedKeyGate(model, "codex/gpt-5.5", "rina"), model);
  });
});

describe("policy changes", () => {
  const volume = ["rina", "dex", "cody"];

  it("approving an agent removes nothing", () => {
    const { policy, sweep } = applySharedKeyChange(
      { keys: { aws: { who: "approval", access: { cody: "asked" } } } },
      { action: "set-agent", key: "aws", agent: "cody", state: "approved" },
      volume,
    );
    assert.equal(policy.keys.aws?.access.cody, "approved");
    assert.deepEqual(sweep, []);
  });

  it("removing an approved agent deletes its copy", () => {
    const { policy, sweep } = applySharedKeyChange(
      { keys: { aws: { who: "approval", access: { cody: "approved" } } } },
      { action: "set-agent", key: "aws", agent: "cody", state: "none" },
      volume,
    );
    assert.equal(policy.keys.aws?.access.cody, undefined);
    assert.deepEqual(sweep, [{ key: "aws", agent: "cody" }]);
  });

  it("declining a request has no copy to delete", () => {
    const { sweep } = applySharedKeyChange(
      { keys: { aws: { who: "approval", access: { cody: "asked" } } } },
      { action: "set-agent", key: "aws", agent: "cody", state: "none" },
      volume,
    );
    assert.deepEqual(sweep, []);
  });

  it("a server-side key has no copies, whatever happens", () => {
    const removed = applySharedKeyChange(
      { keys: { openai: { who: "approval", access: { cody: "approved" } } } },
      { action: "set-agent", key: "openai", agent: "cody", state: "none" },
      volume,
    );
    assert.deepEqual(removed.sweep, []);
    const tightened = applySharedKeyChange(
      { keys: {} },
      { action: "set-who", key: "openai", who: "approval", approve: [] },
      volume,
    );
    assert.deepEqual(tightened.sweep, []);
  });

  it("tightening a staged key deletes the copies of everyone not kept", () => {
    const { policy, sweep } = applySharedKeyChange(
      { keys: { aws: { who: "all", access: {} } } },
      { action: "set-who", key: "aws", who: "approval", approve: ["rina"] },
      volume,
    );
    assert.deepEqual(policy.keys.aws, { who: "approval", access: { rina: "approved" } });
    assert.deepEqual(sweep, [
      { key: "aws", agent: "dex" },
      { key: "aws", agent: "cody" },
    ]);
  });

  it("opening a key clears requests and keeps approvals", () => {
    const { policy, sweep } = applySharedKeyChange(
      { keys: { aws: { who: "approval", access: { rina: "approved", cody: "asked" } } } },
      { action: "set-who", key: "aws", who: "all" },
      volume,
    );
    assert.deepEqual(policy.keys.aws, { who: "all", access: { rina: "approved" } });
    assert.deepEqual(sweep, []);
  });

  it("an agent that is deleted or changes hands loses every approval and copy", () => {
    const { policy, sweep } = applySharedKeyChange(
      {
        keys: {
          aws: { who: "approval", access: { cody: "approved", rina: "approved" } },
          openai: { who: "approval", access: { cody: "approved" } },
        },
      },
      { action: "forget-agent", agent: "cody" },
      volume,
    );
    assert.deepEqual(policy.keys.aws?.access, { rina: "approved" });
    assert.deepEqual(policy.keys.openai?.access, {});
    assert.deepEqual(
      sweep.map((entry) => entry.key).sort(),
      ["aws", "cloudflare", "salesforce", "supabase", "vercel"],
    );
    assert.ok(sweep.every((entry) => entry.agent === "cody"));
  });

  it("starts from a key's default when it has no entry yet", () => {
    const { policy } = applySharedKeyChange(
      { keys: {} },
      { action: "set-agent", key: "aws", agent: "cody", state: "asked" },
      volume,
    );
    assert.deepEqual(policy.keys.aws, { who: "approval", access: { cody: "asked" } });
  });
});

describe("reading the stored policy", () => {
  it("starts empty with nothing stored or an unreadable record", () => {
    assert.deepEqual(parseSharedKeyPolicy(undefined), { keys: {} });
    assert.deepEqual(parseSharedKeyPolicy("not json"), { keys: {} });
  });

  it("drops anything it doesn't recognise, so a bad record can't grant access", () => {
    const parsed = parseSharedKeyPolicy(
      JSON.stringify({
        stagedCopiesMigrated: true,
        keys: {
          aws: { who: "approval", access: { rina: "approved", dex: "owner", cody: 1 } },
          nonsense: { who: "all", access: {} },
          vercel: { who: "everyone", access: { rina: "approved" } },
        },
      }),
    );
    assert.deepEqual(parsed, {
      stagedCopiesMigrated: true,
      keys: { aws: { who: "approval", access: { rina: "approved" } } },
    });
  });
});

describe("first boot on this version", () => {
  let root = "";
  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
    root = "";
  });

  async function stage(home: string, file: string): Promise<void> {
    await mkdir(home, { recursive: true });
    await writeFile(join(home, file), "copy");
  }

  it("keeps agents already holding a copy approved, and only them", async () => {
    root = await mkdtemp(join(tmpdir(), "shared-key-"));
    await stage(agentAwsHome(root, "using-it"), "credentials");
    await stage(agentAwsHome(root, "has-own-key"), "credentials");
    await mkdir(join(root, "agents", "never-used-it"), { recursive: true });

    const next = await migrateStagedCopies(
      root,
      { keys: {} },
      { AWS_ACCESS_KEY_ID: "shared", AWS_ACCESS_KEY_ID__HAS_OWN_KEY: "own" },
    );
    assert.equal(next.stagedCopiesMigrated, true);
    assert.deepEqual(next.keys.aws, { who: "approval", access: { "using-it": "approved" } });
  });

  it("writes nothing for a key that isn't set", async () => {
    root = await mkdtemp(join(tmpdir(), "shared-key-"));
    await stage(agentSupabaseHome(root, "old-copy"), "token");
    const next = await migrateStagedCopies(root, { keys: {} }, {});
    assert.deepEqual(next.keys, {});
    assert.equal(next.stagedCopiesMigrated, true);
  });

  it("runs once, and never overwrites a choice already made", async () => {
    root = await mkdtemp(join(tmpdir(), "shared-key-"));
    await stage(agentAwsHome(root, "using-it"), "credentials");
    const chosen = { keys: { aws: { who: "all" as const, access: {} } } };
    const env = { AWS_ACCESS_KEY_ID: "shared" };
    assert.deepEqual((await migrateStagedCopies(root, chosen, env)).keys.aws, chosen.keys.aws);
    const done = { keys: {}, stagedCopiesMigrated: true };
    assert.equal(await migrateStagedCopies(root, done, env), done);
  });
});

describe("what people read", () => {
  it("tells whoever can act how to fix it", () => {
    assert.match(sharedKeyDeniedMessage("aws"), /owner or admin can approve it in Settings → Keychain/);
    assert.match(sharedKeyDeniedMessage("aws"), /key of its own under Private/);
    assert.doesNotMatch(sharedKeyDeniedMessage("openai"), /key of its own/, "no own form exists");
  });

  it("keeps keys and settings out of a channel, in the reader's language", () => {
    const raw = new SharedKeyNotApprovedError("openai").message;
    assert.match(humanizeChannelError(raw, "en") ?? "", /can't reply right now/);
    assert.match(humanizeChannelError(raw, "ja") ?? "", /返信できません/);
    assert.match(humanizeChannelError(raw, "zh-CN") ?? "", /无法回复/);
    assert.doesNotMatch(humanizeChannelError(raw, "en") ?? "", /key|Keychain|approve/i);
  });

  it("hides the policy record from the secret listing", () => {
    const store = {
      path: "/tmp/never-written",
      payload: {
        version: 1 as const,
        records: {
          llm: { OPENAI_API_KEY: { value: "sk-abcdefgh", updatedAt: "now" } },
          access: { SHARED_KEY_ACCESS: { value: "{}", updatedAt: "now" } },
        },
      },
    };
    const keys = listRuntimeSecretStatuses(store).map((row) => row.key);
    assert.deepEqual(keys, ["OPENAI_API_KEY"]);
  });
});
