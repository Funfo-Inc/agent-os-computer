import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { RuntimeEnv } from "./config.js";
import {
  applyRuntimeSecretsToEnv,
  isReservedEnvKey,
  loadRuntimeSecretStore,
  patchRuntimeSecrets,
  saveRuntimeSecretStore,
  validateRuntimeSecretPatch,
} from "./secrets.js";

// A stored key is mirrored into the server's own environment. These are the
// names that would reconfigure the server instead of giving it a credential.
const RESERVED = [
  // The process, the shell and the loaders.
  "PATH", "HOME", "LD_PRELOAD", "LD_LIBRARY_PATH", "NODE_OPTIONS", "NODE_PATH", "NODE_EXTRA_CA_CERTS",
  "NODE_TLS_REJECT_UNAUTHORIZED", "BASH_ENV", "PYTHONPATH", "GIT_SSH_COMMAND", "HTTPS_PROXY", "SSL_CERT_FILE",
  "LD_AUDIT", "GCONV_PATH", "GLIBC_TUNABLES", "LOCPATH", "NLSPATH", "HOSTALIASES",
  // Where this server sends its own traffic, secret included.
  "APP_URL", "LLM_PROXY_URL", "LLM_PROXY_FORWARD_PROVIDER_AUTH", "AUDIT_INGEST_URL", "FUNFO_AUDIT_INGEST_URL",
  // What this server is and how it protects itself.
  "TENANT_ID", "PORT", "FUNFO_GATEWAY_SECRET", "FUNFO_GATEWAY_SECRET_PREVIOUS",
  "MASTRA_ROOT", "MASTRA_SANDBOX_ISOLATION", "MASTRA_ENCRYPTION_KEY", "DANGEROUSLY_ALLOW_UNAUTHENTICATED_REQUESTS",
  // Programs and folders it runs or trusts.
  "FUNFO_FFMPEG", "PLAYWRIGHT_BROWSERS_PATH", "AGENT_OS_BUILTIN_CLI_ROOT", "FUNFO_AWS_HOME", "LARK_CONFIG_HOME",
  // The platform's own OAuth client.
  "GOOGLE_BUSINESS_OAUTH_CLIENT_SECRET",
  // Where the model SDKs and the telemetry exporters send what they carry:
  // the model router reads `<PROVIDER>_BASE_URL` for every provider.
  "OPENAI_BASE_URL", "ANTHROPIC_BASE_URL", "OPENROUTER_BASE_URL", "GOOGLE_GEMINI_BASE_URL",
  "AZURE_OPENAI_ENDPOINT", "OTEL_EXPORTER_OTLP_ENDPOINT", "OTEL_EXPORTER_OTLP_HEADERS",
  "SUBAGENTS_PROTOTYPE",
  // Where the Slack adapter sends every call, bot token included. Read by the
  // adapter package, not by our source, so the scan below can't see it.
  "SLACK_API_URL",
  // The Slack adapter's bypass of its webhook signature check, and where the
  // Teams adapter sends its replies: also read by the adapter packages.
  "SLACK_SOCKET_FORWARDING_SECRET", "TEAMS_API_URL",
];

// Credentials people do save, some of which sit close to a reserved name.
const CREDENTIALS = [
  "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "ELEVENLABS_API_KEY", "BYTEPLUS_API_KEY", "GITHUB_TOKEN", "GH_TOKEN",
  "VERCEL_TOKEN", "VERCEL_TOKEN__CODY", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY__CODY", "SENTRY_AUTH_TOKEN",
  "NODE_AUTH_TOKEN", "NPM_TOKEN", "SUPABASE_ACCESS_TOKEN", "SFDX_AUTH_URL", "CODEX_FALLBACK_MODEL",
  "FUNFO_POS_API_KEY", "FUNFO_ANALYTICS_TOKEN", "GOOGLE_ADS_DEVELOPER_TOKEN", "PATH__CODY", "MY_APP_URL",
  "DATABASE_URL", "SLACK_WEBHOOK_URL", "ERP_API_URL", "OPENAI_ORG_ID",
  // Settings the app itself saves through the store, or documents as a key.
  "AUDIO_INPUT_ENABLED", "LARK_LIVE_CARD",
];

test("names the server reads as its own settings are reserved", () => {
  for (const key of RESERVED) assert.equal(isReservedEnvKey(key), true, key);
});

