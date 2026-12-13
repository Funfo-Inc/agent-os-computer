import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";

import type { RuntimeEnv } from "./config.js";
import { loadRuntimeSecretStore, patchRuntimeSecrets } from "./secrets.js";
import { slackAccessAllowedFor } from "./slack-access-store.js";
import {
  buildSlackAccessManifest,
  completeSlackAccessOAuth,
  disconnectSlackAccess,
  missingSlackAccessScopes,
  readSlackAccessCredential,
  SLACK_ACCESS_USER_SCOPES,
  slackAccessSecretKeys,
  slackAccessStatus,
} from "./slack-access.js";
import { signSlackOAuthState, SlackRegisterError } from "./slack-register.js";

const roots: string[] = [];
const realFetch = globalThis.fetch;

afterEach(async () => {
  globalThis.fetch = realFetch;
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function testEnv(): Promise<RuntimeEnv> {
  const root = await mkdtemp(join(tmpdir(), "slack-access-test-"));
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
    slack: { encryptionKey: null, publicBaseUrl: "https://runtime.example.com" },
  };
}

/** Answer Slack Web API calls by method name; records every call. */
function stubSlack(answers: Record<string, unknown>): string[] {
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = url.split("/api/")[1] ?? url;
    calls.push(method);
    const body = answers[method] ?? { ok: false, error: "unexpected_call" };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return calls;
}

describe("slack access manifest", () => {
  it("asks for user scopes only — no bot, no events, no interactivity", () => {
    const manifest = buildSlackAccessManifest({
      name: "Research Sidekick",
      oauthRedirectUrl: "https://runtime.example.com/api/connections/slack/oauth/callback",
    }) as {
      display_information: { name: string };
      oauth_config: { redirect_urls: string[]; scopes: Record<string, string[]> };
      settings: Record<string, unknown>;
      features?: unknown;
    };
    assert.deepEqual(Object.keys(manifest.oauth_config.scopes), ["user"]);
    assert.deepEqual(manifest.oauth_config.scopes.user, [...SLACK_ACCESS_USER_SCOPES]);
    assert.equal(manifest.features, undefined);
    assert.equal(manifest.settings.event_subscriptions, undefined);
    assert.equal(manifest.settings.interactivity, undefined);
    // Rotation off: the user token must not expire under the tools.
    assert.equal(manifest.settings.token_rotation_enabled, false);
    assert.deepEqual(manifest.oauth_config.redirect_urls, [
      "https://runtime.example.com/api/connections/slack/oauth/callback",
    ]);
    assert.equal(manifest.display_information.name, "Research Sidekick (access)");
  });

  it("keeps a long non-ASCII name inside Slack's byte limit", () => {
    const manifest = buildSlackAccessManifest({
      name: "入金確認エージェント・経理チーム用",
      oauthRedirectUrl: "https://runtime.example.com/cb",
    }) as { display_information: { name: string } };
    assert.ok(Buffer.byteLength(manifest.display_information.name) <= 35);
  });
});

describe("slack access scopes", () => {
  it("reports what a stored grant lacks", () => {
    assert.deepEqual(missingSlackAccessScopes(SLACK_ACCESS_USER_SCOPES.join(",")), []);
    assert.deepEqual(
      missingSlackAccessScopes(SLACK_ACCESS_USER_SCOPES.filter((s) => s !== "chat:write").join(",")),
      ["chat:write"],
    );
    // No recorded grant (older install) is not treated as missing everything.
    assert.deepEqual(missingSlackAccessScopes(null), []);
  });
});

describe("slack access store", () => {
  it("keeps the user token out of process.env", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    const keys = slackAccessSecretKeys("env-test-agent");
    await patchRuntimeSecrets({
      env,
      store,
      namespace: "slack",
      patch: { [keys.userToken]: "xoxp-secret", [keys.teamName]: "Acme" },
      source: "test",
    });
    assert.equal(process.env[keys.userToken], undefined);
    assert.equal(process.env[keys.teamName], undefined);
    const credential = await readSlackAccessCredential(env, "env-test-agent");
    assert.equal(credential?.token, "xoxp-secret");
    assert.equal(credential?.teamName, "Acme");
  });

  it("reads null for an agent that never connected", async () => {
    const env = await testEnv();
    assert.equal(await readSlackAccessCredential(env, "nobody"), null);
  });
});

