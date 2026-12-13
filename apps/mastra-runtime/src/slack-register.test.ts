import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";

import { slackSecretKeys } from "./channels.js";
import type { RuntimeEnv } from "./config.js";
import { loadRuntimeSecretStore, patchRuntimeSecrets } from "./secrets.js";
import {
  SlackRegisterError,
  nextSlackChannel,
  signSlackOAuthState,
  uploadSlackAppIcon,
  verifySlackOAuthState,
} from "./slack-register.js";

describe("slack oauth state", () => {
  const secret = "gateway-secret";

  it("round-trips the agent slug and return URL", () => {
    const state = signSlackOAuthState(secret, {
      agentSlug: "research-sidekick",
      returnUrl: "https://app.example.com/agents/research-sidekick?tab=channels",
    });
    assert.deepEqual(verifySlackOAuthState(secret, state), {
      agentSlug: "research-sidekick",
      returnUrl: "https://app.example.com/agents/research-sidekick?tab=channels",
      purpose: "channel",
      actor: null,
    });
  });

  it("signs which install the state is for", () => {
    const access = signSlackOAuthState(secret, { agentSlug: "agent-a", purpose: "access", actor: "user-1" });
    assert.equal(verifySlackOAuthState(secret, access)?.purpose, "access");
    assert.equal(verifySlackOAuthState(secret, access)?.actor, "user-1");
    // A state from before the field existed is a channel install — the only
    // kind there was.
    const encoded = Buffer.from(
      JSON.stringify({ agentSlug: "agent-a", returnUrl: null, exp: Date.now() + 60_000, nonce: "n" }),
      "utf8",
    ).toString("base64url");
    const legacy = `${encoded}.${createHmac("sha256", secret).update(encoded).digest("base64url")}`;
    assert.equal(verifySlackOAuthState(secret, legacy)?.purpose, "channel");
  });

  it("rejects a tampered payload", () => {
    const state = signSlackOAuthState(secret, { agentSlug: "agent-a" });
    const [payload, sig] = state.split(".");
    const forged = Buffer.from(
      JSON.stringify({
        ...(JSON.parse(Buffer.from(payload!, "base64url").toString("utf8")) as object),
        agentSlug: "agent-b",
      }),
      "utf8",
    ).toString("base64url");
    assert.equal(verifySlackOAuthState(secret, `${forged}.${sig}`), null);
  });

  it("rejects a foreign signing secret and malformed input", () => {
    const state = signSlackOAuthState(secret, { agentSlug: "agent-a" });
    assert.equal(verifySlackOAuthState("other-secret", state), null);
    assert.equal(verifySlackOAuthState(secret, "not-a-state"), null);
    assert.equal(verifySlackOAuthState(secret, ""), null);
  });

  it("expires", () => {
    const state = signSlackOAuthState(secret, { agentSlug: "agent-a", now: 1_000 });
    // Valid just after signing…
    assert.ok(verifySlackOAuthState(secret, state, 2_000));
    // …dead one hour later (TTL is 30 minutes).
    assert.equal(verifySlackOAuthState(secret, state, 1_000 + 60 * 60_000), null);
  });
});

describe("slack secret keys", () => {
  it("uses the shared per-agent suffix grammar", () => {
    const keys = slackSecretKeys("research-sidekick");
    assert.equal(keys.appToken, "SLACK_APP_TOKEN__RESEARCH_SIDEKICK");
    assert.equal(keys.botToken, "SLACK_BOT_TOKEN__RESEARCH_SIDEKICK");
    assert.equal(keys.signingSecret, "SLACK_SIGNING_SECRET__RESEARCH_SIDEKICK");
    assert.equal(keys.clientSecret, "SLACK_CLIENT_SECRET__RESEARCH_SIDEKICK");
    assert.equal(keys.appId, "SLACK_APP_ID__RESEARCH_SIDEKICK");
    // The app-minting chain is per agent too — no workspace-wide slot.
    assert.equal(keys.configToken, "SLACK_APP_CONFIG_TOKEN__RESEARCH_SIDEKICK");
    assert.equal(
      keys.configRefreshToken,
      "SLACK_APP_CONFIG_REFRESH_TOKEN__RESEARCH_SIDEKICK",
    );
  });
});

