import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";

import { slackSecretKeys } from "./channels.js";
import type { RuntimeEnv } from "./config.js";
import {
  loadRuntimeSecretStore,
  patchRuntimeSecrets,
  readRuntimeSecretValues,
  type RuntimeSecretStore,
} from "./secrets.js";
import {
  clearSlackConfig,
  getSlackConfigAccessToken,
  readSlackConfigSeed,
  saveSlackConfig,
  slackConfigStatus,
  workspaceSlackConfigStatus,
  SlackConfigError,
} from "./slack-config.js";

const roots: string[] = [];

const SCOUT = slackSecretKeys("scout");
const LEDGER = slackSecretKeys("ledger");
const WORKSPACE_TOKEN = "SLACK_APP_CONFIG_TOKEN";
const WORKSPACE_REFRESH = "SLACK_APP_CONFIG_REFRESH_TOKEN";

const agent = (agentSlug: string) => ({ kind: "agent" as const, agentSlug });
const workspace = { kind: "workspace" as const };

async function testEnv(): Promise<RuntimeEnv> {
  const root = await mkdtemp(join(tmpdir(), "slack-config-test-"));
  roots.push(root);
  return {
    tenantId: "tenant-1",
    root,
    port: 8080,
    gatewaySecret: "gateway-secret",
    defaultModel: "openai/gpt-5.4-mini",
    sandboxIsolation: "none",
    auditIngestUrl: null,
    agentOsApiUrl: null,
    slack: {
      encryptionKey: null,
      publicBaseUrl: null,
    },
  };
}

