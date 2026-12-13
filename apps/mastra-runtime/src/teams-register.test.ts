import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";

import { teamsSecretKeys } from "./channels.js";
import type { RuntimeEnv } from "./config.js";
import { loadRuntimeSecretStore, patchRuntimeSecrets } from "./secrets.js";
import { TeamsCredentialError, validateTeamsCredentials } from "./teams-register.js";

type FetchCall = { url: string; body: URLSearchParams };

/** Swap global fetch for one canned Entra token response; capture the call. */
async function withTokenEndpoint(
  response: { status: number; body: string },
  run: () => Promise<void>,
): Promise<FetchCall> {
  const calls: FetchCall[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      body: new URLSearchParams(String(init?.body)),
    });
    return new Response(response.body, {
      status: response.status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(calls.length, 1);
  return calls[0]!;
}

describe("validateTeamsCredentials", () => {
  const creds = {
    appId: "00000000-0000-0000-0000-000000000001",
    appPassword: "client-secret",
    tenantId: "00000000-0000-0000-0000-0000000000aa",
    appType: "SingleTenant" as const,
  };

  it("acquires the connector token from the pasted tenant for single-tenant apps", async () => {
    const call = await withTokenEndpoint(
      { status: 200, body: JSON.stringify({ access_token: "token", expires_in: 3599 }) },
      () => validateTeamsCredentials(creds),
    );
    assert.ok(
      call.url.startsWith(
        `https://login.microsoftonline.com/${creds.tenantId}/oauth2/v2.0/token`,
      ),
    );
    assert.equal(call.body.get("grant_type"), "client_credentials");
    assert.equal(call.body.get("client_id"), creds.appId);
    assert.equal(call.body.get("client_secret"), creds.appPassword);
    assert.equal(call.body.get("scope"), "https://api.botframework.com/.default");
  });

  it("authenticates multi-tenant apps against the Bot Framework tenant", async () => {
    const call = await withTokenEndpoint(
      { status: 200, body: JSON.stringify({ access_token: "token" }) },
      () =>
        validateTeamsCredentials({
          ...creds,
          tenantId: null,
          appType: "MultiTenant",
        }),
    );
    assert.ok(
      call.url.startsWith("https://login.microsoftonline.com/botframework.com/oauth2/v2.0/token"),
    );
  });

  it("surfaces the first line of Entra's error description as a credential error", async () => {
    await withTokenEndpoint(
      {
        status: 401,
        body: JSON.stringify({
          error: "invalid_client",
          error_description:
            "AADSTS7000215: Invalid client secret provided.\r\nTrace ID: abc\r\nTimestamp: 2026-08-12",
        }),
      },
      async () => {
        await assert.rejects(
          validateTeamsCredentials(creds),
          (err: unknown) =>
            err instanceof TeamsCredentialError &&
            err.message === "AADSTS7000215: Invalid client secret provided.",
        );
      },
    );
  });

  it("falls back to a status-based message on a non-JSON error body", async () => {
    await withTokenEndpoint({ status: 502, body: "<html>bad gateway</html>" }, async () => {
      await assert.rejects(
        validateTeamsCredentials(creds),
        (err: unknown) =>
          err instanceof TeamsCredentialError && /HTTP 502/.test((err as Error).message),
      );
    });
  });
});

describe("teams per-agent secret env mirroring", () => {
  const roots: string[] = [];
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  async function testEnv(): Promise<RuntimeEnv> {
    const root = await mkdtemp(join(tmpdir(), "teams-register-test-"));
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

  it("mirrors all four adapter inputs into process.env; null deletes", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    const keys = teamsSecretKeys("mirror-test-agent");
    for (const key of Object.values(keys)) delete process.env[key];
    try {
      await patchRuntimeSecrets({
        env,
        store,
        namespace: "teams",
        patch: {
          [keys.appId]: "00000000-0000-0000-0000-000000000001",
          [keys.appPassword]: "client-secret",
          [keys.tenantId]: "00000000-0000-0000-0000-0000000000aa",
          [keys.appType]: "SingleTenant",
        },
        source: "test",
      });
      // The channels resolver reads these live from process.env on rebuild.
      assert.equal(process.env[keys.appId], "00000000-0000-0000-0000-000000000001");
      assert.equal(process.env[keys.appPassword], "client-secret");
      assert.equal(process.env[keys.tenantId], "00000000-0000-0000-0000-0000000000aa");
      assert.equal(process.env[keys.appType], "SingleTenant");

      // A multi-tenant re-register clears the stale tenant id.
      await patchRuntimeSecrets({
        env,
        store,
        namespace: "teams",
        patch: { [keys.tenantId]: null, [keys.appType]: "MultiTenant" },
        source: "test",
      });
      assert.equal(process.env[keys.tenantId], undefined);
      assert.equal(process.env[keys.appType], "MultiTenant");
    } finally {
      for (const key of Object.values(keys)) delete process.env[key];
    }
  });

  it("rejects bare (non-per-agent) key names — the adapter's env auto-detect must never fire", async () => {
    const env = await testEnv();
    const store = await loadRuntimeSecretStore(env);
    await assert.rejects(
      patchRuntimeSecrets({
        env,
        store,
        namespace: "teams",
        patch: { TEAMS_APP_ID: "00000000-0000-0000-0000-000000000001" },
        source: "test",
      }),
      /not allowed in namespace teams/,
    );
    await assert.rejects(
      patchRuntimeSecrets({
        env,
        store,
        namespace: "teams",
        patch: { TEAMS_SOMETHING_ELSE__AGENT: "x" },
        source: "test",
      }),
      /not allowed in namespace teams/,
    );
  });
});