describe("slack access status", () => {
  it("disconnected with nothing stored, pending once an app exists", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    const first = await slackAccessStatus(store, "status-agent");
    assert.equal(first.status, "disconnected");
    assert.equal(first.configured, false);

    const keys = slackAccessSecretKeys("status-agent");
    await patchRuntimeSecrets({
      env,
      store,
      namespace: "slack",
      patch: { [keys.appId]: "A1", [keys.clientId]: "1.2", [keys.clientSecret]: "s" },
      source: "test",
    });
    const second = await slackAccessStatus(store, "status-agent");
    assert.equal(second.status, "pending");
    assert.equal(second.registered, true);
    assert.equal(second.userName, null);
  });

  it("active with a live token; error when Slack signed it out", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    const keys = slackAccessSecretKeys("live-agent");
    await patchRuntimeSecrets({
      env,
      store,
      namespace: "slack",
      patch: {
        [keys.appId]: "A1",
        [keys.clientId]: "1.2",
        [keys.userToken]: "xoxp-1",
        [keys.userName]: "Mei Tanaka",
        [keys.teamName]: "Acme",
        [keys.scopes]: SLACK_ACCESS_USER_SCOPES.join(","),
      },
      source: "test",
    });
    stubSlack({ "auth.test": { ok: true } });
    const live = await slackAccessStatus(store, "live-agent");
    assert.equal(live.status, "active");
    assert.equal(live.userName, "Mei Tanaka");
    assert.equal(live.teamName, "Acme");

    const dead = await loadRuntimeSecretStore(env);
    const deadKeys = slackAccessSecretKeys("dead-agent");
    await patchRuntimeSecrets({
      env,
      store: dead,
      namespace: "slack",
      patch: { [deadKeys.appId]: "A2", [deadKeys.clientId]: "3.4", [deadKeys.userToken]: "xoxp-2" },
      source: "test",
    });
    stubSlack({ "auth.test": { ok: false, error: "token_revoked" } });
    const revoked = await slackAccessStatus(dead, "dead-agent");
    assert.equal(revoked.status, "error");
    assert.match(revoked.error ?? "", /token_revoked/);
  });

  it("an unreachable Slack never flips a token to error", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    const keys = slackAccessSecretKeys("offline-agent");
    await patchRuntimeSecrets({
      env,
      store,
      namespace: "slack",
      patch: { [keys.appId]: "A1", [keys.clientId]: "1.2", [keys.userToken]: "xoxp-1" },
      source: "test",
    });
    globalThis.fetch = (async () => {
      throw new Error("ECONNRESET");
    }) as typeof fetch;
    assert.equal((await slackAccessStatus(store, "offline-agent")).status, "active");
  });
});

describe("slack access oauth", () => {
  it("refuses a state minted for the channel install", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    const state = signSlackOAuthState(env.gatewaySecret, { agentSlug: "a", purpose: "channel" });
    await assert.rejects(
      completeSlackAccessOAuth({ env, store }, { code: "c", state }),
      (err: unknown) => err instanceof SlackRegisterError && err.code === "bad_state",
    );
  });

  it("keeps the user token and who signed in", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    const keys = slackAccessSecretKeys("oauth-agent");
    await patchRuntimeSecrets({
      env,
      store,
      namespace: "slack",
      patch: { [keys.appId]: "A1", [keys.clientId]: "1.2", [keys.clientSecret]: "s" },
      source: "test",
    });
    stubSlack({
      "oauth.v2.access": {
        ok: true,
        authed_user: { id: "U9", access_token: "xoxp-new", scope: SLACK_ACCESS_USER_SCOPES.join(",") },
        team: { id: "T1", name: "Acme" },
      },
      "auth.test": { ok: true, team_id: "T1", team: "Acme", url: "https://acme.slack.com/", user: "mei" },
      "users.info": { ok: true, user: { profile: { real_name: "Mei Tanaka" } } },
    });
    const state = signSlackOAuthState(env.gatewaySecret, {
      agentSlug: "oauth-agent",
      returnUrl: "https://app.example.com/chat",
      purpose: "access",
      actor: "user-mei",
    });
    const result = await completeSlackAccessOAuth({ env, store }, { code: "c", state });
    assert.equal(result.returnUrl, "https://app.example.com/chat");
    assert.equal(result.userName, "Mei Tanaka");
    const credential = await readSlackAccessCredential(env, "oauth-agent");
    assert.equal(credential?.token, "xoxp-new");
    assert.equal(credential?.teamUrl, "https://acme.slack.com/");
    // Who connected it is recorded with the token — the only person it acts for.
    assert.equal(credential?.connectedBy, "user-mei");
  });
});