/** Replies to `tooling.tokens.rotate`, recording which refresh token was sent. */
function stubRotate(response: unknown, status = 200) {
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    calls.push(String(new URLSearchParams(init?.body as string).get("refresh_token")));
    return new Response(JSON.stringify(response), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("slack config", () => {
  it("stores the ROTATED pair under the agent's own keys", async () => {
    const env = await testEnv();
    const store: RuntimeSecretStore = await loadRuntimeSecretStore(env);
    const rotate = stubRotate({
      ok: true,
      token: "xoxe.xoxp-new-access",
      refresh_token: "xoxe-1-new-refresh",
      exp: 1_800_000_000,
    });

    try {
      await saveSlackConfig({ env, store, scope: agent("scout"), refreshToken: "xoxe-1-pasted" });
    } finally {
      rotate.restore();
    }

    const status = slackConfigStatus(store, "scout");
    assert.equal(status.configured, true);
    assert.equal(status.source, "agent");
    assert.equal(status.workspaceConfigured, false);
    assert.ok(status.updatedAt);

    // The paste is single-use and was consumed by the verification rotation —
    // persisting it would leave the store on a dead link.
    const values = readRuntimeSecretValues(store, "slack");
    assert.equal(values[SCOUT.configRefreshToken], "xoxe-1-new-refresh");
    assert.equal(values[SCOUT.configToken], "xoxe.xoxp-new-access");
    // An agent save never writes the shared slot — that one is set deliberately
    // from workspace settings, not as a side effect of setting up an agent.
    assert.equal(values[WORKSPACE_REFRESH], undefined);
    assert.equal(values[WORKSPACE_TOKEN], undefined);
  });

  it("keeps one agent's chain out of another agent's reach", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);

    const first = stubRotate({ ok: true, token: "xoxe.xoxp-scout", refresh_token: "xoxe-1-scout" });
    try {
      await saveSlackConfig({ env, store, scope: agent("scout"), refreshToken: "xoxe-1-pasted-a" });
    } finally {
      first.restore();
    }

    // With no workspace default, a second agent cannot borrow the first's.
    assert.equal(readSlackConfigSeed(store, agent("ledger")), null);
    assert.deepEqual(slackConfigStatus(store, "ledger"), {
      configured: false,
      updatedAt: null,
      source: null,
      workspaceConfigured: false,
    });

    const second = stubRotate({
      ok: true,
      token: "xoxe.xoxp-ledger",
      refresh_token: "xoxe-1-ledger",
    });
    try {
      await saveSlackConfig({ env, store, scope: agent("ledger"), refreshToken: "xoxe-1-pasted-b" });
    } finally {
      second.restore();
    }

    assert.deepEqual(readSlackConfigSeed(store, agent("scout")), {
      token: "xoxe.xoxp-scout",
      refreshToken: "xoxe-1-scout",
    });
    assert.deepEqual(readSlackConfigSeed(store, agent("ledger")), {
      token: "xoxe.xoxp-ledger",
      refreshToken: "xoxe-1-ledger",
    });

    // And clearing one leaves the other alone.
    await clearSlackConfig({ env, store, scope: agent("ledger") });
    assert.equal(readSlackConfigSeed(store, agent("ledger")), null);
    assert.deepEqual(readSlackConfigSeed(store, agent("scout")), {
      token: "xoxe.xoxp-scout",
      refreshToken: "xoxe-1-scout",
    });
  });

  it("keeps the pair out of process.env", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    delete process.env[SCOUT.configRefreshToken];
    delete process.env[WORKSPACE_REFRESH];
    const rotate = stubRotate({
      ok: true,
      token: "xoxe.xoxp-access",
      refresh_token: "xoxe-1-refresh",
    });
    try {
      await saveSlackConfig({ env, store, scope: agent("scout"), refreshToken: "xoxe-1-a" });
      await saveSlackConfig({ env, store, scope: workspace, refreshToken: "xoxe-1-b" });
    } finally {
      rotate.restore();
    }
    // Agents run tool calls with the runtime's env; a chain that can create and
    // delete Slack apps must not be readable there — in either scope.
    assert.equal(process.env[SCOUT.configRefreshToken], undefined);
    assert.equal(process.env[SCOUT.configToken], undefined);
    assert.equal(process.env[WORKSPACE_REFRESH], undefined);
    assert.equal(process.env[WORKSPACE_TOKEN], undefined);
  });

  it("rejects a consumed refresh token without persisting anything", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    const rotate = stubRotate({ ok: false, error: "invalid_refresh_token" });
    try {
      await assert.rejects(
        saveSlackConfig({
          env,
          store,
          scope: agent("scout"),
          refreshToken: "xoxe-1-already-used",
        }),
        (err: unknown) => err instanceof SlackConfigError && err.code === "invalid_refresh_token",
      );
    } finally {
      rotate.restore();
    }
    assert.deepEqual(readRuntimeSecretValues(store, "slack"), {});
  });

  it("round-trips the seed and clears it", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    assert.equal(readSlackConfigSeed(store, agent("scout")), null);

    const rotate = stubRotate({
      ok: true,
      token: "xoxe.xoxp-access",
      refresh_token: "xoxe-1-refresh",
    });
    try {
      await saveSlackConfig({ env, store, scope: agent("scout"), refreshToken: "xoxe-1-pasted" });
    } finally {
      rotate.restore();
    }

    // Survives a reload — the seed is what a fresh process mints with.
    const reloaded = await loadRuntimeSecretStore(env);
    assert.deepEqual(readSlackConfigSeed(reloaded, agent("scout")), {
      token: "xoxe.xoxp-access",
      refreshToken: "xoxe-1-refresh",
    });

    await clearSlackConfig({ env, store, scope: agent("scout") });
    assert.deepEqual(slackConfigStatus(store, "scout"), {
      configured: false,
      updatedAt: null,
      source: null,
      workspaceConfigured: false,
    });
  });

  it("rotates only the calling agent's chain", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    await patchRuntimeSecrets({
      env,
      store,
      namespace: "slack",
      patch: {
        [SCOUT.configRefreshToken]: "xoxe-1-scout",
        [LEDGER.configToken]: "xoxe.xoxp-ledger",
        [LEDGER.configRefreshToken]: "xoxe-1-ledger",
      },
      source: "test",
    });

    // scout has no access token stored, so this rotates — with ITS refresh
    // token, leaving ledger's chain untouched.
    const rotate = stubRotate({
      ok: true,
      token: "xoxe.xoxp-scout-fresh",
      refresh_token: "xoxe-1-scout-next",
    });
    try {
      assert.equal(
        await getSlackConfigAccessToken({ env, store }, "scout"),
        "xoxe.xoxp-scout-fresh",
      );
      assert.deepEqual(rotate.calls, ["xoxe-1-scout"]);
    } finally {
      rotate.restore();
    }

    const values = readRuntimeSecretValues(store, "slack");
    assert.equal(values[SCOUT.configRefreshToken], "xoxe-1-scout-next");
    assert.equal(values[LEDGER.configRefreshToken], "xoxe-1-ledger");
  });
});