describe("slack per-agent secret env mirroring", () => {
  const roots: string[] = [];
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  async function testEnv(): Promise<RuntimeEnv> {
    const root = await mkdtemp(join(tmpdir(), "slack-register-test-"));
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

  it("mirrors the adapter subset into process.env, keeps the client pair out", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    const keys = slackSecretKeys("mirror-test-agent");
    for (const key of Object.values(keys)) delete process.env[key];
    try {
      await patchRuntimeSecrets({
        env,
        store,
        namespace: "slack",
        patch: {
          [keys.appToken]: "xapp-socket",
          [keys.botToken]: "xoxb-bot",
          [keys.signingSecret]: "signing",
          [keys.botUserId]: "U123",
          [keys.clientId]: "111.222",
          [keys.clientSecret]: "shhh",
          [keys.configToken]: "xoxe.xoxp-config",
          [keys.configRefreshToken]: "xoxe-1-config",
        },
        source: "test",
      });
      // The channels resolver reads these live from process.env.
      assert.equal(process.env[keys.appToken], "xapp-socket");
      assert.equal(process.env[keys.botToken], "xoxb-bot");
      assert.equal(process.env[keys.signingSecret], "signing");
      assert.equal(process.env[keys.botUserId], "U123");
      // The OAuth client pair is only ever read server-side from the store —
      // it must not land in an env that tool calls can read.
      assert.equal(process.env[keys.clientId], undefined);
      assert.equal(process.env[keys.clientSecret], undefined);
      // Same for the app-minting chain — it can delete Slack apps.
      assert.equal(process.env[keys.configToken], undefined);
      assert.equal(process.env[keys.configRefreshToken], undefined);
    } finally {
      for (const key of Object.values(keys)) delete process.env[key];
    }
  });
});

describe("uploadSlackAppIcon", () => {
  const roots: string[] = [];
  // The icon upload authenticates with the AGENT's own App-Config chain, same
  // as the manifest calls — there is no workspace-wide token to fall back on.
  const ICON_AGENT = "icon-test-agent";
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  async function iconDeps(): Promise<{ env: RuntimeEnv; store: Awaited<ReturnType<typeof loadRuntimeSecretStore>> }> {
    const root = await mkdtemp(join(tmpdir(), "slack-icon-test-"));
    roots.push(root);
    const env: RuntimeEnv = {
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
    const store = await loadRuntimeSecretStore(env);
    // A stored access token alongside the refresh token means
    // getSlackConfigAccessToken returns it without any network.
    await patchRuntimeSecrets({
      env,
      store,
      namespace: "slack",
      patch: {
        [slackSecretKeys(ICON_AGENT).configToken]: "xoxe.xoxp-config-access",
        [slackSecretKeys(ICON_AGENT).configRefreshToken]: "xoxe-1-refresh",
      },
      source: "test",
    });
    return { env, store };
  }

  const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64");

  it("POSTs multipart file + app_id with the config access token", async () => {
    const deps = await iconDeps();
    const calls: Array<{ url: string; auth: string | null; form: FormData }> = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      calls.push({
        url: String(url),
        auth: new Headers(init?.headers).get("Authorization"),
        form: init?.body as FormData,
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;
    try {
      await uploadSlackAppIcon(deps, ICON_AGENT, "A012345", pngBase64);
    } finally {
      globalThis.fetch = realFetch;
    }
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url, "https://slack.com/api/apps.icon.set");
    assert.equal(calls[0]!.auth, "Bearer xoxe.xoxp-config-access");
    assert.equal(calls[0]!.form.get("app_id"), "A012345");
    const file = calls[0]!.form.get("file");
    assert.ok(file instanceof Blob);
    assert.equal(Buffer.from(await file.arrayBuffer()).toString("base64"), pngBase64);
  });

  it("surfaces Slack's error code so callers can log it (register treats it as non-fatal)", async () => {
    const deps = await iconDeps();
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: false, error: "invalid_app_id" }), { status: 200 })) as typeof fetch;
    try {
      await assert.rejects(uploadSlackAppIcon(deps, ICON_AGENT, "A012345", pngBase64), (err: unknown) => {
        assert.ok(err instanceof SlackRegisterError);
        assert.equal(err.code, "invalid_app_id");
        return true;
      });
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("rejects an empty/invalid base64 payload without calling Slack", async () => {
    const deps = await iconDeps();
    const realFetch = globalThis.fetch;
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;
    try {
      await assert.rejects(uploadSlackAppIcon(deps, ICON_AGENT, "A012345", "!!!"), (err: unknown) => {
        assert.ok(err instanceof SlackRegisterError);
        assert.equal(err.code, "bad_icon");
        return true;
      });
    } finally {
      globalThis.fetch = realFetch;
    }
    assert.equal(called, false);
  });
});

describe("the Slack entry of an agent's channel config", () => {
  it("reads the channel unless the owner said no", () => {
    assert.deepEqual(nextSlackChannel(undefined, { enabled: true }), { enabled: true });
    assert.deepEqual(nextSlackChannel({ enabled: true }, { channelMessages: false }), { enabled: true, channelMessages: false });
    assert.deepEqual(nextSlackChannel({ enabled: true, channelMessages: false }, { channelMessages: true }), { enabled: true });
  });

  it("keeps the owner's no across a disconnect and a reconnect", () => {
    const off = nextSlackChannel({ enabled: true, channelMessages: false }, { enabled: false });
    assert.deepEqual(off, { enabled: false, channelMessages: false });
    assert.deepEqual(nextSlackChannel(off, { enabled: true }), { enabled: true, channelMessages: false });
  });

  it("does not connect an agent by switching the setting", () => {
    assert.deepEqual(nextSlackChannel(undefined, { channelMessages: false }), { enabled: false, channelMessages: false });
    assert.deepEqual(nextSlackChannel({ enabled: false }, { channelMessages: true }), { enabled: false });
  });
});