describe("slack access disconnect", () => {
  it("revokes at Slack, then forgets the token but keeps the app", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    const keys = slackAccessSecretKeys("bye-agent");
    await patchRuntimeSecrets({
      env,
      store,
      namespace: "slack",
      patch: { [keys.appId]: "A1", [keys.clientId]: "1.2", [keys.userToken]: "xoxp-1", [keys.teamName]: "Acme" },
      source: "test",
    });
    const calls = stubSlack({ "auth.revoke": { ok: true, revoked: true } });
    const result = await disconnectSlackAccess({ env, store }, "bye-agent");
    assert.deepEqual(result, { ok: true, revoked: true });
    assert.deepEqual(calls, ["auth.revoke"]);
    assert.equal(await readSlackAccessCredential(env, "bye-agent"), null);
    const status = await slackAccessStatus(store, "bye-agent");
    assert.equal(status.status, "pending");
    assert.equal(status.registered, true);
  });

  it("forgets the token even when Slack can't be reached", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    const keys = slackAccessSecretKeys("offline-bye");
    await patchRuntimeSecrets({
      env,
      store,
      namespace: "slack",
      patch: { [keys.userToken]: "xoxp-1" },
      source: "test",
    });
    globalThis.fetch = (async () => {
      throw new Error("ETIMEDOUT");
    }) as typeof fetch;
    const result = await disconnectSlackAccess({ env, store }, "offline-bye");
    assert.equal(result.revoked, false);
    assert.equal(await readSlackAccessCredential(env, "offline-bye"), null);
  });
});

describe("who the Slack connection works for", () => {
  const mine = { connectedBy: "user-mei", userId: "U_MEI" };
  const turn = (over: Partial<Parameters<typeof slackAccessAllowedFor>[1]>) => ({
    surface: "web" as const,
    userId: null,
    ownerUserId: null,
    channelPlatform: null,
    channelUserId: null,
    ...over,
  });

  it("the connector's own web chat — and nobody else's", () => {
    assert.equal(slackAccessAllowedFor(mine, turn({ userId: "user-mei" })), true);
    assert.equal(slackAccessAllowedFor(mine, turn({ userId: "user-ken" })), false);
    // Owning the agent is not enough on a web turn: a teammate's chat with
    // Mei's shared agent carries Mei as owner but Ken as the person.
    assert.equal(slackAccessAllowedFor(mine, turn({ userId: "user-ken", ownerUserId: "user-mei" })), false);
  });

  it("Agent OS groups only when the connector is the one asking; external channels never", () => {
    const group = { surface: "channel" as const, channelPlatform: "agentos" };
    assert.equal(slackAccessAllowedFor(mine, turn({ ...group, channelUserId: "user-mei" })), true);
    assert.equal(slackAccessAllowedFor(mine, turn({ ...group, channelUserId: "user-ken" })), false);
    // A stranger's Lark DM carries the agent owner, never a verified person.
    assert.equal(
      slackAccessAllowedFor(
        mine,
        turn({ surface: "channel", channelPlatform: "lark", channelUserId: "ou_x", ownerUserId: "user-mei" }),
      ),
      false,
    );
  });

  it("in Slack, only the same Slack member whose token it is", () => {
    const slack = { surface: "channel" as const, channelPlatform: "slack" };
    assert.equal(slackAccessAllowedFor(mine, turn({ ...slack, channelUserId: "U_MEI" })), true);
    assert.equal(slackAccessAllowedFor(mine, turn({ ...slack, channelUserId: "U_KEN" })), false);
    // No recorded Slack id → no Slack sender can match it.
    assert.equal(
      slackAccessAllowedFor({ connectedBy: "user-mei", userId: null }, turn({ ...slack, channelUserId: "U_MEI" })),
      false,
    );
  });

  it("unattended runs: the run's person, else the owner's own agent", () => {
    assert.equal(slackAccessAllowedFor(mine, turn({ surface: "background", userId: "user-mei" })), true);
    assert.equal(slackAccessAllowedFor(mine, turn({ surface: "background", userId: "user-ken", ownerUserId: "user-mei" })), false);
    assert.equal(slackAccessAllowedFor(mine, turn({ surface: "background", ownerUserId: "user-mei" })), true);
    assert.equal(slackAccessAllowedFor(mine, turn({ surface: "background", ownerUserId: "user-ken" })), false);
  });

  it("a connection with no recorded connector works for nobody", () => {
    assert.equal(slackAccessAllowedFor({ connectedBy: null, userId: "U_MEI" }, turn({ userId: "user-mei" })), false);
  });
});