describe("slack config — workspace default", () => {
  it("lets agents without their own pair fall back to it", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    const rotate = stubRotate({
      ok: true,
      token: "xoxe.xoxp-shared",
      refresh_token: "xoxe-1-shared",
    });
    try {
      await saveSlackConfig({ env, store, scope: workspace, refreshToken: "xoxe-1-pasted" });
    } finally {
      rotate.restore();
    }

    assert.deepEqual(workspaceSlackConfigStatus(store).configured, true);
    for (const slug of ["scout", "ledger"]) {
      const status = slackConfigStatus(store, slug);
      assert.equal(status.configured, true, slug);
      assert.equal(status.source, "workspace", slug);
      assert.equal(status.workspaceConfigured, true, slug);
    }

    // Both mint from the SAME chain — the stored access token is fresh, so
    // neither rotates and neither burns the other's token.
    const noRotate = stubRotate({ ok: false, error: "should_not_be_called" });
    try {
      assert.equal(await getSlackConfigAccessToken({ env, store }, "scout"), "xoxe.xoxp-shared");
      assert.equal(await getSlackConfigAccessToken({ env, store }, "ledger"), "xoxe.xoxp-shared");
      assert.deepEqual(noRotate.calls, []);
    } finally {
      noRotate.restore();
    }
  });

  it("gives an agent's own pair precedence over the default", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    await patchRuntimeSecrets({
      env,
      store,
      namespace: "slack",
      patch: {
        [WORKSPACE_TOKEN]: "xoxe.xoxp-shared",
        [WORKSPACE_REFRESH]: "xoxe-1-shared",
        [SCOUT.configToken]: "xoxe.xoxp-scout",
        [SCOUT.configRefreshToken]: "xoxe-1-scout",
      },
      source: "test",
    });

    assert.equal(slackConfigStatus(store, "scout").source, "agent");
    assert.equal(slackConfigStatus(store, "ledger").source, "workspace");

    const rotate = stubRotate({ ok: false, error: "should_not_be_called" });
    try {
      assert.equal(await getSlackConfigAccessToken({ env, store }, "scout"), "xoxe.xoxp-scout");
      assert.equal(await getSlackConfigAccessToken({ env, store }, "ledger"), "xoxe.xoxp-shared");
    } finally {
      rotate.restore();
    }

    // Removing the agent's own pair drops it back to the shared default rather
    // than leaving it unconfigured.
    await clearSlackConfig({ env, store, scope: agent("scout") });
    assert.equal(slackConfigStatus(store, "scout").source, "workspace");
  });

  it("writes a fallback rotation back to the SHARED slot, not the agent's", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    // Shared chain with no access token stored → the next use must rotate.
    await patchRuntimeSecrets({
      env,
      store,
      namespace: "slack",
      patch: { [WORKSPACE_REFRESH]: "xoxe-1-shared" },
      source: "test",
    });

    const rotate = stubRotate({
      ok: true,
      token: "xoxe.xoxp-shared-fresh",
      refresh_token: "xoxe-1-shared-next",
    });
    try {
      assert.equal(
        await getSlackConfigAccessToken({ env, store }, "scout"),
        "xoxe.xoxp-shared-fresh",
      );
      assert.deepEqual(rotate.calls, ["xoxe-1-shared"]);
    } finally {
      rotate.restore();
    }

    // If the rotation had landed under scout's keys, every OTHER agent would
    // still be pointing at the consumed token — a chain broken for the whole
    // workspace by one agent's connect.
    const values = readRuntimeSecretValues(store, "slack");
    assert.equal(values[WORKSPACE_REFRESH], "xoxe-1-shared-next");
    assert.equal(values[WORKSPACE_TOKEN], "xoxe.xoxp-shared-fresh");
    assert.equal(values[SCOUT.configRefreshToken], undefined);
    assert.equal(slackConfigStatus(store, "ledger").source, "workspace");
  });

  it("serializes concurrent agents on the shared chain so neither burns it", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    await patchRuntimeSecrets({
      env,
      store,
      namespace: "slack",
      patch: { [WORKSPACE_REFRESH]: "xoxe-1-shared" },
      source: "test",
    });

    // Every rotation returns the next link, and Slack rejects a refresh token
    // it has already seen — exactly the single-use behavior that makes an
    // unserialized shared chain fatal.
    const seen = new Set<string>();
    const sent: string[] = [];
    let issued = 0;
    const original = globalThis.fetch;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const refresh = String(new URLSearchParams(init?.body as string).get("refresh_token"));
      sent.push(refresh);
      if (seen.has(refresh)) {
        return new Response(JSON.stringify({ ok: false, error: "invalid_refresh_token" }));
      }
      seen.add(refresh);
      issued += 1;
      return new Response(
        JSON.stringify({
          ok: true,
          token: `xoxe.xoxp-link-${issued}`,
          refresh_token: `xoxe-1-link-${issued}`,
        }),
      );
    }) as typeof fetch;

    let tokens: string[];
    try {
      tokens = await Promise.all([
        getSlackConfigAccessToken({ env, store }, "scout", { forceRotate: true }),
        getSlackConfigAccessToken({ env, store }, "ledger", { forceRotate: true }),
      ]);
    } finally {
      globalThis.fetch = original;
    }

    // Two distinct links, in order — the second call waited and rotated the
    // token the first one produced instead of racing it.
    assert.deepEqual(sent, ["xoxe-1-shared", "xoxe-1-link-1"]);
    assert.deepEqual(tokens, ["xoxe.xoxp-link-1", "xoxe.xoxp-link-2"]);
    assert.equal(readRuntimeSecretValues(store, "slack")[WORKSPACE_REFRESH], "xoxe-1-link-2");
  });

  it("clearing the default leaves per-agent pairs and unconfigures the rest", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    await patchRuntimeSecrets({
      env,
      store,
      namespace: "slack",
      patch: {
        [WORKSPACE_TOKEN]: "xoxe.xoxp-shared",
        [WORKSPACE_REFRESH]: "xoxe-1-shared",
        [SCOUT.configToken]: "xoxe.xoxp-scout",
        [SCOUT.configRefreshToken]: "xoxe-1-scout",
      },
      source: "test",
    });

    await clearSlackConfig({ env, store, scope: workspace });

    assert.deepEqual(workspaceSlackConfigStatus(store), { configured: false, updatedAt: null });
    assert.equal(slackConfigStatus(store, "scout").source, "agent");
    assert.deepEqual(slackConfigStatus(store, "ledger"), {
      configured: false,
      updatedAt: null,
      source: null,
      workspaceConfigured: false,
    });
    await assert.rejects(
      getSlackConfigAccessToken({ env, store }, "ledger"),
      (err: unknown) => err instanceof SlackConfigError && err.code === "not_configured",
    );
  });
});