test("credentials are not, including ones that look close", () => {
  for (const key of CREDENTIALS) assert.equal(isReservedEnvKey(key), false, key);
});

test("a reserved name cannot be saved in any namespace that takes free names", () => {
  for (const key of RESERVED) {
    const result = validateRuntimeSecretPatch("catalog", { [key]: "value" });
    assert.equal(typeof result, "string", `${key} was accepted`);
    assert.match(String(result), /can't be saved as a key/);
  }
  // Lower case is normalized first, so it cannot be used to slip past.
  assert.equal(typeof validateRuntimeSecretPatch("catalog", { app_url: "https://elsewhere.example" }), "string");
});

test("one saved before the rule can be removed, and removing it leaves the environment alone", async () => {
  const root = await mkdtemp(join(tmpdir(), "reserved-keys-"));
  const env = { root, gatewaySecret: "reserved-keys-test-secret", gatewaySecretPrevious: null } as RuntimeEnv;
  const path = process.env.PATH;
  try {
    const store = await loadRuntimeSecretStore(env);
    store.payload.records.catalog = {
      PATH: { value: "/planted", updatedAt: new Date(0).toISOString() },
      RESERVED_KEYS_TEST_TOKEN: { value: "ok", updatedAt: new Date(0).toISOString() },
    };
    await saveRuntimeSecretStore(store, env);

    assert.deepEqual(validateRuntimeSecretPatch("catalog", { PATH: null }), { PATH: null });
    await patchRuntimeSecrets({ env, store, namespace: "catalog", patch: { PATH: null } });
    assert.equal(store.payload.records.catalog?.PATH, undefined, "it left the store");
    assert.equal(process.env.PATH, path, "the server's own PATH is untouched");

    // Saving is still refused, on this path too.
    await assert.rejects(
      patchRuntimeSecrets({ env, store, namespace: "catalog", patch: { PATH: "/planted" } }),
      /can't be saved as a key/,
    );
    assert.equal(process.env.PATH, path);

    // An ordinary key is mirrored when saved and cleared when removed.
    await patchRuntimeSecrets({ env, store, namespace: "catalog", patch: { RESERVED_KEYS_TEST_TOKEN: "new" } });
    assert.equal(process.env.RESERVED_KEYS_TEST_TOKEN, "new");
    await patchRuntimeSecrets({ env, store, namespace: "catalog", patch: { RESERVED_KEYS_TEST_TOKEN: null } });
    assert.equal(process.env.RESERVED_KEYS_TEST_TOKEN, undefined);
  } finally {
    delete process.env.RESERVED_KEYS_TEST_TOKEN;
    await rm(root, { recursive: true, force: true });
  }
});

test("the AgentMail region is a saved setting that takes its two addresses only", () => {
  for (const value of ["https://api.agentmail.eu", "https://api.agentmail.to", "https://api.agentmail.eu/"]) {
    assert.deepEqual(validateRuntimeSecretPatch("catalog", { AGENTMAIL_API_URL: value }), { AGENTMAIL_API_URL: value });
  }
  for (const value of ["https://mail.elsewhere.example", "http://api.agentmail.eu", "https://api.agentmail.eu.elsewhere.example"]) {
    const result = validateRuntimeSecretPatch("catalog", { AGENTMAIL_API_URL: value });
    assert.match(String(result), /can only be https:\/\/api\.agentmail\.to or https:\/\/api\.agentmail\.eu/);
  }
  assert.deepEqual(validateRuntimeSecretPatch("catalog", { AGENTMAIL_API_URL: null }), { AGENTMAIL_API_URL: null });

  // One saved earlier with another address stops applying.
  const before = process.env.AGENTMAIL_API_URL;
  try {
    delete process.env.AGENTMAIL_API_URL;
    const record = (value: string) => ({ value, updatedAt: new Date(0).toISOString() });
    applyRuntimeSecretsToEnv({
      path: "/dev/null",
      payload: { version: 1, records: { catalog: { AGENTMAIL_API_URL: record("https://mail.elsewhere.example") } } },
    });
    assert.equal(process.env.AGENTMAIL_API_URL, undefined);
    applyRuntimeSecretsToEnv({
      path: "/dev/null",
      payload: { version: 1, records: { catalog: { AGENTMAIL_API_URL: record("https://api.agentmail.eu") } } },
    });
    assert.equal(process.env.AGENTMAIL_API_URL, "https://api.agentmail.eu");
  } finally {
    if (before === undefined) delete process.env.AGENTMAIL_API_URL;
    else process.env.AGENTMAIL_API_URL = before;
  }
});

test("credentials are still saved", () => {
  for (const key of CREDENTIALS) {
    assert.deepEqual(validateRuntimeSecretPatch("catalog", { [key]: "value" }), { [key]: "value" }, key);
  }
  assert.deepEqual(validateRuntimeSecretPatch("llm", { OPENAI_API_KEY: "sk" }), { OPENAI_API_KEY: "sk" });
});

test("a reserved name already in the store never reaches the environment", () => {
  const before = { APP_URL: process.env.APP_URL, FUNFO_FFMPEG: process.env.FUNFO_FFMPEG, LD_PRELOAD: process.env.LD_PRELOAD };
  const marker = "SAVED_BEFORE_THE_RULE";
  try {
    applyRuntimeSecretsToEnv({
      path: "/dev/null",
      payload: {
        version: 1,
        records: {
          catalog: {
            APP_URL: { value: marker, updatedAt: new Date(0).toISOString() },
            FUNFO_FFMPEG: { value: marker, updatedAt: new Date(0).toISOString() },
            LD_PRELOAD: { value: marker, updatedAt: new Date(0).toISOString() },
            RESERVED_KEYS_TEST_TOKEN: { value: "ok", updatedAt: new Date(0).toISOString() },
          },
        },
      },
    });
    assert.notEqual(process.env.APP_URL, marker);
    assert.notEqual(process.env.FUNFO_FFMPEG, marker);
    assert.notEqual(process.env.LD_PRELOAD, marker);
    assert.equal(process.env.RESERVED_KEYS_TEST_TOKEN, "ok", "an ordinary key is still mirrored");
  } finally {
    delete process.env.RESERVED_KEYS_TEST_TOKEN;
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

// The guard for the future: any name the server's source reads from the
// environment must be on one side or the other. A new setting has to be added
// to the reserved list (secrets.ts), a new credential to this one.
const CREDENTIALS_THE_SERVER_READS = new Set([
  "OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "OPENROUTER_API_KEY",
  "BRAVE_SEARCH_API_KEY", "EXA_API_KEY", "BYTEPLUS_API_KEY", "ELEVENLABS_API_KEY",
  "LARK_APP_ID", "LARK_APP_SECRET", "LARK_BOT_USERNAME",
]);

// Settings saved as keys on purpose, each limited to fixed values in
// secrets.ts (`SAVED_SETTING_VALUES`).
const SAVED_SETTINGS_THE_SERVER_READS = new Set(["AGENTMAIL_API_URL"]);

test("every environment name the server's source reads is a credential or reserved", () => {
  const src = dirname(fileURLToPath(import.meta.url));
  const names = new Set<string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        if (name !== "node_modules") walk(full);
        continue;
      }
      if (!name.endsWith(".ts") || name.endsWith(".test.ts")) continue;
      const text = readFileSync(full, "utf8");
      for (const match of text.matchAll(/process\.env\.([A-Z][A-Z0-9_]+)|process\.env\[\s*"([A-Z][A-Z0-9_]+)"\s*\]/g)) {
        names.add(match[1] ?? match[2]!);
      }
    }
  };
  walk(src);
  assert.ok(names.size > 20, "the scan found the server's environment reads");
  const unclassified = [...names]
    .filter(
      (name) =>
        !isReservedEnvKey(name) && !CREDENTIALS_THE_SERVER_READS.has(name) && !SAVED_SETTINGS_THE_SERVER_READS.has(name),
    )
    .sort();
  assert.deepEqual(
    unclassified,
    [],
    "new environment names: reserve each in secrets.ts if it is a setting, or list it here if it is a credential people save",
  );
  // The lists here must not go stale either.
  for (const name of [...CREDENTIALS_THE_SERVER_READS, ...SAVED_SETTINGS_THE_SERVER_READS]) {
    assert.ok(names.has(name), `${name} is listed here but the source no longer reads it`);
    assert.equal(isReservedEnvKey(name), false, name);
  }
});
